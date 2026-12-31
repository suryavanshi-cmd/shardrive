import type { UploadFile, WorkspaceView } from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: { missing?: string[] },
  ) {
    super(message);
  }
}

async function parse<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => null)) as {
    error?: { code: string; message: string; details?: { missing?: string[] } };
  } | null;
  throw new ApiError(
    response.status,
    body?.error?.code ?? "unknown",
    body?.error?.message ?? `The server answered ${response.status}`,
    body?.error?.details,
  );
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

// Every write here is safe to repeat, so network errors and busy answers are retried.
async function resilient<T>(run: () => Promise<Response>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await parse<T>(await run());
    } catch (error) {
      signal?.throwIfAborted();
      const retry =
        !(error instanceof ApiError) || error.status === 429 || error.status >= 500 || error.code === "checksum";
      if (!retry || attempt >= 5) throw error;
      await wait(400 * 2 ** attempt + Math.random() * 300, signal);
    }
  }
}

const json = (method: string, body: unknown, signal?: AbortSignal): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

export const api = {
  workspace: () => fetch("/api/workspace", { cache: "no-store" }).then(parse<WorkspaceView>),
  session: (body: unknown) => fetch("/api/session", json("POST", body)).then(parse<{ ok: true }>),
  nodes: (body: unknown) => fetch("/api/nodes", json("POST", body)).then(parse<{ id?: string }>),
  share: (id: string, days: number) => fetch("/api/shares", json("POST", { id, days })).then(parse<{ token: string }>),
  unshare: (id: string) => fetch("/api/shares", json("DELETE", { id })).then(parse),
  search: (q: string, signal: AbortSignal) =>
    fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal }).then(
      parse<{ hits: { id: string; snippet: string }[] }>,
    ),
  plan: (files: UploadFile[], signal?: AbortSignal) =>
    resilient<{ tickets: Record<string, string> }>(
      () => fetch("/api/uploads/plan", json("POST", { files }, signal)),
      signal,
    ),
  release: (hashes: string[]) => fetch("/api/uploads/plan", json("DELETE", { hashes })).then(parse),
  chunk: (ticket: string, body: Blob, signal?: AbortSignal) =>
    resilient<{ receipt: string }>(
      () =>
        fetch("/api/uploads/chunk", {
          method: "PUT",
          headers: { "x-upload-ticket": ticket, "Content-Type": "application/octet-stream" },
          body,
          signal,
        }),
      signal,
    ),
  commit: (parent: string | null, files: UploadFile[], receipts: string[], signal?: AbortSignal) =>
    resilient<{ files: { id: string; name: string; version: string }[] }>(
      () => fetch("/api/uploads/commit", json("POST", { parent, files, receipts }, signal)),
      signal,
    ),
};
