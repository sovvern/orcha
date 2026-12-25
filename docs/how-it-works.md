# How Orcha works

```
window  --(this computer only, secret per run)-->  Orcha server  --(MCP, sign-in)-->  T3 Code
                                                       |--> Claude Code's logs (read only)
                                                       |--> git (read only)
```

| Folder | Job |
| --- | --- |
| `src/shared/contract.ts` | The one interface everything uses, `OrchaClient` |
| `src/connector/t3/` | `OrchaClient` backed by T3 Code |
| `src/connector/usage/` | Token counts from Claude Code's logs |
| `src/connector/git/` | Commits, uncommitted work and diffs |
| `src/server/` | Offers an `OrchaClient` to the browser over HTTP |
| `src/client/` | The same `OrchaClient` in the browser, backed by that server |
| `src/desktop/` | The desktop app: runs the server and shows it in a window |
| `src/cli/` | `npm start`, which does the same with a normal browser. For developers |

## The map

Orcha asks T3 Code for the list of agents about every two seconds while its window is open. If the list is slow it asks less often, so it never keeps T3 Code busy, but never less than every 30 seconds. Branch, folder, first message and pull requests need one extra call per agent. Orcha makes it once, and again only when that agent changed, at most every ten seconds.

**Who works for whom.** T3 Code reports the parent of delegated workers. For launched agents, the sender of the first message is taken as the parent. A forked conversation has no parent.

**Roles.** No parent: lead. Launched by another agent, or a parent and its own workers: manager. Any other agent with a parent: worker. Subagents that run inside an agent's session do not make it a manager.

**Status.** An agent that waits for its own workers counts as working. Only a question or an approval counts as needing you.

**What is left out.** Archived agents. Agents that are not working or waiting for you, after 24 hours without activity. Subagents inside a session, after 15 minutes. Anyone above a visible agent always stays, so the tree has no gaps.

## Tokens

Logs are matched to an agent by its folder. When several agents use one folder, none of them gets a number, even if the others are no longer on the map. Orcha cannot see archived agents, and your own Claude Code sessions in the same folder look the same as the agent's, so numbers for an agent in the main project folder can include those.

"Today" adds up every folder T3 Code agents use, shared ones too, since midnight. It is marked as partial when an agent with another provider was active today or a log could not be read.

## Code changes

A worker is compared with the branch of its parent, from the point where they split. Without a known parent branch, the repository's default branch is used. After a normal merge its commits still show. After a fast-forward merge git no longer knows which commits were the worker's, so none are shown. Agents that share a repository folder show no changes.

## The window

- The window is a browser page without access to Node or files, in Chromium's sandbox. It can only show Orcha's own address.
- Links open in your normal browser, and only `https:` addresses. Everything else is blocked, whatever an agent writes.
- The page gets no permissions, such as the clipboard, notifications, camera or location.
- The microphone button presses Windows+H, which opens Windows' voice typing. Orcha only does that while its own window has the focus, and gets no access to the microphone.
- Agent text is shown as Markdown. HTML in it is shown as text, pictures are not loaded, and only `https:` links can be clicked.
- Orcha prefers port 41739 and takes any free one if that is in use. View settings, such as folded teams, are kept per port.
- The installed program cannot be started as plain Node, takes no debugging options for Node, and only runs its own packed code.
- Uninstalling deletes `%LOCALAPPDATA%\Orcha`. Installing a newer version over an older one keeps it.

## Security

- The server listens on `127.0.0.1` and checks the `Host` and `Origin` headers, so other computers and other websites cannot use it.
- Every API request needs a secret made for that run. It is in the part of the address that browsers never send, and then in a request header. The app's own files are the only thing served without it. They contain nothing private. The window keeps the secret in its session storage, which Chromium may write into the Orcha folder. It stops working when Orcha closes.
- Connecting uses OAuth with PKCE. Orcha runs `t3 auth pairing create` for a code that works once, for a minute, and sends it to the same address as T3 Code's approval page. This only happens after a press on Connect. The code is never shown, saved or logged. The token stays in the server, in `sign-in.json` in `%LOCALAPPDATA%\Orcha`, which other people on the computer cannot read. It is not encrypted.
- Orcha always asks for T3 Code's Full access, because messaging most agents needs it. Its only calls that change anything are sending a message and answering a question.
- git runs without a shell, with a time limit, with the repository's hooks and filter programs turned off, and only with commands that read.
- Programs that already run under your own user account can read the token file and the address. Orcha cannot protect against those.
