import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** How to call T3's own command, ready to paste into the system's usual terminal. */
export function t3Command(home = homedir(), path = process.env.PATH ?? "", windows = process.platform === "win32"): string {
  const names = windows ? ["t3.cmd", "t3.exe"] : ["t3"];
  const inFolder = (folder: string) => names.map((name) => join(folder, name)).find(isProgram);
  if (path.split(delimiter).some((folder) => folder !== "" && inFolder(folder))) return "t3";
  // T3 Code's own installer puts it here without adding the folder to PATH.
  const full = inFolder(join(home, ".t3", "bin"));
  if (!full) return "t3";
  // PowerShell on Windows, sh elsewhere. Single quotes keep every character as it is in both.
  return windows ? `& '${full.replaceAll("'", "''")}'` : `'${full.replaceAll("'", "'\\''")}'`;
}

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
