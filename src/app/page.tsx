import { Drive } from "@/components/Drive";
import { Landing } from "@/components/Landing";
import { engine } from "@/lib/engine";
import { currentWorkspace, ownerEnabled } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Home() {
  const ws = await currentWorkspace();
  if (!ws) return <Landing ownerEnabled={ownerEnabled()} />;
  return <Drive initial={await (await engine()).view(ws)} />;
}
