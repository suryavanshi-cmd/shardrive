import { engine } from "@/lib/engine";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { commitBody } from "@/lib/schemas";
import { requireWorkspace } from "@/lib/session";

export const POST = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`commit:${ws.key}`, ws.kind === "owner" ? 600 : 60);
  const { parent, files, receipts } = await readJson(request, commitBody, 4_000_000);
  return Response.json({ files: await (await engine()).commit(ws, parent, files, receipts) });
});
