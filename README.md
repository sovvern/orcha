# Orcha

Orcha shows your T3 Code agents as a live map in your browser: who leads, who works for whom, what each one is doing, and who is waiting for you.

Orcha is unofficial. It is not affiliated with or endorsed by T3 Tools, Inc.

## What you need

- [T3 Code](https://github.com/pingdotgg/t3code), open on the same computer. Orcha was built against version 0.1.17.
- [Node.js](https://nodejs.org) 22.12 or newer.
- Git, if you want to see code changes.

## Start it

Open a terminal in the Orcha folder. The first time, run:

```
npm ci
npm run build
```

After that, one command starts Orcha and opens your browser:

```
npm start
```

Keep the terminal window open while you use Orcha. Press Ctrl+C in it to stop. If the browser does not open, copy the address from the terminal. The address is private to you and changes every time.

## Connect it to T3 Code

The first time, Orcha guides you through these steps:

1. Choose **read-only** (look, but change nothing) or **messaging** (also send messages and answer questions).
2. Copy the command Orcha shows into a terminal. It prints a code that works once.
3. Open the T3 Code page Orcha links to, enter the code, and choose the access level. T3 Code selects "Auto" by itself, so change it:
   - **Read only** if you chose read-only.
   - **Full access** if you chose messaging. A lower level also works, but then Orcha can only message agents that run at that level or below. Full access also covers T3 Code's settings and source control. Orcha does not use those.

You enter the code only on T3 Code's own page. Orcha never sees it. The sign-in lasts 30 days.

To remove the access, sign out in Orcha, or remove Orcha in T3 Code under **Settings, Sharing & access**.

## Good to know

- **Approvals** can only be given in T3 Code. Orcha tells you which agent is waiting.
- **Messages** you send from Orcha appear in T3 Code as sent by an agent. A message to a worker also wakes its manager.
- **Finished agents** leave the map after a day without activity.
- **Tokens** come from Claude Code's logs on this computer. An agent shows no number if it uses another provider, or if another agent uses the same folder, even an older one that is no longer on the map. Orcha does not guess. The same goes for code changes.
- **Usage limits** are not shown, because there is no official source for them on your computer.

## Privacy

Everything stays on your computer. Orcha has no account, no tracking and no server of its own. Only your browser on this computer can open it. The sign-in is kept in your own user folder, never in the browser. Orcha only reads your code, and never writes to T3 Code's or Claude's files.

[How it works](docs/how-it-works.md) has the details.

## If something is wrong

| What you see | What to do |
| --- | --- |
| "T3 Code isn't running" | Start T3 Code. Orcha connects by itself. |
| "Orcha has stopped" | Run `npm start` again and use the new address. |
| "Orcha has not been built yet" | Run `npm run build`. |
| T3 Code refuses the code | Codes work once and for 15 minutes. Get a new one, and choose the access level you picked in Orcha. |
| The `t3` command is not found | Open T3 Code once, then start signing in again in Orcha. |
