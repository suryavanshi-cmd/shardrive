# Design

## Goals

1. Upload many files at once and survive a dropped connection.
2. Never show a half-written file and never lose a concurrent change.
3. Run on free tiers with one stateful service.

Not goals: real-time co-editing, millions of files in one workspace, or multi-region writes.

## Data model

```
{workspace}/meta.json.gz          index: tree, versions, share links, cleanup state
{workspace}/chunks/ab/abcd...     chunk content, named by SHA-256
system/signing-key                created once by the first instance
```

Files up to 2 KB live inside the index, so small notes need no chunk.

## Upload protocol

1. **Plan.** The client sends hashes. The server reserves the missing chunks in the index, checks the quota and returns an HMAC ticket for each one. Tickets last 15 minutes and are renewed while the upload makes progress.
2. **Send.** The client sends chunks in parallel. The server verifies the hash, stores the chunk and returns an HMAC receipt.
3. **Commit.** The client sends the file list and receipts. One conditional write makes every file visible.

Receipts are kept in the browser for 20 hours. After an interruption the client plans again and sends only what has no receipt.

Chunks are 4 MB because Vercel Functions accept request bodies up to 4.5 MB. Sending chunks through the server costs bandwidth, but it verifies every byte and behaves the same on every storage provider.

## Consistency

The index is read with its ETag and written back only if the ETag still matches. A lost race reloads the index, applies the change again and retries with jitter. Changes are pure functions over the index, so repeating them is safe.

Changes that reach one instance together share a write. Each runs on its own copy, so a failed change does not affect its neighbours.

## Garbage collection

Liveness is computed from the tree at each commit. There are no stored reference counts to drift.

1. Unreferenced chunks are marked dead and wait 20 minutes, which is longer than a ticket lives. A new upload of the same content revives them.
2. A sweep moves expired chunks to `sweeping` with a conditional write. Commits that need them are refused.
3. The objects are deleted and a tombstone is stored. Receipts older than the tombstone are refused.

Without step 3, a client could upload a chunk, wait for the sweep, then commit a file that points to nothing.

Reservations work like a write-ahead intent log. Every stored chunk was reserved first, so an abandoned upload is found from the index after 26 hours, without listing the bucket. Reserved and dead chunks count against the quota.

## Agents

| Agent | Work | Uses a model |
| --- | --- | --- |
| Planner | Picks the task and writes searches | Yes |
| Retriever | BM25 for each search, merged with reciprocal rank fusion | No |
| Readers | One per document, up to 6, three at a time | Yes |
| Checker | Confirms each quote by exact match with the source | No |
| Writer | Answers from confirmed evidence and cites it | Yes |

Agents have no tools and cannot change files, which limits what a malicious document can do. If the model is unavailable, each agent uses a local method and the answer is labelled as quotes only. Quotes are checked. The wording around them is not.

## Security

- Sessions, tickets, receipts and share links are HMAC-signed with separate purposes.
- Uploaded HTML and SVG never run: text is served as `text/plain` and unknown types download.
- Writes need a same-origin request and a `SameSite` cookie.
- Demo workspaces have a storage quota, limits per visitor and per day, and automatic expiry.

## Lessons from production

The first deployment found two faults that local tests could not:

- Vercel Blob returned weak ETags on compressed downloads, and its conditional writes refuse those. The driver now asks for uncompressed responses.
- Two instances started together. The loser of the race to create the signing key read it before it was visible. It now waits and retries.

## Limits

- Every index change rewrites the index. This is fine for about 5,000 items per workspace. Beyond that, split the index by folder or move it to a database.
- Rate limits are kept in memory per instance. A public service at scale needs a shared limiter.
- Content search reads the 80 most recently changed documents. A larger service needs a stored index.
- There is one owner workspace and there are demo workspaces, but no user accounts.
