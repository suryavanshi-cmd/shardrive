import type { Engine } from "./engine";
import { latest } from "./tree";
import type { Node, Version, Workspace } from "./types";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_TEXT = 400_000;
const CACHE_CHARS = 20_000_000;
const TEXT_NAME =
  /\.(txt|md|mdx|csv|tsv|json|ya?ml|toml|ini|log|xml|html?|css|scss|js|jsx|ts|tsx|py|java|kt|go|rs|rb|php|c|h|cpp|hpp|cs|swift|sql|sh|env|conf|tf|proto|graphql)$/i;

const cache = new Map<string, string>();
let cached = 0;

export type TextKind = "text" | "pdf" | "docx" | null;

export function textKind(node: Pick<Node, "name">, version: Pick<Version, "mime" | "size">): TextKind {
  if (version.size > MAX_BYTES) return null;
  if (version.mime === "application/pdf" || /\.pdf$/i.test(node.name)) return "pdf";
  if (/\.docx$/i.test(node.name)) return "docx";
  return version.mime.startsWith("text/") || TEXT_NAME.test(node.name) ? "text" : null;
}

async function parse(kind: TextKind, body: Uint8Array) {
  if (kind === "pdf") {
    const { extractText } = await import("unpdf");
    return (await extractText(body, { mergePages: true })).text;
  }
  if (kind === "docx") {
    const mammoth = await import("mammoth");
    return (await mammoth.extractRawText({ buffer: Buffer.from(body) })).value;
  }
  return new TextDecoder().decode(body);
}

export async function extractText(engine: Engine, ws: Workspace, node: Node) {
  const version = latest(node);
  const kind = textKind(node, version);
  if (!kind) return "";
  const key = `${ws.key}/${version.id}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let text = "";
  try {
    text = (await parse(kind, await engine.readAll(ws, version))).slice(0, MAX_TEXT);
  } catch (error) {
    console.warn(
      JSON.stringify({ level: "warn", message: `Could not read text from a ${kind} file`, cause: String(error) }),
    );
    return "";
  }
  cache.set(key, text);
  cached += text.length;
  for (const [old, value] of cache) {
    if (cached <= CACHE_CHARS) break;
    cache.delete(old);
    cached -= value.length;
  }
  return text;
}
