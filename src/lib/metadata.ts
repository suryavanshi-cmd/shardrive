import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { AppError } from "./errors";
import { type ObjectStore, PreconditionFailed } from "./storage/types";
import type { Meta, Workspace } from "./types";

const zip = promisify(gzip);
const unzip = promisify(gunzip);
const MAX_ATTEMPTS = 14;

export const emptyMeta = (): Meta => ({
  rev: 0,
  nodes: {},
  shares: {},
  pending: {},
  dead: {},
  sweeping: {},
  swept: {},
});

type Mutation = {
  apply: (meta: Meta) => unknown;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};

export function liveChunks(meta: Meta) {
  const live = new Map<string, number>();
  for (const node of Object.values(meta.nodes)) {
    for (const version of node.versions) for (const chunk of version.chunks) live.set(chunk.h, chunk.s);
  }
  return live;
}

// Liveness is derived from the tree on every commit, so reference counts cannot drift.
function reconcile(before: Map<string, number>, meta: Meta) {
  const after = liveChunks(meta);
  const now = Date.now();
  for (const [hash, s] of before) if (!after.has(hash)) meta.dead[hash] ??= { s, at: now };
  for (const hash of after.keys()) {
    delete meta.dead[hash];
    delete meta.pending[hash];
  }
}

export class MetadataLog {
  private queues = new Map<string, Mutation[]>();

  constructor(private store: ObjectStore) {}

  private key = (ws: Workspace) => `${ws.key}/meta.json.gz`;

  async load(ws: Workspace): Promise<{ meta: Meta; etag: string | null }> {
    const object = await this.store.get(this.key(ws));
    if (!object) return { meta: emptyMeta(), etag: null };
    return {
      meta: { ...emptyMeta(), ...(JSON.parse((await unzip(object.body)).toString()) as Meta) },
      etag: object.etag,
    };
  }

  async read(ws: Workspace) {
    return (await this.load(ws)).meta;
  }

  commit<T>(ws: Workspace, apply: (meta: Meta) => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const mutation = { apply, resolve, reject } as Mutation;
      const queue = this.queues.get(ws.key);
      if (queue) {
        queue.push(mutation);
        return;
      }
      this.queues.set(ws.key, [mutation]);
      void this.drain(ws);
    });
  }

  private async drain(ws: Workspace) {
    const queue = this.queues.get(ws.key)!;
    while (queue.length) {
      const batch = queue.splice(0);
      try {
        await this.flush(ws, batch);
      } catch (error) {
        for (const item of batch) item.reject(error);
      }
    }
    this.queues.delete(ws.key);
  }

  // Group commit: mutations that arrive together share one conditional write.
  private async flush(ws: Workspace, batch: Mutation[]) {
    let seen: string | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const { meta: base, etag } = await this.load(ws);
      seen = etag;
      const before = liveChunks(base);
      let meta = base;
      const settled: (() => void)[] = [];
      let changed = false;
      for (const item of batch) {
        const draft = structuredClone(meta);
        try {
          const value = item.apply(draft);
          meta = draft;
          changed = true;
          settled.push(() => item.resolve(value));
        } catch (error) {
          settled.push(() => item.reject(error));
        }
      }
      if (!changed) return settled.forEach((done) => done());
      reconcile(before, meta);
      meta.rev = base.rev + 1;
      const body = new Uint8Array(await zip(JSON.stringify(meta)));
      try {
        await this.store.put(this.key(ws), body, {
          ...(etag ? { ifMatch: etag } : { ifAbsent: true }),
          ttlDays: ws.ttlDays,
        });
        return settled.forEach((done) => done());
      } catch (error) {
        if (!(error instanceof PreconditionFailed)) throw error;
        await new Promise((r) => setTimeout(r, Math.random() * Math.min(1000, 15 * 2 ** attempt)));
      }
    }
    console.error(
      JSON.stringify({ level: "error", message: "Index write kept losing", store: this.store.name, etag: seen }),
    );
    throw new AppError(503, "contention", "This workspace is very busy. Please try again.");
  }
}
