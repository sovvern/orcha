import { existsSync } from "node:fs";
import { join } from "node:path";
import { createGitReader } from "../connector/git";
import { createT3Client } from "../connector/t3/client";
import { createCode } from "../connector/t3/command";
import { findT3 } from "../connector/t3/runtime";
import { createTokenStore } from "../connector/t3/tokenStore";
import { createUsageReader } from "../connector/usage";
import { type RunningServer, startServer } from "./index";

const noVoiceTyping = async (): Promise<void> => {
  throw new Error("Voice input only works in the Orcha app.");
};

/** The whole of Orcha without a window: T3, usage, git and the local server. */
export async function startOrcha(appFolder: string, dataFolder: string, port: number, dictate = noVoiceTyping): Promise<RunningServer> {
  if (!existsSync(join(appFolder, "index.html"))) throw new Error("Orcha has not been built yet. Run: npm run build");
  const client = createT3Client({ findT3, createCode, store: createTokenStore(dataFolder), usage: createUsageReader(), git: createGitReader() });
  const server = await startServer({ client: { ...client, dictate }, appFolder, port }).catch((error) => {
    client.close();
    throw error;
  });
  return {
    url: server.url,
    close() {
      client.close();
      return server.close();
    },
  };
}

/** Windows says EACCES when a program or the system keeps the port for itself. */
export const portTaken = (error: unknown) => ["EADDRINUSE", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "");
