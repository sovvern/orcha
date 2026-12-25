/** Which addresses the window may show, and which may open in the person's browser. */

const parse = (address: string) => URL.parse(address);

export const isOrcha = (address: string, origin: string): boolean => parse(address)?.origin === origin;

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
