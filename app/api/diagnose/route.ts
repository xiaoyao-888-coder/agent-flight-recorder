import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { generateText } from "ai";
import type { AgentTrace } from "@/lib/types";
import { analyzeTrace } from "@/lib/findings";
import {
  buildDiagnosisPrompt,
  diagnosisCostUsd,
  parseDiagnosisResponse,
  DIAGNOSIS_SYSTEM_PROMPT,
} from "@/lib/diagnosis";

/**
 * AI root-cause diagnosis (Amazon Bedrock, Nova Lite pinned by the
 * blackbox-ai integration).
 *
 * Signed-in users only: the browser sends its session JWT as a bearer
 * token and we validate it against the backend before spending anything.
 * Per-user rate limit (10/hour) is counted in public.diagnosis_usage via
 * a service_role client — users have no grant on that table, so they
 * cannot delete rows to reset the limit. Bedrock credentials come from
 * the environment role's session policy (integration-scoped); no keys in
 * code or client bundles.
 */

export const dynamic = "force-dynamic";

const RATE_LIMIT_PER_HOUR = 10;
const MAX_TRACE_STEPS = 500;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function isTrace(value: unknown): value is AgentTrace {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.name === "string" &&
    Array.isArray(t.steps) &&
    t.steps.length > 0 &&
    t.steps.length <= MAX_TRACE_STEPS &&
    t.steps.every(
      (s) =>
        s &&
        typeof s === "object" &&
        typeof (s as Record<string, unknown>).name === "string" &&
        typeof (s as Record<string, unknown>).index === "number",
    )
  );
}

export async function POST(request: Request): Promise<Response> {
  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  const modelId = process.env.BEDROCK_MODEL_ID;
  const region = process.env.BEDROCK_REGION;
  if (!backendUrl || !publishableKey || !modelId || !region) {
    return json({ error: "AI diagnosis is not configured in this environment." }, 503);
  }

  // --- authenticate -------------------------------------------------------
  const authHeader = request.headers.get("authorization") ?? "";
  const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!jwt) {
    return json({ error: "Sign in to run an AI diagnosis." }, 401);
  }
  // The user id is the JWT's sub claim, but never trust it unverified:
  // prove the token is valid for this backend with a Data API call that
  // only the authenticated role can make (runs has no anon grant). The
  // backend verifies the signature; a forged/expired token errors here.
  let userId: string | undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as { sub?: string; role?: string; exp?: number };
    if (
      payload.role === "authenticated" &&
      typeof payload.sub === "string" &&
      typeof payload.exp === "number" &&
      payload.exp > Date.now() / 1000
    ) {
      userId = payload.sub;
    }
  } catch {
    userId = undefined;
  }
  if (!userId) {
    return json({ error: "Your session has expired. Sign in again." }, 401);
  }
  const userClient = createClient(backendUrl, publishableKey, {
    webTokenProvider: () => jwt,
  });
  const probe = await userClient.from("runs").select("id").limit(1);
  if (probe.error) {
    return json({ error: "Your session has expired. Sign in again." }, 401);
  }

  // --- validate input -----------------------------------------------------
  let trace: unknown;
  try {
    trace = (await request.json())?.trace;
  } catch {
    return json({ error: "Request body must be JSON with a trace." }, 400);
  }
  if (!isTrace(trace)) {
    return json({ error: "That trace could not be read." }, 400);
  }

  // --- rate limit ---------------------------------------------------------
  const admin = createClient(backendUrl, {
    awsCredentialsProvider: fromNodeProviderChain(),
  });
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await admin
    .from("diagnosis_usage")
    .select("id")
    .eq("owner_id", userId)
    .gte("created_at", since);
  if (recent.error) {
    return json({ error: "Could not check your diagnosis quota. Try again." }, 502);
  }
  const used = (recent.data as unknown[] | null)?.length ?? 0;
  if (used >= RATE_LIMIT_PER_HOUR) {
    return json(
      {
        error: `Rate limit reached: ${RATE_LIMIT_PER_HOUR} AI diagnoses per hour. Try again later.`,
        remaining: 0,
      },
      429,
    );
  }
  // Record the attempt before calling the model so parallel requests and
  // model failures still count against the quota.
  const recorded = await admin
    .from("diagnosis_usage")
    .insert({ owner_id: userId })
    .select("id")
    .single();
  if (recorded.error) {
    return json({ error: "Could not record diagnosis usage. Try again." }, 502);
  }

  // --- call Bedrock -------------------------------------------------------
  const findings = analyzeTrace(trace);
  const prompt = buildDiagnosisPrompt(trace, findings);
  try {
    const bedrock = createAmazonBedrock({
      region,
      credentialProvider: fromNodeProviderChain(),
    });
    const { text, usage } = await generateText({
      model: bedrock(modelId),
      instructions: DIAGNOSIS_SYSTEM_PROMPT,
      prompt,
      temperature: 0.2,
      maxOutputTokens: 800,
    });
    const diagnosis = parseDiagnosisResponse(text, trace.steps.length);
    if (!diagnosis) {
      return json(
        { error: "The model returned an unreadable diagnosis. Try again." },
        502,
      );
    }
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;
    return json({
      diagnosis,
      model: modelId,
      inputTokens,
      outputTokens,
      costUsd: diagnosisCostUsd(inputTokens, outputTokens),
      remaining: RATE_LIMIT_PER_HOUR - used - 1,
    });
  } catch (e) {
    // Server-side only: helps diagnose model-access/allowlist blocks.
    const message = e instanceof Error ? e.message : String(e);
    console.error("diagnose: bedrock call failed:", message);
    if (/allowlist|corporate customer|further information|verify you/i.test(message)) {
      return json(
        {
          error:
            "The AI model is still being enabled for this AWS account (Bedrock access review pending). " +
            "Everything else works — try again once access is granted.",
          pending: true,
        },
        502,
      );
    }
    return json({ error: "The AI diagnosis service is unavailable right now." }, 502);
  }
}
