import { BlobPreconditionFailedError, del, get, list, put } from "@vercel/blob";
import { type ObjectInfo, type ObjectStore, PreconditionFailed, type PutOptions } from "./types";

export class VercelBlobStore implements ObjectStore {
  readonly name = "vercel-blob";

  async get(key: string) {
    // Compressed responses carry a weak etag, which conditional writes refuse.
    const headers = { "accept-encoding": "identity" };
    const result = await get(key, { access: "private", useCache: false, headers });
    if (!result?.stream) return null;
    const body = new Uint8Array(await new Response(result.stream).arrayBuffer());
    return { body, etag: result.blob.etag.replace(/^W\//, "") };
  }

  async put(key: string, body: Uint8Array, options: PutOptions = {}) {
    try {
      const result = await put(key, Buffer.from(body), {
        access: "private",
        contentType: "application/octet-stream",
        allowOverwrite: !options.ifAbsent,
        ifMatch: options.ifMatch,
        ttlDays: options.ttlDays,
      });
      return result.etag;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) throw new PreconditionFailed(key);
      if (options.ifAbsent && /already exists/i.test(String(error))) throw new PreconditionFailed(key);
      throw error;
    }
  }

  async del(keys: string[]) {
    for (let i = 0; i < keys.length; i += 500) await del(keys.slice(i, i + 500));
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      out.push(...page.blobs.map((b) => ({ key: b.pathname, size: b.size, at: b.uploadedAt.getTime() })));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  }
}
