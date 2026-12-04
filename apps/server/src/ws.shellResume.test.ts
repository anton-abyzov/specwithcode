import { describe, expect, it } from "vite-plus/test";

import { shellResumeSequence } from "./ws.ts";

describe("shellResumeSequence", () => {
  it("gives a client that holds nothing the snapshot", () => {
    expect(shellResumeSequence(undefined)).toBeUndefined();
    expect(shellResumeSequence(0)).toBeUndefined();
    expect(shellResumeSequence(-1)).toBeUndefined();
  });

  it("resumes a client that already holds a snapshot", () => {
    expect(shellResumeSequence(1)).toBe(1);
    expect(shellResumeSequence(4_200)).toBe(4_200);
  });
});
