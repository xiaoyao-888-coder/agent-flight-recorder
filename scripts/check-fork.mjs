// End-to-end check of POST /api/fork-rerun + one diagnose call (allowlist
// probe) against a deployed preview. Creates a throwaway user, deletes it.
// Usage: AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... \
//        AWS_REGION=ap-southeast-2 npx tsx scripts/check-fork.mjs [baseUrl]
// Never run on production.
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { randomBytes } from "node:crypto";
import { SAMPLE_TRACES } from "../lib/samples.ts";

const base = process.argv[2] ?? "https://preview-jiec--agent-flight-recorder.amplify.app";
const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
if (!url || !key) throw new Error("set AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY");

const refund = SAMPLE_TRACES[0];
const forkStepIndex = refund.steps.findIndex(
  (s) => s.kind === "tool" && s.name === "issue_refund",
);

async function call(path, token, payload) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const guest = await call("/api/fork-rerun", null, { trace: refund, forkStepIndex });
console.log("guest fork:", guest.status, guest.body?.error);

const client = createClient(url, key);
const email = `check-fork-${Date.now()}@example.com`;
const password = randomBytes(18).toString("base64");
const up = await client.auth.signUp.email({ email, password, name: "check fork" });
if (up.error) throw new Error(`signUp: ${up.error.code} ${up.error.message}`);
const { data } = await client.auth.getSession();
const token = data?.session?.access_token;
const userId = data?.session?.user?.id;
console.log("test user:", email, userId ? "(session ok)" : "(NO SESSION)");

try {
  const diag = await call("/api/diagnose", token, { trace: refund });
  console.log(
    "diagnose (allowlist probe):",
    diag.status,
    diag.body?.diagnosis
      ? `ok confidence=${diag.body.diagnosis.confidence}`
      : `${diag.body?.error}${diag.body?.pending ? " [pending]" : ""}`,
  );

  const fork = await call("/api/fork-rerun", token, {
    trace: refund,
    forkStepIndex,
    editedResult: { refund_id: "rf_check", amount_usd: 129.0, status: "issued" },
  });
  if (fork.body?.trace) {
    const steps = fork.body.trace.steps;
    console.log(
      "fork:",
      fork.status,
      `outcome=${fork.body.trace.outcome} steps=${steps.length} modelCalls=${fork.body.modelCalls} cost=$${fork.body.costUsd?.toFixed(6)} remaining=${fork.body.remaining}`,
    );
    console.log(
      "fork new steps:",
      steps
        .slice(forkStepIndex + 1)
        .map((s) => `${s.kind}:${s.name}${s.source ? `(${s.source})` : ""}`)
        .join(" → "),
    );
  } else {
    console.log(
      "fork:",
      fork.status,
      `${fork.body?.error}${fork.body?.pending ? " [pending]" : ""}`,
    );
  }
} finally {
  if (userId) {
    const admin = createServerAdmin({ baseUrl: `${url}/auth` });
    const del = await admin.deleteUser({ userId });
    console.log("test user deleted:", del.error ? `${del.error.code} ${del.error.message}` : "ok");
  }
}
