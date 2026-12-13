"use client";

import { useEffect, useState } from "react";
import type { AgentTrace, TraceStep } from "@/lib/types";
import { accessToken, currentUser } from "@/lib/backend";
import { fmtCost, stringifyValue } from "@/lib/format";

/**
 * Fork & re-run: branch the trace at the selected step, optionally edit
 * that step's result, and re-run the agent with mocked tools. Recorded
 * results replay exactly; unrecorded calls are simulated and labeled.
 */
export default function ForkPanel({
  trace,
  step,
  onForkResult,
}: {
  trace: AgentTrace;
  step: TraceStep;
  onForkResult: (fork: AgentTrace) => void;
}) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [edited, setEdited] = useState("");
  const [useEdited, setUseEdited] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [meta, setMeta] = useState<string | null>(null);

  useEffect(() => {
    setEdited(stringifyValue(step.output ?? null));
    setUseEdited(false);
    setError(null);
    setPending(false);
  }, [step.id, step.output]);

  useEffect(() => {
    let alive = true;
    currentUser().then((u) => {
      if (alive) setSignedIn(!!u);
    });
    return () => {
      alive = false;
    };
  }, []);

  const run = async () => {
    setLoading(true);
    setError(null);
    setPending(false);
    setMeta(null);
    try {
      let editedResult: unknown;
      if (useEdited) {
        try {
          editedResult = JSON.parse(edited);
        } catch {
          editedResult = edited;
        }
      }
      const token = await accessToken();
      if (!token) {
        setSignedIn(false);
        throw new Error("Sign in to run a fork re-run.");
      }
      const res = await fetch("/api/fork-rerun", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          trace,
          forkStepIndex: step.index,
          ...(useEdited ? { editedResult } : {}),
          ...(systemPrompt.trim() ? { systemPrompt: systemPrompt.trim() } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.trace) {
        setPending(Boolean(body?.pending));
        throw new Error(body?.error ?? "Fork re-run failed. Try again.");
      }
      setMeta(
        `${body.modelCalls} model call(s) · ${fmtCost(body.costUsd ?? 0)} · ${body.remaining} re-run(s) left this hour`,
      );
      onForkResult(body.trace as AgentTrace);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fork re-run failed. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="panel ai-panel">
      <div className="ai-head">
        <h3 className="panel-title" style={{ margin: 0 }}>
          Fork &amp; re-run
        </h3>
        <span className="badge ai-badge">counterfactual</span>
        <span style={{ flex: 1 }} />
        <button
          className="btn small primary"
          onClick={run}
          disabled={loading || !signedIn}
          title={signedIn ? undefined : "Sign in to run a fork re-run"}
        >
          {loading ? "Re-running…" : `Fork from step #${step.index + 1} & re-run`}
        </button>
      </div>
      <p className="ai-hint">
        Branch this run at <strong>#{step.index + 1} {step.name}</strong>, change one thing,
        and re-run the agent from there. Tools are mocked from the recording — exact matches
        replay (<span className="source-tag recorded">recorded</span>), anything new is{" "}
        <span className="source-tag simulated">simulated</span> and labeled. Nothing executes
        for real. The result opens as a diff against the original.
        {!signedIn && signedIn !== null ? " Sign in (top right) to run — 5 per hour, free." : ""}
      </p>

      <label className="ai-hint" style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={useEdited}
          onChange={(e) => setUseEdited(e.target.checked)}
        />
        Edit this step&apos;s result before re-running
        {step.error ? " (e.g. replace the error with the result it should have returned)" : ""}
      </label>
      {useEdited && (
        <textarea
          className="io fork-editor"
          value={edited}
          onChange={(e) => setEdited(e.target.value)}
          aria-label="Edited step result (JSON or text)"
          spellCheck={false}
        />
      )}
      <details className="code-preview">
        <summary>Custom system prompt (optional)</summary>
        <textarea
          className="io fork-editor"
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          placeholder="Leave empty for the default re-run instructions…"
          aria-label="Custom system prompt"
          spellCheck={false}
        />
      </details>

      {error && (
        <p className="ai-error" role="alert">
          {pending ? "⏳ " : ""}
          {error}
        </p>
      )}
      {meta && <div className="ai-meta"><span>{meta}</span></div>}
    </div>
  );
}
