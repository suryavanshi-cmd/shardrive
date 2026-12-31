import { after } from "next/server";
import { z } from "zod";
import { engine } from "@/lib/engine";
import { readJson, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/limits";
import { sampleFiles } from "@/lib/samples";
import { endSession, startGuest, startOwner } from "@/lib/session";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("guest") }),
  z.object({ action: z.literal("owner"), key: z.string().max(200) }),
  z.object({ action: z.literal("end") }),
]);

export const POST = route(async (request) => {
  const input = await readJson(request, body, 2000);
  if (input.action === "end") {
    await endSession();
    return Response.json({ ok: true });
  }
  rateLimit(`${input.action}:${clientIp(request)}`, input.action === "guest" ? 5 : 8, 10 * 60_000);
  const core = await engine();
  if (input.action === "guest") {
    const ws = await startGuest(clientIp(request));
    await core.commit(ws, null, sampleFiles(), []);
  } else {
    const ws = await startOwner(input.key);
    after(() => core.sweep(ws).catch((error) => console.error("Sweep failed", error)));
  }
  return Response.json({ ok: true });
});
