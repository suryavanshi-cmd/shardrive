import type { PublicNode, PublicVersion } from "./types";

export const KINDS = ["Documents", "Text", "Data", "Code", "Images", "Media", "Archives", "Other"] as const;
export type Kind = (typeof KINDS)[number];

const byExt: [Kind, RegExp][] = [
  ["Documents", /\.(pdf|docx?|odt|rtf|pptx?|key|epub)$/i],
  ["Data", /\.(csv|tsv|xlsx?|json|parquet|xml|ya?ml|sqlite|db)$/i],
  ["Code", /\.(js|jsx|ts|tsx|py|java|kt|go|rs|rb|php|c|h|cpp|cs|swift|sql|sh|html?|css|tf|proto|graphql|toml)$/i],
  ["Text", /\.(txt|md|mdx|log)$/i],
  ["Images", /\.(png|jpe?g|gif|webp|avif|svg|bmp|heic|ico)$/i],
  ["Media", /\.(mp4|mov|webm|mkv|mp3|wav|m4a|ogg|flac)$/i],
  ["Archives", /\.(zip|tar|gz|tgz|7z|rar|bz2)$/i],
];

export const newest = (node: PublicNode): PublicVersion => node.versions[node.versions.length - 1]!;

export const kindOf = (name: string): Kind => byExt.find(([, pattern]) => pattern.test(name))?.[0] ?? "Other";

export const isEditable = (node: PublicNode) =>
  newest(node).size < 1_000_000 && (["Text", "Code"].includes(kindOf(node.name)) || /\.(csv|tsv|json|xml|ya?ml)$/i.test(node.name));

export function bytes(size: number) {
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function when(at: number) {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
