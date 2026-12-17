import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ArchiveLimitError, extractTarGz } from "./tar";

interface TarInputEntry {
  content?: Buffer | string;
  name: string;
  prefix?: string;
  sizeOverride?: number;
  typeFlag?: string;
}

function writeOctal(
  buf: Buffer,
  offset: number,
  length: number,
  value: number
) {
  const oct = value.toString(8).padStart(length - 1, "0");
  buf.write(oct, offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

function toEntryBuffer(content?: Buffer | string): Buffer {
  if (content === undefined) {
    return Buffer.alloc(0);
  }
  return Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
}

function buildTar(entries: TarInputEntry[], includeTrailer = true): Buffer {
  const chunks: Buffer[] = [];

  for (const entry of entries) {
    const header = Buffer.alloc(512, 0);
    const body = toEntryBuffer(entry.content);

    header.write(entry.name.slice(0, 100), 0, 100, "utf8");
    if (entry.sizeOverride === undefined) {
      writeOctal(header, 124, 12, body.length);
    } else {
      writeOctal(header, 124, 12, entry.sizeOverride);
    }

    if (entry.typeFlag !== undefined && entry.typeFlag.length > 0) {
      header.write(entry.typeFlag[0] ?? "0", 156, 1, "ascii");
    }

    if (entry.prefix) {
      header.write(entry.prefix.slice(0, 155), 345, 155, "utf8");
    }

    chunks.push(header);

    if (body.length > 0) {
      chunks.push(body);
      const remainder = body.length % 512;
      if (remainder !== 0) {
        chunks.push(Buffer.alloc(512 - remainder, 0));
      }
    }
  }

  if (includeTrailer) {
    chunks.push(Buffer.alloc(1024, 0));
  }

  return Buffer.concat(chunks);
}

function makePaxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let totalLen = body.length + String(body.length).length;
  // Recalculate once in case adding digits crossed a power-of-10 boundary
  totalLen = body.length + String(totalLen).length;
  return `${totalLen}${body}`;
}

describe("extractTarGz", () => {
  it("extracts files, strips the GitHub archive root, and captures commitSha", () => {
    const tar = buildTar([
      { name: "acme-widget-a1b2c3d/", typeFlag: "5" },
      {
        name: "acme-widget-a1b2c3d/src/index.ts",
        typeFlag: "0",
        content: "export const ok = true;\n",
      },
      {
        // Legacy typeflag '\0' (empty after ascii read) is also a regular file
        name: "./acme-widget-a1b2c3d/README.md",
        typeFlag: "",
        content: "# Widget\n",
      },
    ]);

    const result = extractTarGz(gzipSync(tar));

    expect(result.commitSha).toBe("a1b2c3d");
    expect(result.totalFiles).toBe(2);
    expect(result.skippedBinary).toBe(0);
    expect(result.skippedLarge).toBe(0);
    expect(result.files).toEqual([
      {
        path: "src/index.ts",
        content: "export const ok = true;\n",
        size: 24,
      },
      {
        path: "README.md",
        content: "# Widget\n",
        size: 9,
      },
    ]);
  });

  it("handles ustar prefix, PAX extended headers, and global pax headers", () => {
    const longPath =
      "acme-widget-1234567890abcdef/" +
      "deep/".repeat(25) +
      "very-long-module.ts";
    const paxPayload =
      makePaxRecord("path", longPath) +
      makePaxRecord("size", "16") +
      makePaxRecord("mtime", "1700000000");

    const tar = buildTar(
      [
        {
          name: "pax_global_header",
          typeFlag: "g",
          content: makePaxRecord("comment", "1234567890abcdef"),
        },
        { name: "PaxHeader/long", typeFlag: "x", content: paxPayload },
        {
          name: "truncated-placeholder",
          typeFlag: "0",
          content: "const a = 12345;",
        },
        {
          prefix: "acme-widget-no-sha/nested",
          name: "file.ts",
          typeFlag: "0",
          content: "export {};",
        },
      ],
      false
    );

    const result = extractTarGz(gzipSync(tar));

    expect(result.commitSha).toBe("1234567890abcdef");
    expect(result.totalFiles).toBe(2);
    expect(result.files[0]?.path).toBe(
      `${"deep/".repeat(25)}very-long-module.ts`
    );
    expect(result.files[1]?.path).toBe("nested/file.ts");
  });

  it("tolerates malformed PAX header lines gracefully", () => {
    const tar = buildTar([
      { name: "PaxHeader/bad1", typeFlag: "x", content: "nospace" },
      { name: "PaxHeader/bad2", typeFlag: "x", content: "0 key=val\n" },
      { name: "PaxHeader/bad3", typeFlag: "x", content: "10 noequals\n" },
      {
        name: "acme-repo-notsha/app.ts",
        typeFlag: "0",
        content: "const x = 1;",
      },
    ]);

    const result = extractTarGz(gzipSync(tar));

    expect(result.commitSha).toBeNull();
    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.path).toBe("app.ts");
  });

  it("handles non-octal / empty size fields and skips invalid or traversal paths", () => {
    const headerBadOctal = Buffer.alloc(512, 0);
    headerBadOctal.write("acme-repo/empty.ts", 0, 100, "utf8");
    headerBadOctal.write("zzzzzzzz", 124, 8, "ascii");
    headerBadOctal.write("0", 156, 1, "ascii");

    const headerEmptySize = Buffer.alloc(512, 0);
    headerEmptySize.write("acme-repo/zero.ts", 0, 100, "utf8");
    headerEmptySize.write("0", 156, 1, "ascii");

    const tar = Buffer.concat([
      headerBadOctal,
      headerEmptySize,
      buildTar([
        { name: "/etc/passwd", typeFlag: "0", content: "bad" },
        { name: "single-segment", typeFlag: "0", content: "bad" },
        { name: "root/", typeFlag: "0", content: "bad" },
        { name: "root/../secret.txt", typeFlag: "0", content: "bad" },
        { name: "root/a/./b.ts", typeFlag: "0", content: "bad" },
        { name: "root/link.ts", typeFlag: "2", content: "" },
        { name: "root/valid.ts", typeFlag: "0", content: "ok" },
      ]),
    ]);

    const result = extractTarGz(gzipSync(tar));

    expect(result.files.map((f) => f.path)).toEqual([
      "empty.ts",
      "zero.ts",
      "valid.ts",
    ]);
  });

  it("applies shouldExtract filter, skips oversized files, and skips binary files", () => {
    const tar = buildTar([
      { name: "root/keep.ts", typeFlag: "0", content: "const a = 1;" },
      { name: "root/ignore.md", typeFlag: "0", content: "# docs" },
      { name: "root/huge.ts", typeFlag: "0", content: "x".repeat(50) },
      {
        name: "root/image.png",
        typeFlag: "0",
        content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
      },
    ]);

    const result = extractTarGz(gzipSync(tar), {
      maxFileBytes: 20,
      shouldExtract: (path) => path !== "ignore.md",
    });

    expect(result.totalFiles).toBe(4);
    expect(result.skippedLarge).toBe(1);
    expect(result.skippedBinary).toBe(1);
    expect(result.files.map((f) => f.path)).toEqual(["keep.ts"]);
  });

  it("throws ArchiveLimitError when compressed or uncompressed archive exceeds limits", () => {
    const tar = buildTar([
      { name: "root/big.txt", typeFlag: "0", content: "abc".repeat(500) },
    ]);
    const gz = gzipSync(tar);

    expect(() =>
      extractTarGz(gz, { maxCompressedBytes: gz.byteLength - 1 })
    ).toThrow(ArchiveLimitError);

    expect(() => extractTarGz(gz, { maxUncompressedBytes: 128 })).toThrow(
      ArchiveLimitError
    );
  });

  it("rethrows unexpected zlib decompression errors on corrupted input", () => {
    expect(() => extractTarGz(Buffer.from("not-a-gzip"))).toThrow();
  });
});
