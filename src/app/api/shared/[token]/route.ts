import { engine } from "@/lib/engine";
import { route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/limits";
import { serveFile } from "@/lib/serve";

export const maxDuration = 300;

const handler = route<{ params: Promise<{ token: string }> }>(async (request, { params }) => {
  rateLimit(`shared:${clientIp(request)}`, 120);
  const core = await engine();
  const { ws, node, version } = await core.openShare((await params).token);
  return serveFile(core, ws, node, version, request, new URL(request.url).searchParams.has("download"));
});

export { handler as GET, handler as HEAD };
