import type { Change, ChangedFile, DiffLine, FileDiff } from "../shared/contract";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const file = (path: string, additions: number, deletions: number): ChangedFile => ({ path, additions, deletions });
const commit = (id: string, title: string, minutes: number, files: readonly ChangedFile[]): Change => ({ id, kind: "commit", title, at: ago(minutes), files });

const COMMON: readonly Change[] = [
  { id: "uncommitted", kind: "uncommitted", title: "Not committed yet", at: null, files: [file("src/checkout/format.ts", 4, 1)] },
  commit("9f2c1ab", "Keep the discount when the basket changes", 12, [file("src/checkout/basket.ts", 6, 3), file("src/checkout/basket.test.ts", 18, 0)]),
  commit("41d07be", "Show the delivery date before payment", 47, [file("src/checkout/delivery.tsx", 32, 8)]),
];

const TITLES = ["Merge the totals", "Add tests for refused cards", "Use one price format", "Rename the delivery step", "Fix the total after removing a line", "Show a message when the basket is empty"];

const OWN: Record<string, () => readonly Change[]> = {
  /** Many commits. */
  lead: () => Array.from({ length: 64 }, (_, i) => commit(`lead${i}`, TITLES[i % TITLES.length]!, 20 + i * 85, [file(`src/checkout/${["totals", "refused", "price", "delivery-step"][i % 4]}.ts`, 4 + (i * 7) % 30, i % 9)])),
  /** Many files. */
  payments: () => [
    ...COMMON,
    commit("c07e5a1", "Use one price format on every page", 95, Array.from({ length: 200 }, (_, i) => file(`src/pages/${["account", "basket", "orders", "products"][i % 4]}/section-${String(i + 1).padStart(3, "0")}.tsx`, 1 + (i % 5), 1 + (i % 3)))),
  ],
  /** A very large file, one that is cut off, and long folders. */
  webhooks: () => [
    { id: "uncommitted", kind: "uncommitted", title: "Not committed yet", at: null, files: [file("src/payments/webhooks/handle.ts", 9, 4)] },
    commit("b81f3d0", "Add the card provider's message types", 34, [
      file("src/payments/providers/cards/generated/schema/v3/messages/types.ts", 5_000, 0),
      file("src/payments/providers/cards/generated/schema/v3/fixtures/every-message-the-provider-has-ever-documented.json", 41_200, 12),
      file("src/payments/webhooks/index.ts", 3, 0),
    ]),
  ],
  storefront: () => [
    ...COMMON,
    commit("77ab210", "Replace the empty basket picture", 130, [file("public/images/empty-basket.png", 0, 0), file("src/basket/empty.tsx", 5, 5)]),
  ],
  cart: () => [
    { id: "uncommitted", kind: "uncommitted", title: "Not committed yet", at: null, files: [file("src/basket/summary.tsx", 21, 6), file("test/names/<img src=x onerror=alert(1)>.txt", 1, 0)] },
    commit("0c9d2ee", "Show <b>seller</b> names as plain text", 31, [file("src/basket/line.tsx", 7, 2)]),
  ],
};

export function changesOf(agentId: string, small: boolean): readonly Change[] {
  return (small ? OWN[agentId]?.() : undefined) ?? COMMON;
}

const CODE = [
  "export function updateBasket(basket: Basket, line: Line) {",
  "  const lines = replace(basket.lines, line);",
  "  const discount = stillValid(basket.discount, lines) ? basket.discount : null;",
  "  return { ...basket, lines, discount };",
  "}",
  "",
  "/** The date is null when the courier does not give one, and the page then says that it will be sent by email as soon as it is known. */",
  "export const deliveryText = (delivery: Delivery) => (delivery.date ? formatDate(delivery.date) : texts.dateByEmail);",
];
const line = (kind: DiffLine["kind"], i: number): DiffLine => ({ kind, text: CODE[i % CODE.length]! });

/** `version` changes the text of uncommitted work, so a refresh can be seen. */
export function diffOf(change: Change, path: string, version: number): FileDiff {
  const changed = change.files.find((f) => f.path === path);
  if (!changed) throw new Error("This file is no longer part of the change.");
  if (changed.additions + changed.deletions === 0) return { path, lines: [], truncated: false };
  if (path.includes("<img")) return { path, truncated: false, lines: [{ kind: "hunk", text: "@@ -0,0 +1 @@" }, { kind: "added", text: "<img src=x onerror=alert(1)>" }] };
  const truncated = changed.additions > 20_000;
  const additions = truncated ? 3_000 : changed.additions;
  if (changed.deletions === 0 || truncated) {
    return { path, truncated, lines: [{ kind: "hunk", text: `@@ -0,0 +1,${changed.additions} @@` }, ...Array.from({ length: additions }, (_, i): DiffLine => (path.endsWith("types.ts") ? { kind: "added", text: `export interface CardMessage${i + 1} { id: string; amount: number }` } : line("added", i)))] };
  }
  const start = 14;
  return {
    path,
    truncated,
    lines: [
      { kind: "hunk", text: `@@ -${start},${changed.deletions + 4} +${start},${additions + 4} @@ import { replace } from "./lines";` },
      { kind: "context", text: "" },
      { kind: "context", text: version > 0 ? `// Saved ${version} more times since you opened this` : "// Everything that changes a basket goes through here" },
      ...Array.from({ length: changed.deletions }, (_, i) => line("removed", i + 3)),
      ...Array.from({ length: additions }, (_, i) => line("added", i)),
      { kind: "context", text: "" },
      { kind: "context", text: "export default updateBasket;" },
    ],
  };
}
