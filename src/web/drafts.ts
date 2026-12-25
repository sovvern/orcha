/** Unsent text, kept for this browser tab. Storage can be blocked or full, so memory comes first. */
const memory = new Map<string, string>();

export function remember(key: string, value: string) {
  memory.set(key, value);
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // Memory still has it until the page is reloaded.
  }
}

export function recall(key: string): string {
  const kept = memory.get(key);
  if (kept !== undefined) return kept;
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
