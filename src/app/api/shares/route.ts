import { z } from "zod";
import { engine } from "@/lib/engine";
import { readJson, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/session";

export const POST = route(async (request) => {
  const ws = await requireWorkspace();
  const { id, days } = await readJson(request, z.object({ id: z.uuid(), days: z.number().int().min(1).max(30) }));
  return Response.json(await (await engine()).share(ws, id, ws.kind === "guest" ? 1 : days));
});

export const DELETE = route(async (request) => {
  const ws = await requireWorkspace();
  const { id } = await readJson(request, z.object({ id: z.uuid() }));
  await (await engine()).log.commit(ws, (meta) => void delete meta.shares[id]);
  return Response.json({ ok: true });
});
