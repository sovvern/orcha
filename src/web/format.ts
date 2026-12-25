import type { AgentRole, AgentStatus } from "../shared/contract";

export const STATUS_LABEL: Record<AgentStatus, string> = {
  working: "Working",
  "needs-you": "Needs you",
  done: "Done",
  failed: "Failed",
  idle: "Idle",
};

const ROLE_LABEL: Record<AgentRole, string> = { lead: "Lead", manager: "Manager", worker: "Worker" };

/** An agent without a team or a parent is just an agent. */
export const roleLabel = (role: AgentRole, hasTeam: boolean) => (role === "lead" && !hasTeam ? "Agent" : ROLE_LABEL[role]);

/** "Claude Opus 5.6" for "claude-opus-5-6". Other names stay as they are. */
export function modelName(model: string): string {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![\da-z])/.exec(model) ?? [];
  return family ? `Claude ${family[0]!.toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}` : model;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export const tokens = (count: number) => compact.format(count);

export function timeFromNow(iso: string, now = Date.now()): string {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  if (Math.abs(minutes) < 60) return minutes === 0 ? "just now" : relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return Math.abs(hours) < 24 ? relative.format(hours, "hour") : relative.format(Math.round(hours / 24), "day");
}
