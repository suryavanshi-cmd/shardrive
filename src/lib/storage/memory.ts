import { createHash } from "node:crypto";
import { type ObjectInfo, type ObjectStore, PreconditionFailed, type PutOptions } from "./types";

export class MemoryStore implements ObjectStore {
  readonly name = "memory";
  readonly objects = new Map<string, { body: Uint8Array; etag: string; at: number }>();
  puts = 0;

  constructor(private latency = 0) {}

  private async wait() {
    if (this.latency) await new Promise((r) => setTimeout(r, Math.random() * this.latency));
  }

  async get(key: string) {
    await this.wait();
    const hit = this.objects.get(key);
    return hit ? { body: hit.body, etag: hit.etag } : null;
  }

  async put(key: string, body: Uint8Array, options: PutOptions = {}) {
    await this.wait();
    const current = this.objects.get(key);
    if (options.ifAbsent && current) throw new PreconditionFailed(key);
    if (options.ifMatch && current?.etag !== options.ifMatch) throw new PreconditionFailed(key);
    const etag = createHash("sha256").update(body).digest("hex");
    this.objects.set(key, { body: Uint8Array.from(body), etag, at: Date.now() });
    this.puts++;
    return etag;
  }

  async del(keys: string[]) {
    await this.wait();
    for (const key of keys) this.objects.delete(key);
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    return [...this.objects]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => ({ key, size: value.body.length, at: value.at }));
  }
}
