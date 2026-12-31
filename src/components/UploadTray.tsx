"use client";

import { X } from "lucide-react";
import { bytes } from "@/lib/format";
import type { ChunkState, UploadItem } from "@/lib/uploader";

const CELLS = 48;

// Large files group several chunks into one cell so the strip stays readable.
function cells(chunks: ChunkState[]) {
  if (chunks.length <= CELLS) return chunks;
  const step = chunks.length / CELLS;
  return Array.from({ length: CELLS }, (_, i) => {
    const part = chunks.slice(Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.floor((i + 1) * step)));
    return (["waiting", "hashed", "sent", "reused"] as const).find((state) => part.includes(state)) ?? "waiting";
  });
}

export function UploadTray({
  items,
  active,
  onStop,
  onClose,
}: {
  items: UploadItem[];
  active: boolean;
  onStop: () => void;
  onClose: () => void;
}) {
  if (!items.length) return null;
  const done = items.filter((i) => i.status === "done").length;
  const failed = items.filter((i) => i.status === "failed").length;
  const reused = items.reduce((sum, i) => sum + i.chunks.filter((c) => c === "reused").length, 0);
  const rank = { sending: 0, hashing: 1, failed: 2, queued: 3, done: 4 };
  const shown = [...items].sort((a, b) => rank[a.status] - rank[b.status]).slice(0, 30);
  return (
    <section className="tray" aria-label="Uploads">
      <header>
        <b role="status">
          {active
            ? `Uploading ${done} of ${items.length}`
            : failed
              ? `${failed} failed, ${done} uploaded`
              : `${done} uploaded`}
        </b>
        {reused > 0 && (
          <span className="muted">
            {reused} chunk{reused === 1 ? "" : "s"} already stored
          </span>
        )}
        {active ? (
          <button onClick={onStop}>Stop</button>
        ) : (
          <button className="icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        )}
      </header>
      <ul>
        {shown.map((item) => (
          <li key={item.id}>
            <div>
              <span title={item.name}>{item.name}</span>
              <small className={item.error ? "error" : "muted"}>
                {item.error ??
                  (item.status === "done"
                    ? "Done"
                    : item.status === "hashing"
                      ? "Checking"
                      : item.status === "sending"
                        ? "Sending"
                        : bytes(item.size))}
              </small>
            </div>
            {item.chunks.length > 0 && (
              <div className="strip" aria-hidden="true">
                {cells(item.chunks).map((state, i) => (
                  <i key={i} data-state={state} />
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {items.length > shown.length && <p className="muted">and {items.length - shown.length} more</p>}
    </section>
  );
}
