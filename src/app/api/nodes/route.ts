import { after } from "next/server";
import { engine } from "@/lib/engine";
import { badRequest } from "@/lib/errors";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { nodeBody } from "@/lib/schemas";
import { requireWorkspace } from "@/lib/session";
import * as tree from "@/lib/tree";

export const POST = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`nodes:${ws.key}`, ws.kind === "owner" ? 600 : 60);
  const input = await readJson(request, nodeBody);
  const core = await engine();
  const id = await core.log.commit(ws, (meta) => {
    switch (input.op) {
      case "folder":
        if (Object.keys(meta.nodes).length >= ws.maxNodes) throw badRequest("This workspace has reached its file limit");
        return tree.createFolder(meta, input.parent, input.name).id;
      case "rename":
        return void tree.renameNode(meta, input.id, input.name);
      case "move":
        return input.ids.forEach((node) => tree.moveNode(meta, node, input.parent));
      case "star":
        return input.ids.forEach((node) => void (tree.getNode(meta, node).starred = input.value));
      case "trash":
        return input.ids.forEach((node) => void (tree.getNode(meta, node).trashed = Date.now()));
      case "restore":
        return input.ids.forEach((node) => tree.restoreNode(meta, node));
      case "purge":
        return input.ids.forEach((node) => {
          if (meta.nodes[node] && !tree.isTrashed(meta, meta.nodes[node])) throw badRequest("Move it to the trash first");
          tree.purgeNode(meta, node);
        });
      case "revert":
        return void tree.restoreVersion(meta, input.id, input.version);
    }
  });
  if (input.op === "purge") after(() => core.sweep(ws).catch((error) => console.error("Sweep failed", error)));
  return Response.json({ ok: true, id });
});
