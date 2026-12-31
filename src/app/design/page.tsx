import type { Metadata } from "next";

export const metadata: Metadata = { title: "System design · Shardrive" };

const steps = [
  [
    "Plan",
    "The browser splits each file into 4 MB chunks and hashes them. The server reserves the chunks it does not hold and returns a signed ticket for each.",
  ],
  [
    "Send",
    "Six chunks travel at a time. Each one is checked against its SHA-256 hash, stored, and answered with a signed receipt.",
  ],
  [
    "Commit",
    "One conditional write to the workspace index makes all files visible together. If another writer got there first, the change is applied again on top.",
  ],
];

const choices = [
  [
    "No database",
    "Metadata is one compressed index per workspace in the same object store. A compare-and-swap write keeps it consistent, so there is one service to run and pay for. It suits thousands of files per workspace, not millions.",
  ],
  [
    "Receipts instead of lookups",
    "A signed receipt proves a chunk was stored. Commits need no existence checks, and an interrupted upload resumes from saved receipts.",
  ],
  ["Group commit", "Changes that arrive together on one server share a single write. This cuts cost and conflicts."],
  [
    "Safe cleanup",
    "Unused chunks wait 20 minutes, are claimed in the index, deleted, then marked. A late upload can never point at a deleted chunk.",
  ],
  [
    "Checked answers",
    "Reader agents must quote their document. A checker confirms each quote by exact match before the writer sees it.",
  ],
];

export default function Design() {
  return (
    <main className="design">
      <a href="/">Back to Shardrive</a>
      <h1>How Shardrive works</h1>
      <p className="lead">
        The Google File System separated a small metadata master from large chunk servers. Shardrive keeps that split,
        and lets an object store do the work of both.
      </p>
      <svg
        viewBox="0 0 760 250"
        role="img"
        aria-label="The browser sends chunks and commits to the server. The server writes chunks and a workspace index to the object store, and agents read documents through the server."
      >
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
            <path d="M0 0L8 4L0 8z" />
          </marker>
        </defs>
        <g className="box">
          <rect x="10" y="85" width="170" height="80" rx="8" />
          <text x="95" y="120">
            Browser
          </text>
          <text x="95" y="142" className="sub">
            split, hash, resume
          </text>
        </g>
        <g className="box">
          <rect x="295" y="85" width="170" height="80" rx="8" />
          <text x="380" y="120">
            Stateless server
          </text>
          <text x="380" y="142" className="sub">
            sign, verify, stream
          </text>
        </g>
        <g className="box">
          <rect x="580" y="15" width="170" height="80" rx="8" />
          <text x="665" y="50">
            Workspace index
          </text>
          <text x="665" y="72" className="sub">
            compare-and-swap
          </text>
        </g>
        <g className="box">
          <rect x="580" y="155" width="170" height="80" rx="8" />
          <text x="665" y="190">
            Chunks
          </text>
          <text x="665" y="212" className="sub">
            named by SHA-256
          </text>
        </g>
        <g className="line">
          <path d="M180 110H290" />
          <path d="M295 140H185" />
          <path d="M465 110L575 60" />
          <path d="M465 140L575 190" />
        </g>
        <text x="237" y="98" className="sub">
          chunks
        </text>
        <text x="237" y="162" className="sub">
          tickets, receipts
        </text>
      </svg>
      <h2>An upload in three steps</h2>
      <ol>
        {steps.map(([name, text]) => (
          <li key={name}>
            <b>{name}.</b> {text}
          </li>
        ))}
      </ol>
      <h2>Main decisions</h2>
      <dl>
        {choices.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <p>
        The same code runs on Vercel Blob, Google Cloud Storage or Amazon S3.{" "}
        <a href="https://github.com/suryavanshi-cmd/shardrive">Read the source on GitHub</a>.
      </p>
    </main>
  );
}
