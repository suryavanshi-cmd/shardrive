import { engine } from "@/lib/engine";
import { route } from "@/lib/http";
import { requireWorkspace } from "@/lib/session";

export const GET = route(async () => Response.json(await (await engine()).view(await requireWorkspace())));
