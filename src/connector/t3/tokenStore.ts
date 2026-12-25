import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Access } from "../../shared/contract";

export interface StoredSignIn {
  readonly token: string;
  readonly access: Access;
  /** T3 granted its highest level, which is needed to message agents that run with full access. */
  readonly full: boolean;
  readonly expiresAt: number;
}

export interface TokenStore {
  load(): Promise<StoredSignIn | null>;
  save(signIn: StoredSignIn): Promise<void>;
  clear(): Promise<void>;
}

/** Per-user folder that other people on this computer cannot read by default. */
export function orchaFolder(platform = process.platform, env = process.env, home = homedir()): string {
  if (platform === "win32") return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "Orcha");
  if (platform === "darwin") return join(home, "Library", "Application Support", "Orcha");
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "orcha");
}

export function createTokenStore(folder = orchaFolder()): TokenStore {
  const file = join(folder, "sign-in.json");
  // One at a time and in order, so that signing out during a save still ends with no file.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };
  return {
    load: () => inOrder(async () => {
      try {
        const saved = JSON.parse(await readFile(file, "utf8")) as Partial<StoredSignIn>;
        if (typeof saved.token !== "string" || typeof saved.expiresAt !== "number" || saved.expiresAt <= Date.now()) return null;
        return {
          token: saved.token,
          access: saved.access === "messaging" ? "messaging" : "read-only",
          full: saved.full === true,
          expiresAt: saved.expiresAt,
        };
      } catch {
        return null;
      }
    }),
    save: (signIn) => inOrder(async () => {
      // Windows ignores these modes. There the folder inherits owner-only access from AppData.
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700);
      const draft = `${file}.${process.pid}.new`;
      await rm(draft, { force: true });
      try {
        await writeFile(draft, JSON.stringify(signIn), { mode: 0o600, flag: "wx" });
        await rename(draft, file);
      } finally {
        // Only still there when saving failed.
        await rm(draft, { force: true });
      }
    }),
    clear: () => inOrder(() => rm(file, { force: true })),
  };
}
