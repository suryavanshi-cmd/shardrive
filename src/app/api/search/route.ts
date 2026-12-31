import { engine } from "@/lib/engine";
import { route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { searchContent } from "@/lib/search";
import { requireWorkspace } from "@/lib/session";

export const maxDuration = 60;

export const GET = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`search:${ws.key}`, 60);
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 200);
  return Response.json({ hits: query ? await searchContent(await engine(), ws, query) : [] });
});
