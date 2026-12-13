"use client";

import { useMemo, useState } from "react";
import { AgentTrace, traceTotals } from "@/lib/types";
import { SAMPLE_TRACES } from "@/lib/samples";
import { analyzeTrace } from "@/lib/findings";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import ImportPanel from "@/components/ImportPanel";
import ReplayView from "@/components/ReplayView";
import DiffView from "@/components/DiffView";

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
  const [traces, setTraces] = useState<AgentTrace[]>(SAMPLE_TRACES);
  const [view, setView] = useState<View>({ type: "home" });
  const [diffA, setDiffA] = useState(SAMPLE_TRACES[0].id);
  const [diffB, setDiffB] = useState(SAMPLE_TRACES[2].id);

  const byId = (id: string) => traces.find((t) => t.id === id);
  const imported = traces.filter((t) => !t.isSample);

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
        </nav>
      </header>

      {view.type === "replay" && byId(view.traceId) ? (
        <ReplayView trace={byId(view.traceId)!} onBack={() => setView({ type: "home" })} />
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
              diagnosis you can share. No SDK to install, no account, nothing leaves your browser.
            </p>
          </section>

          <section className="section" id="samples">
            <div className="section-head">
              <h2>Start with a sample run</h2>
              <p>Three real failure shapes — and one healthy run for contrast.</p>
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

          {imported.length > 0 && (
            <section className="section">
              <div className="section-head">
                <h2>Your imported traces</h2>
                <p>Kept in this tab only, for now.</p>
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
        Blackbox — built for the AWS Amplify Your Ideas hackathon (#workplace-efficiency). Traces
        are parsed locally in your browser; accounts, saved traces, shareable report links, and AI
        root-cause analysis are on the roadmap.
      </footer>
    </div>
  );
}
