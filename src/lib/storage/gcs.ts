import { type Bucket, Storage } from "@google-cloud/storage";
import { type ObjectInfo, type ObjectStore, PreconditionFailed, type PutOptions } from "./types";

const code = (error: unknown) => Number((error as { code?: number | string }).code);

// GCS compares object generations, so the generation number is used as the etag.
export class GcsStore implements ObjectStore {
  readonly name = "gcs";
  private bucket: Bucket;

  constructor(bucket: string, apiEndpoint?: string) {
    this.bucket = new Storage(apiEndpoint ? { apiEndpoint } : {}).bucket(bucket);
  }

  async get(key: string) {
    // Pinning the generation keeps the body and etag consistent during concurrent writes.
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const [meta] = await this.bucket.file(key).getMetadata();
        const generation = String(meta.generation);
        const [body] = await this.bucket.file(key, { generation }).download();
        return { body: new Uint8Array(body), etag: generation };
      } catch (error) {
        if (code(error) !== 404) throw error;
        const [exists] = await this.bucket.file(key).exists();
        if (!exists) return null;
      }
    }
    throw new Error(`Object ${key} is changing too quickly`);
  }

  async put(key: string, body: Uint8Array, options: PutOptions = {}) {
    const file = this.bucket.file(key);
    const expected = options.ifAbsent ? 0 : options.ifMatch;
    try {
      await file.save(Buffer.from(body), {
        resumable: false,
        preconditionOpts: expected === undefined ? undefined : { ifGenerationMatch: expected },
      });
      return String(file.metadata.generation);
    } catch (error) {
      if (code(error) === 412) throw new PreconditionFailed(key);
      throw error;
    }
  }

  async del(keys: string[]) {
    for (let i = 0; i < keys.length; i += 20) {
      await Promise.all(keys.slice(i, i + 20).map((key) => this.bucket.file(key).delete({ ignoreNotFound: true })));
    }
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const [files] = await this.bucket.getFiles({ prefix });
    return files.map((file) => ({
      key: file.name,
      size: Number(file.metadata.size ?? 0),
      at: Date.parse(String(file.metadata.updated ?? 0)),
    }));
  }
}
