import { engine } from "@/lib/engine";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { planBody } from "@/lib/schemas";
import { requireWorkspace } from "@/lib/session";

export const POST = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`plan:${ws.key}`, ws.kind === "owner" ? 600 : 60);
  const { files } = await readJson(request, planBody);
  return Response.json({ tickets: await (await engine()).plan(ws, files) });
});
