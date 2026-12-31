# Shardrive

A document platform inspired by the Google File System. Files are split into 4 MB chunks, stored once, versioned and served from any object store. A small team of agents answers questions about the documents with checked quotes.

**Live demo:** https://shardrive.vercel.app

## Features

- Parallel upload of many files or whole folders, with resume after an interruption
- Deduplication by content across files and versions
- List, grid and matrix views, with search across names and contents
- Text editor with conflict detection and up to 20 versions per file
- Trash, stars, expiring share links, byte-range streaming and streamed zip downloads
- Document agents: planner, retriever, parallel readers, quote checker and writer

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>split, hash, resume] -->|chunks| S[Stateless server<br/>sign, verify, stream]
  S -->|tickets, receipts| B
  S -->|compare-and-swap| M[(Workspace index)]
  S -->|SHA-256 names| C[(Chunks)]
  S --> A[Agents]
  A --> G[AI Gateway]
```

There is no database. Each workspace has one compressed index in the object store, updated with conditional writes. The reasoning, failure cases and limits are in [docs/DESIGN.md](docs/DESIGN.md).

## Run it

```bash
npm install
npm run dev
```

Files go to `.data/`. Copy `.env.example` to `.env.local` to change settings.

```bash
npm test
```

## Deploy

| Target | Storage | How |
| --- | --- | --- |
| Vercel | Vercel Blob | Import the repository and connect a **private** Blob store |
| Google Cloud | Cloud Storage | `PROJECT=... BUCKET=... ./scripts/deploy-gcp.sh` |
| Any container host | Amazon S3 | Build the `Dockerfile`, set `STORAGE_DRIVER=s3`, `S3_BUCKET` and `AWS_REGION`, and attach a role that can read, write, list and delete objects |

On S3, add a lifecycle rule that deletes objects under `guest/` after two days. Vercel Blob and the Google Cloud script handle this already.

On Vercel the agents use the AI Gateway, which needs a payment card on the account before its free credit works. Without it they answer with exact quotes.

Set `OWNER_KEY` to turn on the permanent owner workspace.

## Test coverage

The engine tests cover competing writers, resume, quotas, corruption and garbage collection. The storage contract runs against memory, the file system and an S3 emulator. The Google Cloud Storage driver is type-checked but has no automated test yet.
