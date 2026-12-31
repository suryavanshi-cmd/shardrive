import type { Engine } from "./engine";
import { AppError } from "./errors";
import type { Node, Version, Workspace } from "./types";

const INLINE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/;
const TEXT = /^text\/|json|xml|yaml|javascript|typescript/;

function parseRange(header: string | null, size: number) {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) throw new AppError(416, "range", "That byte range does not exist");
  return { start, end };
}

export function toStream(source: AsyncGenerator<Uint8Array>) {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await source.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}

export const disposition = (kind: "inline" | "attachment", name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

// Uploaded content never runs as a page: unknown types download, text is served as plain text.
export function serveFile(
  engine: Engine,
  ws: Workspace,
  node: Node,
  version: Version,
  request: Request,
  download: boolean,
) {
  const etag = `"${version.id}"`;
  if (request.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers: { ETag: etag } });
  const safe = INLINE.test(version.mime);
  const type = safe ? version.mime : TEXT.test(version.mime) ? "text/plain; charset=utf-8" : "application/octet-stream";
  const inline = !download && type !== "application/octet-stream";
  const range = parseRange(request.headers.get("range"), version.size);
  const start = range?.start ?? 0;
  const end = range?.end ?? version.size - 1;
  const headers = new Headers({
    "Content-Type": type,
    "Content-Length": String(end - start + 1),
    "Content-Disposition": disposition(inline ? "inline" : "attachment", node.name),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      version.mime === "application/pdf"
        ? "frame-ancestors 'self'"
        : "sandbox; default-src 'none'; frame-ancestors 'self'",
    ETag: etag,
  });
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${version.size}`);
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(toStream(engine.read(ws, version, start, end)), { status: range ? 206 : 200, headers });
}
