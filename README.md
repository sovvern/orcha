# Orcha

Orcha is a desktop app for Windows that shows your T3 Code agents as a live map: who leads, who works for whom, what each one is doing, and who is waiting for you.

Orcha is unofficial. It is not affiliated with or endorsed by T3 Tools, Inc.

## What you need

- Windows 10 or 11, 64-bit.
- [T3 Code](https://github.com/pingdotgg/t3code), open on the same computer. Orcha was built against version 0.1.17.
- [Git](https://git-scm.com), if you want to see code changes.

## Install it

1. Open `Orcha Setup 0.1.0.exe`.
2. Windows may show a blue warning, "Windows protected your PC". That is because the installer is **not signed**, so Windows cannot tell who made it. Only go on if you got the file from someone you trust, or built it yourself. Then choose **More info** and **Run anyway**.
3. Orcha installs for you only, without asking for an administrator, and opens. Later, find **Orcha** in the Start menu.

Closing the window stops Orcha completely. Only one copy runs at a time. There are no automatic updates: to update, run a newer installer.

## Connect it to T3 Code

The first time, Orcha guides you through these steps:

1. Choose **read-only** (look, but change nothing) or **messaging** (also send messages and answer questions).
2. Copy the command Orcha shows, paste it into PowerShell and press Enter. It prints a code that works once.
3. Open the T3 Code page Orcha links to. It opens in your normal browser. Enter the code, and choose the access level. T3 Code selects "Auto" by itself, so change it:
   - **Read only** if you chose read-only.
   - **Full access** if you chose messaging. A lower level also works, but then Orcha can only message agents that run at that level or below. Full access also covers T3 Code's settings and source control. Orcha does not use those.

You enter the code only on T3 Code's own page. Orcha never sees it. The sign-in lasts 30 days.

## Good to know

- **Approvals** can only be given in T3 Code. Orcha tells you which agent is waiting.
- **Messages** you send from Orcha appear in T3 Code as sent by an agent. A message to a worker also wakes its manager.
- **Finished agents** leave the map after a day without activity.
- **Tokens** come from Claude Code's logs on this computer. An agent shows no number if it uses another provider, or if another agent uses the same folder, even an older one that is no longer on the map. Orcha does not guess. The same goes for code changes.
- **Usage limits** are not shown, because there is no official source for them on your computer.

## Privacy

Orcha has no account, no tracking and no server of its own. It reads your agents, logs and code on your computer and sends them nowhere. Messages you write go to T3 Code. Orcha never writes to T3 Code's or Claude's files. Its own settings and sign-in are in `%LOCALAPPDATA%\Orcha`.

[How it works](docs/how-it-works.md) has the details.

## Remove it

1. Sign out in Orcha first. That removes its access from T3 Code. You can also do this in T3 Code under **Settings, Sharing & access**.
2. Uninstall **Orcha** in Windows under **Settings, Apps, Installed apps**.

Uninstalling also deletes the sign-in and settings saved on this computer. If you skip step 1, T3 Code still lists Orcha until the sign-in runs out, although nothing on your computer can use it any more.

## If something is wrong

| What you see | What to do |
| --- | --- |
| "T3 Code isn't running" | Start T3 Code. Orcha connects by itself. |
| T3 Code refuses the code | Codes work once and for 15 minutes. Get a new one, and choose the access level you picked in Orcha. |
| The `t3` command is not found | Open T3 Code once, then start signing in again in Orcha. |
| "Orcha had to stop" | Open Orcha again. |

## Build it yourself

You need [Node.js](https://nodejs.org) 22.12 or newer. In the Orcha folder:

```
npm ci
npm run installer
```

The installer is then in the `release` folder. `npm run desktop` runs the app without installing it, and `npm test` runs the tests.
