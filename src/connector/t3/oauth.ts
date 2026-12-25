import { createHash, randomBytes } from "node:crypto";
import type { StoredSignIn } from "./tokenStore";

const FAILED = "T3 Code could not finish connecting. Try again.";
const TIMEOUT = 10_000;
/** T3 sends the browser here after an approval. Orcha reads the answer itself, so nothing listens there. */
const REDIRECT = "http://127.0.0.1/orcha";

const random = () => randomBytes(32).toString("base64url");

/**
 * Asks T3 Code for access, and approves it with a one-time code from T3's own command. This is the
 * request that T3's approval page makes. The person agrees by pressing Connect in Orcha.
 * OAuth with PKCE, so what T3 answers is of no use to anyone else.
 */
export async function requestAccess(origin: string, createCode: () => Promise<string>): Promise<StoredSignIn> {
  const verifier = random();
  const state = random();
  const resource = `${origin}/mcp`;
  // First, so that no code is made when T3 is not there.
  const { client_id: clientId } = await post(`${origin}/oauth/mcp/register`, "application/json", JSON.stringify({
    client_name: "Orcha",
    redirect_uris: [REDIRECT],
    grant_types: ["authorization_code"],
    token_endpoint_auth_method: "none",
  }));
  if (typeof clientId !== "string") throw new Error(FAILED);

  const { redirectTo } = await post(`${origin}/oauth/mcp/decision`, "application/json", JSON.stringify({
    authorization: {
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      resource,
    },
    // T3 only lets an app message agents at or below its own level, and most run with full access.
    decision: { _tag: "pairing-code", access: "full-access", code: await createCode() },
  }));
  const answer = typeof redirectTo === "string" ? URL.parse(redirectTo)?.searchParams : null;
  const code = answer?.get("code");
  if (!code || answer?.get("state") !== state) throw new Error(FAILED);

  const granted = await post(`${origin}/oauth/mcp/token`, "application/x-www-form-urlencoded", new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT,
    client_id: clientId,
    code_verifier: verifier,
    resource,
  }).toString());
  const { access_token: token, expires_in: seconds, scope } = granted;
  if (typeof token !== "string" || typeof seconds !== "number") throw new Error(FAILED);
  if (typeof scope !== "string" || !scope.split(" ").includes("orchestration:operate")) {
    await revoke(origin, token).catch(() => {});
    throw new Error("T3 Code didn't allow Orcha to message agents.");
  }
  return { token, expiresAt: Date.now() + seconds * 1_000 };
}

export async function revoke(origin: string, token: string): Promise<void> {
  const response = await fetch(`${origin}/oauth/mcp/revoke`, {
    method: "POST",
    redirect: "error",
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error("T3 Code did not remove the access.");
}

async function post(url: string, type: string, body: string): Promise<Record<string, unknown>> {
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": type },
      body,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const result: unknown = await response.json();
    if (response.ok && typeof result === "object" && result !== null) return result as Record<string, unknown>;
  } catch {
    // Reported below. The cause can hold the code, so it must not travel further.
  }
  throw new Error(FAILED);
}
