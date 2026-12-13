"use client";

import { useRef, useState } from "react";
import { AgentTrace } from "@/lib/types";
import { EXAMPLE_TRACE_JSON, SUPPORTED_FORMATS, TraceParseError, parseTraceJson } from "@/lib/parsers";

export default function ImportPanel({ onImport }: { onImport: (trace: AgentTrace) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const tryImport = (raw: string) => {
    if (!raw.trim()) {
      setError("Paste a trace first — or load the example to see the expected shape.");
      return;
    }
    try {
      const trace = parseTraceJson(raw);
      setError(null);
      setText("");
      onImport(trace);
    } catch (e) {
      setError(e instanceof TraceParseError ? e.message : "Something went wrong parsing that trace.");
    }
  };

  const readFile = (file: File) => {
    file
      .text()
      .then((content) => tryImport(content))
      .catch(() => setError("Could not read that file. Try pasting its contents instead."));
  };

  return (
    <div
      className={`panel${dragOver ? " dragover" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) readFile(file);
      }}
    >
      <textarea
        className="trace-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          'Paste an agent trace JSON here…\n\n{ "name": "my-agent", "steps": [ { "kind": "tool", "name": "search", "input": {…}, "output": {…} } ] }'
        }
        aria-label="Paste agent trace JSON"
        spellCheck={false}
      />
      <div className="import-actions">
        <button className="btn primary" onClick={() => tryImport(text)}>
          Replay this trace
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Upload .json file
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) readFile(file);
            e.target.value = "";
          }}
        />
        <button
          className="btn ghost"
          onClick={() => {
            setText(EXAMPLE_TRACE_JSON);
            setError(null);
          }}
        >
          Load example JSON
        </button>
        <span className="drop-hint">…or drop a .json file anywhere on this panel. Nothing leaves your browser.</span>
      </div>
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      <div className="format-chips" aria-label="Supported trace formats">
        {SUPPORTED_FORMATS.map((f) => (
          <span className="format-chip" key={f.id}>
            <b>{f.label}</b> · {f.hint}
          </span>
        ))}
      </div>
    </div>
  );
}
