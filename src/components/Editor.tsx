"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/client";
import { bytes, isEditable, newest } from "@/lib/format";
import type { PublicNode } from "@/lib/types";
import { saveText } from "@/lib/uploader";
import { Markdown } from "./Markdown";

export function Editor({ node, onClose, onSaved }: { node: PublicNode; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [binary, setBinary] = useState(false);
  const [saving, setSaving] = useState(false);
  const editable = isEditable(node) && !binary;
  const version = newest(node);
  const [base, setBase] = useState(version.id);
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [status, setStatus] = useState("");
  const [clash, setClash] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const dirty = text !== null && text !== saved;
  const url = `/api/files/${node.id}`;

  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    if (!editable) return;
    fetch(`${url}?v=${base}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("The file could not be opened");
        let value: string;
        try {
          value = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await r.arrayBuffer());
        } catch {
          // Saving a file in another encoding would damage it, so it stays read-only.
          setBinary(true);
          return;
        }
        setText(value);
        setSaved(value);
      })
      .catch((error) => setStatus(error.message));
    // The first version is loaded once; later saves update state directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(from = base) {
    if (text === null || saving) return;
    setSaving(true);
    setStatus("Saving…");
    try {
      const result = await saveText(node.id, node.name, from, text, version.mime);
      setBase(result.version);
      setSaved(text);
      setClash(null);
      setStatus("Saved as a new version");
      onSaved();
    } catch (error) {
      const latest =
        error instanceof ApiError && error.code === "stale_version" && (error.details as { latest?: string })?.latest;
      if (latest) setClash(latest);
      setStatus((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const close = () => {
    if (!dirty || confirm("Close without saving your changes?")) onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="editor"
      aria-label={node.name}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault();
          if (editable && dirty) void save();
        }
      }}
    >
      <header>
        <h2>{node.name}</h2>
        <span className="muted" role="status">
          {status || bytes(version.size)}
        </span>
        {clash && (
          <button disabled={saving} onClick={() => save(clash)}>
            Save mine as the newest
          </button>
        )}
        {editable && /\.mdx?$/i.test(node.name) && (
          <button onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</button>
        )}
        {editable && (
          <button className="primary" disabled={!dirty || saving} onClick={() => save()}>
            Save
          </button>
        )}
        <a className="button" href={`${url}?download`}>
          Download
        </a>
        <button className="icon" onClick={close} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      {editable ? (
        text === null ? (
          <p className="empty">Opening…</p>
        ) : preview ? (
          <div className="page">
            <Markdown text={text} />
          </div>
        ) : (
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            aria-label={`Contents of ${node.name}`}
          />
        )
      ) : (
        <Preview url={`${url}?v=${version.id}`} name={node.name} mime={version.mime} />
      )}
    </dialog>
  );
}

export function Preview({ url, name, mime }: { url: string; name: string; mime: string }) {
  if (/^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(mime))
    return (
      <div className="stage">
        <img src={url} alt={name} />
      </div>
    );
  if (mime === "application/pdf") return <iframe src={url} title={name} />;
  if (mime.startsWith("video/"))
    return (
      <div className="stage">
        <video src={url} controls />
      </div>
    );
  if (mime.startsWith("audio/"))
    return (
      <div className="stage">
        <audio src={url} controls />
      </div>
    );
  return <p className="empty">There is no preview for this type of file. Download it to open it.</p>;
}
