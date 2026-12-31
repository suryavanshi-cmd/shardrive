import { engine } from "@/lib/engine";
import { route } from "@/lib/http";
import { serveFile } from "@/lib/serve";
import { requireWorkspace } from "@/lib/session";

export const maxDuration = 300;

const handler = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const ws = await requireWorkspace();
  const query = new URL(request.url).searchParams;
  const core = await engine();
  const { node, version } = await core.file(ws, (await params).id, query.get("v"));
  return serveFile(core, ws, node, version, request, query.has("download"));
});

export { handler as GET, handler as HEAD };
