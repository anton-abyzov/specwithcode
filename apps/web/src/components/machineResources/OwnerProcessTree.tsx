import type { MachineResourceOwner, MachineResourceProcess } from "@specweave-studio/contracts";
import type { ReactNode } from "react";

import { formatCoreValue, formatGigabyteValue, processDetail } from "./machineResources.logic";
import {
  FINISHED_PROCESSES_DETAIL,
  FINISHED_PROCESSES_NAME,
  finishedCores,
} from "./machineResources.work";

/**
 * An owner's processes as rows under its leaderboard row (1904 AC-10), sorted
 * like the table. The server lists at most 200 processes; the rest of an owner's
 * count is only in its total, and the last row says how many.
 */
export function OwnerProcessTree(props: {
  readonly owner: MachineResourceOwner;
  readonly processes: ReadonlyArray<MachineResourceProcess>;
  /** The owner's actions, in a row under its processes. */
  readonly actions: ReactNode;
}): ReactNode {
  const { owner, processes } = props;
  // Process rows arrive in metric order. Visit each parent first, so a busy child lifts
  // its branch. A missing parent or a cycle in a racing process table costs no rows.
  const byPid = new Map(processes.map((process) => [process.pid, process]));
  const seen = new Set<number>();
  const ordered: Array<{ process: MachineResourceProcess; depth: number }> = [];
  const depths = new Map<number, number>();
  const visit = (process: MachineResourceProcess) => {
    if (seen.has(process.pid)) return;
    seen.add(process.pid);
    const parent = byPid.get(process.ppid);
    let depth = 0;
    if (parent && parent.startTimeMs <= process.startTimeMs) {
      visit(parent);
      depth = (depths.get(parent.pid) ?? -1) + 1;
    }
    depths.set(process.pid, depth);
    ordered.push({ process, depth });
  };
  for (const process of processes) visit(process);
  const unlisted = Math.max(0, owner.processCount - processes.length);
  // CPU of children that started and finished inside the sample: no live row can show it, so
  // without this line a busy thread's rows would not add up to its total (1922).
  const finished = finishedCores(owner);
  return (
    <>
      {ordered.map(({ process, depth }) => (
        <tr key={`${process.pid}:${process.startTimeMs}`} className="mr-lb-child">
          <td>
            <div style={{ paddingInlineStart: Math.min(4, depth) * 12 }}>
              {depth > 0 ? (
                <span aria-hidden className="mr-branch">
                  ↳
                </span>
              ) : null}
              <span className="mr-lb-proc-name">{process.name}</span>
              <span className="mr-lb-proc-detail">{processDetail(process)}</span>
            </div>
          </td>
          <td className="mr-lb-r mr-lb-procs" />
          <td className="mr-lb-r mr-num">{formatCoreValue(process.cpuCores)}</td>
          <td className="mr-lb-r mr-num">{formatGigabyteValue(process.memoryBytes)}</td>
        </tr>
      ))}
      {finished === null ? null : (
        <tr className="mr-lb-child" data-finished="">
          <td>
            <div>
              <span className="mr-lb-proc-name">{FINISHED_PROCESSES_NAME}</span>
              <span className="mr-lb-proc-detail">{FINISHED_PROCESSES_DETAIL}</span>
            </div>
          </td>
          <td className="mr-lb-r mr-lb-procs" />
          <td className="mr-lb-r mr-num">{formatCoreValue(finished)}</td>
          <td className="mr-lb-r mr-num mr-muted">–</td>
        </tr>
      )}
      {unlisted > 0 ? (
        <tr className="mr-lb-child">
          <td colSpan={4} className="mr-muted">
            {processes.length === 0
              ? `${unlisted} ${unlisted === 1 ? "process" : "processes"}, counted in the total above`
              : `and ${unlisted} more ${unlisted === 1 ? "process" : "processes"}, counted in the total above`}
          </td>
        </tr>
      ) : null}
      {props.actions === null ? null : (
        <tr className="mr-lb-child">
          <td colSpan={4}>{props.actions}</td>
        </tr>
      )}
    </>
  );
}
