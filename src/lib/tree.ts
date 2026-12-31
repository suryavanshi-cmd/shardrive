import { randomUUID } from "node:crypto";
import { badRequest, conflict, notFound } from "./errors";
import { liveChunks } from "./metadata";
import { MAX_VERSIONS, type Meta, type Node, type Version } from "./types";

export function cleanName(raw: string) {
  const name = raw
    .toWellFormed()
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  if (!name || name === "." || name === ".." || /[\\/]/.test(name)) throw badRequest("That name is not allowed");
  if (name.length > 200) throw badRequest("Names can have at most 200 characters");
  return name;
}

export const latest = (node: Node) => node.versions[node.versions.length - 1]!;

export function getNode(meta: Meta, id: string, type?: Node["type"]) {
  const node = Object.hasOwn(meta.nodes, id) ? meta.nodes[id] : undefined;
  if (!node || (type && node.type !== type)) throw notFound(type === "folder" ? "Folder" : "File");
  return node;
}

export function isTrashed(meta: Meta, node: Node): boolean {
  for (let current: Node | undefined = node; current;) {
    if (current.trashed) return true;
    current = current.parent ? meta.nodes[current.parent] : undefined;
  }
  return false;
}

export const childrenOf = (meta: Meta, parent: string | null) =>
  Object.values(meta.nodes).filter((node) => node.parent === parent);

const sibling = (meta: Meta, parent: string | null, name: string, except?: string) =>
  childrenOf(meta, parent).find((node) => !node.trashed && node.id !== except && node.name === name);

export function freeName(meta: Meta, parent: string | null, name: string, except?: string) {
  if (!sibling(meta, parent, name, except)) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 2; ; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!sibling(meta, parent, candidate, except)) return candidate;
  }
}

function assertParent(meta: Meta, parent: string | null) {
  if (parent !== null && isTrashed(meta, getNode(meta, parent, "folder"))) throw notFound("Folder");
}

export function createFolder(meta: Meta, parent: string | null, rawName: string) {
  assertParent(meta, parent);
  const now = Date.now();
  const name = freeName(meta, parent, cleanName(rawName));
  const node: Node = { id: randomUUID(), type: "folder", name, parent, created: now, updated: now, versions: [] };
  meta.nodes[node.id] = node;
  return node;
}

export function ensurePath(meta: Meta, parent: string | null, folders: string[]) {
  if (folders.length > 20) throw badRequest("Folders are nested too deeply");
  assertParent(meta, parent);
  let current = parent;
  for (const raw of folders) {
    const name = cleanName(raw);
    const hit = sibling(meta, current, name);
    if (hit?.type === "file") throw conflict("name_taken", `A file named "${name}" is in the way of that folder`);
    current = hit?.id ?? createFolder(meta, current, name).id;
  }
  return current;
}

const sameContent = (a: Version | undefined, b: Version) =>
  a !== undefined &&
  a.size === b.size &&
  a.inline === b.inline &&
  a.chunks.length === b.chunks.length &&
  a.chunks.every((chunk, i) => chunk.h === b.chunks[i]!.h);

export function writeFile(
  meta: Meta,
  parent: string | null,
  rawName: string,
  version: Version,
  target?: string,
  base?: string,
) {
  const now = Date.now();
  let node: Node | undefined;
  if (target) {
    node = getNode(meta, target, "file");
    if (isTrashed(meta, node)) throw notFound("File");
    if (sameContent(node.versions.at(-1), version)) return node;
    if (base && latest(node).id !== base) {
      throw conflict("stale_version", "This file changed since you opened it", { latest: latest(node).id });
    }
  } else {
    assertParent(meta, parent);
    const name = cleanName(rawName);
    const hit = sibling(meta, parent, name);
    if (hit?.type === "file") node = hit;
    else {
      const id = randomUUID();
      node = { id, type: "file", name: freeName(meta, parent, name), parent, created: now, updated: now, versions: [] };
      meta.nodes[id] = node;
    }
  }
  if (!sameContent(node.versions.at(-1), version)) node.versions = [...node.versions, version].slice(-MAX_VERSIONS);
  node.updated = now;
  return node;
}

export function moveNode(meta: Meta, id: string, parent: string | null) {
  const node = getNode(meta, id);
  assertParent(meta, parent);
  for (let current = parent; current; current = meta.nodes[current]?.parent ?? null) {
    if (current === id) throw badRequest("A folder cannot be moved inside itself");
  }
  node.name = freeName(meta, parent, node.name, id);
  node.parent = parent;
  node.updated = Date.now();
}

export function renameNode(meta: Meta, id: string, rawName: string) {
  const node = getNode(meta, id);
  const name = cleanName(rawName);
  if (sibling(meta, node.parent, name, id)) throw conflict("name_taken", `"${name}" already exists here`);
  node.name = name;
  node.updated = Date.now();
}

export function restoreNode(meta: Meta, id: string) {
  const node = getNode(meta, id);
  const parent = node.parent ? meta.nodes[node.parent] : undefined;
  if (node.parent && (!parent || isTrashed(meta, parent))) node.parent = null;
  delete node.trashed;
  node.name = freeName(meta, node.parent, node.name, id);
}

export function purgeNode(meta: Meta, id: string) {
  if (!Object.hasOwn(meta.nodes, id)) return;
  for (const child of childrenOf(meta, id)) purgeNode(meta, child.id);
  for (const share of Object.values(meta.shares)) if (share.node === id) delete meta.shares[share.id];
  delete meta.nodes[id];
}

export function restoreVersion(meta: Meta, id: string, versionId: string) {
  const node = getNode(meta, id, "file");
  const version = node.versions.find((v) => v.id === versionId);
  if (!version) throw notFound("Version");
  node.versions = [...node.versions, { ...version, id: randomUUID(), at: Date.now() }].slice(-MAX_VERSIONS);
  node.updated = Date.now();
}

export function usage(meta: Meta) {
  const live = liveChunks(meta);
  let stored = 0;
  for (const size of live.values()) stored += size;
  let held = stored;
  for (const { s } of [...Object.values(meta.pending), ...Object.values(meta.dead)]) held += s;
  let logical = 0;
  let refs = 0;
  for (const node of Object.values(meta.nodes)) {
    for (const version of node.versions) {
      logical += version.size;
      refs += version.chunks.length;
      if (version.inline) {
        stored += version.size;
        held += version.size;
      }
    }
  }
  return { logical, stored, held, refs, chunks: live.size };
}
