import { randomBytes } from "node:crypto";
import { Engine, sha256 } from "@/lib/engine";
import { Signer } from "@/lib/sign";
import type { ObjectStore } from "@/lib/storage/types";
import { CHUNK_SIZE, INLINE_LIMIT, type UploadFile, type Workspace } from "@/lib/types";

const secret = randomBytes(32);

export const makeEngine = (store: ObjectStore) => new Engine(store, new Signer(secret));

export const workspace = (over: Partial<Workspace> = {}): Workspace => ({
  key: `guest/${crypto.randomUUID()}`,
  kind: "guest",
  quota: 200 * 1024 * 1024,
  maxNodes: 5000,
  maxRefs: 40_000,
  ...over,
});

export function describeFile(path: string, body: Uint8Array, extra: Partial<UploadFile> = {}) {
  const file: UploadFile = { path: path.split("/"), size: body.length, mime: "text/plain", chunks: [], ...extra };
  if (body.length <= INLINE_LIMIT) return { ...file, inline: Buffer.from(body).toString("base64") };
  for (let i = 0; i < body.length; i += CHUNK_SIZE) {
    const part = body.subarray(i, i + CHUNK_SIZE);
    file.chunks.push({ h: sha256(part), s: part.length });
  }
  return file;
}

export async function send(engine: Engine, ws: Workspace, file: UploadFile, body: Uint8Array) {
  const { tickets } = await engine.plan(ws, [file]);
  const receipts: string[] = [];
  for (const [i, chunk] of file.chunks.entries()) {
    const ticket = tickets[chunk.h];
    if (!ticket) continue;
    receipts.push(await engine.putChunk(ws, ticket, body.subarray(i * CHUNK_SIZE, i * CHUNK_SIZE + chunk.s)));
  }
  return { receipts, uploaded: receipts.length };
}

export async function upload(engine: Engine, ws: Workspace, path: string, body: Uint8Array, extra = {}) {
  const file = describeFile(path, body, extra);
  const { receipts, uploaded } = await send(engine, ws, file, body);
  const [result] = await engine.commit(ws, null, [file], receipts);
  return { ...result!, uploaded };
}

export const bytes = (size: number) => new Uint8Array(randomBytes(size));
export const text = (value: string) => new TextEncoder().encode(value);
