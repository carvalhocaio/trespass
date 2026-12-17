import { gunzipSync } from "node:zlib";

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_COMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB
const DEFAULT_MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024; // 1 MB
const BINARY_PROBE_BYTES = 8192;
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const OCTAL_CLEAN_RE = /\0.*$/;
const TRAILING_NEWLINE_RE = /\n$/;
const LEADING_DOT_SLASH_RE = /^\.\//;

export interface ArchiveFile {
  content: string;
  path: string;
  size: number;
}

export interface ExtractTarOptions {
  maxCompressedBytes?: number;
  maxFileBytes?: number;
  maxUncompressedBytes?: number;
  shouldExtract?: (relativePath: string) => boolean;
}

export interface ExtractTarResult {
  commitSha: string | null;
  files: ArchiveFile[];
  skippedBinary: number;
  skippedLarge: number;
  totalFiles: number;
}

export class ArchiveLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArchiveLimitError";
  }
}

function readAscii(buf: Uint8Array, start: number, end: number): string {
  let sliceEnd = start;
  while (sliceEnd < end && buf[sliceEnd] !== 0) {
    sliceEnd++;
  }
  return Buffer.from(buf.subarray(start, sliceEnd)).toString("utf8");
}

function parseOctal(buf: Uint8Array, start: number, end: number): number {
  const raw = readAscii(buf, start, end).replace(OCTAL_CLEAN_RE, "").trim();
  if (!raw) {
    return 0;
  }
  const parsed = Number.parseInt(raw, 8);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function isZeroBlock(buf: Uint8Array, offset: number): boolean {
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) {
      return false;
    }
  }
  return true;
}

function parsePaxHeaders(payload: Uint8Array): Record<string, string> {
  const attrs: Record<string, string> = {};
  const text = Buffer.from(payload).toString("utf8");
  let pos = 0;

  while (pos < text.length) {
    const spaceIdx = text.indexOf(" ", pos);
    if (spaceIdx === -1) {
      break;
    }
    const len = Number.parseInt(text.slice(pos, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) {
      break;
    }
    const record = text.slice(spaceIdx + 1, pos + len);
    const eqIdx = record.indexOf("=");
    if (eqIdx !== -1) {
      const key = record.slice(0, eqIdx);
      const value = record.slice(eqIdx + 1).replace(TRAILING_NEWLINE_RE, "");
      attrs[key] = value;
    }
    pos += len;
  }

  return attrs;
}

function stripGithubRoot(rawPath: string): {
  commitSha: string | null;
  relativePath: string | null;
} {
  const normalized = rawPath.replace(LEADING_DOT_SLASH_RE, "");
  if (!normalized || normalized.startsWith("/")) {
    return { commitSha: null, relativePath: null };
  }

  const slashIdx = normalized.indexOf("/");
  if (slashIdx === -1) {
    return { commitSha: null, relativePath: null };
  }

  const rootSegment = normalized.slice(0, slashIdx);
  const relativePath = normalized.slice(slashIdx + 1);
  if (!relativePath) {
    return { commitSha: null, relativePath: null };
  }

  const segments = relativePath.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    return { commitSha: null, relativePath: null };
  }

  const dashIdx = rootSegment.lastIndexOf("-");
  const maybeSha = dashIdx === -1 ? "" : rootSegment.slice(dashIdx + 1);
  const commitSha = COMMIT_SHA_RE.test(maybeSha) ? maybeSha : null;

  return { commitSha, relativePath };
}

function isBinaryContent(slice: Uint8Array): boolean {
  const probeLen = Math.min(slice.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < probeLen; i++) {
    if (slice[i] === 0) {
      return true;
    }
  }
  return false;
}

function decompressArchive(
  compressed: Uint8Array,
  maxCompressedBytes: number,
  maxUncompressedBytes: number
): Uint8Array {
  if (compressed.byteLength > maxCompressedBytes) {
    throw new ArchiveLimitError(
      `Compressed archive exceeds ${maxCompressedBytes} byte limit`
    );
  }

  try {
    return gunzipSync(compressed, { maxOutputLength: maxUncompressedBytes });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ERR_BUFFER_TOO_LARGE" || error instanceof RangeError) {
      throw new ArchiveLimitError(
        `Uncompressed archive exceeds ${maxUncompressedBytes} byte limit`
      );
    }
    throw error;
  }
}

interface TarHeader {
  dataEnd: number;
  dataStart: number;
  name: string;
  nextOffset: number;
  prefix: string;
  size: number;
  typeFlag: string;
}

function readTarHeader(tar: Uint8Array, offset: number): TarHeader {
  const name = readAscii(tar, offset, offset + 100);
  const size = parseOctal(tar, offset + 124, offset + 136);
  const typeFlag = readAscii(tar, offset + 156, offset + 157);
  const prefix = readAscii(tar, offset + 345, offset + 500);

  const dataStart = offset + TAR_BLOCK_SIZE;
  const dataEnd = Math.min(dataStart + size, tar.length);
  const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;

  return {
    name,
    size,
    typeFlag,
    prefix,
    dataStart,
    dataEnd,
    nextOffset: dataStart + paddedSize,
  };
}

interface EntryOutcome {
  commitSha: string | null;
  file?: ArchiveFile;
  skippedBinary: boolean;
  skippedLarge: boolean;
}

function processRegularEntry(
  tar: Uint8Array,
  header: TarHeader,
  paxAttrs: Record<string, string>,
  maxFileBytes: number,
  shouldExtract?: (relativePath: string) => boolean
): EntryOutcome | null {
  const rawPath =
    paxAttrs.path ??
    (header.prefix ? `${header.prefix}/${header.name}` : header.name);
  const entrySize = paxAttrs.size
    ? Number.parseInt(paxAttrs.size, 10)
    : header.size;

  const stripped = stripGithubRoot(rawPath);
  if (!stripped.relativePath) {
    return null;
  }

  if (shouldExtract && !shouldExtract(stripped.relativePath)) {
    return {
      commitSha: stripped.commitSha,
      skippedBinary: false,
      skippedLarge: false,
    };
  }

  if (entrySize > maxFileBytes) {
    return {
      commitSha: stripped.commitSha,
      skippedBinary: false,
      skippedLarge: true,
    };
  }

  const payload = tar.subarray(header.dataStart, header.dataEnd);
  if (isBinaryContent(payload)) {
    return {
      commitSha: stripped.commitSha,
      skippedBinary: true,
      skippedLarge: false,
    };
  }

  return {
    commitSha: stripped.commitSha,
    skippedBinary: false,
    skippedLarge: false,
    file: {
      path: stripped.relativePath,
      content: Buffer.from(payload).toString("utf8"),
      size: payload.byteLength,
    },
  };
}

interface ExtractionState {
  commitSha: string | null;
  files: ArchiveFile[];
  skippedBinary: number;
  skippedLarge: number;
  totalFiles: number;
}

function recordOutcome(state: ExtractionState, outcome: EntryOutcome): void {
  state.commitSha ??= outcome.commitSha;
  state.totalFiles++;
  if (outcome.skippedLarge) {
    state.skippedLarge++;
  }
  if (outcome.skippedBinary) {
    state.skippedBinary++;
  }
  if (outcome.file) {
    state.files.push(outcome.file);
  }
}

/**
 * Extracts regular files from a gzipped GitHub repository tarball in memory.
 * Enforces size caps, strips the `<owner>-<repo>-<sha>/` root folder, and
 * skips binary or oversized files without touching disk.
 */
export function extractTarGz(
  compressed: Uint8Array,
  options: ExtractTarOptions = {}
): ExtractTarResult {
  const maxCompressedBytes =
    options.maxCompressedBytes ?? DEFAULT_MAX_COMPRESSED_BYTES;
  const maxUncompressedBytes =
    options.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;

  const tar = decompressArchive(
    compressed,
    maxCompressedBytes,
    maxUncompressedBytes
  );

  const state: ExtractionState = {
    commitSha: null,
    files: [],
    totalFiles: 0,
    skippedLarge: 0,
    skippedBinary: 0,
  };
  let paxAttrs: Record<string, string> = {};
  let offset = 0;

  while (offset + TAR_BLOCK_SIZE <= tar.length && !isZeroBlock(tar, offset)) {
    const header = readTarHeader(tar, offset);
    offset = header.nextOffset;

    if (header.typeFlag === "x") {
      paxAttrs = parsePaxHeaders(
        tar.subarray(header.dataStart, header.dataEnd)
      );
      continue;
    }
    if (header.typeFlag === "g") {
      continue;
    }

    const currentPax = paxAttrs;
    paxAttrs = {};

    if (header.typeFlag !== "0" && header.typeFlag !== "") {
      continue;
    }

    const outcome = processRegularEntry(
      tar,
      header,
      currentPax,
      maxFileBytes,
      options.shouldExtract
    );
    if (outcome) {
      recordOutcome(state, outcome);
    }
  }

  return state;
}
