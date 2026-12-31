"use client";

import {
  Bot,
  ChevronRight,
  Download,
  FilePlus2,
  FolderPlus,
  FolderUp,
  Grid2x2,
  HardDrive,
  Info,
  LayoutGrid,
  Link2,
  List,
  LogOut,
  Pencil,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { bytes, type Kind, kindOf, plural } from "@/lib/format";
import type { PublicNode, WorkspaceView } from "@/lib/types";
import { fromDrop, fromInput, type Source, uploadAll, type UploadItem } from "@/lib/uploader";
import { AgentPanel } from "./AgentPanel";
import { Details } from "./Details";
import { Editor } from "./Editor";
import { UploadTray } from "./UploadTray";
import { GridView, ListView, type MatrixRow, MatrixView } from "./Views";

type Place = "files" | "starred" | "shared" | "trash";
type Mode = "list" | "grid" | "matrix";

const PLACES: { id: Place; label: string; icon: typeof HardDrive }[] = [
  { id: "files", label: "Files", icon: HardDrive },
  { id: "starred", label: "Starred", icon: Star },
  { id: "shared", label: "Shared", icon: Link2 },
  { id: "trash", label: "Trash", icon: Trash2 },
];

const EMPTY: Record<Place, string> = {
  files: "This folder is empty. Drop files here or press Upload.",
  starred: "Star a file to keep it here.",
  shared: "Files with an active link appear here.",
  trash: "The trash is empty.",
};

export function Drive({ initial }: { initial: WorkspaceView }) {
  const [view, setView] = useState(initial);
  const [place, setPlace] = useState<Place>("files");
  const [folder, setFolder] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("list");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<{ row: MatrixRow; kind: Kind } | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Map<string, string>>(new Map());
  const [panel, setPanel] = useState<"details" | "agents" | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState("");
  const stop = useRef<AbortController | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const fail = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) location.reload();
    else setNotice((error as Error).message);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api.workspace();
      setView((old) => (next.rev >= old.rev ? next : old));
    } catch (error) {
      fail(error);
    }
  }, [fail]);

  useEffect(() => {
    const stored = localStorage.getItem("shardrive:mode") as Mode | null;
    if (stored && ["list", "grid", "matrix"].includes(stored)) setMode(stored);
    let last = Date.now();
    const onFocus = () => {
      if (Date.now() - last > 30_000) {
        last = Date.now();
        void refresh();
      }
    };
    addEventListener("focus", onFocus);
    return () => removeEventListener("focus", onFocus);
  }, [refresh]);

  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [uploading]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    setHits(new Map());
    if (query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .search(query, controller.signal)
        .then(({ hits: found }) => setHits(new Map(found.map((h) => [h.id, h.snippet]))))
        .catch((error) => {
          if (!controller.signal.aborted) fail(error);
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, fail]);

  const byId = useMemo(() => new Map(view.nodes.map((n) => [n.id, n])), [view]);
  const children = useMemo(() => Map.groupBy(view.nodes, (n) => n.parent), [view]);
  const trashed = useMemo(() => {
    const set = new Set<string>();
    for (const node of view.nodes) {
      for (let n: PublicNode | undefined = node; n; n = n.parent ? byId.get(n.parent) : undefined) {
        if (n.trashed) {
          set.add(node.id);
          break;
        }
      }
    }
    return set;
  }, [view, byId]);
  const current = folder && byId.has(folder) && !trashed.has(folder) ? folder : null;

  const inside = useCallback(
    (id: string): PublicNode[] =>
      (children.get(id) ?? []).filter((n) => !n.trashed).flatMap((n) => (n.type === "folder" ? inside(n.id) : [n])),
    [children],
  );

  const searching = query.trim().length >= 2;
  const nodes = useMemo(() => {
    const shared = new Set(view.shares.map((s) => s.node));
    const text = query.trim().toLowerCase();
    let list: PublicNode[];
    if (searching)
      list = view.nodes.filter((n) => !trashed.has(n.id) && (n.name.toLowerCase().includes(text) || hits.has(n.id)));
    else if (place === "trash") list = view.nodes.filter((n) => n.trashed);
    else if (place === "starred") list = view.nodes.filter((n) => n.starred && !trashed.has(n.id));
    else if (place === "shared") list = view.nodes.filter((n) => shared.has(n.id) && !trashed.has(n.id));
    else if (filter) {
      const ids = new Set(filter.row.files.map((f) => f.id));
      list = view.nodes.filter((n) => ids.has(n.id) && !trashed.has(n.id) && kindOf(n.name) === filter.kind);
    } else list = (children.get(current) ?? []).filter((n) => !n.trashed);
    return list.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === "folder" ? -1 : 1,
    );
  }, [view, place, current, filter, query, hits, searching, trashed, children]);

  const rows = useMemo<MatrixRow[]>(() => {
    const here = (children.get(current) ?? []).filter((n) => !n.trashed);
    const loose = here.filter((n) => n.type === "file");
    return [
      ...(loose.length ? [{ id: null, name: "This folder", files: loose }] : []),
      ...here.filter((n) => n.type === "folder").map((n) => ({ id: n.id, name: n.name, files: inside(n.id) })),
    ];
  }, [children, current, inside]);

  const trail = useMemo(() => {
    const out: PublicNode[] = [];
    for (let n = current ? byId.get(current) : undefined; n; n = n.parent ? byId.get(n.parent) : undefined)
      out.unshift(n);
    return out;
  }, [current, byId]);

  const picked = [...selected].filter((id) => byId.has(id));
  const single = picked.length === 1 ? byId.get(picked[0]!)! : null;

  const go = (next: Place, id: string | null = null) => {
    setPlace(next);
    setFolder(id);
    setFilter(null);
    setQuery("");
    setSelected(new Set());
  };

  async function act(body: { op: string; [key: string]: unknown }, message?: string) {
    try {
      const result = await api.nodes(body);
      await refresh();
      if (message) setNotice(message);
      return result.id;
    } catch (error) {
      fail(error);
    }
  }

  function open(node: PublicNode) {
    if (trashed.has(node.id)) return setNotice("Restore this item to open it.");
    if (node.type === "folder") return go("files", node.id);
    setSelected(new Set([node.id]));
    setEditing(node.id);
  }

  async function upload(sources: Source[]) {
    if (!sources.length) return;
    if (uploading) return setNotice("Wait for the current upload to finish first.");
    const controller = new AbortController();
    stop.current = controller;
    setUploading(true);
    if (place !== "files") go("files");
    let frame = 0;
    let latest: UploadItem[] = [];
    const paint = (items: UploadItem[]) => {
      latest = items;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        setUploads(latest);
      });
    };
    await uploadAll(sources, place === "files" ? current : null, paint, controller.signal, () => void refresh());
    setUploads(latest);
    setUploading(false);
  }

  function pick(input: React.ChangeEvent<HTMLInputElement>) {
    const sources = fromInput(input.target.files!);
    input.target.value = "";
    void upload(sources);
  }

  async function newText() {
    const name = prompt("Name of the text file", "Untitled.md")?.trim();
    if (!name) return;
    if ((children.get(current) ?? []).some((n) => !n.trashed && n.name === name))
      return setNotice(`"${name}" already exists here`);
    try {
      const { files } = await api.commit(
        current,
        [{ path: [name], size: 0, mime: "text/plain", chunks: [], inline: "" }],
        [],
      );
      await refresh();
      setEditing(files[0]!.id);
    } catch (error) {
      fail(error);
    }
  }

  const askName = (label: string, value: string) => prompt(label, value)?.trim();
  const toggle = (id: string, only: boolean) =>
    setSelected((old) => {
      if (only) return new Set([id]);
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const moveTargets = view.nodes.filter((n) => n.type === "folder" && !trashed.has(n.id) && !picked.includes(n.id));
  const share = Math.min(100, (view.usage.stored / view.usage.quota) * 100);
  const saved = view.usage.logical - view.usage.stored;
  const editingNode = editing ? byId.get(editing) : undefined;

  return (
    <div
      className="app"
      data-panel={panel !== null}
      onDragEnter={(e) => e.dataTransfer.types.includes("Files") && setDropping(true)}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as globalThis.Node) && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void fromDrop(e.dataTransfer).then(upload, fail);
      }}
    >
      <nav className="sidebar" aria-label="Main">
        <span className="brand">
          <i />
          Shardrive
        </span>
        <ul>
          {PLACES.map(({ id, label, icon: Icon }) => (
            <li key={id}>
              <button aria-current={place === id && !searching ? "page" : undefined} onClick={() => go(id)}>
                <Icon size={17} aria-hidden /> <span>{label}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="usage">
          <progress max={100} value={share} aria-label="Storage used" />
          <b>
            {bytes(view.usage.stored)} of {bytes(view.usage.quota)}
          </b>
          <small className="muted">
            {saved > 0 ? `${bytes(saved)} saved by sharing chunks` : `${plural(view.usage.chunks, "chunk")} stored`}
          </small>
          {view.kind === "guest" && <small className="muted">Demo workspace, deleted within two days</small>}
        </div>
        <a href="/design">System design</a>
        <button
          className="quiet"
          onClick={() =>
            (view.kind === "owner" || confirm("Leave this demo workspace? You cannot come back to it.")) &&
            api.session({ action: "end" }).then(() => location.reload(), fail)
          }
        >
          <LogOut size={16} aria-hidden /> <span>Leave</span>
        </button>
      </nav>

      <main>
        <div className="bar">
          <label className="search">
            <Search size={16} aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search names and contents"
              aria-label="Search names and contents"
            />
          </label>
          <div className="switch" role="group" aria-label="View">
            {(
              [
                ["list", List],
                ["grid", LayoutGrid],
                ["matrix", Grid2x2],
              ] as const
            ).map(([id, Icon]) => (
              <button
                key={id}
                aria-pressed={mode === id}
                aria-label={`${id} view`}
                title={`${id} view`}
                onClick={() => (setMode(id), setFilter(null), localStorage.setItem("shardrive:mode", id))}
              >
                <Icon size={17} />
              </button>
            ))}
          </div>
          <button onClick={() => setPanel(panel === "agents" ? null : "agents")} aria-pressed={panel === "agents"}>
            <Bot size={17} /> Ask
          </button>
        </div>

        <div className="bar">
          <div className="crumbs">
            {searching ? (
              <h1>Results for “{query.trim()}”</h1>
            ) : place !== "files" ? (
              <h1>{PLACES.find((p) => p.id === place)!.label}</h1>
            ) : (
              <>
                {trail.length || filter ? <button onClick={() => go("files")}>Files</button> : <h1>Files</h1>}
                {trail.map((n, i) => (
                  <span key={n.id}>
                    <ChevronRight size={15} aria-hidden />
                    {i === trail.length - 1 && !filter ? (
                      <h1>{n.name}</h1>
                    ) : (
                      <button onClick={() => go("files", n.id)}>{n.name}</button>
                    )}
                  </span>
                ))}
                {filter && (
                  <span>
                    <ChevronRight size={15} aria-hidden />
                    <h1>
                      {filter.kind} in {filter.row.name}
                    </h1>
                  </span>
                )}
              </>
            )}
          </div>
          {place === "files" && !searching && (
            <div className="row">
              <button
                onClick={async () => {
                  const name = askName("Folder name", "New folder");
                  if (name) await act({ op: "folder", parent: current, name });
                }}
                title="New folder"
              >
                <FolderPlus size={17} />
                <span className="wide">Folder</span>
              </button>
              <button onClick={newText} title="New text file">
                <FilePlus2 size={17} />
                <span className="wide">Text file</span>
              </button>
              <button onClick={() => folderInput.current?.click()} disabled={uploading} title="Upload a folder">
                <FolderUp size={17} />
                <span className="wide">Upload folder</span>
              </button>
              <button className="primary" onClick={() => filesInput.current?.click()} disabled={uploading}>
                <Upload size={17} /> Upload
              </button>
            </div>
          )}
          {place === "trash" && nodes.length > 0 && (
            <button
              className="danger"
              onClick={() =>
                confirm(`Delete ${nodes.length} item${nodes.length === 1 ? "" : "s"} forever?`) &&
                act({ op: "purge", ids: nodes.slice(0, 500).map((n) => n.id) })
              }
            >
              Empty trash
            </button>
          )}
          <input ref={filesInput} type="file" multiple hidden onChange={pick} data-testid="files" />
          <input ref={folderInput} type="file" multiple hidden onChange={pick} {...{ webkitdirectory: "" }} />
        </div>

        {picked.length > 0 && (
          <div className="actions" role="toolbar" aria-label="Selected items">
            <b>{single ? single.name : `${picked.length} selected`}</b>
            {trashed.has(picked[0]!) ? (
              <>
                <button onClick={() => act({ op: "restore", ids: picked }, "Restored")}>
                  <RotateCcw size={15} /> Restore
                </button>
                <button
                  className="danger"
                  onClick={async () => {
                    if (confirm("Delete forever? This cannot be undone.")) {
                      await act({ op: "purge", ids: picked });
                      setSelected(new Set());
                    }
                  }}
                >
                  <Trash2 size={15} /> Delete forever
                </button>
              </>
            ) : (
              <>
                <a
                  className="button"
                  href={
                    single?.type === "file" ? `/api/files/${single.id}?download` : `/api/zip?ids=${picked.join(",")}`
                  }
                >
                  <Download size={15} /> {single?.type === "file" ? "Download" : "Download zip"}
                </a>
                {single && (
                  <button
                    onClick={async () => {
                      const name = askName("New name", single.name);
                      if (name && name !== single.name) await act({ op: "rename", id: single.id, name });
                    }}
                  >
                    <Pencil size={15} /> Rename
                  </button>
                )}
                <button
                  onClick={() => act({ op: "star", ids: picked, value: !picked.every((id) => byId.get(id)!.starred) })}
                >
                  <Star size={15} /> Star
                </button>
                <select
                  value=""
                  aria-label="Move to"
                  onChange={(e) =>
                    act({ op: "move", ids: picked, parent: e.target.value === "root" ? null : e.target.value }, "Moved")
                  }
                >
                  <option value="" disabled>
                    Move to…
                  </option>
                  <option value="root">Files</option>
                  {moveTargets.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
                {single?.type === "file" && (
                  <button
                    onClick={() => setPanel(panel === "details" ? null : "details")}
                    aria-pressed={panel === "details"}
                  >
                    <Info size={15} /> Details
                  </button>
                )}
                <button
                  onClick={async () => {
                    await act({ op: "trash", ids: picked }, "Moved to trash");
                    setSelected(new Set());
                  }}
                >
                  <Trash2 size={15} /> Trash
                </button>
              </>
            )}
          </div>
        )}

        <div className="content">
          {mode === "matrix" && place === "files" && !searching && !filter ? (
            <MatrixView rows={rows} onPick={(row, kind) => setFilter({ row, kind })} />
          ) : nodes.length === 0 ? (
            <p className="empty">{searching ? "Nothing matches that search." : EMPTY[place]}</p>
          ) : (
            (() => {
              const Items = mode === "grid" ? GridView : ListView;
              return (
                <Items
                  nodes={nodes}
                  selected={selected}
                  notes={searching ? hits : new Map()}
                  onToggle={toggle}
                  onOpen={open}
                  count={(id) => (children.get(id) ?? []).filter((n) => !n.trashed).length}
                  onAll={(on) => setSelected(new Set(on ? nodes.map((n) => n.id) : []))}
                  onDropInto={(parent, id) =>
                    void act({ op: "move", ids: picked.includes(id) ? picked : [id], parent }, "Moved")
                  }
                />
              );
            })()
          )}
        </div>
      </main>

      {panel === "agents" && (
        <AgentPanel
          scope={
            picked.length && !trashed.has(picked[0]!)
              ? { ids: picked.slice(0, 50), label: single ? single.name : `${picked.length} selected items` }
              : { ids: [], label: "all your files" }
          }
          onClose={() => setPanel(null)}
          onOpen={(id) => {
            const node = byId.get(id);
            if (node) open(node);
          }}
        />
      )}
      {panel === "details" && single?.type === "file" && (
        <Details
          node={single}
          view={view}
          onClose={() => setPanel(null)}
          onShare={async (days) => {
            try {
              await api.share(single.id, days);
              await refresh();
            } catch (error) {
              fail(error);
            }
          }}
          onUnshare={(id) => api.unshare(id).then(refresh, fail)}
          onRevert={(version) => act({ op: "revert", id: single.id, version }, "Version restored")}
        />
      )}
      {editingNode && (
        <Editor key={editingNode.id} node={editingNode} onClose={() => setEditing(null)} onSaved={refresh} />
      )}
      <UploadTray
        items={uploads}
        active={uploading}
        onStop={() => stop.current?.abort()}
        onClose={() => setUploads([])}
      />
      {dropping && (
        <div className="drop" aria-hidden="true">
          Drop to upload{trail.length ? ` to ${trail.at(-1)!.name}` : ""}
        </div>
      )}
      <div className="toast" role="status" data-show={Boolean(notice)}>
        {notice}
      </div>
    </div>
  );
}
