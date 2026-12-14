"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AgentTrace, traceTotals } from "@/lib/types";
import { SAMPLE_TRACES } from "@/lib/samples";
import { analyzeTrace } from "@/lib/findings";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import {
  backend,
  deleteRun,
  listSavedRuns,
  saveRun,
  shareRun,
  type SavedTrace,
  type SessionUser,
} from "@/lib/backend";
import { sharePath } from "@/lib/share";
import ImportPanel from "@/components/ImportPanel";
import ReplayView from "@/components/ReplayView";
import DiffView from "@/components/DiffView";
import AuthPanel from "@/components/AuthPanel";

type View =
  | { type: "home" }
  | { type: "replay"; traceId: string }
  | { type: "diff"; aId: string; bId: string };

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
        <path
          d="M3 15.5c2.5 0 2.5-7 5-7s2.5 7 5 7 2.5-7 5-7 2 4.5 3 4.5"
          stroke="#fff"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle cx="20.4" cy="12.5" r="1.7" fill="#fff" />
      </svg>
    </span>
  );
}

function TraceCard({ trace, onOpen }: { trace: AgentTrace; onOpen: () => void }) {
  const totals = traceTotals(trace);
  const findings = useMemo(() => analyzeTrace(trace), [trace]);
  return (
    <button className="sample-card" onClick={onOpen}>
      <span className={`badge ${trace.outcome}`}>{trace.outcome}</span>
      <h3>{trace.name}</h3>
      <p>{trace.description ?? "Imported trace — open to replay and diagnose."}</p>
      <span className="card-stats">
        <span>
          <b>{totals.steps}</b> steps
        </span>
        <span>
          <b>{fmtDuration(totals.durationMs)}</b>
        </span>
        <span>
          <b>{fmtTokens(totals.totalTokens)}</b> tokens
        </span>
        <span>
          <b>{fmtCost(totals.costUsd)}</b>
        </span>
        <span>
          <b>{findings.length}</b> finding{findings.length === 1 ? "" : "s"}
        </span>
      </span>
      <span className="card-cta">Replay this run →</span>
    </button>
  );
}

export default function Home() {
  const [traces, setTraces] = useState<SavedTrace[]>(SAMPLE_TRACES);
  const [view, setView] = useState<View>({ type: "home" });
  const [diffA, setDiffA] = useState(SAMPLE_TRACES[0].id);
  const [diffB, setDiffB] = useState(SAMPLE_TRACES[2].id);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [savedLoading, setSavedLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  const byId = (id: string) => traces.find((t) => t.id === id);
  const imported = traces.filter((t) => !t.isSample && !t.savedId);
  const saved = traces.filter((t) => t.savedId);

  const refreshSaved = useCallback(async () => {
    setSavedLoading(true);
    try {
      const runs = await listSavedRuns();
      setTraces((prev) => [...prev.filter((t) => !t.savedId), ...runs]);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not load your saved runs.");
    } finally {
      setSavedLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      refreshSaved();
    } else {
      setTraces((prev) => prev.filter((t) => !t.savedId));
    }
  }, [user, refreshSaved]);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 6000);
  };

  const handleSave = async (trace: SavedTrace) => {
    setActionBusy("save");
    try {
      const savedTrace = await saveRun(trace);
      setTraces((prev) => [...prev.filter((t) => t.id !== trace.id), savedTrace]);
      setView({ type: "replay", traceId: savedTrace.id });
      flash("Run saved to your account.");
    } catch (e) {
      flash(e instanceof Error ? e.message : "Saving failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleShare = async (trace: SavedTrace) => {
    setActionBusy("share");
    try {
      let target = trace;
      if (!target.savedId) {
        target = await saveRun(trace);
        setTraces((prev) => [...prev.filter((t) => t.id !== trace.id), target]);
        setView({ type: "replay", traceId: target.id });
      }
      const token = await shareRun(target.savedId!);
      const url = `${window.location.origin}${sharePath(token)}`;
      try {
        await navigator.clipboard.writeText(url);
        flash(`Share link copied: ${url}`);
      } catch {
        flash(`Share link: ${url}`);
      }
    } catch (e) {
      flash(e instanceof Error ? e.message : "Sharing failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const handleDelete = async (trace: SavedTrace) => {
    if (!trace.savedId) return;
    setActionBusy(`delete-${trace.savedId}`);
    try {
      await deleteRun(trace.savedId);
      setTraces((prev) => prev.filter((t) => t.id !== trace.id));
      flash("Saved run deleted (its share links stop working too).");
    } catch (e) {
      flash(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setActionBusy(null);
    }
  };

  const replayActions = (trace: SavedTrace) => {
    if (!backend()) return null;
    if (!user) {
      return (
        <span className="drop-hint">Sign in to save this run and share a diagnosis link.</span>
      );
    }
    return (
      <>
        {!trace.savedId && (
          <button
            className="btn small"
            disabled={actionBusy !== null}
            onClick={() => handleSave(trace)}
          >
            {actionBusy === "save" ? "Saving…" : "Save run"}
          </button>
        )}
        <button
          className="btn small"
          disabled={actionBusy !== null}
          onClick={() => handleShare(trace)}
        >
          {actionBusy === "share" ? "Creating link…" : "Share diagnosis link"}
        </button>
      </>
    );
  };

  const scrollTo = (id: string) => {
    setView({ type: "home" });
    requestAnimationFrame(() =>
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  return (
    <div className="shell">
      <header className="topbar">
        <button className="brand" onClick={() => setView({ type: "home" })} aria-label="Blackbox home">
          <BrandMark />
          <span>
            <span className="brand-name">Blackbox</span>
            <br />
            <span className="brand-sub">the flight recorder for AI agents</span>
          </span>
        </button>
        <nav className="topnav">
          <button onClick={() => scrollTo("samples")}>Sample traces</button>
          <button onClick={() => scrollTo("import")}>Import a trace</button>
          <button onClick={() => scrollTo("diff")}>Compare runs</button>
          <AuthPanel user={user} onUserChange={setUser} />
        </nav>
      </header>

      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      {view.type === "replay" && byId(view.traceId) ? (
        <ReplayView
          trace={byId(view.traceId)!}
          onBack={() => setView({ type: "home" })}
          actions={replayActions(byId(view.traceId)!)}
          onForkResult={(fork) => {
            setTraces((prev) => [...prev.filter((t) => t.id !== fork.id), fork]);
            setView({ type: "diff", aId: view.traceId, bId: fork.id });
          }}
        />
      ) : view.type === "diff" && byId(view.aId) && byId(view.bId) ? (
        <DiffView a={byId(view.aId)!} b={byId(view.bId)!} onBack={() => setView({ type: "home" })} />
      ) : (
        <main>
          <section className="hero">
            <div className="eyebrow">Agent debugging, after the fact</div>
            <h1>
              Your agent failed silently.
              <br />
              <span className="grad">Replay the black box.</span>
            </h1>
            <p>
              When an AI agent loops, hallucinates a tool call, or burns $40 on one run, all you get
              is a wall of JSON. <strong>Blackbox turns that trace into a replay</strong> — step
              through every model call and tool result, see exactly where it went wrong, and get a
              diagnosis you can share. No SDK to install and no account needed to start — sign in
              only when you want to save runs and share links.
            </p>
          </section>

          <section className="section" id="samples">
            <div className="section-head">
              <h2>Start with a sample run</h2>
              <p>Four seeded runs: a tool-call loop, a cost blowup, a multi-agent pileup — and one healthy recovery for contrast.</p>
            </div>
            <div className="card-grid">
              {SAMPLE_TRACES.map((trace) => (
                <TraceCard
                  key={trace.id}
                  trace={trace}
                  onOpen={() => setView({ type: "replay", traceId: trace.id })}
                />
              ))}
            </div>
          </section>

          {user && (
            <section className="section" id="saved">
              <div className="section-head">
                <h2>Your saved runs</h2>
                <p>
                  {savedLoading
                    ? "Loading…"
                    : saved.length === 0
                      ? "Nothing saved yet — open a trace and hit “Save run”."
                      : "Private to your account until you share a link."}
                </p>
              </div>
              {saved.length > 0 && (
                <div className="saved-list">
                  {saved.map((trace) => (
                    <div className="saved-row" key={trace.id}>
                      <button
                        className="saved-main"
                        onClick={() => setView({ type: "replay", traceId: trace.id })}
                      >
                        <span className={`badge ${trace.outcome}`}>{trace.outcome}</span>
                        <span className="saved-name">{trace.name}</span>
                        <span className="saved-meta">
                          {trace.steps.length} steps ·{" "}
                          {trace.savedAt
                            ? new Date(trace.savedAt).toLocaleDateString(undefined, {
                                month: "short",
                                day: "numeric",
                              })
                            : ""}
                        </span>
                      </button>
                      <button
                        className="btn small ghost"
                        disabled={actionBusy !== null}
                        onClick={() => handleShare(trace)}
                      >
                        Share
                      </button>
                      <button
                        className="btn small ghost danger"
                        disabled={actionBusy !== null}
                        onClick={() => handleDelete(trace)}
                      >
                        {actionBusy === `delete-${trace.savedId}` ? "Deleting…" : "Delete"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {imported.length > 0 && (
            <section className="section">
              <div className="section-head">
                <h2>Your imported traces</h2>
                <p>
                  {user
                    ? "In this tab for now — open one to save it to your account."
                    : "Kept in this tab only. Sign in to save them."}
                </p>
              </div>
              <div className="card-grid">
                {imported.map((trace) => (
                  <TraceCard
                    key={trace.id}
                    trace={trace}
                    onOpen={() => setView({ type: "replay", traceId: trace.id })}
                  />
                ))}
              </div>
            </section>
          )}

          <section className="section" id="import">
            <div className="section-head">
              <h2>Import your own trace</h2>
              <p>Auto-detects Blackbox, LangSmith, Langfuse, and OTLP/OpenTelemetry GenAI formats.</p>
            </div>
            <ImportPanel
              onImport={(trace) => {
                setTraces((prev) => [...prev, trace]);
                setView({ type: "replay", traceId: trace.id });
              }}
            />
          </section>

          <section className="section" id="diff">
            <div className="section-head">
              <h2>Compare two runs</h2>
              <p>Changed a prompt? Align both runs by tool sequence and find where they diverge.</p>
            </div>
            <div className="panel">
              <div className="diff-picker">
                <label htmlFor="diff-a">Run A</label>
                <select
                  id="diff-a"
                  className="trace-select"
                  value={diffA}
                  onChange={(e) => setDiffA(e.target.value)}
                >
                  {traces.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <label htmlFor="diff-b">Run B</label>
                <select
                  id="diff-b"
                  className="trace-select"
                  value={diffB}
                  onChange={(e) => setDiffB(e.target.value)}
                >
                  {traces.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button
                  className="btn primary"
                  disabled={diffA === diffB}
                  onClick={() => setView({ type: "diff", aId: diffA, bId: diffB })}
                >
                  Diff these runs
                </button>
                {diffA === diffB && <span className="drop-hint">Pick two different traces.</span>}
              </div>
            </div>
          </section>
        </main>
      )}

      <footer className="footer">
        Blackbox — built for the{" "}
        <a
          href="https://builder.aws.com/build/hackathons/f6996585-e410-3e91-911c-cffaf779e7ae"
          target="_blank"
          rel="noreferrer"
        >
          AWS Amplify Your Ideas
        </a>{" "}
        hackathon (#workplace-efficiency) on AWS Amplify.{" "}
        <a
          href="https://github.com/xiaoyao-888-coder/agent-flight-recorder"
          target="_blank"
          rel="noreferrer"
        >
          Source on GitHub
        </a>
        . Traces are parsed in your browser; saved runs live in Amplify Postgres behind row-level
        security, visible only to you until you share a link.
      </footer>
    </div>
  );
}
