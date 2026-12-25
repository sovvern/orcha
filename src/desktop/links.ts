/** Which addresses the window may show, and which may open in the person's browser. */

const parse = (address: string) => URL.parse(address);

export function isOrcha(address: string, origin: string): boolean {
  const url = parse(address);
  // A `blob:` address reports the origin of the page that made it.
  return url?.protocol === "http:" && url.origin === origin;
}

/** Copying the sign-in command is the one thing the page may ask for. */
export const mayAsk = (permission: string, from: string, origin: string): boolean =>
  permission === "clipboard-sanitized-write" && isOrcha(from, origin);

/** What the page can reach: nothing beyond an ordinary web page. */
export const PAGE_LIMITS = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webSecurity: true,
  // It would download word lists.
  spellcheck: false,
};

/**
 * The address to hand to the browser, or null. Agents can put any text in a link, so only web pages
 * and T3's own approval page may pass, never `file:`, `javascript:` or a program's own link type.
 */
export function browserLink(address: string, t3Origin: string | null): string | null {
  const url = parse(address);
  if (!url || url.username || url.password) return null;
  const approval = t3Origin !== null && url.origin === t3Origin && url.pathname === "/oauth/mcp/authorize";
  return url.protocol === "https:" || approval ? url.href : null;
}
