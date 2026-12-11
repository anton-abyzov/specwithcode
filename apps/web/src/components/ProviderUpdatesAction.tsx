import { AuthProvidersManageScope, PROVIDER_DISPLAY_NAMES } from "@specweave-studio/contracts";
import { useMemo, useRef, useState } from "react";
import { useNamedEnvironments } from "./settings/useNamedEnvironments";
import { readEnvironmentScope } from "~/state/session";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  describeProviderUpdateResult,
  describeProviderVersionChange,
  describeQuietProviderRows,
  isNotApplicableRow,
  liveProviderUpdateRowResult,
  providerUpdateRowGroup,
  sortProviderUpdateRows,
  summarizeProviderUpdateBatch,
  providerUpdateCommandInput,
  providerUpdateSkipReason,
  runProviderUpdateBatch,
  type ProviderUpdatePlanRow,
  type ProviderUpdateRowResult,
  type ProviderUpdateSelection,
} from "./ProviderUpdatesAction.logic";
import { ProviderInstanceIcon } from "./chat/ProviderInstanceIcon";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { cn } from "~/lib/utils";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";

const TONE_PILL: Record<NonNullable<ProviderUpdateRowResult["tone"]>, string> = {
  progress: "border-info/40 bg-info/10 text-info-foreground",
  success: "border-success/40 bg-success/10 text-success-foreground",
  warning: "border-warning/50 bg-warning/10 text-warning-foreground",
  error: "border-destructive/40 bg-destructive/10 text-destructive-foreground",
};

export function ProviderUpdatePlan({
  rows,
  initialSelection,
  run,
  onBusyChange,
  onDone,
}: {
  rows: readonly ProviderUpdatePlanRow[];
  initialSelection: readonly string[];
  run: (row: ProviderUpdatePlanRow, force: boolean) => Promise<ProviderUpdateRowResult>;
  onBusyChange?: (busy: boolean) => void;
  /** Closes the dialog from the outcome banner. */
  onDone?: () => void;
}) {
  const [selected, setSelected] = useState(() => new Set(initialSelection));
  const [results, setResults] = useState<Record<string, ProviderUpdateRowResult>>({});
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<{ text: string; allUpdated: boolean } | null>(null);
  const pending = useRef(false);
  const cancelled = useRef(false);
  const sorted = sortProviderUpdateRows(rows);
  const eligible = sorted.filter((row) => !row.reason);
  // A row this batch touched stays in view even once it reads current.
  const visible = sorted.filter(
    (row) =>
      providerUpdateRowGroup(row) !== "quiet" ||
      results[row.key] !== undefined ||
      liveProviderUpdateRowResult(row.provider) !== null,
  );
  const quiet = sorted.filter(
    (row) =>
      providerUpdateRowGroup(row) === "quiet" &&
      results[row.key] === undefined &&
      liveProviderUpdateRowResult(row.provider) === null,
  );
  const quietLabel = describeQuietProviderRows(quiet);
  const chosen = eligible.filter((row) => selected.has(row.key));
  // `force` is only sent from a row's "Update anyway" after an in-use refusal.
  const start = async (snapshot: readonly ProviderUpdatePlanRow[] = chosen, force = false) => {
    if (pending.current) return;
    if (snapshot.length === 0) {
      setSummary({
        text: "Nothing selected. Tick a machine that can be updated.",
        allUpdated: false,
      });
      return;
    }
    pending.current = true;
    setSummary(null);
    const outcomes: Record<string, ProviderUpdateRowResult> = {};
    cancelled.current = false;
    setBusy(true);
    onBusyChange?.(true);
    setResults((old) => ({
      ...old,
      ...Object.fromEntries(
        snapshot.map((row) => [row.key, { text: "Queued", tone: "progress" as const }]),
      ),
    }));
    try {
      await runProviderUpdateBatch(
        snapshot,
        async (row) => {
          setResults((old) => ({ ...old, [row.key]: { text: "Updating…", tone: "progress" } }));
          try {
            const outcome = await run(row, force);
            outcomes[row.key] = outcome;
            setResults((old) => ({ ...old, [row.key]: outcome }));
          } catch (error) {
            const failed: ProviderUpdateRowResult = {
              text: `Failed: ${error instanceof Error ? error.message : String(error)}`,
              tone: "error",
            };
            outcomes[row.key] = failed;
            setResults((old) => ({ ...old, [row.key]: failed }));
          }
        },
        () => cancelled.current,
      );
      if (cancelled.current) {
        // A machine cancelled before it started counts in the outcome, so the
        // footer never reads "Updated" while it was left behind.
        for (const row of snapshot)
          outcomes[row.key] ??= { text: "Cancelled before starting", tone: "warning" };
        setResults((old) =>
          Object.fromEntries(
            Object.entries(old).map(([key, value]) => [
              key,
              value.text === "Queued"
                ? { text: "Cancelled before starting", tone: "warning" as const }
                : value,
            ]),
          ),
        );
      }
    } finally {
      setSummary(summarizeProviderUpdateBatch(Object.values(outcomes)));
      pending.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  };
  return (
    <>
      <DialogPanel>
        <p className="text-sm text-muted-foreground">Updates run in place with no app restart.</p>
        {eligible.length > 1 && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setSelected(new Set(eligible.map((row) => row.key)))}
          >
            Select all {eligible.length} machines
          </Button>
        )}
        <div className="space-y-2">
          {visible.map((row) => {
            const result = results[row.key] ?? liveProviderUpdateRowResult(row.provider);
            const command = row.provider.versionAdvisory?.updateCommand;
            return (
              <div
                key={row.key}
                data-provider-update-row=""
                data-tone={result?.tone ?? "idle"}
                className={cn(
                  "rounded-lg border bg-background/40 p-3 has-data-disabled:opacity-80",
                  result?.tone === "error" && "border-destructive/50",
                  result?.tone === "warning" && "border-warning/50",
                  result?.tone === "success" && "border-success/40",
                )}
              >
                {/* Only the summary toggles the checkbox; output and commands below can be selected. */}
                <label className="flex items-start gap-3">
                  <span className="flex h-5 shrink-0 items-center">
                    <Checkbox
                      aria-label={`${row.machineLabel}: ${PROVIDER_DISPLAY_NAMES[row.driver] ?? row.driver} (${row.instanceId})`}
                      checked={selected.has(row.key) && !row.reason}
                      disabled={busy || !!row.reason}
                      onCheckedChange={(checked) =>
                        setSelected((old) => {
                          const next = new Set(old);
                          if (checked) next.add(row.key);
                          else next.delete(row.key);
                          return next;
                        })
                      }
                    />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5 text-sm leading-5">
                    <div className="flex items-center gap-1.5 font-medium" data-row-title="">
                      <ProviderInstanceIcon
                        driverKind={row.provider.driver}
                        displayName={row.provider.displayName ?? row.instanceId}
                        acpRegistryIconUrl={
                          row.provider.driver === "acpRegistry" ? row.provider.iconUrl : undefined
                        }
                        openModelPreset={row.provider.openModelPreset}
                        className="size-4"
                        iconClassName="size-3.5"
                      />
                      <span className="min-w-0">
                        {row.machineLabel} ·{" "}
                        {row.driver === "acpRegistry"
                          ? (row.provider.displayName ?? row.instanceId)
                          : (PROVIDER_DISPLAY_NAMES[row.driver] ?? row.driver)}
                      </span>
                    </div>
                    <div className="text-muted-foreground" data-row-version="">
                      {describeProviderVersionChange(
                        row.provider.version,
                        row.provider.versionAdvisory?.latestVersion,
                      )}
                    </div>
                    <div className="pt-1">
                      <span
                        role="status"
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs",
                          result?.tone
                            ? TONE_PILL[result.tone]
                            : "border-border text-muted-foreground",
                        )}
                      >
                        {result?.tone === "progress" && <Spinner className="size-3" />}
                        {result?.text ?? row.reason ?? "Ready to update"}
                      </span>
                    </div>
                  </div>
                </label>
                <div className="space-y-0.5 ps-8 text-sm leading-5">
                  {result?.output && result.tone !== "progress" && result.tone !== "success" && (
                    <details className="pt-1 text-xs">
                      <summary className="cursor-pointer text-muted-foreground">
                        Installer output
                      </summary>
                      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded border bg-muted/40 p-2 font-mono text-2xs">
                        {result.output}
                      </pre>
                    </details>
                  )}
                  {command && (
                    <details className="pt-1 text-xs">
                      <summary className="cursor-pointer text-muted-foreground">
                        Manual command
                      </summary>
                      <code className="mt-1 block break-words font-mono text-2xs text-muted-foreground">
                        {command}
                      </code>
                    </details>
                  )}
                  {result?.inUse && !busy && (
                    <Button
                      className="mt-2"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void start([row], true);
                      }}
                    >
                      Update anyway
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
          {quietLabel && (
            <details className="text-xs text-muted-foreground" data-provider-update-quiet="">
              <summary className="cursor-pointer">{quietLabel}</summary>
              <ul className="mt-1 space-y-0.5 pl-4">
                {quiet.map((row) => (
                  <li key={row.key}>
                    {row.machineLabel}:{" "}
                    {isNotApplicableRow(row)
                      ? "not installed or turned off"
                      : describeProviderVersionChange(
                          row.provider.version,
                          row.provider.versionAdvisory?.latestVersion,
                        )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {rows.length === 0 && (
            <p className="text-sm">
              No matching provider snapshots. Connect the machine and refresh Providers.
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        {summary && !busy && (
          <p
            role="status"
            className={cn(
              "mr-auto self-center text-sm",
              summary.allUpdated ? "text-success-foreground" : "text-warning-foreground",
            )}
            data-provider-update-summary=""
          >
            {summary.text}
          </p>
        )}
        {busy && (
          <Button
            variant="outline"
            onClick={() => {
              cancelled.current = true;
            }}
          >
            Cancel queued
          </Button>
        )}
        {summary?.allUpdated && !busy && onDone ? (
          <Button onClick={onDone}>Done</Button>
        ) : (
          <Button disabled={busy || chosen.length === 0} onClick={() => void start(chosen)}>
            {busy ? (
              <>
                <Spinner className="size-3.5" />
                Updating…
              </>
            ) : (
              `Update ${chosen.length} selected`
            )}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** Shared entry point for fleet and selected-provider plans; destination RPC checks permissions again. */
export function ProviderUpdatesAction({
  target,
  open: controlledOpen,
  onOpenChange,
}: {
  target?: ProviderUpdateSelection;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const { environments } = useNamedEnvironments();
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider, { reportFailure: false });
  const [localOpen, setLocalOpen] = useState(false);
  const [plan, setPlan] = useState<ProviderUpdatePlanRow[]>([]);
  const [busy, setBusy] = useState(false);
  const open = controlledOpen ?? localOpen;
  const rows = useMemo(
    () =>
      environments.flatMap((environment) =>
        (environment.serverConfig?.providers ?? [])
          .filter((provider) =>
            target
              ? provider.driver === target.driver
              : provider.versionAdvisory?.status === "behind_latest",
          )
          .map((provider) => ({
            environmentId: environment.environmentId,
            machineLabel: environment.label,
            instanceId: provider.instanceId,
            driver: provider.driver,
            provider,
            key: `${environment.environmentId}:${provider.instanceId}`,
            reason: providerUpdateSkipReason(
              provider,
              environment.connection.phase === "connected",
              readEnvironmentScope(environment.environmentId, AuthProvidersManageScope),
            ),
          })),
      ),
    [environments, target],
  );
  const changeOpen = (value: boolean) => {
    if (!value && busy) return;
    if (value) setPlan(rows);
    setLocalOpen(value);
    onOpenChange?.(value);
  };
  // Rows stay live, so a version or eligibility change shows while the dialog is open.
  // The fleet plan keeps the machines it opened with, each read from its live snapshot.
  const displayedRows = target
    ? rows
    : plan.map((planned) => rows.find((row) => row.key === planned.key) ?? planned);
  if (!target && rows.length === 0 && !open) return null;
  return (
    <>
      {!target && (
        <Button size="xs" variant="outline" onClick={() => changeOpen(true)}>
          Update CLIs…
        </Button>
      )}
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogPopup className="max-w-2xl" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>
              {target
                ? `Update ${PROVIDER_DISPLAY_NAMES[target.driver] ?? target.driver}`
                : "Update CLIs across machines"}
            </DialogTitle>
            <DialogDescription>
              Review machines and installer actions before updating.
            </DialogDescription>
            {environments
              .filter((environment) => !environment.serverConfig?.providers?.length)
              .map((environment) => (
                <p className="text-muted-foreground text-xs" key={environment.environmentId}>
                  {environment.label}:{" "}
                  {environment.connection.phase === "connected"
                    ? "No provider snapshot. Refresh Providers on this machine."
                    : "Offline. Connect this machine to inspect its CLIs."}
                </p>
              ))}
          </DialogHeader>
          {open && (
            <ProviderUpdatePlan
              rows={displayedRows}
              initialSelection={target ? [`${target.environmentId}:${target.instanceId}`] : []}
              onBusyChange={setBusy}
              onDone={() => changeOpen(false)}
              run={async (row, force) => {
                if (!readEnvironmentScope(row.environmentId, AuthProvidersManageScope))
                  throw new Error(
                    "Provider-management permission is unavailable. No update was started.",
                  );
                const result = await updateProvider({
                  environmentId: row.environmentId,
                  input: providerUpdateCommandInput(row, { force }),
                });
                return describeProviderUpdateResult(result, row.instanceId);
              }}
            />
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}
