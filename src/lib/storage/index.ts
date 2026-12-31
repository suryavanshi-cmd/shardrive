import type { ObjectStore } from "./types";

async function create(): Promise<ObjectStore> {
  const env = process.env;
  const driver =
    env.STORAGE_DRIVER ?? (env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID ? "vercel-blob" : "filesystem");
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is required when STORAGE_DRIVER=${driver}`);
    return value;
  };
  switch (driver) {
    case "vercel-blob":
      return new (await import("./vercel-blob")).VercelBlobStore();
    case "s3":
      return new (await import("./s3")).S3Store(need("S3_BUCKET"), env.AWS_REGION ?? "ap-south-1", env.S3_ENDPOINT);
    case "gcs":
      return new (await import("./gcs")).GcsStore(need("GCS_BUCKET"), env.GCS_ENDPOINT);
    case "filesystem":
      if (env.VERCEL || env.K_SERVICE) throw new Error("No object store is configured for this deployment");
      return new (await import("./fs")).FileStore(env.DATA_DIR ?? ".data");
    default:
      throw new Error(`Unknown STORAGE_DRIVER: ${driver}`);
  }
}

const cache = globalThis as unknown as { __store?: Promise<ObjectStore> };

export function objectStore() {
  cache.__store ??= create().catch((error) => {
    cache.__store = undefined;
    throw error;
  });
  return cache.__store;
}
