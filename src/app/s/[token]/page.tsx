import type { Metadata } from "next";
import { headers } from "next/headers";
import { Preview } from "@/components/Editor";
import { engine } from "@/lib/engine";
import { AppError } from "@/lib/errors";
import { bytes } from "@/lib/format";
import { clientIp, rateLimit } from "@/lib/limits";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared file · Shardrive", robots: { index: false } };

export default async function Shared({ params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token;
  let shared;
  try {
    rateLimit(`shared:${clientIp(new Request("http://local", { headers: await headers() }))}`, 120);
    shared = await (await engine()).openShare(token);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return (
      <main className="shared">
        <h1>This link does not work</h1>
        <p>It may have expired or been turned off. Ask the sender for a new one.</p>
      </main>
    );
  }
  const url = `/api/shared/${token}`;
  return (
    <main className="shared">
      <header>
        <div>
          <h1>{shared.node.name}</h1>
          <p className="muted">
            {bytes(shared.version.size)}, available until {new Date(shared.expires).toUTCString().slice(5, 16)}
          </p>
        </div>
        <a className="button primary" href={`${url}?download`}>
          Download
        </a>
      </header>
      {/^text\//.test(shared.version.mime) ? (
        <iframe src={url} title={shared.node.name} />
      ) : (
        <Preview url={url} name={shared.node.name} mime={shared.version.mime} />
      )}
    </main>
  );
}
