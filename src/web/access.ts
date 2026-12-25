import type { Access } from "../shared/contract";

export const ACCESS_LABEL: Record<Access, string> = { "read-only": "Read-only", messaging: "Messaging" };
/** T3 Code's own names for the same thing, exactly as its approval page shows them. */
export const T3_LABEL: Record<Access, string> = { "read-only": "Read only", messaging: "Full access" };
export const WHY_FULL_ACCESS =
  "This needs Full access in T3 Code, because T3 only lets an app message agents at or below its own level. Full access also lets an app start and stop agents and change T3 settings. Orcha does not use that.";

/** Which sign-in step is open, so a reload returns to it. */
export const STEP_KEY = "orcha-sign-in-step";
/** The last access that worked, so an expired sign-in can be explained. Each demo state has its own. */
const key = () => `orcha-access/${new URLSearchParams(location.search).get("demo") ?? ""}`;

export function rememberAccess(access: Access | null) {
  try {
    if (access) localStorage.setItem(key(), access);
    else localStorage.removeItem(key());
  } catch {
    // Without storage the first-run screen starts from its defaults.
  }
}

export function lastAccess(): Access | null {
  try {
    const value = localStorage.getItem(key());
    return value === "read-only" || value === "messaging" ? value : null;
  } catch {
    return null;
  }
}

/** "15 minutes" from `--ttl 15m`, or null when the command does not say. */
export function codeLifetime(command: string): string | null {
  const match = /--ttl[ =](\d+)(m|h)\b/.exec(command);
  if (!match) return null;
  const unit = match[2] === "m" ? "minute" : "hour";
  return `${match[1]} ${unit}${match[1] === "1" ? "" : "s"}`;
}
