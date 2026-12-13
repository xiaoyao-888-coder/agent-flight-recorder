// End-to-end check against a deployed preview backend: sign-up, save a run,
// mint a share token, verify RLS isolation (other user + anon see nothing).
// Usage: AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... node scripts/check-e2e.mjs
// Prints the share token on the last line as SHARE_TOKEN=<token> and the
// test user emails so they can be deleted afterwards. Never run on production.
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { randomBytes } from "node:crypto";

const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
if (!url || !key) throw new Error("set AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY");
const password = randomBytes(18).toString("base64");
const stamp = Date.now();

async function makeUser(tag) {
  const client = createClient(url, key);
  const email = `check-${tag}-${stamp}@example.com`;
  const up = await client.auth.signUp.email({ email, password, name: `check ${tag}` });
  if (up.error) throw new Error(`signUp ${tag}: ${up.error.code} ${up.error.message}`);
  const session = await client.auth.getSession();
  if (!session.data?.session?.user) throw new Error(`no session after signUp ${tag}`);
  console.log(`test user ${tag}: ${email}`);
  return client;
}

const a = await makeUser("a");
const b = await makeUser("b");

const trace = {
  id: "e2e-trace",
  name: "e2e-check-agent",
  sourceFormat: "blackbox",
  outcome: "failed",
  description: "Synthetic trace inserted by the end-to-end check.",
  steps: [
    { id: "s1", index: 0, kind: "llm", name: "gpt-check", depth: 0, durationMs: 900, inputTokens: 1200, outputTokens: 200, costUsd: 0.0066, costEstimated: true, output: "calling tool" },
    { id: "s2", index: 1, kind: "tool", name: "issue_refund", depth: 0, durationMs: 300, inputTokens: 0, outputTokens: 0, costUsd: 0, costEstimated: false, input: { order: "A-1" }, error: "gateway timeout" },
  ],
};

const ins = await a.from("runs").insert({
  title: trace.name, source_format: "blackbox", trace,
  findings: [], summary: { steps: 2, outcome: "failed" },
}).select("id,title").single();
if (ins.error) throw new Error(`insert run: ${ins.error.code} ${ins.error.message}`);
console.log("saved run:", ins.data.id);

const token = randomBytes(24).toString("base64url");
const share = await a.from("shares").insert({ run_id: ins.data.id, token }).select("token").single();
if (share.error) throw new Error(`insert share: ${share.error.code} ${share.error.message}`);
console.log("share created");

const own = await a.from("runs").select("id");
const other = await b.from("runs").select("id");
const anonClient = createClient(url, key);
const anon = await anonClient.from("runs").select("id");
const anonShares = await anonClient.from("shares").select("token");
console.log({
  own: own.data?.length, other: other.data?.length,
  anon: anon.data?.length ?? `error:${anon.error?.code}`,
  anonShares: anonShares.data?.length ?? `error:${anonShares.error?.code}`,
});
const ok = own.data?.length === 1 && other.data?.length === 0 &&
  (anon.data?.length ?? 0) === 0 && (anonShares.data?.length ?? 0) === 0;
console.log(ok ? "RLS OK" : "RLS FAIL");
console.log(`SHARE_TOKEN=${token}`);
process.exitCode = ok ? 0 : 1;
