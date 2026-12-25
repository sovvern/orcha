import { expect, test } from "vitest";
import { browserLink, isOrcha, mayAsk, PAGE_LIMITS } from "./links";

const ORCHA = "http://127.0.0.1:41739";
const T3 = "http://127.0.0.1:3773";

test("the window only shows Orcha's own address", () => {
  expect(isOrcha(`${ORCHA}/`, ORCHA)).toBe(true);
  expect(isOrcha(`${ORCHA}/#secret=x`, ORCHA)).toBe(true);
  for (const address of [
    "http://127.0.0.1:41740/", "http://localhost:41739/", "https://127.0.0.1:41739/", `${ORCHA}.evil.example/`, `${ORCHA}@evil.example/`,
    T3, "https://example.com/", "file:///C:/Windows/win.ini", "data:text/html,x", "about:blank", "javascript:alert(1)", "blob:https://example.com/x", `blob:${ORCHA}/x`, "", "nonsense",
  ]) expect(isOrcha(address, ORCHA), address).toBe(false);
});

test("the page may only ask to copy text, and gets nothing else", () => {
  expect(mayAsk("clipboard-sanitized-write", `${ORCHA}/`, ORCHA)).toBe(true);
  expect(mayAsk("clipboard-sanitized-write", "https://example.com/", ORCHA)).toBe(false);
  for (const permission of ["clipboard-read", "media", "geolocation", "notifications", "openExternal", "fileSystem", "unknown"]) {
    expect(mayAsk(permission, `${ORCHA}/`, ORCHA), permission).toBe(false);
  }
  expect(PAGE_LIMITS).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });
});

test("web pages and T3's approval page open in the browser", () => {
  expect(browserLink("https://github.com/o/r/pull/4", null)).toBe("https://github.com/o/r/pull/4");
  expect(browserLink(`${T3}/oauth/mcp/authorize?state=1`, T3)).toBe(`${T3}/oauth/mcp/authorize?state=1`);
});

test("nothing else opens", () => {
  for (const address of [
    "http://example.com/", T3, `${T3}/`, `${T3}/oauth/mcp/authorize/../../../settings`, `${T3}/oauth/mcp/authorize/x`, "http://127.0.0.1:9999/oauth/mcp/authorize",
    "http://localhost:3773/oauth/mcp/authorize", `http://user@127.0.0.1:3773/oauth/mcp/authorize`, "https://github.com@evil.example/", "https://:secret@evil.example/", `${ORCHA}/`,
    "file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "data:text/html,x", "ms-settings:", "vscode://file/x", "search-ms:query=x", "//evil.example/share", String.raw`\\evil.example\share`, "calc.exe", "",
  ]) expect(browserLink(address, T3), address).toBeNull();
  expect(browserLink(`${T3}/oauth/mcp/authorize`, null)).toBeNull();
});
