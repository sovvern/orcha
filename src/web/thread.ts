import type { Message } from "../shared/contract";

/** One entry in the conversation: a message, or something sent from here that the list does not show yet. */
export interface Item extends Message {
  /** Replaces the sender's name, for example "You answered". */
  readonly label?: string;
}

export interface Outgoing {
  readonly id: string;
  readonly text: string;
  readonly at: string;
  /** Messages already on screen when this was sent, so it is not matched with an older, equal one. */
  readonly known: ReadonlySet<string>;
  readonly sending: boolean;
}

/** Sent messages the conversation does not contain yet. Each listed message accounts for one of them. */
export function unlisted(outgoing: readonly Outgoing[], messages: readonly Message[]): readonly Outgoing[] {
  const used = new Set<string>();
  return outgoing.filter((o) => {
    const match = messages.find((m) => m.from !== "agent" && !o.known.has(m.id) && !used.has(m.id) && m.text.trim() === o.text);
    if (match) used.add(match.id);
    return !match;
  });
}

export function conversation(messages: readonly Message[], answered: readonly Item[], outgoing: readonly Outgoing[]): readonly Item[] {
  const items: Item[] = [...messages];
  for (const answer of answered) {
    const after = items.findLastIndex((i) => i.at <= answer.at);
    items.splice(after + 1, 0, answer);
  }
  for (const o of unlisted(outgoing, messages)) items.push({ id: o.id, from: "you", senderName: null, text: o.text, at: o.at, label: o.sending ? "You, sending…" : "You" });
  return items;
}

export const PAGE = 60;

/** Where the visible part starts. It stays at the same message while new ones arrive. */
export function windowStart(items: readonly Item[], firstId: string | null): number {
  const kept = firstId === null ? -1 : items.findIndex((i) => i.id === firstId);
  return kept >= 0 ? kept : Math.max(0, items.length - PAGE);
}

const dayOf = (at: string | number) => new Date(at).toDateString();
const DAY = new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" });
const DAY_AND_YEAR = new Intl.DateTimeFormat("en", { month: "long", day: "numeric", year: "numeric" });

export function dayLabel(at: string, now = Date.now()): string {
  const today = new Date(now);
  if (dayOf(at) === dayOf(now)) return "Today";
  if (dayOf(at) === dayOf(new Date(now).setDate(today.getDate() - 1))) return "Yesterday";
  return (new Date(at).getFullYear() === today.getFullYear() ? DAY : DAY_AND_YEAR).format(new Date(at));
}

export interface Row {
  readonly item: Item;
  /** Set where a new day starts. */
  readonly day: string | null;
  /** False when the same sender wrote just before, so the name is not repeated. */
  readonly named: boolean;
}

export function rowsOf(items: readonly Item[], now = Date.now()): readonly Row[] {
  const showDays = items.some((i) => dayOf(i.at) !== dayOf(now));
  return items.map((item, i): Row => {
    const before = items[i - 1];
    const newDay = !before || dayOf(before.at) !== dayOf(item.at);
    const sameSender = before && before.from === item.from && before.senderName === item.senderName && before.label === item.label;
    return {
      item,
      day: showDays && newDay ? dayLabel(item.at, now) : null,
      named: newDay || !sameSender || Date.parse(item.at) - Date.parse(before.at) > 5 * 60_000,
    };
  });
}
