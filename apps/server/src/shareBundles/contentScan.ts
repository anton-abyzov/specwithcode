/**
 * The content scan of a share bundle (1930 AC-03). Every included file is
 * scanned, whatever Git says about it. A file is text when its first 8 KiB hold
 * no NUL byte and decode as UTF-8; text is read up to 2 MiB a file and 64 MiB
 * a bundle. The scan is fed the bytes a caller streams, so the preview and the
 * freeze run the same code over the same bytes and give each file one state:
 * `checked`, `partly-checked`, `not-checked-binary` or `not-checked-budget`.
 * None of them means the file holds no secret.
 */
import {
  SHARE_BUNDLE_LIMITS,
  type ShareFindingKind,
  type ShareScanState,
} from "@specweave-studio/contracts";
import { containsMemorySecret } from "@specweave-studio/shared/personalAssistant";

import { tokenKindInHead } from "../handoff/snapshotSecrets.ts";

export interface ScanLimits {
  readonly sniffBytes: number;
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
}

export const DEFAULT_SCAN_LIMITS: ScanLimits = {
  sniffBytes: SHARE_BUNDLE_LIMITS.scanSniffBytes,
  maxFileBytes: SHARE_BUNDLE_LIMITS.scanMaxFileBytes,
  maxTotalBytes: SHARE_BUNDLE_LIMITS.scanMaxTotalBytes,
};

/** What "this machine" is to the scan: its home folders and user names. */
export interface ScanIdentity {
  readonly homeDirs: ReadonlyArray<string>;
  readonly userNames: ReadonlyArray<string>;
}

/** Text bytes one bundle may still read. Files draw on it in path order. */
export interface ScanBudget {
  remaining: number;
}

export const newScanBudget = (limits: ScanLimits = DEFAULT_SCAN_LIMITS): ScanBudget => ({
  remaining: limits.maxTotalBytes,
});

export interface ScanFinding {
  readonly finding: ShareFindingKind;
  /** The kind of token; never any of the file's text. */
  readonly detail: string | null;
}

export interface FileScanResult {
  readonly state: ShareScanState;
  readonly findings: ReadonlyArray<ScanFinding>;
}

/**
 * True when `head` (the first bytes of a file) reads as text: no NUL byte and
 * valid UTF-8. When the file goes on past the head, a character cut in two at
 * the head's end is not a fault.
 */
export function isTextHead(head: Uint8Array, wholeFile: boolean): boolean {
  if (head.includes(0)) return false;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    decoder.decode(head, { stream: true });
    // The flush fails when the bytes end inside a character.
    if (wholeFile) decoder.decode();
    return true;
  } catch {
    return false;
  }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A dot joins two parts of a name only between name characters. */
const NAME_END = String.raw`(?![A-Za-z0-9_-]|\.[A-Za-z0-9_-])`;
const NAME_START = String.raw`(?<![A-Za-z0-9_-]|[A-Za-z0-9_-]\.)`;

const homePatterns = (homeDirs: ReadonlyArray<string>): ReadonlyArray<RegExp> => {
  const spellings = new Set<string>();
  for (const home of homeDirs) {
    const trimmed = home.replace(/[\\/]+$/, "");
    // A root or a drive alone would match every absolute path.
    if (trimmed.length < 3) continue;
    spellings.add(trimmed);
    spellings.add(trimmed.replaceAll("\\", "/"));
    if (trimmed.includes("\\")) spellings.add(trimmed.replaceAll("\\", "\\\\"));
  }
  return [...spellings].map(
    (spelling) =>
      new RegExp(`${escapeRegExp(spelling)}${NAME_END}`, /^[a-z]:/i.test(spelling) ? "i" : ""),
  );
};

const userPatterns = (userNames: ReadonlyArray<string>): ReadonlyArray<RegExp> =>
  [...new Set(userNames.map((name) => name.trim()).filter((name) => name.length > 0))].map(
    (name) => new RegExp(`${NAME_START}${escapeRegExp(name)}${NAME_END}`),
  );

// Keep the shared assignment matcher off unbounded lines. The overlap
// preserves a token split at a window edge. For assignments embedded deep
// in a line, also start a bounded check at the key (the matcher uses ^).
const WINDOW = 1024;
const OVERLAP = 256;
function memorySecretInText(text: string): boolean {
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    for (let start = 0; start < line.length; start += WINDOW - OVERLAP) {
      const window = line.slice(start, start + WINDOW);
      // With no separator the anchored assignment patterns cannot match.
      // A non-word prefix skips their backtracking and keeps token boundaries.
      const candidate = /[:=]/.test(window) ? window : "!" + window;
      if (containsMemorySecret(candidate)) return true;
      if (start + WINDOW >= line.length) break;
    }
    if (line.length > WINDOW && /[:=]/.test(line)) {
      for (const match of line.matchAll(
        /(?:SECRET|TOKEN|API[_-]?KEY|PASSWORD|PASSWD|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|SECRET[_-]?KEY|(?:REFRESH|ACCESS|ID|AUTH)[_-]?TOKEN|CLIENT[_-]?SECRET)[ \t]*[:=]/gi,
      )) {
        if (containsMemorySecret(line.slice(match.index, match.index + WINDOW))) return true;
      }
    }
  }
  return false;
}

/** The findings in one stretch of text: at most one of each kind. */
export function scanText(text: string, identity: ScanIdentity): ReadonlyArray<ScanFinding> {
  const findings: Array<ScanFinding> = [];
  const token = tokenKindInHead(text);
  if (token !== null) findings.push({ finding: "token", detail: token });
  else if (memorySecretInText(text))
    findings.push({ finding: "token", detail: "secret-like text" });
  if (homePatterns(identity.homeDirs).some((pattern) => pattern.test(text)))
    findings.push({ finding: "home-path", detail: null });
  if (userPatterns(identity.userNames).some((pattern) => pattern.test(text)))
    findings.push({ finding: "user-name", detail: null });
  return findings;
}

/**
 * The scan of one file, fed its bytes in order. `size` is the file's length as
 * its open descriptor reports it. A caller that only scans may stop reading
 * once `satisfied` is true; a caller that also copies the file keeps feeding
 * and the extra bytes are ignored.
 */
export class FileScan {
  readonly #size: number;
  readonly #budget: ScanBudget;
  readonly #identity: ScanIdentity;
  readonly #limits: ScanLimits;
  readonly #chunks: Array<Uint8Array> = [];
  #held = 0;
  /** Bytes this scan still wants; the head first, then the text window. */
  #want: number;
  #decided: "pending" | "text" | "binary" | "budget" = "pending";

  constructor(
    size: number,
    budget: ScanBudget,
    identity: ScanIdentity,
    limits: ScanLimits = DEFAULT_SCAN_LIMITS,
  ) {
    this.#size = size;
    this.#budget = budget;
    this.#identity = identity;
    this.#limits = limits;
    this.#want = Math.min(size, limits.sniffBytes);
    if (this.#want === 0) this.#decide();
  }

  /** True once the scan needs no more of the file. */
  get satisfied(): boolean {
    return this.#decided !== "pending" && this.#held >= this.#want;
  }

  push(chunk: Uint8Array): void {
    let rest = chunk;
    while (rest.byteLength > 0 && this.#held < this.#want) {
      const take = rest.subarray(0, this.#want - this.#held);
      // A copy: the caller reuses its read buffer.
      this.#chunks.push(Uint8Array.from(take));
      this.#held += take.byteLength;
      rest = rest.subarray(take.byteLength);
      if (this.#decided === "pending" && this.#held >= this.#want) this.#decide();
    }
  }

  #bytes(): Uint8Array {
    return Buffer.concat(this.#chunks, this.#held);
  }

  /** Runs once the head is in: text or not, and whether the budget covers its text. */
  #decide(): void {
    const head = this.#bytes();
    if (!isTextHead(head, head.byteLength >= this.#size)) {
      this.#decided = "binary";
      this.#drop();
      return;
    }
    const window = Math.min(this.#size, this.#limits.maxFileBytes);
    if (window > this.#budget.remaining) {
      this.#decided = "budget";
      this.#drop();
      return;
    }
    this.#budget.remaining -= window;
    this.#decided = "text";
    this.#want = window;
  }

  #drop(): void {
    this.#chunks.length = 0;
    this.#held = 0;
    this.#want = 0;
  }

  /** Give other server work a turn between synchronous scans. */
  async finishFile(): Promise<FileScanResult> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    return this.finish();
  }

  /** The file's state and findings. Call after the last byte the caller read. */
  finish(): FileScanResult {
    // A file shorter than its reported size never filled the head: the caller refuses it as changed.
    if (this.#decided === "pending") this.#decide();
    if (this.#decided === "binary") return { state: "not-checked-binary", findings: [] };
    if (this.#decided === "budget") return { state: "not-checked-budget", findings: [] };
    // Held whole, so a token never sits across two reads. A character cut at the window's end decodes loosely.
    const text = new TextDecoder("utf-8").decode(this.#bytes());
    return {
      state: this.#size > this.#limits.maxFileBytes ? "partly-checked" : "checked",
      findings: scanText(text, this.#identity),
    };
  }
}
