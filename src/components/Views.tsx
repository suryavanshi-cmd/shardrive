"use client";

import {
  Archive,
  Code2,
  Database,
  File,
  FileText,
  Film,
  Folder,
  Image as ImageIcon,
  NotebookText,
  Star,
} from "lucide-react";
import { Fragment } from "react";
import { bytes, type Kind, KINDS, kindOf, newest, plural, when } from "@/lib/format";
import type { PublicNode } from "@/lib/types";

const icons: Record<Kind, typeof File> = {
  Documents: FileText,
  Text: NotebookText,
  Data: Database,
  Code: Code2,
  Images: ImageIcon,
  Media: Film,
  Archives: Archive,
  Other: File,
};

export function NodeIcon({ node, size = 20 }: { node: PublicNode; size?: number }) {
  if (node.type === "folder") return <Folder size={size} className="folder" aria-hidden />;
  const Icon = icons[kindOf(node.name)];
  return <Icon size={size} aria-hidden />;
}

export interface ItemProps {
  nodes: PublicNode[];
  selected: Set<string>;
  notes: Map<string, string>;
  count: (id: string) => number;
  onToggle: (id: string, only: boolean) => void;
  onOpen: (node: PublicNode) => void;
  onAll: (on: boolean) => void;
  onDropInto: (target: string, dragged: string) => void;
}

const drag = (node: PublicNode, onDropInto: ItemProps["onDropInto"]) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => e.dataTransfer.setData("application/x-shardrive", node.id),
  ...(node.type === "folder" && {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes("application/x-shardrive")) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData("application/x-shardrive");
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      if (id !== node.id) onDropInto(node.id, id);
    },
  }),
});

export function ListView({ nodes, selected, notes, count, onToggle, onOpen, onAll, onDropInto }: ItemProps) {
  return (
    <table className="list">
      <thead>
        <tr>
          <th>
            <input
              type="checkbox"
              aria-label="Select all"
              checked={nodes.length > 0 && nodes.every((n) => selected.has(n.id))}
              onChange={(e) => onAll(e.target.checked)}
            />
          </th>
          <th>Name</th>
          <th>Size</th>
          <th>Changed</th>
          <th>Versions</th>
        </tr>
      </thead>
      <tbody>
        {nodes.map((node) => (
          <tr
            key={node.id}
            data-selected={selected.has(node.id)}
            onClick={() => onToggle(node.id, true)}
            onDoubleClick={() => onOpen(node)}
            {...drag(node, onDropInto)}
          >
            <td onClick={(e) => e.stopPropagation()}>
              <input
                type="checkbox"
                aria-label={`Select ${node.name}`}
                checked={selected.has(node.id)}
                onChange={() => onToggle(node.id, false)}
              />
            </td>
            <td>
              <div className="name">
                <NodeIcon node={node} />
                <span>
                  <button onClick={(e) => (e.stopPropagation(), onOpen(node))}>{node.name}</button>
                  {notes.has(node.id) && <small className="muted">{notes.get(node.id)}</small>}
                </span>
                {node.starred && <Star size={14} className="star" aria-label="Starred" />}
              </div>
            </td>
            <td>{node.type === "folder" ? plural(count(node.id), "item") : bytes(newest(node).size)}</td>
            <td suppressHydrationWarning>{when(node.updated)}</td>
            <td>{node.type === "file" ? node.versions.length : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function GridView({ nodes, selected, count, onToggle, onOpen, onDropInto }: ItemProps) {
  return (
    <ul className="grid">
      {nodes.map((node) => {
        const version = node.type === "file" ? newest(node) : null;
        const thumb = version && version.size < 3_000_000 && /^image\/(png|jpeg|gif|webp|avif)$/.test(version.mime);
        return (
          <li
            key={node.id}
            data-selected={selected.has(node.id)}
            onClick={() => onToggle(node.id, true)}
            onDoubleClick={() => onOpen(node)}
            {...drag(node, onDropInto)}
          >
            <div className="thumb">
              {thumb ? (
                <img src={`/api/files/${node.id}?v=${version.id}`} alt="" loading="lazy" draggable={false} />
              ) : (
                <NodeIcon node={node} size={38} />
              )}
            </div>
            <button onClick={(e) => (e.stopPropagation(), onOpen(node))} title={node.name}>
              {node.name}
            </button>
            <small className="muted">{version ? bytes(version.size) : plural(count(node.id), "item")}</small>
            <input
              type="checkbox"
              aria-label={`Select ${node.name}`}
              checked={selected.has(node.id)}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggle(node.id, false)}
            />
          </li>
        );
      })}
    </ul>
  );
}

export interface MatrixRow {
  id: string | null;
  name: string;
  files: PublicNode[];
}

export function MatrixView({ rows, onPick }: { rows: MatrixRow[]; onPick: (row: MatrixRow, kind: Kind) => void }) {
  const used = KINDS.filter((kind) => rows.some((row) => row.files.some((f) => kindOf(f.name) === kind)));
  const size = (files: PublicNode[]) => files.reduce((sum, f) => sum + newest(f).size, 0);
  const cell = (row: MatrixRow, kind: Kind) => row.files.filter((f) => kindOf(f.name) === kind);
  const max = Math.max(1, ...rows.flatMap((row) => used.map((kind) => size(cell(row, kind)))));
  if (!used.length)
    return <p className="empty">Add files to see how your storage is spread across folders and types.</p>;
  return (
    <div
      className="matrix"
      style={{ gridTemplateColumns: `minmax(130px, 1.4fr) repeat(${used.length}, minmax(92px, 1fr))` }}
    >
      <span />
      {used.map((kind) => (
        <b key={kind}>{kind}</b>
      ))}
      {rows.map((row) => (
        <Fragment key={row.id ?? "here"}>
          <b className="side" title={row.name}>
            {row.name}
          </b>
          {used.map((kind) => {
            const files = cell(row, kind);
            if (!files.length) return <span key={kind} className="blank" />;
            const heat = 12 + Math.round(70 * Math.sqrt(size(files) / max));
            return (
              <button
                key={kind}
                style={{ "--heat": `${heat}%` } as React.CSSProperties}
                data-hot={heat > 52}
                onClick={() => onPick(row, kind)}
                aria-label={`${files.length} ${kind} files in ${row.name}`}
              >
                <b>{files.length}</b>
                {bytes(size(files))}
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
