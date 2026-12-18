import type { UsageMachineReport } from "@specweave-studio/contracts";

/** One machine's answer to a read of its usage report. */
export type MachineAnswer =
  | { readonly kind: "report"; readonly report: UsageMachineReport }
  | { readonly kind: "failed" };

/**
 * One round of reads for one range: what each machine has answered, and who is still reading.
 * A refresh starts a new round; answers from an older round never land.
 */
export interface MachineReadRound {
  readonly rangeKey: string;
  readonly round: number;
  readonly answers: ReadonlyMap<string, MachineAnswer>;
  readonly reading: ReadonlySet<string>;
}

/**
 * Starts a round. A refresh of the same range keeps every answer shown until that machine
 * answers again; a new range starts empty, so old answers never stand for it.
 */
export function startReadRound(
  previous: MachineReadRound | null,
  next: { readonly rangeKey: string; readonly round: number; readonly ids: readonly string[] },
): MachineReadRound {
  const asked = new Set(next.ids);
  return {
    rangeKey: next.rangeKey,
    round: next.round,
    answers:
      previous?.rangeKey === next.rangeKey
        ? new Map([...previous.answers].filter(([id]) => asked.has(id)))
        : new Map(),
    reading: asked,
  };
}

/** Lands one machine's answer, unless it belongs to a round that was replaced. */
export function settleReadRound(
  previous: MachineReadRound | null,
  settled: { readonly round: number; readonly machineId: string; readonly answer: MachineAnswer },
): MachineReadRound | null {
  if (previous === null || previous.round !== settled.round) return previous;
  const answers = new Map(previous.answers);
  answers.set(settled.machineId, settled.answer);
  const reading = new Set(previous.reading);
  reading.delete(settled.machineId);
  return { ...previous, answers, reading };
}

/**
 * Whether a report kept from an earlier visit may stand in for a machine: never while this
 * range is still being read from it, so a reading machine shows as reading, not as old use.
 * A failed read, or a machine that was not asked, may fall back to it.
 */
export function keptMayStandIn(answer: MachineAnswer | undefined, asked: boolean): boolean {
  return !(answer === undefined && asked);
}
