import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { t3Home } from "./runtime";

const TIMEOUT = 20_000;
const FAILED = "T3 Code didn't let Orcha connect. Make sure T3 Code is open and up to date, then try again.";

/** Where T3's own command is, or null. T3 Code puts it in the home folder and keeps it up to date there. */
export function t3Program(home = homedir(), path = process.env.PATH ?? "", windows = process.platform === "win32"): string | null {
  const names = windows ? ["t3.cmd", "t3.exe"] : ["t3"];
  const folders = [join(home, ".t3", "bin"), ...path.split(delimiter).filter(isAbsolute)];
  return folders.flatMap((folder) => names.map((name) => join(folder, name))).find(isProgram) ?? null;
}

/** Runs T3's command and returns what it printed. `args` must be fixed text, never anything from outside. */
export function runT3(program: string, args: readonly string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, T3CODE_HOME: t3Home() };
  const options = { cwd: homedir(), env, timeout: TIMEOUT, windowsHide: true, encoding: "utf8" } as const;
  return new Promise((resolve, reject) => {
    // What it printed can hold a code, so neither that nor the original error travels further.
    const done = (error: unknown, output: string) => (error ? reject(new Error(FAILED)) : resolve(output));
    if (!program.endsWith(".cmd")) return void execFile(program, args, options, done);
    // Only cmd.exe can run a .cmd file. The path goes in as a variable, so nothing in it is read as a command.
    env.ORCHA_T3 = program;
    const shell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe");
    execFile(shell, ["/d", "/s", "/v:off", "/c", `""%ORCHA_T3%" ${args.join(" ")}"`], { ...options, windowsVerbatimArguments: true }, done);
  });
}

/**
 * A code that works once, for a minute. T3 only accepts one with its standard permissions for the
 * access Orcha needs, so it cannot be narrowed further.
 */
export async function createCode(): Promise<string> {
  const program = t3Program();
  if (program === null) throw new Error("Orcha couldn't find T3 Code's own command. Open T3 Code once, then try again.");
  const output = await runT3(program, ["auth", "pairing", "create", "--ttl", "1m", "--label", "Orcha", "--json"]);
  try {
    const { credential } = JSON.parse(output) as { credential?: unknown };
    if (typeof credential === "string" && credential) return credential;
  } catch {
    // Reported below, without the text.
  }
  throw new Error(FAILED);
}

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
