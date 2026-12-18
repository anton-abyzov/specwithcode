import { formatDateTimeShort } from "@specweave-studio/shared/usageFormat";
import type { ShareMachineInput } from "@specweave-studio/shared/usageMachineShare";

/**
 * Where one machine's usage stands, once, for every part of Usage > Machines:
 * the machine list, its account rows and the line of accounts with no use.
 */
export type MachineReadKind =
  /** A report for this period arrived. */
  | "reporting"
  /** A report arrived earlier and a new read is under way; the old one still shows. */
  | "updating"
  /** Asked, and no answer yet. */
  | "reading"
  /** Asked, and the read failed; a report kept from before may stand in. */
  | "failed"
  /** Not connected; a report kept from before may stand in. */
  | "outOfReach"
  /** An older version that sends totals only. */
  | "summary"
  /** Connected, but cannot send a report. */
  | "needsUpdate"
  /** This device may not read its usage. */
  | "notPermitted";

export interface MachineReadState {
  readonly kind: MachineReadKind;
  /** The state in words, as the machine list shows it. */
  readonly words: string;
  /** Its use for the period is known (a live, kept or summary report stands for it). */
  readonly hasReport: boolean;
  /** An answer may still change what is shown. */
  readonly pending: boolean;
}

function lastReport(input: ShareMachineInput): string {
  const readAt = input.report?.readAt;
  return readAt ? `last report ${formatDateTimeShort(readAt)}` : "last report earlier";
}

export function machineReadState(
  input: ShareMachineInput,
  options: { readonly connected: boolean; readonly reading: boolean },
): MachineReadState {
  const hasReport = input.report !== null;
  if (input.state === "live") {
    return options.reading
      ? { kind: "updating", words: "Reporting · updating", hasReport, pending: true }
      : { kind: "reporting", words: "Reporting", hasReport, pending: false };
  }
  if (input.state === "summary") {
    return { kind: "summary", words: "Older version, totals only", hasReport, pending: false };
  }
  if (!options.connected) {
    return {
      kind: "outOfReach",
      words: hasReport
        ? `Out of reach, showing its ${lastReport(input)}`
        : "Out of reach, no report",
      hasReport,
      pending: false,
    };
  }
  if (options.reading) return { kind: "reading", words: "Reading…", hasReport, pending: true };
  if (input.state === "cached" || input.note === "could not report") {
    return {
      kind: "failed",
      words: hasReport ? `Could not report, showing its ${lastReport(input)}` : "Could not report",
      hasReport,
      pending: false,
    };
  }
  if (input.note === "this device may not read its usage") {
    return {
      kind: "notPermitted",
      words: "This device may not read its usage",
      hasReport,
      pending: false,
    };
  }
  return { kind: "needsUpdate", words: "Needs an update to report", hasReport, pending: false };
}
