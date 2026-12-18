import type { ShareMeasure } from "@specweave-studio/shared/usageMachineShare";
import { formatCount } from "@specweave-studio/shared/usageFormat";

import type { MachineReadState } from "./machineReadState";

/** The parts of a use total the words below look at. */
export interface UseTotals {
  readonly costUsd: number;
  readonly tokens: number;
  readonly requests: number;
}

/** Nothing stands for this machine's use: no report arrived and none was kept. */
export function useUnknown(state: MachineReadState | undefined): boolean {
  return state !== undefined && !state.hasReport;
}

/** The report shown is from before: kept from a machine that is out of reach, failed or is reading again. */
export function useFromLastReport(state: MachineReadState | undefined): boolean {
  return (
    state !== undefined &&
    state.hasReport &&
    (state.kind === "outOfReach" || state.kind === "failed" || state.kind === "reading")
  );
}

/** Use happened, but none of it has a price, so an API-equivalent cost of 0 would read as no use. */
export function unpricedOnly(measure: ShareMeasure, use: UseTotals): boolean {
  return measure === "cost" && use.costUsd <= 0 && (use.tokens > 0 || use.requests > 0);
}

/** Use with no price, in the unit it has: tokens, else requests. */
export function unpricedUseWords(use: UseTotals): string {
  if (use.tokens > 0) return `${formatCount(use.tokens)} tokens, no price known`;
  const requests = Math.max(1, Math.round(use.requests));
  return `${formatCount(requests)} ${requests === 1 ? "request" : "requests"}, no price known`;
}

/** What a zero means, in words, once a report stands for the machine. */
export function noUseWords(state: MachineReadState | undefined, holds: boolean): string {
  if (useFromLastReport(state)) return "No use in its last report";
  return holds ? "Signed in, no use in this period" : "No use in this period";
}

/**
 * The note for requests with no price. Reset-window shares scale counts by a part of a day,
 * so the count is rounded, and never to 0 while some exist.
 */
export function unpricedNote(count: number): string | null {
  if (!(count > 0)) return null;
  const whole = Math.max(1, Math.round(count));
  return `${formatCount(whole)} ${whole === 1 ? "request has" : "requests have"} no price, so the cost shown is too low`;
}
