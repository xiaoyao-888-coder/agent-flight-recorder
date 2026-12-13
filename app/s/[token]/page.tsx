import Link from "next/link";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import ReplayView from "@/components/ReplayView";
import { isValidShareToken } from "@/lib/share";
import type { AgentTrace } from "@/lib/types";

/**
 * Public, read-only diagnosis report behind a share token.
 *
 * The token is validated here, on the server. The lookup uses a
 * service_role client (SigV4-signed with the environment's role, no key
 * material in code or client bundles) because anon has no grant on
 * runs/shares — a share link is the only public read path, and it can
 * only ever resolve to the one run its token was minted for.
 */

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Shared agent diagnosis — Blackbox",
  description: "A shared Blackbox flight-recorder report for an AI agent run.",
};

async function loadSharedTrace(token: string): Promise<AgentTrace | null> {
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url || !isValidShareToken(token)) return null;

  const admin = createClient(url, {
    awsCredentialsProvider: fromNodeProviderChain(),
  });

  const share = await admin
    .from("shares")
    .select("run_id")
    .eq("token", token)
    .maybeSingle();
  const runId = (share.data as { run_id?: string } | null)?.run_id;
  if (share.error || !runId) return null;

  const run = await admin
    .from("runs")
    .select("id,title,trace,created_at")
    .eq("id", runId)
    .maybeSingle();
  const row = run.data as { trace?: AgentTrace } | null;
  if (run.error || !row?.trace) return null;

  return { ...row.trace, isSample: false };
}

export default async function SharedReportPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const trace = await loadSharedTrace(token);

  return (
    <div className="shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Blackbox home">
          <span className="brand-mark" aria-hidden="true">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
              <path
                d="M3 15.5c2.5 0 2.5-7 5-7s2.5 7 5 7 2.5-7 5-7 2 4.5 3 4.5"
                stroke="#fff"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="20.4" cy="12.5" r="1.7" fill="#fff" />
            </svg>
          </span>
          <span>
            <span className="brand-name">Blackbox</span>
            <br />
            <span className="brand-sub">the flight recorder for AI agents</span>
          </span>
        </Link>
        <span className="badge">shared report · read-only</span>
      </header>

      {trace ? (
        <ReplayView trace={trace} />
      ) : (
        <main>
          <section className="hero">
            <div className="eyebrow">Shared report</div>
            <h1>
              This link doesn&apos;t
              <br />
              <span className="grad">resolve to a run.</span>
            </h1>
            <p>
              The share link may have been revoked, or the run was deleted by its owner.{" "}
              <Link href="/">Open Blackbox</Link> to replay a sample trace or import your own.
            </p>
          </section>
        </main>
      )}

      <footer className="footer">
        Shared with Blackbox — paste an agent trace, replay where it went wrong, share the
        diagnosis. <Link href="/">Try it on your own run →</Link>
      </footer>
    </div>
  );
}
