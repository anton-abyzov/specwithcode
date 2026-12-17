import type { MachineResourceOwner, MachineResourceProcess } from "@specweave-studio/contracts";
import type { ReactNode } from "react";

import { formatCoreValue, formatGigabyteValue, processDetail } from "./machineResources.logic";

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
  const unlisted = Math.max(0, owner.processCount - processes.length);
  return (
    <>
      {processes.map((process) => (
        <tr key={`${process.pid}:${process.startTimeMs}`} className="mr-lb-child">
          <td>
            <span className="mr-lb-proc-name">{process.name}</span>
            <span className="mr-lb-proc-detail">{processDetail(process)}</span>
          </td>
          <td className="mr-lb-r mr-lb-procs" />
          <td className="mr-lb-r mr-num">{formatCoreValue(process.cpuCores)}</td>
          <td className="mr-lb-r mr-num">{formatGigabyteValue(process.memoryBytes)}</td>
        </tr>
      ))}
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
