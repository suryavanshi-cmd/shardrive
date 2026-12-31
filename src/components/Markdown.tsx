import { Fragment, type ReactNode } from "react";

// A tiny renderer that builds React nodes only, so document text can never inject HTML.
function inline(text: string, onCite?: (n: number) => void): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4)
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>;
    const cite = onCite && part.match(/^\[(\d+)\]$/);
    if (cite) {
      return (
        <button
          key={i}
          type="button"
          className="cite"
          onClick={() => onCite(Number(cite[1]))}
          aria-label={`Source ${cite[1]}`}
        >
          {cite[1]}
        </button>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function Markdown({ text, onCite }: { text: string; onCite?: (n: number) => void }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length)
      blocks.push(
        <ul key={blocks.length}>
          {list.map((item, i) => (
            <li key={i}>{inline(item, onCite)}</li>
          ))}
        </ul>,
      );
    list = [];
  };
  for (const line of text.split("\n")) {
    const bullet = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    const heading = line.match(/^(#{1,4})\s+(.*)/);
    if (bullet) {
      list.push(bullet[1]!);
      continue;
    }
    flush();
    if (heading) {
      const Tag = heading[1]!.length === 1 ? "h2" : "h3";
      blocks.push(<Tag key={blocks.length}>{inline(heading[2]!, onCite)}</Tag>);
    } else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line, onCite)}</p>);
  }
  flush();
  return <div className="markdown">{blocks}</div>;
}
