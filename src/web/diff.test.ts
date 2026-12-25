import { describe, expect, it } from "vitest";
import type { DiffLine } from "../shared/contract";
import { codeLifetime } from "./access";
import { numbered, splitPath, webLink } from "./diff";

const lines = (...parts: [DiffLine["kind"], string][]) => parts.map(([kind, text]) => ({ kind, text }));

describe("line numbers", () => {
  it("count from each hunk header, old numbers for removed lines", () => {
    const result = numbered(lines(["hunk", "@@ -10,3 +20,3 @@ fn"], ["context", "a"], ["removed", "b"], ["added", "c"], ["added", "d"], ["context", "e"], ["hunk", "@@ -90 +101 @@"], ["added", "f"]));
    expect(result.map((l) => l.number)).toEqual([null, 20, 11, 21, 22, 23, null, 101]);
  });
  it("are left out without a readable header", () => {
    expect(numbered(lines(["added", "a"], ["hunk", "@@@ odd"], ["context", "b"])).map((l) => l.number)).toEqual([null, null, null]);
  });
});

it("splits a path into folder and name", () => {
  expect(splitPath("a/b/c.ts")).toEqual({ folder: "a/b", name: "c.ts" });
  expect(splitPath("c.ts")).toEqual({ folder: "", name: "c.ts" });
});

it("only accepts web links", () => {
  expect(webLink("https://example.com/a")).toBe("https://example.com/a");
  expect(webLink("http://127.0.0.1:3773/")).not.toBeNull();
  for (const url of ["javascript:alert(1)", " JAVASCRIPT:alert(1)", "data:text/html,x", "file:///c:/", "not a url", ""]) expect(webLink(url)).toBeNull();
});

it("says how long a code works only when the command does", () => {
  expect(codeLifetime("t3 auth pairing create --ttl 15m")).toBe("15 minutes");
  expect(codeLifetime("x --ttl=1h")).toBe("1 hour");
  expect(codeLifetime("t3 auth pairing create")).toBeNull();
});
