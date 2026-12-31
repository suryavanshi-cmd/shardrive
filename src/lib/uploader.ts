import { api, ApiError } from "./client";
import { CHUNK_SIZE, INLINE_LIMIT, type UploadFile } from "./types";

export type ChunkState = "waiting" | "hashed" | "reused" | "sent";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  status: "queued" | "hashing" | "sending" | "done" | "failed";
  chunks: ChunkState[];
  error?: string;
}

export interface Source {
  file: File;
  path: string[];
}

const PARALLEL = 6;
const BATCH_FILES = 40;
const BATCH_BYTES = 32 * 1024 * 1024;
const RECEIPT_AGE = 20 * 3_600_000;
const PREFIX = "shardrive:receipt:";

const saved = {
  get(hash: string) {
    try {
      const { receipt, at } = JSON.parse(localStorage.getItem(PREFIX + hash) ?? "null") ?? {};
      return at > Date.now() - RECEIPT_AGE ? (receipt as string) : undefined;
    } catch {
      return undefined;
    }
  },
  set(hash: string, receipt: string) {
    try {
      localStorage.setItem(PREFIX + hash, JSON.stringify({ receipt, at: Date.now() }));
    } catch {
      // Resume is optional, so a full or blocked store is ignored.
    }
  },
  drop(hash: string) {
    try {
      localStorage.removeItem(PREFIX + hash);
    } catch {}
  },
};

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function toBase64(file: Blob) {
  const data = new Uint8Array(await file.arrayBuffer());
  return btoa(String.fromCharCode(...data));
}

async function describe(
  source: Source,
  onChunk: (i: number) => void,
  signal: AbortSignal,
  allowInline = true,
): Promise<UploadFile> {
  const { file, path } = source;
  const mime =
    file.type ||
    (/\.(md|txt|csv|log|ya?ml|ts|tsx|py|java|go|sql)$/i.test(file.name) ? "text/plain" : "application/octet-stream");
  const base = { path, size: file.size, mime, chunks: [] as UploadFile["chunks"] };
  if (file.size === 0 || (allowInline && file.size <= INLINE_LIMIT)) return { ...base, inline: await toBase64(file) };
  for (let i = 0; i * CHUNK_SIZE < file.size; i++) {
    signal.throwIfAborted();
    const part = await file.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE).arrayBuffer();
    base.chunks.push({ h: hex(await crypto.subtle.digest("SHA-256", part)), s: part.byteLength });
    onChunk(i);
  }
  return base;
}

async function pool<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
}

export function toBatches(sources: Source[]) {
  const batches: Source[][] = [];
  let bytes = 0;
  for (const source of sources) {
    const current = batches.at(-1);
    if (!current || current.length >= BATCH_FILES || bytes + source.file.size > BATCH_BYTES) {
      batches.push([source]);
      bytes = 0;
    } else current.push(source);
    bytes += source.file.size;
  }
  return batches;
}

export async function uploadAll(
  sources: Source[],
  parent: string | null,
  update: (items: UploadItem[]) => void,
  signal: AbortSignal,
  onBatch: () => void,
) {
  const items = new Map<Source, UploadItem>(
    sources.map((source) => [
      source,
      {
        id: crypto.randomUUID(),
        name: source.path.join("/"),
        size: source.file.size,
        status: "queued",
        chunks: Array(Math.ceil(source.file.size <= INLINE_LIMIT ? 0 : source.file.size / CHUNK_SIZE)).fill("waiting"),
      },
    ]),
  );
  const paint = () => update([...items.values()].map((item) => ({ ...item, chunks: [...item.chunks] })));
  paint();
  const queue = toBatches(sources);
  for (let batch = queue.shift(); batch; batch = queue.shift()) {
    try {
      const files: UploadFile[] = [];
      for (const source of batch) {
        const item = items.get(source)!;
        item.status = "hashing";
        files.push(await describe(source, (i) => ((item.chunks[i] = "hashed"), paint()), signal));
        item.status = "sending";
        paint();
      }
      try {
        await sendBatch(batch, files, parent, items, paint, signal);
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "inline_full") throw error;
        const asChunks = await Promise.all(batch.map((source) => describe(source, () => {}, signal, false)));
        await sendBatch(batch, asChunks, parent, items, paint, signal);
      }
      for (const source of batch) items.get(source)!.status = "done";
      onBatch();
    } catch (error) {
      // One refused file must not take its neighbours down, so the batch is retried file by file.
      if (batch.length > 1 && error instanceof ApiError && [400, 409, 413].includes(error.status)) {
        queue.unshift(...batch.map((source) => [source]));
        continue;
      }
      for (const source of batch) {
        const item = items.get(source)!;
        item.status = "failed";
        item.error = signal.aborted ? "Stopped" : error instanceof Error ? error.message : "Upload failed";
      }
      if (signal.aborted) {
        for (const item of items.values())
          if (item.status === "queued") Object.assign(item, { status: "failed", error: "Stopped" });
        paint();
        return;
      }
    }
    paint();
  }
}

async function sendBatch(
  batch: Source[],
  files: UploadFile[],
  parent: string | null,
  items: Map<Source, UploadItem>,
  paint: () => void,
  signal: AbortSignal,
) {
  const places = new Map<string, { source: Source; index: number }[]>();
  files.forEach((file, f) =>
    file.chunks.forEach((chunk, index) => {
      const list = places.get(chunk.h) ?? [];
      list.push({ source: batch[f]!, index });
      places.set(chunk.h, list);
    }),
  );
  const mark = (hash: string, state: ChunkState) => {
    for (const { source, index } of places.get(hash)!) items.get(source)!.chunks[index] = state;
    paint();
  };
  const receipts = new Map<string, string>();
  for (const hash of places.keys()) {
    const receipt = saved.get(hash);
    if (receipt) receipts.set(hash, receipt);
  }
  signal.addEventListener(
    "abort",
    () => places.size && void api.release([...places.keys()].slice(0, 5000)).catch(() => {}),
    { once: true },
  );
  let progress = -1;
  for (let attempt = 0; ; attempt++) {
    const { tickets } = await api.plan(files, signal);
    for (const hash of places.keys()) if (!tickets[hash] || receipts.has(hash)) mark(hash, "reused");
    try {
      await pool(
        Object.keys(tickets).filter((hash) => !receipts.has(hash)),
        async (hash) => {
          const { source, index } = places.get(hash)![0]!;
          const { receipt } = await api.chunk(
            tickets[hash]!,
            source.file.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
            signal,
          );
          receipts.set(hash, receipt);
          saved.set(hash, receipt);
          mark(hash, "sent");
        },
      );
    } catch (error) {
      // Tickets are short-lived: ask for new ones as long as the upload keeps moving.
      if (!(error instanceof ApiError) || error.code !== "ticket" || receipts.size <= progress) throw error;
      progress = receipts.size;
      continue;
    }
    try {
      await api.commit(parent, files, [...receipts.values()], signal);
      for (const hash of places.keys()) saved.drop(hash);
      return;
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "missing_chunks" || attempt >= 3) throw error;
      for (const hash of error.details?.missing ?? []) {
        receipts.delete(hash);
        saved.drop(hash);
      }
      await new Promise((r) => setTimeout(r, 2500 * attempt));
    }
  }
}

export async function saveText(id: string, name: string, base: string, text: string, mime: string) {
  const file = new File([text], name, { type: mime });
  const send = async (allowInline: boolean) => {
    const described = await describe({ file, path: [name] }, () => {}, new AbortController().signal, allowInline);
    const upload = { ...described, target: id, base };
    const { tickets } = await api.plan([upload]);
    const receipts: string[] = [];
    await pool(
      upload.chunks.map((chunk, i) => ({ h: chunk.h, i })).filter((c) => tickets[c.h]),
      async ({ h, i }) => {
        receipts.push((await api.chunk(tickets[h]!, file.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE))).receipt);
      },
    );
    return (await api.commit(null, [upload], receipts)).files[0]!;
  };
  return send(true).catch((error) => {
    if (error instanceof ApiError && error.code === "inline_full") return send(false);
    throw error;
  });
}

async function readEntry(entry: FileSystemEntry, prefix: string[]): Promise<Source[]> {
  const path = [...prefix, entry.name];
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    return [{ file, path }];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const out: Source[] = [];
  for (;;) {
    const page = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!page.length) return out;
    for (const child of page) out.push(...(await readEntry(child, path)));
  }
}

export async function fromDrop(data: DataTransfer): Promise<Source[]> {
  const entries = [...data.items]
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => Boolean(e));
  if (!entries.length) return [...data.files].map((file) => ({ file, path: [file.name] }));
  return (await Promise.all(entries.map((entry) => readEntry(entry, [])))).flat();
}

export const fromInput = (list: FileList): Source[] =>
  [...list].map((file) => ({ file, path: file.webkitRelativePath ? file.webkitRelativePath.split("/") : [file.name] }));
