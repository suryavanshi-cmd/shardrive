import { describe, expect, it } from "vitest";
import type { Model } from "@/lib/agents/model";
import { type AgentEvent, quoteExists, runSwarm } from "@/lib/agents/swarm";
import { bm25, split, tokenize } from "@/lib/search";

const docs = [
  {
    id: "a",
    name: "A.md",
    text: "Proposal A costs 18 dollars per month. Migration takes about two weeks for the team.",
  },
  {
    id: "b",
    name: "B.md",
    text: "Proposal B costs 95 dollars per month. Migration takes about eight weeks for the team.",
  },
];

const run = async (goal: string, model: Model | null) => {
  const events: AgentEvent[] = [];
  await runSwarm(goal, docs, model, (e) => events.push(e));
  const result = events.at(-1);
  if (result?.type !== "result") throw new Error("No result");
  return { events, result };
};

const fake = (quote: string, answer: string): Model => ({
  name: "fake",
  json: async (_s, _p, schema) =>
    schema.parse(
      schema.safeParse({ task: "answer", queries: ["cost"] }).success
        ? { task: "answer", queries: ["cost"] }
        : { findings: [{ point: "cost", quote }] },
    ) as never,
  text: async () => answer,
});

describe("agent swarm", () => {
  it("answers with exact quotes when no model is available", async () => {
    const { result } = await run("How much does proposal A cost?", null);
    expect(result.mode).toBe("extractive");
    expect(result.answer).toContain("18 dollars");
    for (const c of result.citations) expect(quoteExists(c.quote, docs.find((d) => d.id === c.doc)!.text)).toBe(true);
  });

  it("starts one reader per document", async () => {
    const { events } = await run("Compare the proposals", null);
    const readers = events.filter((e) => e.type === "agent" && e.status === "done" && e.id.startsWith("reader-"));
    expect(readers).toHaveLength(2);
  });

  it("compares the documents that match, with their key facts", async () => {
    const other = { id: "c", name: "Notes.txt", text: "The canteen menu changes every Monday and Thursday." };
    const events: AgentEvent[] = [];
    await runSwarm("Compare the proposals", [...docs, other], null, (e) => events.push(e));
    const result = events.at(-1);
    if (result?.type !== "result") throw new Error("No result");
    expect(new Set(result.citations.map((c) => c.doc))).toEqual(new Set(["a", "b"]));
    expect(result.answer).toContain("95 dollars");
  });

  it("drops invented quotes", async () => {
    const { result } = await run("cost", fake("Proposal A is completely free", "It is free [1]"));
    expect(result.citations).toEqual([]);
    expect(result.answer).toMatch(/could not find/);
  });

  it("removes citation numbers that do not exist", async () => {
    const { result } = await run("cost", fake("dollars per month", "It costs money [1] and more [9]"));
    expect(result.mode).toBe("ai");
    expect(result.answer).not.toContain("[9]");
  });

  it("falls back when the model fails", async () => {
    const broken: Model = {
      name: "broken",
      json: () => Promise.reject(new Error("down")),
      text: () => Promise.reject(new Error("down")),
    };
    expect((await run("What does proposal B cost?", broken)).result.mode).toBe("extractive");
  });

  it("says so when nothing matches", async () => {
    expect((await run("zebra migration habitat?", null)).result.answer).not.toContain("zebra");
    expect((await run("xylophone", null)).result.citations).toEqual([]);
  });
});

describe("search", () => {
  it("handles Marathi text", () => {
    const passages = split("x", "x.txt", "पुणे येथे साठवण केंद्र आहे.\n\nनाशिक येथे द्राक्षे आहेत.");
    expect(tokenize("साठवण केंद्र")).toHaveLength(2);
    expect(bm25(passages, "साठवण")[0]!.passage.text).toContain("पुणे");
  });
});
