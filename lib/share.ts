/**
 * Share-link tokens: 24 random bytes, base64url-encoded (32 chars).
 * The token is the only credential for a public report link, so it must be
 * unguessable and validated strictly before any database lookup.
 */

export const SHARE_TOKEN_BYTES = 24;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function isValidShareToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Generate a fresh share token using WebCrypto (browser and Node 19+). */
export function generateShareToken(): string {
  const bytes = new Uint8Array(SHARE_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

export function sharePath(token: string): string {
  return `/s/${token}`;
}
