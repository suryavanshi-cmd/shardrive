import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FileStore } from "@/lib/storage/fs";
import { MemoryStore } from "@/lib/storage/memory";
import { S3Store } from "@/lib/storage/s3";
import { type ObjectStore, PreconditionFailed } from "@/lib/storage/types";
import { bytes, makeEngine, text, upload, workspace } from "./helpers";

const drivers: [string, () => Promise<ObjectStore>][] = [
  ["memory", async () => new MemoryStore()],
  ["filesystem", async () => new FileStore(await mkdtemp(path.join(os.tmpdir(), "shardrive-")))],
];
// Set S3_TEST_ENDPOINT and S3_TEST_BUCKET to run the same contract against an S3 server.
if (process.env.S3_TEST_ENDPOINT) {
  drivers.push(["s3", async () => new S3Store(process.env.S3_TEST_BUCKET!, "us-east-1", process.env.S3_TEST_ENDPOINT)]);
}

describe.each(drivers)("%s driver", (_name, create) => {
  it("honours conditional writes", async () => {
    const store = await create();
    const key = `test/${crypto.randomUUID()}/object`;
    expect(await store.get(key)).toBeNull();
    const first = await store.put(key, text("one"), { ifAbsent: true });
    await expect(store.put(key, text("two"), { ifAbsent: true })).rejects.toBeInstanceOf(PreconditionFailed);
    const second = await store.put(key, text("two"), { ifMatch: first });
    await expect(store.put(key, text("three"), { ifMatch: first })).rejects.toBeInstanceOf(PreconditionFailed);
    const object = await store.get(key);
    expect(object!.etag).toBe(second);
    expect(Buffer.from(object!.body).toString()).toBe("two");
  });

  it("lists by prefix and deletes in bulk", async () => {
    const store = await create();
    const prefix = `test/${crypto.randomUUID()}/`;
    await store.put(`${prefix}a`, text("a"));
    await store.put(`${prefix}b/c`, text("bc"));
    const found = await store.list(prefix);
    expect(found.map((o) => o.key).sort()).toEqual([`${prefix}a`, `${prefix}b/c`]);
    await store.del(found.map((o) => o.key));
    expect(await store.list(prefix)).toEqual([]);
  });

  it("runs the engine with two competing instances", async () => {
    const store = await create();
    const [a, b, ws] = [makeEngine(store), makeEngine(store), workspace()];
    await Promise.all(Array.from({ length: 12 }, (_, i) => upload(i % 2 ? a : b, ws, `f${i}.bin`, bytes(3000))));
    expect((await a.view(ws)).nodes).toHaveLength(12);
  });
});
