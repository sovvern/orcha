/** Which addresses the window may show, and which may open in the person's browser. */

const parse = (address: string) => URL.parse(address);

export function isOrcha(address: string, origin: string): boolean {
  const url = parse(address);
  // A `blob:` address reports the origin of the page that made it.
  return url?.protocol === "http:" && url.origin === origin;
}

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
 * may pass, never `file:`, `javascript:` or a program's own link type.
 */
export function browserLink(address: string): string | null {
  const url = parse(address);
  return url?.protocol === "https:" && !url.username && !url.password ? url.href : null;
}
