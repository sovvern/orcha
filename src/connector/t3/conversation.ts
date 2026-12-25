import type { Answers, Message, Question } from "../../shared/contract";
import { type McpClient, RefusedError } from "./mcp";
import type { PendingQuestion, ThreadRead, TimelineItem } from "./types";

const MESSAGES = 60;
const PAGES = 5;
const LONGEST = 100_000;
const GONE = "This question can't be answered any more.";

/** The latest messages, oldest first. T3 answers in small pages and cuts long texts. */
export async function readMessages(mcp: McpClient, threadId: string, titleOf: (id: string) => string | null): Promise<readonly Message[]> {
  const items: TimelineItem[] = [];
  let before: number | null = null;
  for (let page = 0; page < PAGES && items.length < MESSAGES; page++) {
    const read: ThreadRead = await mcp.call("t3_thread_read", {
      threadId,
      limit: MESSAGES,
      runLimit: 1,
      maxCharsPerItem: 20_000,
      ...(before === null ? {} : { beforePosition: before }),
    });
    items.unshift(...read.items);
    before = read.earlierPosition ?? null;
    if (before === null || read.items.length === 0) break;
  }

  const messages: Message[] = [];
  for (const item of items) {
    const mine = item.type === "user_message";
    if (!mine && item.type !== "assistant_message") continue;
    const text = await wholeText(mcp, threadId, item);
    if (!text) continue;
    // T3 records messages sent through Orcha as sent by an outside app, with no sending thread.
    const you = mine && !item.senderThreadId && (item.createdBy === "user" || (item.createdBy === "agent" && item.creationSource === "mcp"));
    messages.push({
      id: item.itemId,
      from: !mine ? "agent" : you ? "you" : "other-agent",
      senderName: !mine || you ? null : item.senderThreadId ? (titleOf(item.senderThreadId) ?? "Another agent") : "T3 Code",
      text,
      at: item.updatedAt,
    });
  }
  return messages;
}

async function wholeText(mcp: McpClient, threadId: string, item: TimelineItem): Promise<string> {
  let text = item.text ?? "";
  let offset = item.textTruncated ? item.nextTextOffset : null;
  while (offset && text.length < LONGEST) {
    const read: ThreadRead = await mcp.call("t3_thread_read", { threadId, itemId: item.itemId, textOffset: offset, maxCharsPerItem: 20_000 });
    const next: TimelineItem | undefined = read.items[0];
    if (!next?.text) return text;
    text += next.text;
    offset = next.textTruncated ? next.nextTextOffset : null;
  }
  return offset ? `${text}\n\n(The rest is too long to show here. Open T3 Code to read it.)` : text;
}

export async function readQuestions(mcp: McpClient, threadId: string): Promise<readonly Question[]> {
  const { requestIds } = await mcp.call<{ requestIds: readonly string[] }>("t3_pending_request", { action: "list", threadId });
  return Promise.all(
    requestIds.map(async (id) => ({
      id,
      parts: (await readParts(mcp, threadId, id)).map((part) => ({
        id: part.id,
        text: part.question,
        multiple: part.multiSelect === true,
        options: part.options.map(({ label, description }) => ({ label, description: description || null })),
      })),
    })),
  );
}

export async function sendAnswer(mcp: McpClient, threadId: string, requestId: string, answers: Answers): Promise<void> {
  const parts = await readParts(mcp, threadId, requestId);
  await mcp
    .call("t3_pending_request", {
      action: "respond",
      threadId,
      requestId,
      answers: Object.fromEntries(parts.map((part) => [part.id, answerFor(part, answers[part.id] ?? [])])),
    })
    .catch(gone);
}

const readParts = async (mcp: McpClient, threadId: string, requestId: string) =>
  (await mcp.call<{ questions: readonly PendingQuestion[] }>("t3_pending_request", { action: "read", threadId, requestId }).catch(gone)).questions;

const gone = (error: unknown): never => {
  throw error instanceof RefusedError && error.code === "invalid_request" ? new Error(GONE) : error;
};

/** T3 wants option values where an option has one, a list only for multiple choice, and typed text on its own. */
function answerFor(part: PendingQuestion, given: readonly string[]): string | readonly string[] {
  const chosen = given.map((text) => text.trim()).filter(Boolean);
  const optionFor = (text: string) => part.options.find((option) => option.label.trim() === text);
  if (chosen.length === 0) {
    if (part.required === false && part.options.length === 0) return "";
    if (part.multiSelect && !part.required) return [];
    throw new Error("Answer every part of the question first.");
  }
  if (!chosen.every(optionFor)) {
    if (part.allowCustomAnswer === false) throw new Error("Choose one of the listed answers.");
    return chosen.join(", ");
  }
  if (part.multiSelect && chosen.length < (part.minSelections ?? 1)) throw new Error(`Choose at least ${part.minSelections} answers.`);
  const values = chosen.map((text) => optionFor(text)!.value ?? text);
  return part.multiSelect ? values : values[0]!;
}
