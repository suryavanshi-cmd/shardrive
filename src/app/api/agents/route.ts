import { gatewayModel } from "@/lib/agents/model";
import { type AgentEvent, runSwarm } from "@/lib/agents/swarm";
import { engine } from "@/lib/engine";
import { AppError } from "@/lib/errors";
import { readJson, route } from "@/lib/http";
import { rateLimit } from "@/lib/limits";
import { agentBody } from "@/lib/schemas";
import { loadDocs } from "@/lib/search";
import { requireWorkspace } from "@/lib/session";

export const maxDuration = 60;

export const POST = route(async (request) => {
  const ws = await requireWorkspace();
  rateLimit(`agents:${ws.key}`, ws.kind === "owner" ? 20 : 4);
  const { goal, ids } = await readJson(request, agentBody);
  const { docs } = await loadDocs(await engine(), ws, ids);
  if (!docs.length) throw new AppError(422, "no_text", "Add a text, Markdown, PDF or Word file first.");
  const encoder = new TextEncoder();
  const stop = new AbortController();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: AgentEvent) => {
        if (!stop.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        await runSwarm(goal, docs, gatewayModel(), emit, stop.signal);
      } catch (error) {
        if (!stop.signal.aborted) {
          console.error("Agent run failed", error);
          emit({ type: "error", message: "The agents stopped unexpectedly. Please try again." });
        }
      }
      if (!stop.signal.aborted) controller.close();
    },
    cancel: () => stop.abort(),
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
});
