import { spawn } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const start = (command: string, args: readonly string[]) =>
  // Without a browser the printed address is enough.
  void spawn(command, args, { stdio: "ignore", detached: true }).once("error", () => {}).unref();

/** Opens the address in the default browser. Returns a file to delete later, if it needed one. */
export async function openBrowser(url: string, folder: string, platform = process.platform, run = start): Promise<string | null> {
  if (platform === "win32") {
    run("rundll32", ["url.dll,FileProtocolHandler", url]);
    return null;
  }
  // Other people on a Mac or Linux computer can see the arguments of programs, and the address holds
  // the secret. So open a page that only the owner can read, which leads to the address.
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  const page = join(folder, `open-${process.pid}.html`);
  await writeFile(page, `<!doctype html><meta http-equiv="refresh" content="0;url=${url}"><title>Orcha</title>`, { mode: 0o600 });
  run(platform === "darwin" ? "open" : "xdg-open", [page]);
  return page;
}
