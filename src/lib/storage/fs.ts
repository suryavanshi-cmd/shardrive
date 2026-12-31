import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { type ObjectInfo, type ObjectStore, PreconditionFailed, type PutOptions } from "./types";

const etagOf = (body: Uint8Array) => createHash("sha256").update(body).digest("hex");

// Single-process only: the conditional write is guarded by an in-memory lock.
export class FileStore implements ObjectStore {
  readonly name = "filesystem";
  private locks = new Map<string, Promise<unknown>>();

  constructor(private root: string) {}

  private file(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid key");
    return full;
  }

  async get(key: string) {
    try {
      const body = new Uint8Array(await readFile(this.file(key)));
      return { body, etag: etagOf(body) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async put(key: string, body: Uint8Array, options: PutOptions = {}) {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const run = previous
      .catch(() => {})
      .then(async () => {
        if (options.ifAbsent || options.ifMatch) {
          const current = await this.get(key);
          if (options.ifAbsent && current) throw new PreconditionFailed(key);
          if (options.ifMatch && current?.etag !== options.ifMatch) throw new PreconditionFailed(key);
        }
        const target = this.file(key);
        await mkdir(path.dirname(target), { recursive: true });
        const temp = `${target}.${randomUUID()}.tmp`;
        await writeFile(temp, body);
        await rename(temp, target);
        return etagOf(body);
      });
    this.locks.set(key, run);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === run) this.locks.delete(key);
    }
  }

  async del(keys: string[]) {
    await Promise.all(keys.map((key) => rm(this.file(key), { force: true })));
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const base = this.file(prefix);
    const entries = await readdir(base, { recursive: true, withFileTypes: true }).catch(() => []);
    const files = entries.filter((entry) => entry.isFile() && !entry.name.endsWith(".tmp"));
    return Promise.all(
      files.map(async (entry) => {
        const full = path.join(entry.parentPath, entry.name);
        const info = await stat(full);
        return { key: path.relative(this.root, full).split(path.sep).join("/"), size: info.size, at: info.mtimeMs };
      }),
    );
  }
}
