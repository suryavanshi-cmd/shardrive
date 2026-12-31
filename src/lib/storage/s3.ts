import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { type ObjectInfo, type ObjectStore, PreconditionFailed, type PutOptions } from "./types";

const status = (error: unknown) => (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

export class S3Store implements ObjectStore {
  readonly name = "s3";
  private client: S3Client;

  constructor(
    private bucket: string,
    region: string,
    endpoint?: string,
  ) {
    this.client = new S3Client({ region, endpoint, forcePathStyle: Boolean(endpoint) });
  }

  async get(key: string) {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return { body: await result.Body!.transformToByteArray(), etag: result.ETag! };
    } catch (error) {
      if (status(error) === 404) return null;
      throw error;
    }
  }

  async put(key: string, body: Uint8Array, options: PutOptions = {}) {
    try {
      const result = await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          IfMatch: options.ifMatch,
          IfNoneMatch: options.ifAbsent ? "*" : undefined,
        }),
      );
      return result.ETag!;
    } catch (error) {
      // S3 answers 409 when two conditional writes race, and 404 when the key vanished.
      if ([404, 409, 412].includes(status(error) ?? 0) && (options.ifMatch || options.ifAbsent)) {
        throw new PreconditionFailed(key);
      }
      throw error;
    }
  }

  async del(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const Objects = keys.slice(i, i + 1000).map((Key) => ({ Key }));
      const result = await this.client.send(
        new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects, Quiet: true } }),
      );
      if (result.Errors?.length) throw new Error(`Failed to delete ${result.Errors.length} objects`);
    }
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const item of page.Contents ?? []) {
        out.push({ key: item.Key!, size: item.Size ?? 0, at: item.LastModified?.getTime() ?? 0 });
      }
      token = page.NextContinuationToken;
    } while (token);
    return out;
  }
}
