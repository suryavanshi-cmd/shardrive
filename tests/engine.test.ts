import { describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/storage/memory";
import * as tree from "@/lib/tree";
import { CHUNK_SIZE } from "@/lib/types";
import { bytes, describeFile, makeEngine, send, text, upload, workspace } from "./helpers";

const setup = (latency = 0) => {
  const store = new MemoryStore(latency);
  return { store, engine: makeEngine(store), ws: workspace() };
};

describe("uploads", () => {
  it("round-trips a multi-chunk file", async () => {
    const { engine, ws } = setup();
    const body = bytes(CHUNK_SIZE * 2 + 123);
    const { id } = await upload(engine, ws, "big.bin", body);
    const { version } = await engine.file(ws, id);
    expect(Buffer.compare(await engine.readAll(ws, version), body)).toBe(0);
  });

  it.each([[0, 9], [CHUNK_SIZE - 5, CHUNK_SIZE + 5], [CHUNK_SIZE * 2, CHUNK_SIZE * 2 + 9], [CHUNK_SIZE, CHUNK_SIZE]])(
    "serves the byte range %i-%i",
    async (start, end) => {
      const { engine, ws } = setup();
      const body = bytes(CHUNK_SIZE * 2 + 10);
      const { id } = await upload(engine, ws, "range.bin", body);
      const { version } = await engine.file(ws, id);
      const parts = [];
      for await (const part of engine.read(ws, version, start, end)) parts.push(part);
      expect(Buffer.compare(Buffer.concat(parts), body.subarray(start, end + 1))).toBe(0);
    },
  );

  it("does not upload the same content twice", async () => {
    const { engine, ws } = setup();
    const body = bytes(CHUNK_SIZE + 1);
    expect((await upload(engine, ws, "a.bin", body)).uploaded).toBe(2);
    expect((await upload(engine, ws, "b.bin", body)).uploaded).toBe(0);
    const { usage } = await engine.view(ws);
    expect(usage.logical).toBe(body.length * 2);
    expect(usage.stored).toBe(body.length);
  });

  it("resumes with receipts from an interrupted upload", async () => {
    const { engine, ws } = setup();
    const body = bytes(CHUNK_SIZE * 2);
    const file = describeFile("resume.bin", body);
    const tickets = await engine.plan(ws, [file]);
    const first = await engine.putChunk(ws, tickets[file.chunks[0]!.h]!, body.subarray(0, CHUNK_SIZE));
    await expect(engine.commit(ws, null, [file], [first])).rejects.toMatchObject({
      code: "missing_chunks",
      details: { missing: [file.chunks[1]!.h] },
    });
    const second = await engine.putChunk(ws, tickets[file.chunks[1]!.h]!, body.subarray(CHUNK_SIZE));
    await expect(engine.commit(ws, null, [file], [first, second])).resolves.toHaveLength(1);
  });

  it("rejects damaged chunks and foreign tickets", async () => {
    const { engine, ws } = setup();
    const body = bytes(5000);
    const file = describeFile("x.bin", body);
    const ticket = (await engine.plan(ws, [file]))[file.chunks[0]!.h]!;
    await expect(engine.putChunk(ws, ticket, bytes(5000))).rejects.toMatchObject({ code: "checksum" });
    await expect(engine.putChunk(workspace(), ticket, body)).rejects.toMatchObject({ code: "ticket" });
    await expect(engine.putChunk(ws, `${ticket}x`, body)).rejects.toMatchObject({ code: "ticket" });
  });

  it("does not accept a receipt from another workspace", async () => {
    const { engine, ws } = setup();
    const body = bytes(5000);
    const file = describeFile("x.bin", body);
    const { receipts } = await send(engine, ws, file, body);
    await expect(engine.commit(workspace(), null, [file], receipts)).rejects.toMatchObject({ code: "missing_chunks" });
  });

  it("stores small files inside metadata", async () => {
    const { engine, store, ws } = setup();
    const { id } = await upload(engine, ws, "note.txt", text("hello"));
    expect(store.puts).toBe(1);
    const { version } = await engine.file(ws, id);
    expect(Buffer.from(await engine.readAll(ws, version)).toString()).toBe("hello");
  });

  it("handles empty files", async () => {
    const { engine, ws } = setup();
    const { id } = await upload(engine, ws, "empty.txt", new Uint8Array());
    const { version } = await engine.file(ws, id);
    expect((await engine.readAll(ws, version)).length).toBe(0);
  });

  it("enforces the quota at plan and commit time", async () => {
    const { engine } = setup();
    const ws = workspace({ quota: 10_000 });
    await expect(upload(engine, ws, "big.bin", bytes(10_001))).rejects.toMatchObject({ code: "quota" });
    const [a, b] = [bytes(6000), bytes(6000)];
    const files = [describeFile("a", a), describeFile("b", b)] as const;
    const [ra, rb] = [await send(engine, ws, files[0], a), await send(engine, ws, files[1], b)];
    await engine.commit(ws, null, [files[0]], ra.receipts);
    await expect(engine.commit(ws, null, [files[1]], rb.receipts)).rejects.toMatchObject({ code: "quota" });
  });

  it("detects corruption at rest", async () => {
    const { engine, store, ws } = setup();
    const { id } = await upload(engine, ws, "x.bin", bytes(5000));
    const key = [...store.objects.keys()].find((k) => k.includes("/chunks/"))!;
    await store.put(key, bytes(5000));
    const { version } = await engine.file(ws, id);
    await expect(engine.readAll(ws, version)).rejects.toMatchObject({ code: "corrupt_chunk" });
  });
});

describe("concurrency", () => {
  it("loses no writes across competing instances", async () => {
    const store = new MemoryStore(3);
    const ws = workspace();
    const instances = Array.from({ length: 4 }, () => makeEngine(store));
    await Promise.all(
      Array.from({ length: 80 }, (_, i) => upload(instances[i % 4]!, ws, `f${i}.txt`, text(`file ${i}`))),
    );
    expect((await instances[0]!.view(ws)).nodes).toHaveLength(80);
  });

  it("groups simultaneous commits into few writes", async () => {
    const { engine, store, ws } = setup(2);
    await Promise.all(Array.from({ length: 50 }, (_, i) => upload(engine, ws, `f${i}.txt`, text(`${i}`))));
    expect(store.puts).toBeLessThan(15);
  });

  it("isolates a failing mutation inside a group commit", async () => {
    const { engine, ws } = setup(2);
    const results = await Promise.allSettled([
      engine.log.commit(ws, (m) => tree.createFolder(m, null, "good")),
      engine.log.commit(ws, (m) => {
        tree.createFolder(m, null, "leaked");
        throw new Error("boom");
      }),
      engine.log.commit(ws, (m) => tree.createFolder(m, null, "also good")),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect((await engine.view(ws)).nodes.map((n) => n.name).sort()).toEqual(["also good", "good"]);
  });

  it("rejects an edit based on an old version", async () => {
    const { engine, ws } = setup();
    const first = await upload(engine, ws, "doc.txt", text("one"));
    const edit = { target: first.id, base: first.version };
    await upload(engine, ws, "doc.txt", text("two"), edit);
    await expect(upload(engine, ws, "doc.txt", text("three"), edit)).rejects.toMatchObject({ code: "stale_version" });
  });
});

describe("tree", () => {
  it("creates nested folders once and versions repeated names", async () => {
    const { engine, ws } = setup();
    await upload(engine, ws, "a/b/one.txt", text("1"));
    await upload(engine, ws, "a/b/two.txt", text("2"));
    await upload(engine, ws, "a/b/one.txt", text("3"));
    const { nodes } = await engine.view(ws);
    expect(nodes.filter((n) => n.type === "folder")).toHaveLength(2);
    expect(nodes.find((n) => n.name === "one.txt")!.versions).toHaveLength(2);
  });

  it("refuses to move a folder into itself", async () => {
    const { engine, ws } = setup();
    const a = await engine.log.commit(ws, (m) => tree.createFolder(m, null, "a"));
    const b = await engine.log.commit(ws, (m) => tree.createFolder(m, a.id, "b"));
    await expect(engine.log.commit(ws, (m) => tree.moveNode(m, a.id, b.id))).rejects.toMatchObject({ status: 400 });
  });

  it("restores an older version as a new one", async () => {
    const { engine, ws } = setup();
    const first = await upload(engine, ws, "doc.txt", text("one"));
    await upload(engine, ws, "doc.txt", text("two"));
    await engine.log.commit(ws, (m) => tree.restoreVersion(m, first.id, first.version));
    const { node, version } = await engine.file(ws, first.id);
    expect(node.versions).toHaveLength(3);
    expect(Buffer.from(await engine.readAll(ws, version)).toString()).toBe("one");
  });

  it.each(["", "..", "a/b", "a\\b", "\u202e"])("rejects the name %j", (name) => {
    expect(() => tree.cleanName(name)).toThrow();
  });
});

describe("sharing", () => {
  it("opens a link until it is revoked or the file is trashed", async () => {
    const { engine, ws } = setup();
    const { id } = await upload(engine, ws, "doc.txt", text("shared"));
    const share = await engine.share(ws, id, 7);
    expect((await engine.openShare(share.token)).node.name).toBe("doc.txt");
    await engine.log.commit(ws, (m) => void (m.nodes[id]!.trashed = Date.now()));
    await expect(engine.openShare(share.token)).rejects.toMatchObject({ status: 404 });
    await expect(engine.openShare("bad.token")).rejects.toMatchObject({ status: 404 });
  });
});

describe("garbage collection", () => {
  const purge = (id: string) => (m: Parameters<typeof tree.purgeNode>[0]) => tree.purgeNode(m, id);

  it("deletes chunks only when nothing references them", async () => {
    const { engine, store, ws } = setup();
    const body = bytes(5000);
    const a = await upload(engine, ws, "a.bin", body);
    const b = await upload(engine, ws, "b.bin", body);
    await engine.log.commit(ws, purge(a.id));
    expect(await engine.sweep(ws, { grace: 0 })).toEqual({ deleted: 0 });
    await engine.log.commit(ws, purge(b.id));
    expect(await engine.sweep(ws)).toEqual({ deleted: 0 });
    expect(await engine.sweep(ws, { grace: 0 })).toEqual({ deleted: 1 });
    expect([...store.objects.keys()].filter((k) => k.includes("/chunks/"))).toHaveLength(0);
  });

  it("revives a dead chunk without another upload", async () => {
    const { engine, ws } = setup();
    const body = bytes(5000);
    const a = await upload(engine, ws, "a.bin", body);
    await engine.log.commit(ws, purge(a.id));
    const again = await upload(engine, ws, "again.bin", body);
    expect(again.uploaded).toBe(0);
    expect(await engine.sweep(ws, { grace: 0 })).toEqual({ deleted: 0 });
    const { version } = await engine.file(ws, again.id);
    expect((await engine.readAll(ws, version)).length).toBe(5000);
  });

  it("refuses a receipt that is older than the sweep", async () => {
    const { engine, ws } = setup();
    const body = bytes(5000);
    const file = describeFile("late.bin", body);
    const { receipts } = await send(engine, ws, file, body);
    const a = await upload(engine, ws, "a.bin", body);
    await engine.log.commit(ws, purge(a.id));
    await engine.sweep(ws, { grace: 0 });
    await expect(engine.commit(ws, null, [file], receipts)).rejects.toMatchObject({ code: "missing_chunks" });
  });

  it("removes uploads that were never committed", async () => {
    const { engine, store, ws } = setup();
    const body = bytes(5000);
    await send(engine, ws, describeFile("orphan.bin", body), body);
    expect(await engine.sweep(ws, { orphans: true })).toEqual({ deleted: 0 });
    for (const object of store.objects.values()) object.at = 0;
    expect(await engine.sweep(ws, { orphans: true })).toEqual({ deleted: 1 });
  });
});
