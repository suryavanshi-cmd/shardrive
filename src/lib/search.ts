import type { Engine } from "./engine";
import { extractText, textKind } from "./extract";
import { isTrashed, latest } from "./tree";
import type { Node, Workspace } from "./types";

const MAX_DOCS = 80;

export interface Passage {
  doc: string;
  name: string;
  index: number;
  text: string;
}

export const tokenize = (text: string) =>
  (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  ).map((t) => (t.length > 4 ? t.replace(/(ing|ed|es|s)$/, "") : t));

const STOP = new Set(
  "the a an and or of to in is are was be it its this that for on with as at by from what which who how why when do does did can i you we my our your me about all any tell give please".split(
    " ",
  ),
);

export const queryTerms = (text: string) => [...new Set(tokenize(text).filter((t) => !STOP.has(t)))];

export function split(doc: string, name: string, text: string, size = 900): Passage[] {
  const out: Passage[] = [];
  let buffer = "";
  const push = () => {
    if (buffer.trim()) out.push({ doc, name, index: out.length, text: buffer.trim() });
    buffer = "";
  };
  for (const block of text.replace(/\r/g, "").split(/\n\s*\n/)) {
    for (let i = 0; i < block.length; i += size) {
      const piece = block.slice(i, i + size);
      if (buffer.length + piece.length > size) push();
      buffer += `${buffer ? "\n\n" : ""}${piece}`;
    }
  }
  push();
  return out;
}

export function bm25(passages: Passage[], query: string) {
  const terms = queryTerms(query);
  if (!terms.length || !passages.length) return [];
  const docs = passages.map((p) => {
    const counts = new Map<string, number>();
    const tokens = tokenize(`${p.name} ${p.text}`);
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    return { counts, length: tokens.length };
  });
  const average = docs.reduce((sum, d) => sum + d.length, 0) / docs.length;
  const frequency = new Map(terms.map((t) => [t, docs.filter((d) => d.counts.has(t)).length]));
  return passages
    .map((passage, i) => {
      const { counts, length } = docs[i]!;
      let score = 0;
      for (const term of terms) {
        const tf = counts.get(term) ?? 0;
        if (!tf) continue;
        const df = frequency.get(term)!;
        const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
        score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * length) / average));
      }
      return { passage, score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score);
}

// Reciprocal rank fusion rewards passages that several queries agree on.
export function fuse(rankings: { passage: Passage; score: number }[][]) {
  const scores = new Map<Passage, number>();
  for (const ranking of rankings) {
    ranking.slice(0, 50).forEach(({ passage }, i) => scores.set(passage, (scores.get(passage) ?? 0) + 1 / (60 + i)));
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([passage]) => passage);
}

export async function mapLimit<T, R>(items: T[], limit: number, run: (item: T, index: number) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await run(items[i]!, i);
      }
    }),
  );
  return out;
}

export async function loadDocs(engine: Engine, ws: Workspace, ids: string[] = []) {
  const meta = await engine.log.read(ws);
  const wanted = new Set(ids);
  const inside = (node: Node) => {
    if (!wanted.size) return true;
    for (let n: Node | undefined = node; n; n = n.parent ? meta.nodes[n.parent] : undefined)
      if (wanted.has(n.id)) return true;
    return false;
  };
  const readable = Object.values(meta.nodes)
    .filter((n) => n.type === "file" && !isTrashed(meta, n) && textKind(n, latest(n)) && inside(n))
    .sort((a, b) => b.updated - a.updated);
  const nodes = readable.slice(0, MAX_DOCS);
  const texts = await mapLimit(nodes, 6, (node) => extractText(engine, ws, node));
  const docs = nodes.map((node, i) => ({ id: node.id, name: node.name, text: texts[i]! })).filter((d) => d.text.trim());
  return { docs, skipped: readable.length - nodes.length };
}

export async function searchContent(engine: Engine, ws: Workspace, query: string) {
  const { docs } = await loadDocs(engine, ws);
  const hits = bm25(
    docs.flatMap((d) => split(d.id, d.name, d.text)),
    query,
  );
  const seen = new Set<string>();
  const terms = queryTerms(query);
  return hits
    .filter(({ passage }) => !seen.has(passage.doc) && seen.add(passage.doc))
    .slice(0, 30)
    .map(({ passage }) => {
      const lower = passage.text.toLowerCase();
      const at = Math.max(
        0,
        Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), passage.text.length) - 50,
      );
      const from = at >= passage.text.length - 51 ? 0 : at;
      return {
        id: passage.doc,
        snippet: passage.text
          .slice(from, from + 180)
          .replace(/\s+/g, " ")
          .trim(),
      };
    });
}
