import { describe, expect, it } from "vite-plus/test";

import type { MachineReadState } from "./machineReadState";
import {
  noUseWords,
  unpricedNote,
  unpricedOnly,
  unpricedUseWords,
  useUnknown,
} from "./machineUseWords";

const state = (over: Partial<MachineReadState>): MachineReadState => ({
  kind: "reporting",
  words: "Reporting",
  hasReport: true,
  pending: false,
  ...over,
});

describe("machine use words", () => {
  it("never calls use unknown to a machine with a report, and always to one without", () => {
    expect(useUnknown(state({}))).toBe(false);
    expect(useUnknown(state({ kind: "reading", hasReport: false, pending: true }))).toBe(true);
    expect(useUnknown(state({ kind: "needsUpdate", hasReport: false }))).toBe(true);
  });

  it("says a zero from an old report is from that report", () => {
    expect(noUseWords(state({}), true)).toBe("Signed in, no use in this period");
    expect(noUseWords(state({ kind: "outOfReach" }), true)).toBe("No use in its last report");
    expect(noUseWords(state({ kind: "failed" }), false)).toBe("No use in its last report");
  });

  it("treats tokens with no price as use, not as a zero cost", () => {
    expect(unpricedOnly("cost", { costUsd: 0, tokens: 10, requests: 1 })).toBe(true);
    expect(unpricedOnly("cost", { costUsd: 0, tokens: 0, requests: 0 })).toBe(false);
    expect(unpricedOnly("tokens", { costUsd: 0, tokens: 10, requests: 1 })).toBe(false);
  });

  it("names use with no price in tokens, else in requests", () => {
    expect(unpricedUseWords({ costUsd: 0, tokens: 1200, requests: 3 })).toMatch(
      /tokens, no price known$/,
    );
    expect(unpricedUseWords({ costUsd: 0, tokens: 0, requests: 1 })).toBe(
      "1 request, no price known",
    );
    expect(unpricedUseWords({ costUsd: 0, tokens: 0, requests: 4 })).toBe(
      "4 requests, no price known",
    );
  });

  it("rounds a scaled count of requests with no price, never to zero, and agrees in number", () => {
    expect(unpricedNote(0)).toBeNull();
    expect(unpricedNote(0.4)).toBe("1 request has no price, so the cost shown is too low");
    expect(unpricedNote(2.4166666666666665)).toBe(
      "2 requests have no price, so the cost shown is too low",
    );
  });
});
