import type { Answers, Question, QuestionPart } from "../shared/contract";

/** What the person has picked or typed for one part so far. */
export interface Pick {
  readonly chosen: readonly string[];
  /** They want to use their own words. Always true for a part without options. */
  readonly own: boolean;
  readonly typed: string;
}
export type Picks = Readonly<Record<string, Pick>>;

export const pickOf = (picks: Picks, part: QuestionPart): Pick =>
  (Object.hasOwn(picks, part.id) ? picks[part.id] : undefined) ?? { chosen: [], own: part.options.length === 0, typed: "" };

export function choose(part: QuestionPart, pick: Pick, label: string): Pick {
  if (!part.multiple) return { ...pick, chosen: [label], own: false };
  return { ...pick, chosen: pick.chosen.includes(label) ? pick.chosen.filter((l) => l !== label) : [...pick.chosen, label] };
}

export const chooseOwn = (part: QuestionPart, pick: Pick): Pick => (part.multiple ? { ...pick, own: !pick.own } : { ...pick, chosen: [], own: true });

function answerOf(part: QuestionPart, pick: Pick): readonly string[] {
  const chosen = part.options.map((o) => o.label).filter((label) => pick.chosen.includes(label));
  const typed = pick.own ? pick.typed.trim() : "";
  return typed ? [...chosen, typed] : chosen;
}

/** Why a part cannot be sent yet, or null. A ticked but empty own answer is unfinished, even beside other choices. */
export function missing(part: QuestionPart, pick: Pick): string | null {
  if (pick.own && pick.typed.trim() === "") return part.options.length === 0 ? "Type an answer before sending." : "Type your own answer, or choose one of the others.";
  if (answerOf(part, pick).length > 0) return null;
  return part.multiple ? "Choose at least one, or type your own answer." : "Choose one, or type your own answer.";
}

export function collect(question: Question, picks: Picks): { readonly answers: Answers } | { readonly missing: Readonly<Record<string, string>> } {
  const problems = question.parts.flatMap((part) => {
    const problem = missing(part, pickOf(picks, part));
    return problem ? [[part.id, problem] as const] : [];
  });
  if (problems.length > 0) return { missing: Object.fromEntries(problems) };
  return { answers: Object.fromEntries(question.parts.map((part) => [part.id, answerOf(part, pickOf(picks, part))])) };
}

export const summary = (question: Question, answers: Answers) => question.parts.map((part) => `${part.text}\n${(answers[part.id] ?? []).join(", ")}`).join("\n\n");

/** Stored picks come from the browser and may be damaged. */
export function readPicks(json: string): Picks {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== "object" || value === null) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, p]) => Array.isArray(p?.chosen) && typeof p.own === "boolean" && typeof p.typed === "string"),
    );
  } catch {
    return {};
  }
}
