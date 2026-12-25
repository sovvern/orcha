import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrchaClient } from "../shared/contract";
import { deskOf, sendDraft, setDraft } from "./desk";
import { recall, remember } from "./drafts";

afterEach(() => vi.unstubAllGlobals());

const storage = (values: Record<string, string> = {}) => ({
  values,
  getItem: (key: string) => values[key] ?? null,
  setItem: (key: string, value: string) => void (values[key] = value),
  removeItem: (key: string) => void delete values[key],
});

describe("draft storage", () => {
  it("writes to the tab's storage, reads it back after a reload and removes it", () => {
    const session = storage({ "after-reload": "kept" });
    vi.stubGlobal("sessionStorage", session);
    expect(recall("after-reload")).toBe("kept");
    remember("a", "hello");
    expect(session.values.a).toBe("hello");
    remember("a", "");
    expect(session.values).not.toHaveProperty("a");
  });
  it("keeps working when storage throws", () => {
    const broken = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("sessionStorage", { getItem: broken, setItem: broken, removeItem: broken });
    expect(recall("never-seen")).toBe("");
    remember("b", "still here");
    expect(recall("b")).toBe("still here");
    remember("b", "");
    expect(recall("b")).toBe("");
  });
});

describe("sending a draft", () => {
  const client = (sendMessage: OrchaClient["sendMessage"]) => ({ sendMessage }) as OrchaClient;

  it("shows the message at once and clears the draft", async () => {
    setDraft("x", " hi ");
    const sending = sendDraft(client(async () => {}), "x", []);
    expect(deskOf("x")).toMatchObject({ draft: "", outgoing: [{ text: "hi", sending: true }] });
    await sending;
    expect(deskOf("x")).toMatchObject({ draft: "", sent: 1, outgoing: [{ sending: false }] });
  });
  it("puts a failed message back for the same agent only, before anything typed since", async () => {
    setDraft("y", "first");
    const sending = sendDraft(client(() => Promise.reject(new Error("Offline."))), "y", []);
    setDraft("y", "second");
    setDraft("z", "for z");
    await sending;
    expect(deskOf("y")).toMatchObject({ draft: "first\n\nsecond", outgoing: [], problem: "Your message wasn't sent. Offline." });
    expect(deskOf("z")).toMatchObject({ draft: "for z", outgoing: [], problem: null });
  });
  it("sends once when asked twice", async () => {
    const send = vi.fn(async () => {});
    setDraft("w", "once");
    await Promise.all([sendDraft(client(send), "w", []), sendDraft(client(send), "w", [])]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
