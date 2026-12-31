import { after } from "next/server";
import { z } from "zod";
import { engine } from "@/lib/engine";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { planBody } from "@/lib/schemas";
import { requireWorkspace } from "@/lib/session";

export const POST = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`plan:${ws.key}`, ws.kind === "owner" ? 600 : 60);
  const { files } = await readJson(request, planBody);
  const core = await engine();
  const { tickets, sweep } = await core.plan(ws, files);
  if (sweep) after(() => core.sweep(ws).catch((error) => console.error("Sweep failed", error)));
  return Response.json({ tickets });
});

export const DELETE = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`plan:${ws.key}`, ws.kind === "owner" ? 600 : 60);
  const { hashes } = await readJson(request, z.object({ hashes: z.array(z.string().length(64)).min(1).max(5000) }));
  await (await engine()).release(ws, hashes);
  return Response.json({ ok: true });
});
