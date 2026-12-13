// End-to-end check of POST /api/diagnose against a deployed preview:
// guest rejection, signed-in diagnosis (sample + imported trace), and the
// 10/hour rate limit. Creates a throwaway user and deletes it afterwards.
// Usage: AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... \
//        AWS_REGION=ap-southeast-2 npx tsx scripts/check-diagnose.mjs [baseUrl]
// Never run on production.
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { randomBytes } from "node:crypto";
import { SAMPLE_TRACES } from "../lib/samples.ts";

const base = process.argv[2] ?? "https://preview-jiec--agent-flight-recorder.amplify.app";
const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
if (!url || !key) throw new Error("set AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY");

async function diagnose(token, trace) {
  const res = await fetch(`${base}/api/diagnose`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ trace }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const guest = await diagnose(null, SAMPLE_TRACES[0]);
console.log("guest:", guest.status, guest.body?.error);

const client = createClient(url, key);
const email = `check-diagnose-${Date.now()}@example.com`;
const password = randomBytes(18).toString("base64");
const up = await client.auth.signUp.email({ email, password, name: "check diagnose" });
if (up.error) throw new Error(`signUp: ${up.error.code} ${up.error.message}`);
const { data } = await client.auth.getSession();
const token = data?.session?.access_token;
const userId = data?.session?.user?.id;
console.log("test user:", email, userId ? "(session ok)" : "(NO SESSION)");

try {
  const sample = await diagnose(token, SAMPLE_TRACES[0]);
  console.log(
    "sample diagnosis:",
    sample.status,
    sample.body?.diagnosis
      ? `confidence=${sample.body.diagnosis.confidence} evidence=${sample.body.diagnosis.evidence.length} model=${sample.body.model} cost=$${sample.body.costUsd?.toFixed(6)} remaining=${sample.body.remaining}`
      : sample.body?.error,
  );

  const imported = {
    id: "imported-check",
    name: "imported-check-agent",
    sourceFormat: "langsmith",
    outcome: "failed",
    steps: [
      { id: "a", index: 0, kind: "llm", name: "gpt-check", depth: 0, durationMs: 800, inputTokens: 900, outputTokens: 60, costUsd: 0.004, costEstimated: true, output: "search" },
      { id: "b", index: 1, kind: "tool", name: "web_search", depth: 0, durationMs: 400, inputTokens: 0, outputTokens: 0, costUsd: 0, costEstimated: false, input: { q: "refund policy" }, error: "HTTP 503" },
      { id: "c", index: 2, kind: "llm", name: "gpt-check", depth: 0, durationMs: 700, inputTokens: 1100, outputTokens: 90, costUsd: 0.005, costEstimated: true, output: "answer without sources" },
    ],
  };
  const imp = await diagnose(token, imported);
  console.log(
    "imported diagnosis:",
    imp.status,
    imp.body?.diagnosis ? `confidence=${imp.body.diagnosis.confidence}` : imp.body?.error,
  );

  // Burn the rest of the hourly quota, then expect 429.
  let last;
  for (let i = 0; i < 12; i += 1) {
    last = await diagnose(token, imported);
    if (last.status === 429) break;
  }
  console.log("rate limit:", last.status, last.body?.error);
} finally {
  if (userId) {
    const admin = createServerAdmin({ baseUrl: `${url}/auth` });
    const del = await admin.deleteUser({ userId });
    console.log("test user deleted:", del.error ? `${del.error.code} ${del.error.message}` : "ok");
  }
}
