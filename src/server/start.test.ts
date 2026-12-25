import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { portTaken, startOrcha } from "./start";

test("starts, says when the port is taken, and stops", async () => {
  const folder = mkdtempSync(join(tmpdir(), "orcha-start-"));
  const other = createServer();
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  try {
    await expect(startOrcha(folder, folder, 0)).rejects.toThrow("not been built");
    writeFileSync(join(folder, "index.html"), "<p>Orcha");
    const refused = await startOrcha(folder, folder, (other.address() as AddressInfo).port).catch((error) => error);
    expect(portTaken(refused)).toBe(true);
    expect(portTaken(Object.assign(new Error(), { code: "EACCES" }))).toBe(true);
    expect(portTaken(new Error("other"))).toBe(false);
    const { url, close } = await startOrcha(folder, folder, 0);
    expect(await (await fetch(url)).text()).toBe("<p>Orcha");
    await close();
    await expect(fetch(url)).rejects.toThrow();
  } finally {
    other.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
