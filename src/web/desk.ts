import { useSyncExternalStore } from "react";
import type { Message, OrchaClient } from "../shared/contract";
import { recall, remember } from "./drafts";
import type { Item, Outgoing } from "./thread";
import { reasonOf } from "./useLoad";

/**
 * What the person has written to each agent. It lives outside the components, so a message that
 * fails after they moved to another agent goes back to the agent it was meant for.
 */
export interface Desk {
  readonly draft: string;
  readonly outgoing: readonly Outgoing[];
  /** Answers sent from here. T3 does not promise to list them as messages. */
  readonly answered: readonly Item[];
  readonly problem: string | null;
  /** Goes up after each successful send, so the conversation is read again. */
  readonly sent: number;
}

const desks = new Map<string, Desk>();
const listeners = new Set<() => void>();
const draftKey = (agentId: string) => `orcha-draft/${agentId}`;

export function deskOf(agentId: string): Desk {
  let desk = desks.get(agentId);
  if (!desk) desks.set(agentId, (desk = { draft: recall(draftKey(agentId)), outgoing: [], answered: [], problem: null, sent: 0 }));
  return desk;
}

function change(agentId: string, values: Partial<Desk>) {
  desks.set(agentId, { ...deskOf(agentId), ...values });
  if (values.draft !== undefined) remember(draftKey(agentId), values.draft);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useDesk = (agentId: string) => useSyncExternalStore(subscribe, () => deskOf(agentId));
export const setDraft = (agentId: string, draft: string) => change(agentId, { draft });
export const addAnswered = (agentId: string, item: Item) => change(agentId, { answered: [...deskOf(agentId).answered, item] });
export const isSending = (desk: Desk) => desk.outgoing.some((o) => o.sending);

export async function sendDraft(client: OrchaClient, agentId: string, messages: readonly Message[]) {
  const before = deskOf(agentId);
  const text = before.draft.trim();
  if (!text || isSending(before)) return;
  const mine: Outgoing = { id: crypto.randomUUID(), text, at: new Date().toISOString(), known: new Set(messages.map((m) => m.id)), sending: true };
  change(agentId, { draft: "", problem: null, outgoing: [...before.outgoing, mine] });
  try {
    await client.sendMessage(agentId, text);
    const desk = deskOf(agentId);
    change(agentId, { sent: desk.sent + 1, outgoing: desk.outgoing.map((o) => (o.id === mine.id ? { ...o, sending: false } : o)) });
  } catch (cause) {
    const desk = deskOf(agentId);
    change(agentId, {
      // Anything typed while this was on its way stays, after the text that comes back.
      draft: desk.draft ? `${text}\n\n${desk.draft}` : text,
      problem: `Your message wasn’t sent. ${reasonOf(cause)}`,
      outgoing: desk.outgoing.filter((o) => o.id !== mine.id),
    });
  }
}
