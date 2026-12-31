"use client";

import { Copy, Download, Link2, RotateCcw, X } from "lucide-react";
import { useMemo, useState } from "react";
import { bytes, newest, when } from "@/lib/format";
import type { PublicNode, WorkspaceView } from "@/lib/types";

interface Props {
  node: PublicNode;
  view: WorkspaceView;
  onClose: () => void;
  onShare: (days: number) => Promise<void>;
  onUnshare: (id: string) => void;
  onRevert: (version: string) => void;
}

export function Details({ node, view, onClose, onShare, onUnshare, onRevert }: Props) {
  const [days, setDays] = useState(7);
  const [copied, setCopied] = useState("");
  const version = newest(node);
  const shares = view.shares.filter((s) => s.node === node.id);
  const elsewhere = useMemo(() => {
    const set = new Set<string>();
    for (const other of view.nodes)
      for (const v of other.versions) if (v !== version) for (const c of v.chunks) set.add(c.h);
    return set;
  }, [view, version]);
  const unique = new Set(version.chunks.map((c) => c.h));
  const shared = [...unique].filter((h) => elsewhere.has(h)).length;

  return (
    <aside className="panel" aria-label="File details">
      <header>
        <h2 title={node.name}>{node.name}</h2>
        <button className="icon" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      <dl>
        <dt>Size</dt>
        <dd>{bytes(version.size)}</dd>
        <dt>Changed</dt>
        <dd>{when(node.updated)}</dd>
        <dt>Type</dt>
        <dd>{version.mime}</dd>
      </dl>
      <h3>Chunks</h3>
      {version.inline || !version.chunks.length ? (
        <p className="muted">Small file, stored directly in the index.</p>
      ) : (
        <>
          <div className="strip big">
            {version.chunks.slice(0, 240).map((c, i) => (
              <i
                key={i}
                data-state={elsewhere.has(c.h) ? "reused" : "sent"}
                title={`${c.h.slice(0, 12)} · ${bytes(c.s)}`}
              />
            ))}
          </div>
          <p className="muted">
            {version.chunks.length} chunk{version.chunks.length === 1 ? "" : "s"}, {shared} shared with other files or
            versions
          </p>
        </>
      )}
      <h3>Share</h3>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void onShare(days);
        }}
      >
        {view.kind === "owner" ? (
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Link duration">
            <option value={1}>1 day</option>
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
          </select>
        ) : (
          <span className="muted">Works for 1 day</span>
        )}
        <button>
          <Link2 size={15} /> Create link
        </button>
      </form>
      <ul className="plain">
        {shares.map((share) => (
          <li key={share.id}>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(`${location.origin}/s/${share.token}`);
                setCopied(share.id);
              }}
            >
              <Copy size={14} /> {copied === share.id ? "Copied" : "Copy link"}
            </button>
            <span className="muted">until {new Date(share.expires).toLocaleDateString()}</span>
            <button className="icon" onClick={() => onUnshare(share.id)} aria-label="Turn off link">
              <X size={15} />
            </button>
          </li>
        ))}
      </ul>
      <h3>Versions</h3>
      <ul className="plain">
        {[...node.versions].reverse().map((v, i) => (
          <li key={v.id}>
            <span>
              {i === 0 ? "Current" : when(v.at)}
              <small className="muted"> {bytes(v.size)}</small>
            </span>
            <a
              className="button icon"
              href={`/api/files/${node.id}?v=${v.id}&download`}
              aria-label="Download this version"
            >
              <Download size={15} />
            </a>
            {i > 0 && (
              <button className="icon" onClick={() => onRevert(v.id)} aria-label="Restore this version">
                <RotateCcw size={15} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
