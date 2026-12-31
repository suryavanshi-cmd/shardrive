import { downloadZip } from "client-zip";
import { engine } from "@/lib/engine";
import { badRequest } from "@/lib/errors";
import { route } from "@/lib/http";
import { disposition, toStream } from "@/lib/serve";
import { requireWorkspace } from "@/lib/session";
import { childrenOf, getNode, isTrashed, latest } from "@/lib/tree";
import type { Node } from "@/lib/types";

export const maxDuration = 300;

export const GET = route(async (request) => {
  const ws = await requireWorkspace();
  const ids = [...new Set((new URL(request.url).searchParams.get("ids") ?? "").split(",").filter(Boolean))];
  if (!ids.length || ids.length > 500) throw badRequest("Choose between 1 and 500 items");
  const core = await engine();
  const meta = await core.log.read(ws);
  const entries: { path: string; node: Node }[] = [];
  const used = new Set<string>();
  const walk = (node: Node, prefix: string) => {
    if (node.trashed) return;
    let path = prefix + node.name;
    for (let i = 2; used.has(path.toLowerCase()); i++) path = `${prefix}${i} - ${node.name}`;
    used.add(path.toLowerCase());
    if (node.type === "file") entries.push({ path, node });
    else for (const child of childrenOf(meta, node.id)) walk(child, `${path}/`);
  };
  for (const id of ids) {
    const node = getNode(meta, id);
    if (!isTrashed(meta, node)) walk(node, "");
  }
  async function* files() {
    for (const { path, node } of entries) {
      const version = latest(node);
      yield {
        name: path,
        size: version.size,
        lastModified: new Date(version.at),
        input: toStream(core.read(ws, version)),
      };
    }
  }
  return new Response(downloadZip(files()).body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": disposition("attachment", "shardrive.zip"),
      "Cache-Control": "no-store",
    },
  });
});
