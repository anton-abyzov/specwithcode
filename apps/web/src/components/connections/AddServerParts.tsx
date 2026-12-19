/**
 * The parts of the guided add that follow the summary: the review of every
 * machine's files and account overlap, then each result with its own Undo.
 */
import { ServerAvailability } from "./ServerAvailability";
import { useEffect } from "react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type NativeConnectionApplyInput,
  type NativeConnectionChange,
  type NativeTool,
} from "@specweave-studio/contracts";

import { useTx } from "../../i18n";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { Button } from "../ui/button";
import {
  AccountConnectors,
  ConnectorOverlap,
  useAccountConnectors,
  type AccountCheck,
} from "./AccountConnectors";
import { machineRefusal, type MachineFacts } from "./addServer.logic";
import type { Phrase } from "./serverPaste";

/** One machine in the review: the files it would get, or why it gets nothing. */
export interface ReviewRow {
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly input: NativeConnectionApplyInput | null;
  readonly change: NativeConnectionChange | null;
  readonly refusal: Phrase | null;
}

export interface AddMachineFacts extends MachineFacts {
  readonly account: AccountCheck;
}

/** What Save did on one machine. */
export interface ResultRow {
  readonly copilotId?: string | undefined;
  readonly geminiTrust?: "conditional" | "untrusted" | undefined;
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly tools: ReadonlyArray<NativeTool>;
  readonly state: "added" | "failed" | "skipped" | "undone";
  readonly changeId: string | null;
  readonly reason: Phrase | null;
}

/**
 * Reads what another machine reports, without drawing anything. It asks only
 * for a read: a machine that is offline or closed to this sign-in is never
 * called, and no machine is sent a write from here.
 */
export function OtherMachineProbe({
  environmentId,
  label,
  onFacts,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly onFacts: (environmentId: EnvironmentId, facts: AddMachineFacts) => void;
}) {
  const environment = useEnvironment(environmentId);
  const connected = environment?.connection.phase === "connected";
  const mayRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const mayWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const mayOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canChange = mayRead && mayWrite && mayOperate;
  const account = useAccountConnectors(environmentId, connected && canChange);
  const query = useEnvironmentQuery(
    connected && canChange
      ? projectWorkspace.nativeConnections({ environmentId, input: {} })
      : null,
  );
  const snapshot = query.data ?? null;
  const failed = Boolean(query.error);
  useEffect(() => {
    onFacts(environmentId, { label, connected, canChange, snapshot, failed, account });
  }, [environmentId, label, connected, canChange, snapshot, failed, account, onFacts]);
  return null;
}

export const machineDisabled = (facts: MachineFacts | undefined, label: string): Phrase | null =>
  facts ? machineRefusal(facts) : { text: "Checking {machine}…", values: { machine: label } };

/** Every ticked machine's own files before anything is written. */
export function AddReview({
  rows,
  accountFor,
  saveText,
  pending,
  onSave,
  onBack,
}: {
  readonly rows: ReadonlyArray<ReviewRow>;
  readonly accountFor: (environmentId: EnvironmentId) => AccountCheck | undefined;
  readonly saveText: string;
  readonly pending: boolean;
  readonly onSave: () => void;
  readonly onBack: () => void;
}) {
  const tx = useTx();
  const account = (row: ReviewRow) =>
    row.change?.endpointId ? accountFor(row.environmentId) : undefined;
  const overlap = (row: ReviewRow) => account(row)?.matches(row.change?.endpointId);
  const checking = rows.some((row) => account(row)?.kind === "checking");
  const writable = rows.some((row) => row.change !== null);
  return (
    <div
      role="group"
      aria-label={tx("Review the change")}
      className="space-y-3"
      data-testid="add-review"
    >
      <div>
        <h4 className="text-sm font-medium">{tx("Review the change")}</h4>
        <p className="text-xs text-muted-foreground">
          {tx("Nothing is written until you save. A backup is kept, so you can undo.")}
        </p>
      </div>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li
            key={row.environmentId}
            className="space-y-1.5 rounded-lg border border-border/60 px-3 py-2"
            data-testid="add-review-machine"
          >
            <p className="text-sm font-medium">{row.machine}</p>
            <ServerAvailability
              machine={row.machine}
              copilotDisabled={row.change?.copilotDisabled}
              geminiTrust={row.change?.geminiTrust}
            />
            {overlap(row) ? (
              <ConnectorOverlap machine={row.machine} />
            ) : account(row) ? (
              <AccountConnectors
                review
                account={account(row)!}
                machine={row.machine}
                pending={pending}
              />
            ) : null}
            {row.change ? (
              <ul className="space-y-1.5 text-sm">
                {row.change.files.map((file) => (
                  <li key={`${file.tool}:${file.path}`}>
                    <div>
                      {file.tool}{" "}
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {file.path}
                      </span>
                    </div>
                    {file.lines.map((line) => (
                      <code key={line} className="block break-all text-xs text-muted-foreground">
                        {line}
                      </code>
                    ))}
                  </li>
                ))}
              </ul>
            ) : (
              <div role="status" className="text-sm">
                <p className="font-medium text-warning-foreground">
                  {tx("Cannot be added on {machine}", { machine: row.machine })}
                </p>
                {row.refusal ? (
                  <p className="text-xs text-muted-foreground">
                    {tx(row.refusal.text, row.refusal.values)}
                  </p>
                ) : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending || checking || !writable} onClick={onSave}>
          {pending ? tx("Saving…") : rows.some(overlap) ? tx("Add anyway") : saveText}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={onBack}>
          {tx("Back")}
        </Button>
      </div>
    </div>
  );
}

const RESULT_TEXT: Record<ResultRow["state"], string> = {
  added: "Added",
  failed: "Not added",
  skipped: "Skipped",
  undone: "Undone",
};

/** Where the server went, machine by machine, each with its own Undo. */
export function AddResults({
  rows,
  pendingId,
  onUndo,
}: {
  readonly rows: ReadonlyArray<ResultRow>;
  readonly pendingId: string | null;
  readonly onUndo: (environmentId: EnvironmentId) => void;
}) {
  const tx = useTx();
  return (
    <div className="space-y-1.5" data-testid="add-results">
      <h4 className="text-sm font-medium">{tx("Where it was added")}</h4>
      <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
        {rows.map((row) => (
          <li
            key={row.environmentId}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm"
            data-testid="add-result-machine"
            data-state={row.state}
          >
            <span className="min-w-24 font-medium">{row.machine}</span>
            <span role="status" className="flex-1 text-muted-foreground">
              {tx(RESULT_TEXT[row.state])}
              {row.reason ? `: ${tx(row.reason.text, row.reason.values)}` : ""}
            </span>
            {row.state === "added" && row.changeId ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pendingId !== null}
                aria-label={`${tx("Undo")}: ${row.machine}`}
                onClick={() => onUndo(row.environmentId)}
              >
                {pendingId === `undo:${row.environmentId}` ? tx("Undoing…") : tx("Undo")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
