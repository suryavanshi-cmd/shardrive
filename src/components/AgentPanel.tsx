"use client";

import { Check, LoaderCircle, Send, X } from "lucide-react";
import { useRef, useState } from "react";
import type { AgentEvent } from "@/lib/agents/swarm";
import { Markdown } from "./Markdown";

type Step = Extract<AgentEvent, { type: "agent" }>;
type Result = Extract<AgentEvent, { type: "result" }>;

const IDEAS = ["Compare the two storage proposals", "Summarize these documents", "What are the main risks?"];

export function AgentPanel({
  scope,
  onClose,
  onOpen,
}: {
  scope: { ids: string[]; label: string };
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [goal, setGoal] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController | null>(null);

  async function run(text: string) {
    if (text.trim().length < 3 || running) return;
    setGoal(text);
    setSteps([]);
    setResult(null);
    setError("");
    setRunning(true);
    const controller = new AbortController();
    stop.current = controller;
    try {
      const response = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal: text, ids: scope.ids }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error((await response.json()).error.message);
      let buffer = "";
      let finished = false;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const events = buffer.split("\n\n");
        buffer = events.pop()!;
        for (const raw of events) {
          const event = JSON.parse(raw.slice(6)) as AgentEvent;
          if (event.type === "agent") setSteps((old) => [...old.filter((s) => s.id !== event.id), event]);
          else if (event.type === "result") {
            finished = true;
            setResult(event);
          } else throw new Error(event.message);
        }
      }
      if (!finished) throw new Error("The connection closed before the answer was ready. Please try again.");
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const order = ["planner", "retriever", "reader", "checker", "writer"];
  const sorted = [...steps].sort(
    (a, b) => order.indexOf(a.id.split("-")[0]!) - order.indexOf(b.id.split("-")[0]!) || a.id.localeCompare(b.id),
  );

  return (
    <aside className="panel agents" aria-label="Document agents">
      <header>
        <h2>Ask your documents</h2>
        <button className="icon" onClick={() => (stop.current?.abort(), onClose())} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      <p className="muted">Searching {scope.label}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(goal);
        }}
      >
        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void run(goal);
            }
          }}
          rows={3}
          maxLength={1000}
          placeholder="Ask, summarize, compare or extract"
          aria-label="Your question"
        />
        {running ? (
          <button type="button" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="primary" disabled={goal.trim().length < 3}>
            <Send size={15} /> Ask
          </button>
        )}
      </form>
      {!steps.length && !error && (
        <div className="ideas">
          {IDEAS.map((idea) => (
            <button key={idea} onClick={() => run(idea)}>
              {idea}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <ol className="steps" aria-live="polite">
        {sorted.map((step) => (
          <li key={step.id} data-status={step.status}>
            {step.status === "running" ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
            <div>
              <b>{step.role}</b> <span>{step.detail ?? step.label}</span>
            </div>
            {step.ms !== undefined && (
              <time>{step.ms < 1000 ? `${step.ms} ms` : `${(step.ms / 1000).toFixed(1)} s`}</time>
            )}
          </li>
        ))}
      </ol>
      {result && (
        <article>
          <Markdown
            text={result.answer}
            onCite={(n) =>
              document.getElementById(`source-${n}`)?.scrollIntoView({ block: "center", behavior: "smooth" })
            }
          />
          {result.citations.length > 0 && (
            <>
              <h3>Sources</h3>
              <ol className="sources">
                {result.citations.map((c) => (
                  <li key={c.n} id={`source-${c.n}`}>
                    <button onClick={() => onOpen(c.doc)}>
                      <b>{c.n}</b> {c.name}
                    </button>
                    <q>{c.quote}</q>
                  </li>
                ))}
              </ol>
            </>
          )}
          <p className="muted">
            {result.mode === "ai"
              ? `Written with ${result.model}. Quotes were matched to your files.`
              : "Exact quotes from your files. No AI model was used."}
          </p>
        </article>
      )}
    </aside>
  );
}
