import { describe, expect, it } from "@effect/vitest";

import {
  DEFAULT_SCAN_LIMITS,
  FileScan,
  isTextHead,
  newScanBudget,
  type ScanIdentity,
  type ScanLimits,
  scanText,
} from "./contentScan.ts";

const KIB = 1024;
const GITHUB_TOKEN = `ghp_${"a1".repeat(18)}`;
// A made-up machine: the real home folder and user never appear in a test.
const IDENTITY: ScanIdentity = { homeDirs: ["/Users/ann"], userNames: ["annlee"] };
const NOBODY: ScanIdentity = { homeDirs: [], userNames: [] };

const bytes = (text: string) => new TextEncoder().encode(text);

/** Feeds `data` to a scan in pieces of `step` bytes, as a streamed read does. */
const scanOf = (
  data: Uint8Array,
  options: {
    readonly step?: number;
    readonly budget?: { remaining: number };
    readonly limits?: ScanLimits;
    readonly identity?: ScanIdentity;
  } = {},
) => {
  const limits = options.limits ?? DEFAULT_SCAN_LIMITS;
  const scan = new FileScan(
    data.byteLength,
    options.budget ?? newScanBudget(limits),
    options.identity ?? NOBODY,
    limits,
  );
  const step = options.step ?? 64 * KIB;
  for (let offset = 0; offset < data.byteLength; offset += step) {
    scan.push(data.subarray(offset, offset + step));
  }
  return scan.finish();
};

describe("share bundle content scan (1930 AC-03)", () => {
  it("scans a 2 MiB line of repeated TOKEN in under a second", () => {
    const data = bytes("TOKEN".repeat(420_000).slice(0, 2 * 1024 * KIB));
    const start = performance.now();
    expect(scanOf(data)).toEqual({ state: "checked", findings: [] });
    // oxlint-disable-next-line studio/no-wall-clock-in-tests -- 1 s CPU regression budget for the 2 MiB adversarial line.
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("finds a late assignment and secrets across a scan window edge", () => {
    for (const text of [
      "x".repeat(100_000) + " api_key: syntheticValue12345",
      "x".repeat(100_000) + " password=syntheticValue12345",
      "x".repeat(100_000) + " API_KEY=syntheticValue12345",
      " ".repeat(1019) + '"client_secret": "syntheticValue12345"',
    ]) {
      expect(scanOf(bytes(text)).findings).toEqual([
        { finding: "token", detail: "secret-like text" },
      ]);
    }
  });

  it("distinguishes sentence punctuation from dots inside a user name", () => {
    const identity = { userNames: ["anton"], homeDirs: ["/Users/anton"] };
    expect(scanText("Notes by anton.", identity)).toEqual([{ finding: "user-name", detail: null }]);
    expect(scanText("ssh anton.abyzov@host", identity)).toEqual([]);
    expect(scanText("ssh other.anton@host", identity)).toEqual([]);
    expect(scanText("cd /Users/anton.", identity)).toContainEqual({
      finding: "home-path",
      detail: null,
    });
  });

  it("finds a token past the first 256 KiB of a text file, across two reads", () => {
    const filler = "lesson text\n".repeat(Math.ceil((300 * KIB) / 12));
    const data = bytes(`${filler}token = ${GITHUB_TOKEN}\n`);
    // A step that puts a read boundary inside the token.
    const step = filler.length + 20;
    expect(scanOf(data, { step })).toEqual({
      state: "checked",
      findings: [{ finding: "token", detail: "GitHub token" }],
    });
  });

  it("flags secret-like text the token formats do not cover, and never returns the text", () => {
    const result = scanOf(bytes('{ "client_secret": "s3cretValue12345" }\n'));
    expect(result.findings).toEqual([{ finding: "token", detail: "secret-like text" }]);
  });

  it("gives a binary file its own state and takes nothing from the budget", () => {
    const budget = { remaining: 100 * KIB };
    const video = new Uint8Array(4 * 1024 * KIB);
    video.set(bytes(GITHUB_TOKEN), 100);
    expect(scanOf(video, { budget })).toEqual({ state: "not-checked-binary", findings: [] });
    expect(budget.remaining).toBe(100 * KIB);

    // The text after it is still read in full.
    expect(scanOf(bytes("x".repeat(100 * KIB)), { budget }).state).toBe("checked");
    expect(budget.remaining).toBe(0);
  });

  it("keeps a file text when a character is cut in two at the end of the head", () => {
    // "é" is two bytes: with one byte before them, the 8 KiB head ends inside a character.
    const data = bytes(`a${"é".repeat(8 * KIB)}`);
    expect(isTextHead(data.subarray(0, 8 * KIB), false)).toBe(true);
    expect(scanOf(data).state).toBe("checked");
    // The same cut at the very end of a file is not text.
    expect(isTextHead(data.subarray(0, 8 * KIB), true)).toBe(false);
  });

  it("reads the first part of a long text file and says so", () => {
    const limits = { sniffBytes: 8 * KIB, maxFileBytes: 64 * KIB, maxTotalBytes: 1024 * KIB };
    const early = bytes(`${GITHUB_TOKEN}\n${"x".repeat(100 * KIB)}`);
    expect(scanOf(early, { limits })).toEqual({
      state: "partly-checked",
      findings: [{ finding: "token", detail: "GitHub token" }],
    });
    const late = bytes(`${"x".repeat(100 * KIB)}\n${GITHUB_TOKEN}`);
    expect(scanOf(late, { limits })).toEqual({ state: "partly-checked", findings: [] });
  });

  it("stops at the bundle's budget without reading part of a file, and still reads one that fits", () => {
    const limits = { sniffBytes: 8 * KIB, maxFileBytes: 64 * KIB, maxTotalBytes: 80 * KIB };
    const budget = newScanBudget(limits);
    expect(scanOf(bytes("a".repeat(60 * KIB)), { budget, limits }).state).toBe("checked");
    expect(scanOf(bytes(`${GITHUB_TOKEN}${"b".repeat(30 * KIB)}`), { budget, limits })).toEqual({
      state: "not-checked-budget",
      findings: [],
    });
    expect(budget.remaining).toBe(20 * KIB);
    expect(scanOf(bytes("c".repeat(10 * KIB)), { budget, limits }).state).toBe("checked");
  });

  it("is done with a file once it has what it reads, so a preview stops there", () => {
    const limits = { sniffBytes: 8 * KIB, maxFileBytes: 16 * KIB, maxTotalBytes: 64 * KIB };
    const text = new FileScan(100 * KIB, newScanBudget(limits), NOBODY, limits);
    text.push(bytes("x".repeat(8 * KIB)));
    expect(text.satisfied).toBe(false);
    text.push(bytes("x".repeat(8 * KIB)));
    expect(text.satisfied).toBe(true);

    const binary = new FileScan(100 * KIB, newScanBudget(limits), NOBODY, limits);
    binary.push(new Uint8Array(8 * KIB));
    expect(binary.satisfied).toBe(true);
    expect(new FileScan(0, newScanBudget(limits), NOBODY, limits).finish().state).toBe("checked");
  });

  it("flags this machine's home folder and user name, not a longer name that starts the same", () => {
    expect(scanText("open /Users/ann/course/index.html", IDENTITY)).toEqual([
      { finding: "home-path", detail: null },
    ]);
    expect(scanText("by annlee, 2026", IDENTITY)).toEqual([{ finding: "user-name", detail: null }]);
    expect(scanText("see /Users/anna/notes and annlee2 or joannlee", IDENTITY)).toEqual([]);
  });
});
