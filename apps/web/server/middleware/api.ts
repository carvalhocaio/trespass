import {
  defineEventHandler,
  getHeaders,
  getMethod,
  getRequestURL,
  readRawBody,
} from "h3";
import { captureException } from "server/sentry";
import { honoApp } from "../utils/hono";

/**
 * Node exposes a repeated request header as an array. Web `Request` only
 * accepts strings, so repeated values are folded the way HTTP defines it.
 */
function toRequestHeaders(
  raw: Record<string, string | string[] | undefined>
): Record<string, string> {
  const headers: Record<string, string> = {};

  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) {
      continue;
    }
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }

  return headers;
}

export default defineEventHandler(async (event) => {
  // Normalized pathname: `/api/../health` must not reach the Hono app.
  const url = getRequestURL(event);
  if (!url.pathname.startsWith("/api")) {
    return;
  }

  const method = getMethod(event);
  const headers = toRequestHeaders(getHeaders(event));

  let body: Uint8Array<ArrayBuffer> | undefined;
  if (method !== "GET" && method !== "HEAD") {
    // `false` keeps the raw bytes — a utf8 string would corrupt binary
    // bodies. The copy is required because `Request` only accepts an
    // ArrayBuffer-backed view, not Node's Buffer.
    const raw = await readRawBody(event, false);
    if (raw) {
      body = new Uint8Array(raw.byteLength);
      body.set(raw);
    }
  }

  try {
    return await honoApp.fetch(
      new Request(url.toString(), { method, headers, body })
    );
  } catch (error) {
    // Never surface internals to the client — log and answer generically.
    console.error("[api-gateway] request failed", error);
    captureException(error, { tags: { component: "api-gateway" } });
    return new Response(JSON.stringify({ error: "Internal Server Error" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
});
