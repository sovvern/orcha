/** Whether Orcha was connected before, so that a lost connection can be explained. Each demo state has its own. */
const key = () => `orcha-connected/${new URLSearchParams(location.search).get("demo") ?? ""}`;

export function rememberConnected(connected: boolean) {
  try {
    if (connected) localStorage.setItem(key(), "yes");
    else localStorage.removeItem(key());
  } catch {
    // Without storage the first screen just doesn't mention it.
  }
}

export function wasConnected(): boolean {
  try {
    return localStorage.getItem(key()) !== null;
  } catch {
    return false;
  }
}
