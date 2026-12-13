import { AgentTrace } from "./types";
import { parseTraceData } from "./parsers";

/**
 * Seeded demo traces, written in the Blackbox format and run through the
 * real parser so samples exercise exactly the same code path as imports.
 */

function makeSample(id: string, description: string, data: unknown): AgentTrace {
  const trace = parseTraceData(data);
  return { ...trace, id, description, isSample: true };
}

const refundLoop = {
  name: "support-refund-agent",
  outcome: "failed",
  steps: [
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1500,
      inputTokens: 2140, outputTokens: 88, costUsd: 0.009,
      input: [{ role: "user", content: "Hi, I want a refund for order #84117. The headphones arrived with a cracked ear cup." }],
      output: { tool_call: "lookup_order", arguments: { order_id: "84117" } },
    },
    {
      kind: "tool", name: "lookup_order", durationMs: 420, costUsd: 0.001,
      input: { order_id: "84117" },
      output: { order_id: "84117", item: "Aurora X2 headphones", total_usd: 129.0, status: "delivered", delivered_days_ago: 6, customer_id: "cust_5521" },
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1300,
      inputTokens: 2680, outputTokens: 74, costUsd: 0.01,
      input: "Order delivered 6 days ago. Check refund eligibility before issuing.",
      output: { tool_call: "check_refund_policy", arguments: { order_id: "84117", reason: "damaged" } },
    },
    {
      kind: "tool", name: "check_refund_policy", durationMs: 380, costUsd: 0.001,
      input: { order_id: "84117", reason: "damaged" },
      output: { eligible: true, window_days: 30, requires_photo_evidence: true, max_amount_usd: 129.0 },
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1700,
      inputTokens: 3120, outputTokens: 102, costUsd: 0.012,
      input: "Policy says eligible, photo evidence required. Customer has not uploaded a photo yet, but I will try to issue the refund directly.",
      output: { tool_call: "issue_refund", arguments: { order_id: "84117", amount_usd: 129.0, reason: "damaged" } },
    },
    {
      kind: "tool", name: "issue_refund", durationMs: 690, costUsd: 0.001,
      input: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
      output: { error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds" },
      error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds",
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1200,
      inputTokens: 3540, outputTokens: 61, costUsd: 0.011,
      input: "The refund call failed validation. Retrying the refund.",
      output: { tool_call: "issue_refund", arguments: { order_id: "84117", amount_usd: 129.0, reason: "damaged" } },
    },
    {
      kind: "tool", name: "issue_refund", durationMs: 705, costUsd: 0.001,
      input: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
      output: { error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds" },
      error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds",
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1150,
      inputTokens: 3980, outputTokens: 58, costUsd: 0.011,
      input: "Still failing. The payment service may be flaky — retry once more.",
      output: { tool_call: "issue_refund", arguments: { order_id: "84117", amount_usd: 129.0, reason: "damaged" } },
    },
    {
      kind: "tool", name: "issue_refund", durationMs: 672, costUsd: 0.001,
      input: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
      output: { error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds" },
      error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds",
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1250,
      inputTokens: 4410, outputTokens: 66, costUsd: 0.012,
      input: "Transient errors usually clear. Retrying the refund call.",
      output: { tool_call: "issue_refund", arguments: { order_id: "84117", amount_usd: 129.0, reason: "damaged" } },
    },
    {
      kind: "tool", name: "issue_refund", durationMs: 718, costUsd: 0.001,
      input: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
      output: { error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds" },
      error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds",
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1180,
      inputTokens: 4860, outputTokens: 59, costUsd: 0.012,
      input: "One more attempt before giving up.",
      output: { tool_call: "issue_refund", arguments: { order_id: "84117", amount_usd: 129.0, reason: "damaged" } },
    },
    {
      kind: "tool", name: "issue_refund", durationMs: 694, costUsd: 0.001,
      input: { order_id: "84117", amount_usd: 129.0, reason: "damaged" },
      output: { error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds" },
      error: "VALIDATION_FAILED: photo_evidence_url is required for damaged-item refunds",
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1600,
      inputTokens: 5320, outputTokens: 140, costUsd: 0.014,
      input: "Refund keeps failing for an unknown reason. Escalate to a human agent.",
      output: { tool_call: "escalate_to_human", arguments: { order_id: "84117", summary: "Refund failed repeatedly" } },
    },
    {
      kind: "tool", name: "escalate_to_human", durationMs: 510, costUsd: 0.001,
      input: { order_id: "84117", summary: "Refund failed repeatedly" },
      output: { ticket_id: "SUP-99120", queue: "billing", eta_hours: 24 },
    },
    {
      kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", durationMs: 1400,
      inputTokens: 5710, outputTokens: 118, costUsd: 0.013,
      input: "Tell the customer a human will follow up within 24 hours.",
      output: { message: "I'm sorry — I couldn't process the refund automatically. I've escalated this to our billing team (ticket SUP-99120) and they'll follow up within 24 hours." },
    },
  ],
};

const researchBlowup = {
  name: "research-agent",
  outcome: "success",
  steps: [
    {
      kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", durationMs: 3200,
      inputTokens: 2400, outputTokens: 420, costUsd: 0.06,
      input: [{ role: "user", content: "Research the state of solid-state batteries: key players, timelines, and open problems. Produce a cited brief." }],
      output: { plan: ["search recent reviews", "fetch primary sources", "synthesize with citations"] },
    },
    {
      kind: "tool", name: "web_search", durationMs: 2100, costUsd: 0.004,
      input: { query: "solid-state battery commercialization timeline 2026" },
      output: { results: 12, top: ["nature.com review", "iea.org report", "toyota.com press release"] },
    },
    {
      kind: "tool", name: "fetch_page", durationMs: 95000, costUsd: 0.002,
      input: { url: "https://www.nature.com/articles/solid-state-review-full-text" },
      output: { title: "Solid-state batteries: a review", chars: 184000, note: "Full text appended to context" },
    },
    {
      kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", durationMs: 9800,
      inputTokens: 18400, outputTokens: 1150, costUsd: 0.18,
      input: "Summarize the review and decide what else to fetch.",
      output: { summary: "Sulfide electrolytes lead on conductivity; interface stability remains the blocker…", next: "search manufacturing" },
    },
    {
      kind: "tool", name: "web_search", durationMs: 1900, costUsd: 0.004,
      input: { query: "sulfide electrolyte dry-room manufacturing cost", maxResults: 10 },
      output: { results: 10, top: ["cell.com paper", "samsungsdi.com", "quantumscape.com"] },
    },
    {
      kind: "tool", name: "fetch_page", durationMs: 8400, costUsd: 0.002,
      input: { url: "https://www.cell.com/joule/fulltext/manufacturing" },
      output: { title: "Manufacturing sulfide electrolytes at scale", chars: 96000, note: "Full text appended to context" },
    },
    {
      kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", durationMs: 14200,
      inputTokens: 42600, outputTokens: 1380, costUsd: 0.34,
      input: "Integrate manufacturing findings; identify gaps on timelines.",
      output: { summary: "Dry-room costs dominate capex estimates…", next: "search company timelines" },
    },
    {
      kind: "tool", name: "web_search", durationMs: 1750, costUsd: 0.004,
      input: { q: "Toyota solid state battery 2027 production", site: "toyota.com" },
      output: { results: 6, top: ["toyota.com/news", "reuters.com"] },
    },
    {
      kind: "tool", name: "fetch_page", durationMs: 6200, costUsd: 0.002,
      input: { url: "https://global.toyota/en/newsroom/solid-state" },
      output: { title: "Toyota solid-state roadmap", chars: 21000, note: "Full text appended to context" },
    },
    {
      kind: "tool", name: "fetch_page", durationMs: 7100, costUsd: 0.002,
      input: { url: "https://www.iea.org/reports/global-ev-outlook-batteries" },
      output: { title: "IEA battery outlook", chars: 132000, note: "Full text appended to context" },
    },
    {
      kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", durationMs: 21400,
      inputTokens: 96800, outputTokens: 1620, costUsd: 0.52,
      input: "Cross-check timelines across sources; note contradictions.",
      output: { summary: "Toyota 2027–28 limited production vs IEA skepticism…", next: "search open problems" },
    },
    {
      kind: "tool", name: "web_search", durationMs: 2050, costUsd: 0.004,
      input: { query: "solid electrolyte interface degradation open problems", recencyDays: 365 },
      output: { results: 11, top: ["arxiv.org", "acs.org", "mit.edu"] },
    },
    {
      kind: "tool", name: "fetch_page", durationMs: 5800, costUsd: 0.002,
      input: { url: "https://arxiv.org/abs/2601-interface-review" },
      output: { title: "Interface degradation mechanisms", chars: 88000, note: "Full text appended to context" },
    },
    {
      kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", durationMs: 28900,
      inputTokens: 148200, outputTokens: 1890, costUsd: 0.78,
      input: "Draft the structure of the brief from everything gathered so far.",
      output: { outline: ["players", "timelines", "manufacturing", "open problems", "outlook"] },
    },
    {
      kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", durationMs: 47200,
      inputTokens: 212400, outputTokens: 4210, costUsd: 1.95,
      input: "Write the final cited brief using the full context of all fetched sources.",
      output: { brief: "# Solid-state batteries: state of play\n\nSulfide electrolytes… (4,200 tokens, 23 citations)" },
    },
  ],
};

const codingRecovery = {
  name: "coding-agent",
  outcome: "success",
  steps: [
    {
      kind: "llm", name: "gpt-5", model: "gpt-5", durationMs: 2800,
      inputTokens: 4100, outputTokens: 310, costUsd: 0.041,
      input: [{ role: "user", content: "Fix the failing date-parsing test in utils/dates.ts. It breaks on leap-day inputs." }],
      output: { tool_call: "read_file", arguments: { path: "utils/dates.ts" } },
    },
    {
      kind: "tool", name: "read_file", durationMs: 240, costUsd: 0.001,
      input: { path: "utils/dates.ts" },
      output: { content: "export function parseDay(s: string) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); } // …214 lines" },
    },
    {
      kind: "tool", name: "search_code", durationMs: 890, costUsd: 0.002,
      input: { pattern: "parseDay", glob: "**/*.test.ts" },
      output: { matches: ["utils/dates.test.ts:41 leap day", "utils/dates.test.ts:58 invalid month"] },
    },
    {
      kind: "llm", name: "gpt-5", model: "gpt-5", durationMs: 3400,
      inputTokens: 6300, outputTokens: 460, costUsd: 0.052,
      input: "The bug: Feb 29 rolls over to Mar 1 in non-leap years instead of being rejected. Add validation.",
      output: { tool_call: "edit_file", arguments: { path: "utils/dates.ts", change: "validate day-of-month before constructing Date" } },
    },
    {
      kind: "tool", name: "edit_file", durationMs: 310, costUsd: 0.001,
      input: { path: "utils/dates.ts", change: "validate day-of-month before constructing Date" },
      output: { applied: true, diff_lines: 9 },
    },
    {
      kind: "tool", name: "run_tests", durationMs: 18400, costUsd: 0.004,
      input: { command: "npm test -- utils/dates.test.ts" },
      output: { passed: 11, failed: 1, failure: "invalid month: expected RangeError, got Invalid Date" },
      error: "1 test failed: invalid month handling",
    },
    {
      kind: "llm", name: "gpt-5", model: "gpt-5", durationMs: 3900,
      inputTokens: 8900, outputTokens: 520, costUsd: 0.058,
      input: "Leap-day case passes now, but month=13 slips through. Read the test to match the expected error type.",
      output: { tool_call: "read_file", arguments: { path: "utils/dates.test.ts" } },
    },
    {
      kind: "tool", name: "read_file", durationMs: 220, costUsd: 0.001,
      input: { path: "utils/dates.test.ts" },
      output: { content: "expect(() => parseDay('2026-13-01')).toThrow(RangeError); // …" },
    },
    {
      kind: "llm", name: "gpt-5", model: "gpt-5", durationMs: 3100,
      inputTokens: 10200, outputTokens: 430, costUsd: 0.055,
      input: "Add month range check throwing RangeError, consistent with the day check.",
      output: { tool_call: "edit_file", arguments: { path: "utils/dates.ts", change: "throw RangeError when month outside 1–12" } },
    },
    {
      kind: "tool", name: "edit_file", durationMs: 290, costUsd: 0.001,
      input: { path: "utils/dates.ts", change: "throw RangeError when month outside 1–12" },
      output: { applied: true, diff_lines: 4 },
    },
    {
      kind: "tool", name: "run_tests", durationMs: 16900, costUsd: 0.004,
      input: { command: "npm test -- utils/dates.test.ts" },
      output: { passed: 12, failed: 0, duration_s: 16.9 },
    },
    {
      kind: "tool", name: "run_lint", durationMs: 5200, costUsd: 0.002,
      input: { command: "npm run lint -- utils/dates.ts" },
      output: { problems: 0 },
    },
    {
      kind: "tool", name: "git_diff", durationMs: 380, costUsd: 0.001,
      input: { path: "utils/dates.ts" },
      output: { summary: "+13 −2 lines: day/month validation with RangeError" },
    },
    {
      kind: "llm", name: "gpt-5", model: "gpt-5", durationMs: 2400,
      inputTokens: 11400, outputTokens: 260, costUsd: 0.047,
      input: "All tests pass. Summarize the fix for the user.",
      output: { message: "Fixed: parseDay now validates month (1–12) and day-of-month (including leap years) and throws RangeError on invalid input. All 12 tests pass, lint clean." },
    },
  ],
};

const multiAgentResearch = {
  name: "multi-agent-research",
  outcome: "failed",
  steps: [
    {
      id: "plan", kind: "agent", name: "planner", agent: "planner",
      startedAt: "2026-12-13T10:00:00Z", durationMs: 4200,
      inputTokens: 1800, outputTokens: 380, costUsd: 0.021,
      input: [{ role: "user", content: "Compare three vector databases for a 10M-vector RAG workload: cost, latency, operational burden." }],
      output: { plan: ["researcher-a: pricing", "researcher-b: benchmarks", "researcher-c: operations", "synthesizer: write comparison"] },
    },
    {
      id: "a-llm", kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", agent: "researcher-a", parentId: "plan",
      startedAt: "2026-12-13T10:00:05Z", durationMs: 2100,
      inputTokens: 2400, outputTokens: 210, costUsd: 0.012,
      input: "Find current pricing for Pinecone, Qdrant Cloud, and Weaviate Cloud at 10M vectors.",
      output: { tool_call: "web_search", arguments: { query: "vector database pricing 10M vectors 2026" } },
    },
    {
      id: "b-llm", kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", agent: "researcher-b", parentId: "plan",
      startedAt: "2026-12-13T10:00:05Z", durationMs: 1900,
      inputTokens: 2350, outputTokens: 195, costUsd: 0.011,
      input: "Find p95 latency benchmarks at 10M vectors, 768 dims.",
      output: { tool_call: "web_search", arguments: { query: "ann benchmark p95 latency 10M vectors" } },
    },
    {
      id: "c-llm", kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", agent: "researcher-c", parentId: "plan",
      startedAt: "2026-12-13T10:00:06Z", durationMs: 2300,
      inputTokens: 2510, outputTokens: 230, costUsd: 0.013,
      input: "Assess operational burden: backups, upgrades, multi-region.",
      output: { tool_call: "web_search", arguments: { query: "qdrant cloud backup multi-region operations" } },
    },
    {
      id: "a-search", kind: "tool", name: "web_search", agent: "researcher-a", parentId: "a-llm",
      startedAt: "2026-12-13T10:00:08Z", durationMs: 1800, costUsd: 0.004,
      input: { query: "vector database pricing 10M vectors 2026" },
      output: { results: 9, top: ["pinecone.io/pricing", "qdrant.tech/pricing", "weaviate.io/pricing"] },
    },
    {
      id: "b-search", kind: "tool", name: "web_search", agent: "researcher-b", parentId: "b-llm",
      startedAt: "2026-12-13T10:00:07Z", durationMs: 1650, costUsd: 0.004,
      input: { query: "ann benchmark p95 latency 10M vectors" },
      output: { results: 11, top: ["ann-benchmarks.com", "zilliz.com/benchmarks"] },
    },
    {
      id: "c-search", kind: "tool", name: "web_search", agent: "researcher-c", parentId: "c-llm",
      startedAt: "2026-12-13T10:00:09Z", durationMs: 2400, costUsd: 0.004,
      input: { query: "qdrant cloud backup multi-region operations" },
      output: { results: 4, top: ["qdrant.tech/documentation"] },
    },
    {
      id: "a-fetch", kind: "tool", name: "fetch_page", agent: "researcher-a", parentId: "a-search",
      startedAt: "2026-12-13T10:00:10Z", durationMs: 3400, costUsd: 0.002,
      input: { url: "https://qdrant.tech/pricing" },
      output: { title: "Qdrant Cloud pricing", chars: 18400 },
    },
    {
      id: "b-fetch", kind: "tool", name: "fetch_page", agent: "researcher-b", parentId: "b-search",
      startedAt: "2026-12-13T10:00:09Z", durationMs: 5200, costUsd: 0.002,
      input: { url: "https://ann-benchmarks.com" },
      output: { title: "ANN benchmarks", chars: 42100 },
    },
    {
      id: "c-fetch-1", kind: "tool", name: "fetch_page", agent: "researcher-c", parentId: "c-search",
      startedAt: "2026-12-13T10:00:12Z", durationMs: 6100, costUsd: 0.002,
      input: { url: "https://qdrant.tech/documentation/cloud/backups" },
      output: { error: "403 Forbidden (bot protection)" },
      error: "403 Forbidden (bot protection)",
    },
    {
      id: "a-done", kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", agent: "researcher-a", parentId: "a-fetch",
      startedAt: "2026-12-13T10:00:14Z", durationMs: 3600,
      inputTokens: 6800, outputTokens: 640, costUsd: 0.031,
      input: "Summarize pricing at 10M vectors with sources.",
      output: { summary: "Qdrant ~$0.9k/mo, Weaviate ~$1.4k/mo, Pinecone ~$2.1k/mo at 10M×768 (list prices, Dec 2026)." },
    },
    {
      id: "c-fetch-2", kind: "tool", name: "fetch_page", agent: "researcher-c", parentId: "c-fetch-1",
      startedAt: "2026-12-13T10:00:19Z", durationMs: 5900, costUsd: 0.002,
      input: { url: "https://qdrant.tech/documentation/cloud/backups" },
      output: { error: "403 Forbidden (bot protection)" },
      error: "403 Forbidden (bot protection)",
    },
    {
      id: "b-done", kind: "llm", name: "gpt-5-mini", model: "gpt-5-mini", agent: "researcher-b", parentId: "b-fetch",
      startedAt: "2026-12-13T10:00:15Z", durationMs: 4800,
      inputTokens: 9200, outputTokens: 720, costUsd: 0.038,
      input: "Summarize p95 latency findings with caveats.",
      output: { summary: "Self-hosted Qdrant p95 ~18ms; managed tiers 25–45ms; vendor benchmarks disagree by 2×, treat with care." },
    },
    {
      id: "c-fetch-3", kind: "tool", name: "fetch_page", agent: "researcher-c", parentId: "c-fetch-2",
      startedAt: "2026-12-13T10:00:26Z", durationMs: 6300, costUsd: 0.002,
      input: { url: "https://qdrant.tech/documentation/cloud/backups" },
      output: { error: "403 Forbidden (bot protection)" },
      error: "403 Forbidden (bot protection)",
    },
    {
      id: "c-fetch-4", kind: "tool", name: "fetch_page", agent: "researcher-c", parentId: "c-fetch-3",
      startedAt: "2026-12-13T10:00:33Z", durationMs: 6000, costUsd: 0.002,
      input: { url: "https://qdrant.tech/documentation/cloud/backups" },
      output: { error: "403 Forbidden (bot protection)" },
      error: "403 Forbidden (bot protection)",
    },
    {
      id: "synth", kind: "llm", name: "claude-sonnet", model: "claude-sonnet-4-5", agent: "synthesizer", parentId: "plan",
      dependsOn: ["a-done", "b-done", "c-fetch-4"],
      startedAt: "2026-12-13T10:00:41Z", durationMs: 12400,
      inputTokens: 21400, outputTokens: 1980, costUsd: 0.19,
      input: "Write the comparison from the three researchers' notes. Operations notes are missing — researcher-c never reported back.",
      output: { report: "# Vector DB comparison\n\nPricing and latency sections complete. Operations: no data (researcher-c blocked) — recommendation withheld." },
    },
  ],
};

export const SAMPLE_TRACES: AgentTrace[] = [
  makeSample(
    "sample-refund-loop",
    "A support agent retries the same refund call five times, never noticing the validation error telling it exactly what's missing.",
    refundLoop,
  ),
  makeSample(
    "sample-research-blowup",
    "A research agent appends every fetched page to its context. The final synthesis call alone costs more than the rest of the run combined.",
    researchBlowup,
  ),
  makeSample(
    "sample-coding-recovery",
    "A coding agent hits a failing test, reads the expectation, fixes the root cause, and goes green. This is what healthy looks like.",
    codingRecovery,
  ),
  makeSample(
    "sample-multi-agent",
    "A planner fans out to three parallel researchers. Two report back in seconds; the third loops on a 403 for half a minute and the synthesizer ships without its section.",
    multiAgentResearch,
  ),
];
