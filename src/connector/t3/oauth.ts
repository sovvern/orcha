import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Access } from "../../shared/contract";
import { t3Command } from "./command";
import type { StoredSignIn } from "./tokenStore";

const REFUSED = "The sign-in was not approved.";
const FAILED = "T3 Code could not finish the sign-in. Try again with a new code.";
const TIMEOUT = 10_000;

/**
 * T3's page lets the person pick any level, whatever Orcha asked for. A code limited to reading
 * cannot approve more than reading, even when the wrong level is picked.
 */
export const codeCommand = (access: Access) =>
  `${t3Command()} auth pairing create --ttl 15m${access === "read-only" ? " --scope orchestration:read" : ""}`;

export interface SignInAttempt {
  readonly url: string;
  /** Resolves once the person approved. Rejects with a message for the person. */
  readonly result: Promise<StoredSignIn>;
  cancel(): void;
}

const random = () => randomBytes(32).toString("base64url");
const same = (a: string, b: string) => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};

/** OAuth with PKCE. T3's page sends the browser back to a one-time address on this computer. */
export async function startSignIn(origin: string, access: Access): Promise<SignInAttempt> {
  const state = random();
  const verifier = random();
  let settle!: (code: string) => void;
  let refuse!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    settle = resolve;
    refuse = reject;
  });

  let host = "";
  const server = createServer((request, response) => {
    const answer = (status: number, text: string) => {
      response.writeHead(status, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        connection: "close",
      });
      response.end(text);
    };
    // Any website can send requests here, so nothing in one may throw.
    const url = URL.parse(request.url ?? "/", `http://${host}`);
    if (request.method !== "GET" || request.headers.host !== host || url?.pathname !== "/callback") return answer(404, "Not found.");
    const query = url.searchParams;
    const issuer = query.get("iss");
    if (!same(query.get("state") ?? "", state) || (issuer !== null && issuer !== origin)) return answer(400, "This sign-in link is out of date.");
    const received = query.get("code");
    if (received === null) {
      answer(200, "Orcha was not given access. You can close this tab.");
      return refuse(new Error(REFUSED));
    }
    answer(200, "You can close this tab and go back to Orcha.");
    settle(received);
  });
  await listen(server);
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const redirect = `http://${host}/callback`;
  const cancel = () => {
    server.close();
    refuse(new Error(REFUSED));
  };

  try {
    const registered = await post(`${origin}/oauth/mcp/register`, "application/json", JSON.stringify({
      client_name: "Orcha",
      redirect_uris: [redirect],
      grant_types: ["authorization_code"],
      token_endpoint_auth_method: "none",
    }));
    const clientId = registered.client_id;
    if (typeof clientId !== "string") throw new Error(FAILED);
    const resource = `${origin}/mcp`;
    const result = code
      .then(async (received) => {
        const granted = await post(`${origin}/oauth/mcp/token`, "application/x-www-form-urlencoded", new URLSearchParams({
          grant_type: "authorization_code",
          code: received,
          redirect_uri: redirect,
          client_id: clientId,
          code_verifier: verifier,
          resource,
        }).toString());
        return readGrant(granted, access);
      })
      .finally(() => server.close());
    // Whoever cancels may no longer be listening.
    result.catch(() => {});
    return {
      url: `${origin}/oauth/mcp/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirect,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        state,
        resource,
      })}`,
      result,
      cancel,
    };
  } catch (error) {
    code.catch(() => {});
    cancel();
    throw error;
  }
}

function readGrant(granted: Record<string, unknown>, wanted: Access): StoredSignIn {
  const { access_token: token, expires_in: seconds, scope } = granted;
  if (typeof token !== "string" || typeof seconds !== "number") throw new Error(FAILED);
  const scopes = typeof scope === "string" ? scope.split(" ") : [];
  return {
    token,
    // The narrower of what was asked for and what was approved.
    access: wanted === "messaging" && scopes.includes("orchestration:operate") ? "messaging" : "read-only",
    full: scopes.includes("settings:write"),
    expiresAt: Date.now() + seconds * 1_000,
  };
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

const listen = (server: Server) =>
  new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
