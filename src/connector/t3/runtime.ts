import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const NOT_RUNNING = "T3 Code isn't running.";

export type FindT3 = () => Promise<string>;

/** The folder T3 Code keeps its data in. */
export const t3Home = () => process.env.T3CODE_HOME?.trim() || join(homedir(), ".t3");

/** T3 Code writes its port here while it runs. Orcha only ever talks to it on this computer. */
export async function findT3(home = t3Home()): Promise<string> {
  let port: unknown;
  try {
    port = JSON.parse(await readFile(join(home, "userdata", "server-runtime.json"), "utf8")).port;
  } catch {
    throw new Error(NOT_RUNNING);
  }
  if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65_535) throw new Error(NOT_RUNNING);
  return `http://127.0.0.1:${port}`;
}
