import { createHash, randomUUID } from "node:crypto";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { liveChunks, MetadataLog } from "./metadata";
import { type Signer, signer } from "./sign";
import { objectStore } from "./storage";
import type { ObjectStore } from "./storage/types";
import * as tree from "./tree";
import {
  CHUNK_SIZE,
  type ChunkRef,
  INLINE_LIMIT,
  type Meta,
  type Node,
  type Share,
  type UploadFile,
  type Version,
  type Workspace,
  type WorkspaceView,
} from "./types";

const HOUR = 3_600_000;
const TICKET_TTL = HOUR;
const RECEIPT_TTL = 24 * HOUR;
const GRACE = 24 * HOUR;
const SWEEP_TIMEOUT = 10 * 60_000;
const SKEW = 5_000;
const INLINE_BUDGET = 1024 * 1024;

interface Ticket {
  ws: string;
  h: string;
  s: number;
  exp: number;
}

interface Receipt {
  ws: string;
  h: string;
  s: number;
  at: number;
}

export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

export class Engine {
  readonly log: MetadataLog;

  constructor(
    readonly store: ObjectStore,
    readonly signer: Signer,
  ) {
    this.log = new MetadataLog(store);
  }

  private chunkKey = (ws: Workspace, hash: string) => `${ws.key}/chunks/${hash.slice(0, 2)}/${hash}`;

  private checkShape(files: UploadFile[]) {
    if (!files.length || files.length > 200) throw badRequest("Send between 1 and 200 files at a time");
    for (const file of files) {
      if (!file.path.length) throw badRequest("Every file needs a name");
      if (file.inline !== undefined) {
        const size = Buffer.from(file.inline, "base64").length;
        if (size !== file.size || size > INLINE_LIMIT || file.chunks.length) throw badRequest("Invalid inline file");
        continue;
      }
      const expected = Math.ceil(file.size / CHUNK_SIZE);
      const sizes = file.chunks.every(
        (chunk, i) => chunk.s === (i < expected - 1 ? CHUNK_SIZE : file.size - CHUNK_SIZE * (expected - 1)),
      );
      if (file.chunks.length !== expected || !sizes) throw badRequest("Chunk layout does not match the file size");
    }
  }

  private checkQuota(ws: Workspace, meta: Meta, extra: number, nodes: number) {
    if (tree.usage(meta).stored + extra > ws.quota) {
      throw new AppError(413, "quota", "Not enough storage left in this workspace");
    }
    if (Object.keys(meta.nodes).length + nodes > ws.maxNodes) {
      throw new AppError(413, "quota", "This workspace has reached its file limit");
    }
  }

  // Returns signed tickets for only the chunks this workspace does not hold yet.
  async plan(ws: Workspace, files: UploadFile[]) {
    this.checkShape(files);
    const meta = await this.log.read(ws);
    const live = liveChunks(meta);
    const missing = new Map<string, number>();
    let extra = 0;
    for (const file of files) {
      if (file.inline !== undefined) extra += file.size;
      for (const chunk of file.chunks) {
        if (live.has(chunk.h) || meta.dead[chunk.h] || missing.has(chunk.h)) continue;
        missing.set(chunk.h, chunk.s);
        extra += chunk.s;
      }
    }
    this.checkQuota(ws, meta, extra, files.length);
    const exp = Date.now() + TICKET_TTL;
    return Object.fromEntries(
      [...missing].map(([h, s]) => [h, this.signer.sign("ticket", { ws: ws.key, h, s, exp } satisfies Ticket)]),
    );
  }

  async putChunk(ws: Workspace, token: string | null, body: Uint8Array) {
    const ticket = this.signer.verify<Ticket>("ticket", token);
    if (!ticket || ticket.ws !== ws.key || ticket.exp < Date.now()) {
      throw new AppError(403, "ticket", "This upload has expired. Start it again.");
    }
    if (body.length !== ticket.s || sha256(body) !== ticket.h) {
      throw new AppError(422, "checksum", "The chunk was damaged on the way. It will be sent again.");
    }
    await this.store.put(this.chunkKey(ws, ticket.h), body, { ttlDays: ws.ttlDays });
    return this.signer.sign("receipt", { ws: ws.key, h: ticket.h, s: ticket.s, at: Date.now() } satisfies Receipt);
  }

  // Files become visible only here, in one atomic metadata write.
  async commit(ws: Workspace, parent: string | null, files: UploadFile[], receipts: string[]) {
    this.checkShape(files);
    const proven = new Map<string, Receipt>();
    for (const token of receipts) {
      const receipt = this.signer.verify<Receipt>("receipt", token);
      if (receipt?.ws === ws.key && receipt.at > Date.now() - RECEIPT_TTL) proven.set(receipt.h, receipt);
    }
    return this.log.commit(ws, (meta) => {
      const live = liveChunks(meta);
      const missing = new Set<string>();
      const sizes = new Map<string, number>();
      let extra = 0;
      for (const file of files) {
        if (file.inline !== undefined) extra += file.size;
        for (const chunk of file.chunks) {
          if (sizes.has(chunk.h)) continue;
          const known = live.get(chunk.h);
          const receipt = proven.get(chunk.h);
          const swept = meta.swept[chunk.h];
          const fresh = receipt && receipt.s === chunk.s && (!swept || receipt.at > swept + SKEW);
          if (meta.sweeping[chunk.h] || !(known === chunk.s || meta.dead[chunk.h] || fresh)) missing.add(chunk.h);
          sizes.set(chunk.h, chunk.s);
          if (known === undefined) extra += chunk.s;
        }
      }
      if (missing.size) throw conflict("missing_chunks", "Some chunks must be sent again", { missing: [...missing] });
      this.checkQuota(ws, meta, extra, files.length);
      const inline = Object.values(meta.nodes)
        .flatMap((node) => node.versions)
        .reduce((sum, version) => sum + (version.inline?.length ?? 0), 0);
      if (inline > INLINE_BUDGET) throw new AppError(413, "quota", "Too many small file versions in this workspace");
      const written = files.map((file) => {
        const name = file.path.at(-1)!;
        const folder = file.target ? null : tree.ensurePath(meta, parent, file.path.slice(0, -1));
        const version: Version = {
          id: randomUUID(),
          at: Date.now(),
          size: file.size,
          mime: file.mime,
          chunks: file.chunks,
          ...(file.inline === undefined ? {} : { inline: file.inline }),
        };
        return tree.writeFile(meta, folder, name, version, file.target, file.base);
      });
      this.checkQuota(ws, meta, 0, 0);
      return written.map((node) => ({ id: node.id, name: node.name, version: tree.latest(node).id }));
    });
  }

  private async chunk(ws: Workspace, ref: ChunkRef) {
    const object = await this.store.get(this.chunkKey(ws, ref.h));
    if (!object || sha256(object.body) !== ref.h) {
      throw new AppError(502, "corrupt_chunk", "Part of this file failed its integrity check");
    }
    return object.body;
  }

  // Streams a byte range, verifying every chunk and reading one chunk ahead.
  async *read(ws: Workspace, version: Version, start = 0, end = version.size - 1): AsyncGenerator<Uint8Array> {
    if (version.size === 0) return;
    if (version.inline !== undefined) {
      yield new Uint8Array(Buffer.from(version.inline, "base64")).subarray(start, end + 1);
      return;
    }
    const first = Math.floor(start / CHUNK_SIZE);
    const last = Math.floor(end / CHUNK_SIZE);
    const load = (i: number) => {
      const pending = this.chunk(ws, version.chunks[i]!);
      pending.catch(() => {});
      return pending;
    };
    let next = load(first);
    for (let i = first; i <= last; i++) {
      const current = next;
      if (i < last) next = load(i + 1);
      const body = await current;
      const offset = i * CHUNK_SIZE;
      yield body.subarray(Math.max(0, start - offset), Math.min(body.length, end - offset + 1));
    }
  }

  async readAll(ws: Workspace, version: Version, limit = Infinity) {
    const parts: Uint8Array[] = [];
    if (version.size === 0) return new Uint8Array();
    const end = Math.min(version.size, limit) - 1;
    for await (const part of this.read(ws, version, 0, end)) parts.push(part);
    return new Uint8Array(Buffer.concat(parts));
  }

  async file(ws: Workspace, id: string, versionId?: string | null) {
    const meta = await this.log.read(ws);
    const node = tree.getNode(meta, id, "file");
    const version = versionId ? node.versions.find((v) => v.id === versionId) : tree.latest(node);
    if (!version) throw notFound("Version");
    return { node, version };
  }

  async view(ws: Workspace): Promise<WorkspaceView> {
    const meta = await this.log.read(ws);
    const publicNode = (node: Node) => ({
      ...node,
      versions: node.versions.map(({ inline, ...rest }) => ({ ...rest, inline: inline !== undefined })),
    });
    return {
      rev: meta.rev,
      kind: ws.kind,
      nodes: Object.values(meta.nodes).map(publicNode),
      shares: Object.values(meta.shares)
        .filter((share) => share.expires > Date.now())
        .map((share) => ({ ...share, token: this.shareToken(ws, share) })),
      usage: { ...tree.usage(meta), quota: ws.quota },
    };
  }

  private shareToken = (ws: Workspace, share: Share) => this.signer.sign("share", { ws: ws.key, id: share.id });

  async share(ws: Workspace, node: string, days: number) {
    return this.log.commit(ws, (meta) => {
      if (tree.isTrashed(meta, tree.getNode(meta, node, "file"))) throw notFound("File");
      const now = Date.now();
      for (const share of Object.values(meta.shares)) if (share.expires < now) delete meta.shares[share.id];
      if (Object.keys(meta.shares).length >= 200) throw badRequest("Too many active links");
      const share: Share = { id: randomUUID(), node, created: now, expires: now + days * 24 * HOUR };
      meta.shares[share.id] = share;
      return { ...share, token: this.shareToken(ws, share) };
    });
  }

  async openShare(token: string) {
    const claim = this.signer.verify<{ ws: string; id: string }>("share", token);
    if (!claim) throw notFound("Link");
    const ws: Workspace = { key: claim.ws, kind: "guest", quota: 0, maxNodes: 0 };
    const meta = await this.log.read(ws);
    const share = Object.hasOwn(meta.shares, claim.id) ? meta.shares[claim.id] : undefined;
    const node = share && meta.nodes[share.node];
    if (!share || share.expires < Date.now() || !node || tree.isTrashed(meta, node)) throw notFound("Link");
    return { ws, node, version: tree.latest(node), expires: share.expires };
  }

  // Three-phase sweep: claim in metadata, delete objects, then leave a tombstone.
  async sweep(ws: Workspace, { orphans = false, grace = GRACE } = {}) {
    const now = Date.now();
    const prefix = `${ws.key}/chunks/`;
    const stale = orphans
      ? (await this.store.list(prefix)).filter((o) => o.at < now - RECEIPT_TTL - grace).map((o) => o.key.split("/").at(-1)!)
      : [];
    if (!orphans) {
      const { dead, sweeping } = await this.log.read(ws);
      if (!Object.keys(dead).length && !Object.keys(sweeping).length) return { deleted: 0 };
    }
    const claimed = await this.log.commit(ws, (meta) => {
      const live = liveChunks(meta);
      const take = new Set<string>();
      for (const [hash, at] of Object.entries(meta.dead)) if (at <= now - grace) take.add(hash);
      for (const hash of stale) if (!live.has(hash) && !meta.dead[hash] && !meta.sweeping[hash]) take.add(hash);
      for (const [hash, at] of Object.entries(meta.sweeping)) if (at < now - SWEEP_TIMEOUT) take.add(hash);
      for (const [hash, at] of Object.entries(meta.swept)) if (at < now - RECEIPT_TTL - SKEW) delete meta.swept[hash];
      for (const hash of take) {
        delete meta.dead[hash];
        meta.sweeping[hash] = now;
      }
      return [...take];
    });
    if (!claimed.length) return { deleted: 0 };
    await this.store.del(claimed.map((hash) => this.chunkKey(ws, hash)));
    await this.log.commit(ws, (meta) => {
      for (const hash of claimed) {
        if (meta.sweeping[hash] !== now) continue;
        delete meta.sweeping[hash];
        meta.swept[hash] = Date.now();
      }
    });
    return { deleted: claimed.length };
  }
}

const cache = globalThis as unknown as { __engine?: Promise<Engine> };

export function engine() {
  cache.__engine ??= Promise.all([objectStore(), signer()])
    .then(([store, sign]) => new Engine(store, sign))
    .catch((error) => {
      cache.__engine = undefined;
      throw error;
    });
  return cache.__engine;
}
