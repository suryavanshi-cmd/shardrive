import { engine } from "@/lib/engine";
import { readBody, route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { requireWorkspace } from "@/lib/session";
import { CHUNK_SIZE } from "@/lib/types";

export const maxDuration = 60;

export const PUT = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`chunk:${ws.key}`, ws.kind === "owner" ? 3000 : 120);
  const body = await readBody(request, CHUNK_SIZE);
  const receipt = await (await engine()).putChunk(ws, request.headers.get("x-upload-ticket"), body);
  return Response.json({ receipt });
});
