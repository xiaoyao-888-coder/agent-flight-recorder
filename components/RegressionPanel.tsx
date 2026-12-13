"use client";

import { useMemo, useState } from "react";
import type { AgentTrace } from "@/lib/types";
import {
  buildRegressionSpec,
  generatePytest,
  generateVitest,
  regressionFilename,
} from "@/lib/regression";

/**
 * Export a regression test generated from this trace: recorded tools become
 * mocks, diagnosis findings become assertions. Download and drop into CI.
 */
export default function RegressionPanel({ trace }: { trace: AgentTrace }) {
  const [framework, setFramework] = useState<"vitest" | "pytest">("vitest");
  const [copied, setCopied] = useState(false);
  const spec = useMemo(() => buildRegressionSpec(trace), [trace]);
  const code = useMemo(
    () => (framework === "vitest" ? generateVitest(trace) : generatePytest(trace)),
    [trace, framework],
  );

  const download = () => {
    const blob = new Blob([code], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = regressionFilename(trace, framework);
    a.click();
    URL.revokeObjectURL(url);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      download();
    }
  };

  return (
    <div className="panel">
      <div className="ai-head">
        <h3 className="panel-title" style={{ margin: 0 }}>
          Regression test
        </h3>
        <span className="badge">mock tools · {spec.mocks.length} recorded</span>
        <span style={{ flex: 1 }} />
        <div className="seg" role="tablist" aria-label="Test framework">
          <button
            className={framework === "vitest" ? "seg-btn active" : "seg-btn"}
            onClick={() => setFramework("vitest")}
          >
            Vitest
          </button>
          <button
            className={framework === "pytest" ? "seg-btn active" : "seg-btn"}
            onClick={() => setFramework("pytest")}
          >
            pytest
          </button>
        </div>
        <button className="btn small" onClick={copy}>
          {copied ? "Copied ✓" : "Copy"}
        </button>
        <button className="btn small primary" onClick={download}>
          Download test
        </button>
      </div>
      <p className="ai-hint">
        Turn this run into a CI test: recorded tool results become mocks (no real side
        effects), and the diagnosis becomes assertions — stricter than the recorded run
        where it was unhealthy, so the test starts red and goes green when you fix the agent.
      </p>
      <ul className="assertion-list">
        {spec.assertions.map((a, i) => (
          <li key={i}>
            <span className="assertion-check">✓</span> {a.description}
          </li>
        ))}
      </ul>
      <details className="code-preview">
        <summary>Preview generated {framework === "vitest" ? "TypeScript" : "Python"}</summary>
        <pre className="io">{code}</pre>
      </details>
    </div>
  );
}
