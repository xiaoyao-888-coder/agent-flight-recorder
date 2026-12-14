# Blackbox — the flight recorder for AI agents

![Blackbox — replay, diagnose, fork & re-run, regression-test](public/og.png)
<!-- TODO before final submission: replace with a real product screenshot of the replay view. -->

**Live:** https://agent-flight-recorder.amplify.app · **Category:** #workplace-efficiency · **License:** MIT

When an AI agent loops, fails silently, or burns money on a single run, all you
usually get is a wall of JSON. **Blackbox turns that trace into a replay**: step
through every model call and tool result, see exactly where the run went wrong,
and export a diagnosis report you can paste into an issue or send to a teammate.

No SDK to install and no account needed to start. Paste a trace, get an
answer — then sign in to save runs and share diagnosis links.

> Built for the [AWS Amplify Your Ideas](https://builder.aws.com/build/hackathons/f6996585-e410-3e91-911c-cffaf779e7ae)
> hackathon (#workplace-efficiency), deployed on AWS Amplify Gen 3 (Basic
> plan) with its managed Postgres + Auth backend and an Amazon Bedrock
> (Nova Lite) AI diagnosis layer.

## What it does

- **Sample traces** — four seeded runs (a refund agent stuck in a tool-call
  loop, a research agent with a cost blowup, a multi-agent team where one
  worker loops on a 403, and a coding agent that recovers from a tool error)
  so you can see the value in 30 seconds, no signup.
- **Import any trace** — paste JSON, upload a file, or drag & drop. The format
  is auto-detected and normalized into one step model:
  - **Blackbox format** (documented below)
  - **LangSmith** — an array of runs (`run_type: llm | tool | chain | …`,
    with tokens, cost, and errors)
  - **Langfuse** — a trace object with `observations`
  - **OTLP/JSON** — OpenTelemetry spans with GenAI semantic conventions
    (`gen_ai.operation.name`, `gen_ai.tool.name`, `gen_ai.usage.*_tokens`)
- **Replay** — play/pause/step/scrub through the run (arrow keys work too),
  inspect each step's arguments, result, duration, tokens, and cost, and watch
  the cumulative cost curve.
- **Automatic diagnosis** — a rule engine flags:
  - tool-call **loops** (same tool + identical arguments 3+ times, or
    near-identical arguments 4+ times)
  - **unrecovered tool errors**
  - **cost spikes** (one step > 40% of the run's cost, or > 5× the median)
  - **abnormally slow steps**
  - **context growth** (input tokens ballooning across model calls)

  Every finding explains itself in plain English, cites its evidence, and jumps
  you to the offending step.
- **Run diff** — pick two traces, align them by tool-call sequence, see the
  first divergence point and a delta table (steps / tokens / cost / duration /
  outcome). Changed a prompt? Find out if it actually helped.
- **AI root-cause diagnosis** — Amazon Bedrock (Nova Lite, pinned via an
  Amplify integration) reads the trace plus the rule findings and returns a
  root-cause hypothesis, evidence anchored to specific steps, and a concrete
  suggested fix. Signed-in only, rate-limited to 10/hour/user; guests see a
  precomputed example on each sample trace. A typical call (~2k input /
  ~400 output tokens) costs about **$0.0002** at Nova Lite list prices
  ($0.06 / $0.24 per 1M input/output tokens).
- **Markdown report** — download or copy a diagnosis summary with findings and
  a full step table.
- **Regression test export** — turn any trace into a downloadable Vitest or
  pytest file: recorded tool results become mocks, and the diagnosis becomes
  assertions (repeat caps, no unrecovered errors, cost/token ceilings,
  at-most-once side effects) that start red on the recorded failure and go
  green when the agent is fixed.
- **Fork & re-run** — branch any run at any step, edit that step's result
  (or the system prompt), and re-run the agent from there on Bedrock.
  Tools are mocked from the recording: exact tool+argument matches replay
  the recorded result (`recorded`), anything new is model-simulated and
  labeled (`simulated`) — nothing ever executes for real. The fork opens
  as a diff against the original, so "what if the refund had gone through?"
  gets an evidence-backed answer. Signed-in only, 5 re-runs/hour.
- **Agent graph** — multi-agent traces render as a DAG: steps colored by
  agent, parallel branches side by side, join points, and the critical path
  (the wall-clock bottleneck chain) highlighted. Click a node to jump the
  replay to that step.

## Why not Langfuse / LangSmith / Phoenix?

Those are excellent *observability platforms* — but they require instrumenting
your agent with an SDK **before** it runs. Blackbox is for the other moment:
the run already happened, possibly in production, possibly with a framework you
don't control, and all you have is the exported trace. Paste it in, replay it,
diagnose it, share the report. Post-incident forensics, not monitoring.

## Run it locally

Requirements: Node.js 24+ (20+ should work), npm 10+.

```bash
npm install --legacy-peer-deps   # plain `npm install` hits an npm arborist bug with vitest 4
npm run dev                      # http://localhost:3000
```

Other scripts:

```bash
npm test          # vitest: parsers + findings detectors
npm run build     # production build
npm start         # serve the production build
npm run typecheck # tsc --noEmit
```

## The Blackbox trace format

The simplest way to feed Blackbox is our own format. Only `steps` is required;
everything else is optional and defaults sensibly.

```json
{
  "name": "weather-agent",
  "outcome": "failed",
  "steps": [
    {
      "kind": "llm",
      "name": "gpt-5-mini",
      "model": "gpt-5-mini",
      "durationMs": 1400,
      "inputTokens": 820,
      "outputTokens": 96,
      "costUsd": 0.004,
      "input": [{ "role": "user", "content": "Will it rain in Berlin tomorrow?" }],
      "output": { "tool_call": "get_weather", "arguments": { "city": "Berlin" } }
    },
    {
      "kind": "tool",
      "name": "get_weather",
      "durationMs": 640,
      "input": { "city": "Berlin", "day": "tomorrow" },
      "output": { "error": "unknown city code" },
      "error": "unknown city code"
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `kind` | `llm`, `tool`, `agent`, `chain`, or `retriever` (aliases like `generation`/`function` also work) |
| `name` | Tool name or model name |
| `durationMs` | Step duration in milliseconds |
| `inputTokens` / `outputTokens` | Token usage (LLM steps) |
| `costUsd` | Step cost in USD; estimated from tokens when omitted (labelled as an estimate) |
| `input` / `arguments` | Tool arguments or LLM input — any JSON value |
| `output` / `result` | Tool result or LLM output — any JSON value |
| `error` | Error message, when the step failed |
| `startedAt` / `endedAt` | ISO timestamps or epoch ms (used for ordering/duration) |
| `parentId` / `id` | Optional nesting for sub-agents |
| `agent` | Which agent produced the step (multi-agent traces; drives the agent graph) |
| `dependsOn` | Optional list of step ids this step joins on (DAG join points) |

A bare array of step objects also works.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js UI<br/>replay · DAG · diff · fork]
    PURE[Pure TS core<br/>parsers · findings · diff · dag · regression]
    UI --> PURE
  end
  subgraph "AWS Amplify Gen 3 (ap-southeast-2, Basic $0)"
    HOST[Hosting<br/>Next.js SSR + route handlers]
    AUTH[Auth<br/>email sign-in]
    DB[(PostgreSQL<br/>runs · shares · usage<br/>owner-only RLS)]
    HOST --> AUTH
    HOST --> DB
  end
  BEDROCK[Amazon Bedrock<br/>Nova Lite, pinned integration]
  UI --> HOST
  HOST -->|diagnosis + fork re-run<br/>login-only, rate-limited| BEDROCK
```

```
app/            Next.js App Router (shell, /s/[token] share page, /api/diagnose, /api/fork-rerun)
components/     ImportPanel · ReplayView · DagView · DiffView · DiagnosisPanel ·
                ForkPanel · RegressionPanel · AuthPanel · CostChart (inline SVG)
lib/
  types.ts      Normalized step/trace model + totals + cost estimation
  parsers.ts    Format detection + normalization (Blackbox/LangSmith/Langfuse/OTLP)
  findings.ts   Rule-based diagnosis engine (pure functions, unit-tested)
  diagnosis.ts  AI diagnosis prompt building, response parsing, cost estimate
  fork.ts       Counterfactual re-run loop, recorded/simulated tool mocking
  regression.ts Vitest/pytest test generation from traces + findings
  dag.ts        Multi-agent DAG layout + critical path
  diff.ts       Tool-sequence alignment (LCS), first divergence, delta table
  report.ts     Markdown diagnosis report builder
  samples.ts    Seeded demo traces (parsed through the real parser)
migrations/     Amplify Postgres schema (runs, shares, diagnosis_usage) + RLS
tests/          Vitest suites (50 tests: parsers, detectors, diff, dag,
                regression codegen executed against stubs, fork loop vs fake model)
```

## Costs

| Item | Cost |
| --- | --- |
| AWS Amplify Basic (hosting + Auth + Postgres) | **$0/month** |
| Bedrock Nova Lite diagnosis (~2k in / ~400 out tokens) | **~$0.0002 / call** |
| Bedrock fork re-run (a few model calls, capped) | **~$0.001 / run** |
| Rate limits | 10 diagnoses + 5 fork re-runs / hour / user |
| Worst case under judging traffic | single-digit dollars, covered by AWS credits |

Design choices worth noting:

- **Parsing and diagnosis are pure functions** over the normalized model, so
  the same code runs in the browser and in server components unchanged.
- **Private by default.** Saved runs live in Amplify Postgres behind
  row-level security (owner-only policies, no anon grants). A share link is
  the only public exit: an unguessable token, validated on the server, that
  resolves to exactly one read-only report.
- **The rule engine comes before AI.** Findings are deterministic, explainable,
  and free. The Bedrock layer adds root-cause hypotheses *on top of* rule
  findings, never instead of them — and every AI claim must cite step numbers,
  validated server-side before it is shown. The model is pinned to Nova Lite
  through an Amplify Bedrock integration (least-privilege session policy, no
  keys in code); calls are login-only and rate-limited in Postgres.
- **Cost honesty.** When a trace has tokens but no cost, Blackbox estimates
  with a documented fallback rate and labels it `~` everywhere.

## Roadmap

1. ✅ **AWS Amplify deployment** — Gen 3 hosting on the free Basic plan, built
   and deployed with the Amplify skill in the AWS Agent Toolkit.
2. ✅ **Accounts & saved traces** — Amplify Auth + PostgreSQL with row-level
   security; your traces stay private by default.
3. ✅ **Shareable report links** — a public token URL per diagnosis, the only
   public exit for a private trace.
4. ✅ **AI root-cause analysis** — Amazon Bedrock (Nova Lite) generates an
   evidence-linked hypothesis and fix suggestion from the rule findings,
   rate-limited and login-only to control cost (~$0.0002 per diagnosis).
5. ✅ **Fork & re-run** — counterfactual replay from any step with
   recorded/simulated tool mocking, auto-diffed against the original.
6. ✅ **Regression test export** — Vitest/pytest files whose assertions are
   derived from the diagnosis.
7. ✅ **Multi-agent DAG** — agent graph with parallel branches and critical
   path, synced with the replay scrubber.
8. **More importers** — OpenInference/Arize Phoenix spans, Braintrust exports,
   and a tiny optional SDK snippet for emitting Blackbox-format traces.

## License

[MIT](./LICENSE)
