import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import { useMemo, useState } from "react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthTerminalOperateScope,
  nativeListedTools,
  type EnvironmentId,
  type NativeConnectionApplyInput,
  type NativeConnectionChange,
  type NativeConnectionsSnapshot,
  type NativeTool,
  type ProjectId,
} from "@specweave-studio/contracts";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironment } from "../../state/environments";
import { machineStatus } from "../../lib/machineStatus";
import { Button } from "../ui/button";
import { ConnectionMatrix, toolLabels } from "./ConnectionMatrix";
import { ChangePreview, ConnectionEditor } from "./ConnectionEditor";
import { ComputerUseConnectionNote } from "../computerUse/ComputerUsePermissions";
import { AccountConnectors, useAccountConnectors } from "./AccountConnectors";
import { AddServerFlow } from "./AddServerFlow";
import { BuiltInToolsBlock } from "./BuiltInToolsBlock";
import { ServerList } from "./ServerList";
import { useMcpSignIn } from "./McpSignIn";
import {
  serverListRows,
  serverRowSteps,
  snapshotIncomplete,
  type ServerListRow,
  type ServerRowAction,
  type ServerRowStep,
} from "./serverRows";

/** What one tool's part of a list action came to, with the id that undoes it. */
interface RowResult {
  readonly tool: NativeTool;
  readonly action: ServerRowAction;
  readonly changeId: string | null;
  readonly state: "done" | "failed" | "undone";
}
const RESULT_TEXT: Record<ServerRowAction, string> = {
  disable: "Turned off",
  enable: "Turned on",
  remove: "Removed",
};

function groupedPreviewFiles(
  steps: ReadonlyArray<{ readonly change: NativeConnectionChange }>,
): NativeConnectionChange["files"] {
  const files = new Map<string, NativeConnectionChange["files"][number]>();
  for (const { change } of steps) {
    for (const file of change.files) {
      const key = JSON.stringify([file.tool, file.path]);
      const previous = files.get(key);
      files.set(
        key,
        previous ? { ...file, lines: [...new Set([...previous.lines, ...file.lines])] } : file,
      );
    }
  }
  return [...files.values()];
}

export function NativeConnectionsPanel({
  environmentId,
  projectId,
}: {
  environmentId: EnvironmentId;
  projectId?: ProjectId | undefined;
}) {
  const tx = useTx();
  const permitted = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  // Both hooks run every render: inside `&&` the second was skipped while write
  // access was missing, and the hook count change crashed Settings > Machines.
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canEdit = canWrite && canOperate;
  const apply = useAtomCommand(projectWorkspace.nativeConnectionApply);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const environment = useEnvironment(environmentId);
  const connected = environment?.connection.phase === "connected";
  const account = useAccountConnectors(environmentId, connected);
  const canDiscover = permitted && connected;
  const query = useEnvironmentQuery(
    canDiscover
      ? projectWorkspace.nativeConnections({ environmentId, input: projectId ? { projectId } : {} })
      : null,
  );
  const snapshot = canDiscover ? query.data : undefined;
  const [view, setView] = useState<"list" | "compare">("list");
  const [managed, setManaged] = useState<{ name: string; request: number } | null>(null);
  const rows = useMemo(() => (snapshot ? serverListRows(snapshot) : []), [snapshot]);
  const signIn = useMcpSignIn({
    list: view === "list",
    environmentId,
    environmentLabel: environment?.label ?? "this machine",
    rows,
    projectId,
  });
  const [proposal, setProposal] = useState<{
    readonly input: NativeConnectionApplyInput;
    readonly change: NativeConnectionChange;
  } | null>(null);
  const [saved, setSaved] = useState<{ readonly id: string; readonly text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  /** A list action on a server several tools have: one review for all of its files. */
  const [batch, setBatch] = useState<{
    readonly name: string;
    readonly action: ServerRowAction;
    readonly steps: ReadonlyArray<ServerRowStep & { readonly change: NativeConnectionChange }>;
  } | null>(null);
  const [results, setResults] = useState<{
    readonly name: string;
    readonly rows: ReadonlyArray<RowResult>;
  } | null>(null);
  /**
   * The save of what the person reviewed: it carries the preview's review token, so the
   * machine refuses it when a file changed since (another tool rewrote a declaration under
   * the same name) instead of writing what nobody saw.
   */
  function reviewed(
    input: NativeConnectionApplyInput,
    change: NativeConnectionChange,
  ): NativeConnectionApplyInput {
    return change.review === undefined ? input : { ...input, review: change.review };
  }
  async function run(
    input: NativeConnectionApplyInput,
    keepBatchError = false,
  ): Promise<NativeConnectionsSnapshot | null> {
    if (!keepBatchError) setApplyError(null);
    try {
      const result = await apply({ environmentId, input });
      if (result._tag === "Success") return result.value;
      const cause = squashAtomCommandFailure(result);
      setApplyError(
        cause instanceof Error ? cause.message : "The machine did not confirm the change.",
      );
    } catch {
      setApplyError("The machine did not confirm the change. Refresh configurations to check.");
    }
    return null;
  }
  /** Every write is previewed first: the machine reports the files and masked entries. */
  async function propose(input: NativeConnectionApplyInput) {
    if (pendingId !== null) return;
    if (legacy) {
      // An older machine ignores `preview` and would write at once, so it keeps the old direct edit.
      setPendingId(input.connectionId ?? input.action);
      await run(input);
      setPendingId(null);
      query.refresh();
      return;
    }
    setPendingId(input.connectionId ?? input.pluginKey ?? input.action);
    setSaved(null);
    setResults(null);
    setBatch(null);
    const result = await run({ ...input, preview: true });
    setPendingId(null);
    if (result?.change) setProposal({ input, change: result.change });
  }
  async function confirm() {
    if (!proposal || pendingId !== null) return;
    setPendingId("confirm");
    const result = await run(reviewed(proposal.input, proposal.change));
    setPendingId(null);
    if (result) {
      setProposal(null);
      setAdding(false);
      const files = result.change?.files.length ?? 0;
      if (result.change?.id)
        setSaved({
          id: result.change.id,
          text: `Saved to ${files} ${files === 1 ? "file" : "files"}.`,
        });
    }
    query.refresh();
  }
  /** Turn off, turn on or remove a server in every tool that has it. */
  async function act(row: ServerListRow, action: ServerRowAction) {
    if (pendingId !== null) return;
    const steps = serverRowSteps(row, action);
    if (steps.length === 0) return;
    setPendingId(`row:${row.name}`);
    setBatch(null);
    setSaved(null);
    setResults(null);
    setProposal(null);
    const previewed: Array<ServerRowStep & { readonly change: NativeConnectionChange }> = [];
    for (const step of steps) {
      const result = await run({ ...step.input, preview: true });
      // Nothing was written yet, so one refused preview drops the whole action.
      if (!result?.change) {
        setPendingId(null);
        return;
      }
      previewed.push({ ...step, change: result.change });
    }
    setPendingId(null);
    setBatch({ name: row.name, action, steps: previewed });
  }
  async function confirmBatch() {
    if (!batch || pendingId !== null) return;
    setPendingId("confirm");
    setApplyError(null);
    const rows: RowResult[] = [];
    for (const step of batch.steps) {
      const result = await run(reviewed(step.input, step.change), true);
      rows.push({
        tool: step.tool,
        action: batch.action,
        changeId: result?.change?.id ?? null,
        state: result ? "done" : "failed",
      });
    }
    setPendingId(null);
    setBatch(null);
    setResults({ name: batch.name, rows });
    query.refresh();
  }
  async function undoResult(index: number) {
    const row = results?.rows[index];
    if (!results || !row?.changeId || row.state !== "done" || pendingId !== null) return;
    setPendingId(`undo:${index}`);
    const result = await run({ action: "undo", changeId: row.changeId });
    setPendingId(null);
    // The row shows what the last apply did, so a used Undo reads "Undone" from then on.
    if (result)
      setResults({
        name: results.name,
        rows: results.rows.map((value, position) =>
          position === index ? { ...value, state: "undone" } : value,
        ),
      });
    query.refresh();
  }
  async function undo() {
    if (!saved || pendingId !== null) return;
    setPendingId("undo");
    const result = await run({ action: "undo", changeId: saved.id });
    setPendingId(null);
    if (result) setSaved(null);
    query.refresh();
  }
  // Machines that predate managing servers report no plugin list.
  const legacy = snapshot !== null && snapshot !== undefined && snapshot.plugins === undefined;
  /** Tools the Add form offers: Codex, Claude Code, and the others installed here. */
  const addTools = (data: NativeConnectionsSnapshot) =>
    (["codex", "claude"] as ReadonlyArray<NativeTool>)
      .concat(
        nativeListedTools(data)
          .filter((t) => t.status !== "missing")
          .map((t) => t.tool),
      )
      .map((tool) => ({ tool, label: toolLabels[tool] }));
  if (!connected)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {renderRich(tx("{value}Connect this machine to inspect its MCP configurations."), {
          value: environment
            ? `${machineStatus(environment.connection).text.replace(/…$/, "")}. `
            : "",
        })}
      </p>
    );
  const machine = environment?.label ?? "";
  if (!permitted)
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm text-muted-foreground">
          {tx("Filesystem read access is required to inspect configurations on this machine.")}
        </p>
        {/* Its own permission: a sign-in that may check the tools still sees the account's group. */}
        <AccountConnectors account={account} machine={machine} />
      </div>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {tx(
          "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.",
        )}
      </p>
      {projectId ? null : <BuiltInToolsBlock environmentId={environmentId} />}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium" data-testid="server-list-title">
            {tx("Your servers on {machine}", { machine })}
          </h3>
          <div className="flex flex-wrap gap-2">
            {snapshot ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => setView(view === "compare" ? "list" : "compare")}
              >
                {view === "compare" ? tx("Back to server list") : tx("Compare by AI tool")}
              </Button>
            ) : null}
            <Button variant="outline" size="xs" disabled={query.isPending} onClick={query.refresh}>
              {query.isPending ? tx("Scanning…") : tx("Refresh configurations")}
            </Button>
          </div>
        </div>
        {query.error ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {renderRich(tx("Could not inspect connections. {error}"), { error: query.error })}
          </p>
        ) : snapshot ? (
          <>
            {applyError ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {applyError}
              </p>
            ) : null}
            {saved ? (
              <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
                {saved.text}
                <Button variant="outline" size="xs" disabled={pendingId !== null} onClick={undo}>
                  {pendingId === "undo" ? tx("Undoing…") : tx("Undo")}
                </Button>
              </div>
            ) : null}
            {results ? (
              <div
                role="status"
                className="space-y-1.5 rounded-lg border border-border/60 px-3 py-2 text-sm"
                data-testid="server-row-results"
              >
                <p className="font-medium">{results.name}</p>
                <ul className="space-y-1.5">
                  {results.rows.map((row, index) => (
                    <li key={row.tool} className="flex flex-wrap items-center gap-2">
                      <span>
                        {toolLabels[row.tool]}:{" "}
                        {row.state === "failed"
                          ? tx("Not changed")
                          : row.state === "undone"
                            ? tx("Undone")
                            : tx(RESULT_TEXT[row.action])}
                      </span>
                      {row.state === "done" && row.changeId ? (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={pendingId !== null}
                          aria-label={`${tx("Undo")}: ${toolLabels[row.tool]}`}
                          onClick={() => void undoResult(index)}
                        >
                          {pendingId === `undo:${index}` ? tx("Undoing…") : tx("Undo")}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {batch ? (
              <ChangePreview
                change={{ preview: true, files: groupedPreviewFiles(batch.steps) }}
                pending={pendingId === "confirm"}
                onConfirm={() => void confirmBatch()}
                onCancel={() => setBatch(null)}
              />
            ) : proposal ? (
              <ChangePreview
                change={proposal.change}
                pending={pendingId === "confirm"}
                onConfirm={() => void confirm()}
                onCancel={() => setProposal(null)}
              />
            ) : adding && canEdit ? (
              <ConnectionEditor
                tools={addTools(snapshot)}
                pending={pendingId !== null}
                onSubmit={(input) => void propose(input)}
                onCancel={() => setAdding(false)}
              />
            ) : null}
            {view === "list" && snapshotIncomplete(snapshot) ? (
              <p role="status" className="text-sm text-warning-foreground">
                {tx(
                  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.",
                )}
              </p>
            ) : null}
            {signIn.bar}
            {view === "compare" ? (
              <ConnectionMatrix
                snapshot={snapshot}
                project={Boolean(projectId)}
                pendingId={pendingId}
                manage={!legacy}
                {...(canEdit ? { onApply: (input) => void propose(input) } : {})}
                computerUseNote={<ComputerUseConnectionNote environmentId={environmentId} />}
                signInCell={signIn.cell}
              />
            ) : null}
            <ServerList
              destination={{ environmentId, onChanged: () => query.refresh() }}
              visible={view === "list"}
              key={managed?.request}
              initialQuery={managed?.name ?? ""}
              account={account}
              signIn={signIn}
              rows={rows}
              machine={machine}
              busy={pendingId !== null}
              canAdd={canEdit && !legacy && !adding}
              onAct={canEdit && !legacy ? (row, action) => void act(row, action) : undefined}
            />
            {canEdit && legacy ? (
              <div
                role="status"
                className="space-y-1 rounded-lg border border-border px-4 py-3"
                data-testid="add-server-update"
              >
                <p className="text-sm font-medium">
                  {tx("Update Persi on {machine} to add servers from here.", { machine })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {tx(
                    "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.",
                    { machine },
                  )}
                </p>
              </div>
            ) : canEdit && !adding && !proposal && !batch ? (
              <AddServerFlow
                key={environmentId}
                account={account}
                environmentId={environmentId}
                machine={machine}
                snapshot={snapshot}
                existing={rows.map((row) => row.name)}
                onManage={(name) => {
                  setView("list");
                  setManaged((previous) => ({ name, request: (previous?.request ?? 0) + 1 }));
                }}
                onChanged={query.refresh}
                onByHand={() => {
                  setSaved(null);
                  setResults(null);
                  setAdding(true);
                }}
              />
            ) : null}
            <details className="text-xs text-muted-foreground" data-testid="server-list-about">
              <summary className="cursor-pointer text-sm text-foreground">
                {tx("About this list: sources and limits")}
              </summary>
              <div className="space-y-1 pt-2">
                <p>
                  {tx(
                    "Persi reads each tool's configuration files on {machine}. These files show which servers are added. Checking sign-in is a separate step.",
                    { machine },
                  )}
                </p>
                {rows.length === 0 ? (
                  <p>{tx("No MCP declarations found in the inspected configuration files.")}</p>
                ) : null}
                <p>
                  {tx("Scanned {when}.", {
                    when: new Date(snapshot.observedAt).toLocaleString(undefined, {
                      dateStyle: "long",
                      timeStyle: "short",
                    }),
                  })}
                </p>
              </div>
            </details>
          </>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {tx("Reading native configurations…")}
          </p>
        )}
      </div>
      {/* Outside the configuration read: the account's group asks the machine on its own. */}
      <AccountConnectors account={account} machine={machine} />
    </div>
  );
}
