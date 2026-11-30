import { isIP } from "node:net";

export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

/** Vercel supplies this trusted header. Missing/invalid clients share a bucket. */
export function requestIp(request: Request): string {
  const raw = (
    request.headers.get("x-vercel-forwarded-for") ??
    request.headers.get("x-forwarded-for") ??
    request.headers.get("x-real-ip") ??
    ""
  )
    .split(",")[0]
    .trim();
  const version = isIP(raw);
  if (!version) return "unknown";
  if (version === 4) return raw;
  // Canonicalize equivalent IPv6 spellings to the same key.
  return new URL(`http://[${raw}]/`).hostname.slice(1, -1);
}

export async function readLimitedJson(
  request: Request,
  maxBytes = 4096,
): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > maxBytes)
    throw new RequestError("Request is too large.", 413, "body_too_large");
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError("Invalid JSON.", 400, "invalid_json");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new RequestError("Request is too large.", 413, "body_too_large");
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError("Invalid JSON.", 400, "invalid_json");
  }
}
