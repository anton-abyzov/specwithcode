/**
 * The parts of the guided add that follow the summary: the review of every
 * machine's files, each machine's result with its own Undo, and the step that
 * signs each tool in once.
 */
import { useEffect, useState } from "react";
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
import { toolLabels } from "./toolLabels";
import { machineRefusal, type MachineFacts, type SignInCommand } from "./addServer.logic";
import type { Phrase } from "./serverPaste";

/** One machine in the review: the files it would get, or why it gets nothing. */
export interface ReviewRow {
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly input: NativeConnectionApplyInput | null;
  readonly change: NativeConnectionChange | null;
  readonly refusal: Phrase | null;
}

/** What Save did on one machine. */
export interface ResultRow {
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
  readonly onFacts: (environmentId: EnvironmentId, facts: MachineFacts) => void;
}) {
  const environment = useEnvironment(environmentId);
  const connected = environment?.connection.phase === "connected";
  const mayRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const mayWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const mayOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canChange = mayRead && mayWrite && mayOperate;
  const query = useEnvironmentQuery(
    connected && canChange
      ? projectWorkspace.nativeConnections({ environmentId, input: {} })
      : null,
  );
  const snapshot = query.data ?? null;
  const failed = Boolean(query.error);
  useEffect(() => {
    onFacts(environmentId, { label, connected, canChange, snapshot, failed });
  }, [environmentId, label, connected, canChange, snapshot, failed, onFacts]);
  return null;
}

export const machineDisabled = (facts: MachineFacts | undefined, label: string): Phrase | null =>
  facts ? machineRefusal(facts) : { text: "Checking {machine}…", values: { machine: label } };

/** Every ticked machine's own files before anything is written. */
export function AddReview({
  rows,
  saveText,
  pending,
  onSave,
  onBack,
}: {
  readonly rows: ReadonlyArray<ReviewRow>;
  readonly saveText: string;
  readonly pending: boolean;
  readonly onSave: () => void;
  readonly onBack: () => void;
}) {
  const tx = useTx();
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
        <Button size="sm" disabled={pending || !writable} onClick={onSave}>
          {pending ? tx("Saving…") : saveText}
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

/** The command that signs each ticked tool in, per machine, with Copy. */
export function SignInStep({
  server,
  browser,
  machines,
}: {
  /** The server's name as people know it. */
  readonly server: string;
  /** The vendor is known to open a browser window for sign-in. */
  readonly browser: boolean;
  readonly machines: ReadonlyArray<{
    readonly machine: string;
    readonly commands: ReadonlyArray<SignInCommand>;
  }>;
}) {
  const tx = useTx();
  const [copied, setCopied] = useState<string | null>(null);
  const shown = machines.filter((entry) => entry.commands.length > 0);
  if (shown.length === 0) return null;
  const copy = (id: string, text: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(id),
      () => setCopied(null),
    );
  return (
    <div
      className="space-y-2 rounded-lg border border-border/60 px-3 py-2"
      data-testid="sign-in-step"
    >
      <div>
        <h4 className="text-sm font-medium">{tx("One step left: sign in once in each tool")}</h4>
        <p className="text-xs text-muted-foreground">
          {browser
            ? tx(
                "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.",
                { server },
              )
            : tx(
                "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.",
                { server },
              )}
        </p>
      </div>
      <ul className="space-y-1.5">
        {shown.flatMap((entry) =>
          entry.commands.map((item) => {
            const id = `${entry.machine}:${item.tool}`;
            return (
              <li
                key={id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                data-testid="sign-in-command"
              >
                <span className="min-w-24 font-medium">{toolLabels[item.tool]}</span>
                <span className="text-muted-foreground">
                  {tx("In a terminal on {machine}, run", { machine: entry.machine })}
                </span>
                <code className="rounded-sm bg-muted px-1.5 py-0.5 text-xs [overflow-wrap:anywhere]">
                  {item.command}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`${tx("Copy")}: ${item.command}`}
                  onClick={() => copy(id, item.command)}
                >
                  {copied === id ? tx("Copied") : tx("Copy")}
                </Button>
              </li>
            );
          }),
        )}
      </ul>
      <p className="text-xs text-muted-foreground">
        {tx("Tools pick the change up when they next start.")}
      </p>
    </div>
  );
}
