import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

/**
 * Shared server-side auth + rate limiting for AI routes (diagnose, fork).
 * The browser sends its session JWT; we prove it against the backend
 * (runs has no anon grant) before trusting the sub claim. Usage is
 * counted in public.diagnosis_usage via service_role — users have no
 * grant on that table and cannot reset their own limit.
 */

export interface AiRouteContext {
  userId: string;
  backendUrl: string;
  modelId: string;
  region: string;
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export async function authenticateAiRequest(
  request: Request,
  actionLabel: string,
): Promise<{ ctx: AiRouteContext } | { error: Response }> {
  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  const modelId = process.env.BEDROCK_MODEL_ID;
  const region = process.env.BEDROCK_REGION;
  if (!backendUrl || !publishableKey || !modelId || !region) {
    return { error: json({ error: `${actionLabel} is not configured in this environment.` }, 503) };
  }
  const authHeader = request.headers.get("authorization") ?? "";
  const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!jwt) return { error: json({ error: `Sign in to ${actionLabel}.` }, 401) };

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
  if (!userId) return { error: json({ error: "Your session has expired. Sign in again." }, 401) };

  const userClient = createClient(backendUrl, publishableKey, {
    webTokenProvider: () => jwt,
  });
  const probe = await userClient.from("runs").select("id").limit(1);
  if (probe.error) {
    return { error: json({ error: "Your session has expired. Sign in again." }, 401) };
  }
  return { ctx: { userId, backendUrl, modelId, region } };
}

/**
 * Count + record one usage of `kind` against the hourly limit.
 * Returns remaining quota, or an error Response (429/502).
 * Falls back gracefully if the kind column is not migrated yet in an
 * environment: counts all rows (stricter, never looser).
 */
export async function consumeQuota(
  ctx: AiRouteContext,
  kind: "diagnosis" | "fork",
  limitPerHour: number,
  actionLabel: string,
): Promise<{ remaining: number } | { error: Response }> {
  const admin = createClient(ctx.backendUrl, {
    awsCredentialsProvider: fromNodeProviderChain(),
  });
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  let recent = await admin
    .from("diagnosis_usage")
    .select("id")
    .eq("owner_id", ctx.userId)
    .eq("kind", kind)
    .gte("created_at", since);
  let kindSupported = !recent.error;
  if (recent.error) {
    recent = await admin
      .from("diagnosis_usage")
      .select("id")
      .eq("owner_id", ctx.userId)
      .gte("created_at", since);
  }
  if (recent.error) {
    return { error: json({ error: `Could not check your ${actionLabel} quota. Try again.` }, 502) };
  }
  const used = (recent.data as unknown[] | null)?.length ?? 0;
  if (used >= limitPerHour) {
    return {
      error: json(
        {
          error: `Rate limit reached: ${limitPerHour} ${actionLabel}s per hour. Try again later.`,
          remaining: 0,
        },
        429,
      ),
    };
  }
  // Record before calling the model so failures/parallel calls still count.
  let recorded = kindSupported
    ? await admin.from("diagnosis_usage").insert({ owner_id: ctx.userId, kind }).select("id").single()
    : await admin.from("diagnosis_usage").insert({ owner_id: ctx.userId }).select("id").single();
  if (recorded.error && kindSupported) {
    kindSupported = false;
    recorded = await admin
      .from("diagnosis_usage")
      .insert({ owner_id: ctx.userId })
      .select("id")
      .single();
  }
  if (recorded.error) {
    return { error: json({ error: `Could not record ${actionLabel} usage. Try again.` }, 502) };
  }
  return { remaining: limitPerHour - used - 1 };
}

/** True when an error message looks like the Bedrock account allowlist block. */
export function isBedrockAllowlistBlock(message: string): boolean {
  return /allowlist|corporate customer|further information|verify you/i.test(message);
}

export const BEDROCK_PENDING_MESSAGE =
  "The AI model is still being enabled for this AWS account (Bedrock access review pending). " +
  "Everything else works — try again once access is granted.";
