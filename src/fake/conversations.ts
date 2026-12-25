import type { Agent, Message, Question } from "../shared/contract";

const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const you = (id: string, text: string, minutes: number): Message => ({ id, from: "you", senderName: null, text, at: at(minutes) });
const says = (id: string, text: string, minutes: number): Message => ({ id, from: "agent", senderName: null, text, at: at(minutes) });
const other = (id: string, senderName: string, text: string, minutes: number): Message => ({ id, from: "other-agent", senderName, text, at: at(minutes) });

const PLAN = `I've read the whole checkout and written down what I'd change, in the order I'd do it.

1. Move the basket rules into one place
Today the discount rules are in three files: \`basket.ts\`, \`summary.tsx\` and the payment handler. They disagree about rounding, which is why the total on the last page can be one cent off. I'd keep one function and call it from all three.

\`\`\`ts
export function totals(basket: Basket): Totals {
  const goods = basket.lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const discount = basket.discount ? applyDiscount(basket.discount, goods) : 0;
  const delivery = basket.delivery?.price ?? null;
  return { goods, discount, delivery, toPay: goods - discount + (delivery ?? 0) };
}
\`\`\`

2. Show the delivery date before payment
People ask support for this more than anything else. The date is already known once the postcode is filled in, so it's a display change and one extra field in the reply from \`/api/delivery\`.

3. Let people keep an address
This needs a table, a small settings page and a decision about guests. Storefront will ask you about that when it gets there.

4. Refunds without leaving the order page
Payments owns this. The card provider needs up to ten seconds to answer, so the page has to show that the refund is on its way instead of waiting for it.

5. Remove the old checkout
Only after the new one has been used for a week. The old code is reached from four places:

\`\`\`
src/pages/basket.tsx
src/pages/account/orders/[id]/pay-again.tsx
src/emails/abandoned-basket.tsx
src/legacy/checkout/index.js
\`\`\`

What I would not do
I'd leave the tax rules alone. They look strange, but the comments point to a written answer from the accountant, and nothing in this work depends on them.

How I'd split it
Payments gets 1 and 4, Storefront gets 2 and 3, and I keep 5 until the end. Each manager gets at most three workers so that their changes stay small enough to read.

Risks
The payment handler has no tests at all. I'd write those first, before anyone moves code. That is about half a day and it makes everything after it safer.

If you agree, I'll start both managers now.`;

/** Rounds of a long-running job. `{n}` makes each one different. */
const ROUNDS: readonly (readonly [Message["from"], string])[] = [
  ["other-agent", "Batch {n} is in. All tests pass."],
  ["agent", "Thanks. Reading the changes now."],
  ["agent", "Two notes on batch {n}. The error text is good, but `formatPrice` is called twice for each line. Please pass the finished text down instead."],
  ["other-agent", "Fixed. It's one call now."],
  ["agent", "Merged batch {n} into the checkout branch."],
  ["you", "How far along are we?"],
  ["agent", "{n} of 40 batches are merged. Payments is ahead of plan. Storefront is waiting for the delivery reply format, which I'm writing now."],
  ["other-agent", "I need to know if a delivery can have no date. Some couriers don't give one."],
  ["agent", "Yes, it can. Use `null` and show \"We'll email you the date\".\n\n```ts\ninterface Delivery {\n  price: number;\n  date: string | null;\n}\n```"],
  ["other-agent", "Clear, thanks."],
  ["you", "Please keep the old address format working until the end of the month."],
  ["agent", "Noted. I've told both managers, and there's a test that fails if somebody removes it early."],
];

/** About 300 messages over four days, for the lead of the small team. */
function longThread(): readonly Message[] {
  const start = 4 * 24 * 60;
  const messages: Message[] = [
    you("l-1", "Rebuild the checkout. Keep the old one working until the new one is ready. Start by telling me what you'd change.", start),
    says("l-2", PLAN, start - 14),
    you("l-3", "Good plan. Go ahead.", start - 31),
  ];
  for (let i = 0; messages.length < 298; i++) {
    const [from, text] = ROUNDS[i % ROUNDS.length]!;
    const batch = Math.floor(i / ROUNDS.length) + 1;
    const minutes = start - 60 - i * 19;
    messages.push({ id: `l-${messages.length + 1}`, from, senderName: from === "other-agent" ? (batch % 2 ? "Payments" : "Storefront") : null, text: text.replace("{n}", String(batch)), at: at(minutes) });
  }
  return [...messages, you("l-299", "What's left for today?", 41), says("l-300", "The refund page and the address form. Both need a decision from you, so I've asked the workers to send you their questions directly.", 39)];
}

const THREADS: Record<string, () => readonly Message[]> = {
  lead: longThread,
  payments: () => [
    other("p-1", "Checkout rebuild", "Take on everything about payment: the shared totals, refunds and the messages from the card provider. Write the missing tests first.", 190),
    says("p-2", "Starting with the tests. I'll give refunds and the card messages to two workers once the totals are safe to build on.", 187),
    says("p-3", "The totals now come from one function. The one-cent difference is gone, and there's a test for it.", 122),
    other("p-4", "Refund flow", "The provider can refuse a refund after 180 days. What should the page say?", 64),
    says("p-5", "Say when the limit was passed and offer a bank transfer instead. Don't show the provider's own text.", 62),
    says("p-summary", "## Where payments stands\n\n**Done:** the totals and their tests. *Refunds* are next.\n\n- Tests: **14 passed**, 0 failed\n- Changed `totals()` in `src/basket.ts`\n  - and the page that shows it\n\n| Part | State |\n| --- | --- |\n| Totals | Done |\n| Refunds | In progress |\n\n> The provider allows refunds for 180 days.\n\nSee [the pull request](https://example.com/pull/38).", 4),
  ],
  storefront: () => [
    other("s-1", "Checkout rebuild", "Take on the pages: delivery date, saved addresses, basket summary.", 188),
    says("s-2", "Split into three. I've started a worker for each, and one short job that looks for old code we can remove.", 184),
    says("s-3", "The delivery date is in and looks right on a phone too.", 47),
    says("s-4", "One decision before I go on with saved addresses.", 2),
  ],
  cart: () => [
    other("c-1", "Storefront", "Rebuild the basket summary. Product names come from sellers, so treat them as unsafe text.", 96),
    says("c-2", "I tested with a product named <img src=x onerror=alert(1)> and another named <script>document.title = \"oops\"</script>. Both have to show up as plain text.", 30),
    says("c-3", "The build failed: `CartLine` has no `discount` field. I need that added to the shared types before I can continue.\n\n```\nsrc/basket/summary.tsx(41,22): error TS2339: Property 'discount' does not exist on type 'CartLine'.\n```", 8),
  ],
};

const SAYS: Record<Agent["status"], string> = {
  working: "I've finished the first part and I'm running the tests now. No blockers.",
  "needs-you": "I need a decision from you before I can go on.",
  done: "Finished. All tests pass and my changes are committed.",
  failed: "The build failed: `CartLine` has no `discount` field. I need that added to the shared types before I can continue.",
  idle: "Ready. Waiting for my next task.",
};

export function threadOf(agent: Agent, parent: Agent | undefined, small: boolean): readonly Message[] {
  const written = small ? THREADS[agent.id] : undefined;
  if (written) return written();
  const task = `Take on "${agent.title}". Stay inside your own files, commit your work, and report back when the tests pass.`;
  return [
    parent ? other(`${agent.id}-task`, parent.title, task, 64) : you(`${agent.id}-task`, task, 64),
    says(`${agent.id}-reply`, SAYS[agent.status], 3),
  ];
}

/** What the payments manager writes while someone watches, one line every few seconds. */
export const LIVE: readonly string[] = [
  "Running the payment tests again after the last merge.",
  "212 tests pass. One is slow: the refund retry waits a real second.",
  "Changed that test to use a fake clock. The whole run is down to 9 seconds.",
  "Card webhooks sent its next part. Reading it now.",
  "It handles the same card message arriving twice, which was my main worry.",
  "One change needed. The handler answers before the payment is saved:\n\n```ts\nawait save(payment);\nreply.status(200);\n```\n\nIt has to be in this order.",
  "Sent that back to Card webhooks.",
  "Meanwhile I'm checking the totals against last month's real orders.",
  "All 1,840 orders give the same total as before.",
  "Merging the totals now.",
];

export function questionsFor(agent: Agent, small: boolean, asked: number): readonly Question[] {
  const id = (n: number) => `${agent.id}-${asked}-${n}`;
  const guests: Question = {
    id: id(1),
    parts: [
      {
        id: "guests",
        text: "Should guests be able to save an address?",
        multiple: false,
        options: [
          { label: "Signed-in only", description: "Recommended. Nothing extra to build." },
          { label: "Guests too", description: "Needs a clean-up job for old addresses." },
        ],
      },
    ],
  };
  if (!small || asked > 0) return [guests];
  if (agent.id === "refunds") {
    return [{
      id: id(1),
      parts: [
        {
          id: "approve", text: "Who may give a refund?", multiple: false,
          options: [
            { label: "Anyone in support", description: "Fast, but there is no second check." },
            { label: "Support up to 100, managers above", description: "Recommended. Most refunds are under 100." },
            { label: "Managers only", description: null },
          ],
        },
        {
          id: "tell", text: "How should the customer hear about it?", multiple: true,
          options: [{ label: "Email", description: null }, { label: "Text message", description: "Costs about 0.04 each." }, { label: "On the order page", description: null }],
        },
        { id: "wording", text: "What should the message say when a refund is refused?", multiple: false, options: [] },
      ],
    }];
  }
  if (agent.id === "address") {
    return [
      {
        id: id(1),
        parts: [{
          id: "lookup", text: "Which postcode lookup should I use?", multiple: false,
          options: [{ label: "The one from the old checkout", description: "Already paid for. Slower." }, { label: "A new one", description: "Faster, but somebody has to sign up for it." }],
        }],
      },
      { id: id(2), parts: [{ id: "limit", text: "How many addresses may one person save?", multiple: false, options: [] }] },
    ];
  }
  if (agent.id === "p-crash") {
    return [{
      id: id(1),
      parts: [{
        id: "fix", text: "Sync loses its connection when the laptop sleeps. How should it recover?", multiple: false,
        options: [{ label: "Reconnect on wake", description: "Recommended. A small change." }, { label: "Ask before reconnecting", description: "Safer on mobile data, but one more dialog." }],
      }],
    }];
  }
  return [guests];
}
