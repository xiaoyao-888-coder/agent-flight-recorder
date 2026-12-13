"use client";

import { useEffect, useRef, useState } from "react";
import { backend, currentUser, type SessionUser } from "@/lib/backend";

function friendlyError(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "That email and password don't match an account.";
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
    case "USER_ALREADY_EXISTS":
      return "An account with that email already exists — sign in instead.";
    case "VALIDATION_ERROR":
    case "MISSING_FIELD":
      return "Check the email and password (at least 8 characters).";
    case "over_request_rate_limit":
      return "Too many attempts — wait a minute and try again.";
    default:
      return message ?? "Something went wrong. Try again.";
  }
}

export default function AuthPanel({
  user,
  onUserChange,
}: {
  user: SessionUser | null;
  onUserChange: (user: SessionUser | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    currentUser().then((u) => {
      onUserChange(u);
      setChecked(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  if (!backend()) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = backend();
    if (!b || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result =
        mode === "up"
          ? await b.auth.signUp.email({
              email: email.trim(),
              password,
              name: name.trim() || email.trim().split("@")[0],
            })
          : await b.auth.signIn.email({ email: email.trim(), password });
      if (result.error) {
        setError(friendlyError(result.error.code, result.error.message));
        return;
      }
      const u = await currentUser();
      onUserChange(u);
      setOpen(false);
      setPassword("");
    } catch {
      setError("Could not reach the sign-in service. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    const b = backend();
    if (!b) return;
    await b.auth.signOut();
    onUserChange(null);
    setOpen(false);
  };

  return (
    <div className="auth-wrap" ref={wrapRef}>
      {user ? (
        <button className="btn small" onClick={() => setOpen((o) => !o)} aria-haspopup="true">
          <span className="auth-dot" aria-hidden="true" />
          {user.name || user.email}
        </button>
      ) : (
        <button
          className="btn small primary"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="true"
          disabled={!checked}
        >
          {checked ? "Sign in" : "…"}
        </button>
      )}

      {open && (
        <div className="auth-pop" role="dialog" aria-label={user ? "Account" : "Sign in"}>
          {user ? (
            <>
              <p className="auth-email">{user.email}</p>
              <p className="auth-note">
                Saved runs and share links are tied to this account. Only you can see your runs
                until you share a link.
              </p>
              <button className="btn small ghost" onClick={signOut}>
                Sign out
              </button>
            </>
          ) : (
            <form onSubmit={submit}>
              <h3>{mode === "up" ? "Create your account" : "Welcome back"}</h3>
              <p className="auth-note">
                {mode === "up"
                  ? "Save traces, compare runs over time, and share diagnosis links."
                  : "Sign in to see your saved runs."}
              </p>
              {mode === "up" && (
                <label className="auth-field">
                  Name
                  <input
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ada Lovelace"
                  />
                </label>
              )}
              <label className="auth-field">
                Email
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </label>
              <label className="auth-field">
                Password
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete={mode === "up" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                />
              </label>
              {error && (
                <div className="alert auth-alert" role="alert">
                  {error}
                </div>
              )}
              <button className="btn primary auth-submit" type="submit" disabled={busy}>
                {busy ? "Working…" : mode === "up" ? "Create account" : "Sign in"}
              </button>
              <button
                type="button"
                className="auth-switch"
                onClick={() => {
                  setMode(mode === "up" ? "in" : "up");
                  setError(null);
                }}
              >
                {mode === "up"
                  ? "Already have an account? Sign in"
                  : "New to Blackbox? Create an account"}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
