#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createGitReader } from "../connector/git";
import { createT3Client } from "../connector/t3/client";
import { findT3 } from "../connector/t3/runtime";
import { createTokenStore } from "../connector/t3/tokenStore";
import { createUsageReader } from "../connector/usage";
import { startServer } from "../server";

const HELP = `Orcha shows your T3 Code agents as a live map in your browser.

Options
  --port <number>  Use this port instead of any free one
  --no-open        Print the address without opening the browser
  --help           Show this help
`;

async function main() {
  const options = readOptions();
  if (options.help) return console.log(HELP);

  // The build puts this file in dist/cli and the app in dist/app.
  const appFolder = join(import.meta.dirname, "..", "app");
  if (!existsSync(join(appFolder, "index.html"))) throw new Error("Orcha has not been built yet. Run: npm run build");

  const client = createT3Client({ findT3, store: createTokenStore(), usage: createUsageReader(), git: createGitReader() });
  const server = await startServer({ client, appFolder, port: options.port }).catch((error: NodeJS.ErrnoException) => {
    throw error.code === "EADDRINUSE" ? new Error(`Port ${options.port} is already in use. Choose another one, or leave out --port.`) : error;
  });

  const running = await findT3().then(answers, () => false);
  if (!running) console.log("T3 Code isn't running. Start it, and Orcha will connect by itself.\n");
  console.log(`Orcha is open at ${server.url}\nThis address is private to you, so don't share it.\nKeep this window open. Press Ctrl+C to stop.`);
  if (options.open) openBrowser(server.url);

  const stop = () => {
    client.close();
    void server.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

function readOptions() {
  const { values } = parseArgs({
    options: { port: { type: "string" }, "no-open": { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const port = Number(values.port ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("--port needs a number from 1 to 65535.");
  return { port, open: !values["no-open"], help: values.help === true };
}

/** T3 leaves its port file behind when it crashes, so the file alone proves nothing. */
const answers = (origin: string) =>
  fetch(`${origin}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(2_000) }).then(
    (response) => response.ok,
    () => false,
  );

function openBrowser(url: string) {
  const [command, args]: [string, string[]] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  // Without a browser the printed address is enough.
  spawn(command, args, { stdio: "ignore", detached: true }).once("error", () => {}).unref();
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
