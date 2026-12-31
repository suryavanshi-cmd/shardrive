import type { UploadFile } from "./types";

const samples: Record<string, string> = {
  "Welcome.md": `# Welcome to Shardrive

This is a private demo workspace. It is deleted automatically within two days.

Things to try:

- Drop several files or a whole folder anywhere on the page.
- Upload the same file twice. The second copy uses no extra storage.
- Open this file, edit it and save. Every save becomes a version you can restore.
- Switch between list, grid and matrix views.
- Ask the document agents: "Compare the two storage proposals".
`,
  "Proposals/Storage proposal A.md": `# Proposal A: Managed object storage

Summary: keep every file chunk in a managed object store and pay only for what is used.

The estimated cost is 18 dollars per month at 500 GB. Durability is handled by the provider. The team needs about two weeks to migrate.

Main risk: outbound traffic is billed, so a popular shared file can raise the cost suddenly.
`,
  "Proposals/Storage proposal B.md": `# Proposal B: Self-hosted storage cluster

Summary: run three storage servers with triple replication.

The estimated cost is 95 dollars per month, independent of traffic. The team needs about eight weeks to migrate and must handle disk failures.

Main risk: nobody on the team has run a replicated cluster in production.
`,
  "Data/regions.csv": `region,files,storage_gb\nMumbai,48210,212\nPune,30155,134\nNashik,9120,41\nNagpur,7044,29\n`,
};

export const sampleFiles = (): UploadFile[] =>
  Object.entries(samples).map(([path, body]) => ({
    path: path.split("/"),
    size: Buffer.byteLength(body),
    mime: path.endsWith(".csv") ? "text/csv" : "text/markdown",
    chunks: [],
    inline: Buffer.from(body).toString("base64"),
  }));
