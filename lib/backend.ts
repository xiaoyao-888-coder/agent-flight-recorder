import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { AgentTrace, TraceFormat } from "./types";
import { traceTotals } from "./types";
import { analyzeTrace } from "./findings";
import { generateShareToken } from "./share";

/**
 * Browser client for the Amplify Gen 3 backend (auth + Data API).
 * Returns null when the backend env vars are absent (plain `next dev`
 * without Amplify), so the guest experience keeps working offline.
 */

type BackendClient = ReturnType<typeof createClient>;

let client: BackendClient | null | undefined;

export function backend(): BackendClient | null {
  if (client !== undefined) return client;
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  client = url && key ? createClient(url, key) : null;
  return client;
}

export interface SessionUser {
  id: string;
  email: string;
  name?: string;
}

export async function currentUser(): Promise<SessionUser | null> {
  const b = backend();
  if (!b) return null;
  try {
    const { data } = await b.auth.getSession();
    const user = data?.session?.user as
      | { id: string; email: string; name?: string }
      | undefined;
    return user ? { id: user.id, email: user.email, name: user.name } : null;
  } catch {
    return null;
  }
}

/** Session JWT for calling our own API routes, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  const b = backend();
  if (!b) return null;
  try {
    const { data } = await b.auth.getSession();
    return data?.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** Row shape of public.runs as returned by the Data API. */
export interface RunRow {
  id: string;
  title: string;
  source_format: TraceFormat;
  trace: AgentTrace;
  findings: unknown;
  summary: Record<string, unknown>;
  created_at: string;
}

/** A trace plus the database id it was saved under, when known. */
export interface SavedTrace extends AgentTrace {
  savedId?: string;
  savedAt?: string;
}

export function rowToTrace(row: RunRow): SavedTrace {
  return {
    ...row.trace,
    id: `saved-${row.id}`,
    savedId: row.id,
    savedAt: row.created_at,
    isSample: false,
  };
}

export function traceToRow(trace: AgentTrace) {
  const totals = traceTotals(trace);
  return {
    title: trace.name,
    source_format: trace.sourceFormat,
    trace: { ...trace, isSample: undefined },
    findings: analyzeTrace(trace),
    summary: {
      outcome: trace.outcome,
      steps: totals.steps,
      toolCalls: totals.toolCalls,
      llmCalls: totals.llmCalls,
      errors: totals.errors,
      durationMs: totals.durationMs,
      totalTokens: totals.totalTokens,
      costUsd: totals.costUsd,
      findings: analyzeTrace(trace).length,
    },
  };
}

function describe(error: { code?: string; message?: string } | null): string {
  if (!error) return "Something went wrong.";
  return error.message ?? error.code ?? "Something went wrong.";
}

export async function listSavedRuns(): Promise<SavedTrace[]> {
  const b = backend();
  if (!b) return [];
  const { data, error } = await b
    .from("runs")
    .select("id,title,source_format,trace,findings,summary,created_at")
    .order("created_at", { ascending: false });
  if (error) throw new Error(describe(error));
  return ((data ?? []) as RunRow[]).map(rowToTrace);
}

export async function saveRun(trace: AgentTrace): Promise<SavedTrace> {
  const b = backend();
  if (!b) throw new Error("Backend is not configured in this build.");
  const { data, error } = await b
    .from("runs")
    .insert(traceToRow(trace))
    .select("id,title,source_format,trace,findings,summary,created_at")
    .single();
  if (error || !data) throw new Error(describe(error));
  return rowToTrace(data as RunRow);
}

export async function deleteRun(savedId: string): Promise<void> {
  const b = backend();
  if (!b) throw new Error("Backend is not configured in this build.");
  const { error } = await b.from("runs").delete().eq("id", savedId);
  if (error) throw new Error(describe(error));
}

/**
 * Create (or reuse) a public share link for a saved run.
 * Returns the share token; the public page is /s/<token>.
 */
export async function shareRun(savedId: string): Promise<string> {
  const b = backend();
  if (!b) throw new Error("Backend is not configured in this build.");
  const existing = await b
    .from("shares")
    .select("token")
    .eq("run_id", savedId)
    .order("created_at", { ascending: true })
    .limit(1);
  if (existing.error) throw new Error(describe(existing.error));
  const found = (existing.data as { token: string }[] | null)?.[0]?.token;
  if (found) return found;

  const token = generateShareToken();
  const { error } = await b.from("shares").insert({ run_id: savedId, token });
  if (error) throw new Error(describe(error));
  return token;
}
