# Orcha plan

Orcha is a desktop app that shows your T3 Code agents as a live map. You can click an agent to talk to it or see its code changes, and see token usage at the top. It is unofficial and not affiliated with T3 Tools, Inc.

Only the lead changes this file and `src/shared/`.

## Version 1

- A left-to-right map: lead, managers, workers, each with a labelled status colour.
- Teams can be folded, and the map moves like an online map: drag to move, scroll to zoom, no edges.
- Click an agent to read its conversation, message it, answer its questions, and see its commits, uncommitted work, diffs and pull requests.
- New tokens today, usage limits, and how many agents are working or waiting, along the top.
- Installs and opens like any other desktop app, in its own window, with no terminal or browser tab to keep open. Windows first; keep the code ready for macOS and Linux. One press on Connect links it to T3, with no code to copy.
- Always connected with messaging. There is no read-only mode; the person decided this on 25 December 2026.

Not in version 1: automatic updates, a tray icon, starting agents, several machines, a phone app, hosting, accounts.

## Parts and owners

| Part | Folder | Owner |
| --- | --- | --- |
| Shared data format | `src/shared/` | Lead |
| Demo data | `src/fake/` | Interface manager |
| Browser client for the local server | `src/client/` | Connector manager |
| Desktop window and installer | `src/desktop/`, `build/`, `electron-builder.yml` | Connector manager |
| T3 connection, usage, code changes, local server, developer command | `src/connector/`, `src/server/`, `src/cli/`, `docs/`, `README.md` | Connector manager |
| Map, panel, top bar, first-run screens | `src/web/`, `index.html` | Interface manager |
| `package.json`, lockfile, config files | root | Lead. Ask before adding a dependency |

The interface only talks to an `OrchaClient` (`src/shared/contract.ts`). It has a demo version now and gets one backed by the local server later. Anything specific to T3 stays in `src/connector/`.

## Facts from the feasibility test (T3 Code 0.1.17, 25 December 2026)

- T3 offers MCP with OAuth sign-in on `http://127.0.0.1:3773/mcp`. The port is in `~/.t3/userdata/server-runtime.json`. Sign-ins last 30 days.
- `t3_thread_list` with `allProjects` and `includeSubagents` returned every agent in about 8 ms. There are no live events for outside apps in this version, so poll.
- Delegated workers have `parentThreadId`. Launched managers do not: read the first message's `senderThreadId` to find who started them.
- `t3_thread_read` gives `branch` and `worktreePath`. Compare a worker with its parent's branch using the merge base, never with `main`.
- T3 stores hidden checkpoint commits under `refs/t3/`. Never list them, and never use `git log --all`.
- T3 does not report tokens. Claude Code's logs in `~/.claude/projects/**/*.jsonl` do. Match them by working folder and count each `message.id` once. When agents share a folder, report usage as unavailable instead of guessing.
- Messaging a delegated worker also wakes its manager. T3 labels messages from Orcha as sent by an agent.
- Full access also grants settings and source-control permissions. The connect screen says so.

- `t3_pending_request` lists, reads and answers questions. It cannot approve permission requests, so send the person to T3 Code for those.
- An approval needs a code. Orcha gets one from `t3 auth pairing create --json` and posts it to `/oauth/mcp/decision`, as T3's page does. A code with fewer scopes than the standard set is refused for full access, and a token from `t3 auth session issue` is refused by `/mcp`. That address is not documented by T3, so check it after T3 updates.
- Agents may only try this on a separate T3 (`t3 serve --base-dir`), never on the person's own.

Not tested yet: answering an agent's question or approval, messaging an agent mid-task.

## Desktop app

- Electron. The main process starts the existing connector and local server, and the window opens the server's address. There is no second way to reach the data and no preload script unless one is truly needed.
- The window keeps `sandbox`, `contextIsolation` and web security on, and Node off. It can only show Orcha's own address. Permission requests are refused.
- Links open in the person's normal browser, and only `https:` addresses. Everything else is blocked.
- One copy runs at a time. Opening it again brings the window forward. Closing the window quits Orcha and stops the server. The window remembers its size and position.
- `npm start` stays as a developer command and is not advertised.

## Rules

- The server listens on `127.0.0.1` only, checks the `Host` and `Origin` headers, and requires a per-run secret for every request. Other websites must not be able to read agents or send messages.
- Tokens stay in the server and are never sent to the browser or written to logs.
- Agent messages, file names and diffs are untrusted text. Never render them as HTML or pass them to a shell.
- Never write to `~/.t3` or `~/.claude`.
- Say "Not available" when a number is unknown. Never show it as zero.

## Design

Follow the layout of the approved mockup and the current app shell. They override any skill.

- Neutral black (`#0a0a0a`), dotted background, thin curved lines, quiet cards. Selection is white. Colour is only for status and code changes. The person asked for this look, "black and clean like t3 and other famous software", and it replaces the navy of the first mockup.
- No decorative gradients, glows, badges or filler text. Sentence case.
- Every status has a text label. Everything works with a keyboard.
- Check these states: first run, empty, connecting, disconnected, failed, long names, 36 agents, narrow window.

Skills in `.claude/skills/`: `impeccable` (main process; its scripts are deliberately not installed), `unslop` (find generic patterns; the direction is already approved, so do not stop to ask), `frontend-design` (type and visual detail), `web-design-guidelines` (final check), `review-animations` (open its `SKILL.md` directly).

## Build order

1. Foundation: this shell, the data format and demo data. **The person approves it.**
2. Connector manager and Interface manager work in parallel, each on its own branch with up to two workers.
3. The lead merges one branch at a time and tests with a real team.
4. The lead tests the installer on a clean profile, then the person approves.

## Done means

- `npm run build` and `npm test` pass.
- Interface work has been checked in a real browser at 1440 and 820 pixels wide, by someone who did not build it.
- Connector work has been checked against a real T3 team, with any test access removed afterwards.
