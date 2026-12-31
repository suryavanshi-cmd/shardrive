"use client";

import { useState } from "react";
import { api } from "@/lib/client";

export function Landing({ ownerEnabled }: { ownerEnabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [owner, setOwner] = useState(false);

  async function open(body: unknown) {
    setBusy(true);
    setError("");
    try {
      await api.session(body);
      location.reload();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="landing">
      <header>
        <span className="brand">
          <i />
          Shardrive
        </span>
        <a href="/design">System design</a>
      </header>
      <section>
        <h1>Your files, split into shards and safe to share.</h1>
        <p>
          Upload many files at once. Shardrive splits them into 4 MB chunks, stores each unique chunk once, keeps every
          version, and lets a team of small agents answer questions with exact quotes.
        </p>
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => open({ action: "guest" })}>
            {busy ? "Opening…" : "Open a demo workspace"}
          </button>
          {ownerEnabled && (
            <button onClick={() => setOwner(!owner)} aria-expanded={owner}>
              Owner sign-in
            </button>
          )}
        </div>
        {owner && (
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault();
              void open({ action: "owner", key: String(new FormData(event.currentTarget).get("key")) });
            }}
          >
            <input
              name="key"
              type="password"
              required
              placeholder="Owner key"
              aria-label="Owner key"
              autoComplete="current-password"
            />
            <button disabled={busy}>Sign in</button>
          </form>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p className="muted">
          No account needed. Demo workspaces are private to your browser and deleted within two days.
        </p>
      </section>
      <figure aria-hidden="true">
        {Array.from({ length: 96 }, (_, i) => (
          <i key={i} data-tone={(i * 7 + ((i / 12) | 0) * 5) % 9} />
        ))}
      </figure>
    </main>
  );
}
