import { AuthProvidersManageScope, PROVIDER_DISPLAY_NAMES } from "@specweave-studio/contracts";
import { useMemo, useRef, useState } from "react";
import { useNamedEnvironments } from "./settings/useNamedEnvironments";
import { readEnvironmentScope } from "~/state/session";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  describeProviderUpdateResult,
  describeProviderVersionChange,
  isNotApplicableRow,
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

export function ProviderUpdatePlan({
  rows,
  initialSelection,
  run,
  onBusyChange,
}: {
  rows: readonly ProviderUpdatePlanRow[];
  initialSelection: readonly string[];
  run: (row: ProviderUpdatePlanRow, force: boolean) => Promise<ProviderUpdateRowResult>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [selected, setSelected] = useState(() => new Set(initialSelection));
  const [results, setResults] = useState<Record<string, ProviderUpdateRowResult>>({});
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const pending = useRef(false);
  const cancelled = useRef(false);
  const eligible = rows.filter((row) => !row.reason);
  const listed = rows.filter((row) => !isNotApplicableRow(row));
  const notApplicable = rows.filter(isNotApplicableRow);
  const chosen = eligible.filter((row) => selected.has(row.key));
  // `force` is only sent from a row's "Update anyway" after an in-use refusal.
  const start = async (snapshot: readonly ProviderUpdatePlanRow[] = chosen, force = false) => {
    if (pending.current) return;
    if (snapshot.length === 0) {
      setSummary("Nothing selected. Tick a machine that can be updated.");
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
      if (cancelled.current)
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
        <p className="text-sm text-muted-foreground">
          Uses each configured CLI’s owning installer. Staged Codex installs preserve running
          sessions. Other installers wait until their CLI is idle; Update anyway installs now and
          running sessions keep their version until they restart. No app or service restart.
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setSelected(new Set(eligible.map((row) => row.key)))}
        >
          Select eligible connected machines
        </Button>
        <div className="space-y-2">
          {listed.map((row) => (
            <label
              key={row.key}
              data-provider-update-row=""
              className="flex items-start gap-3 rounded-lg border bg-background/40 p-3 has-data-disabled:opacity-80"
            >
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
                <div className="text-muted-foreground">
                  {describeProviderVersionChange(
                    row.provider.version,
                    row.provider.versionAdvisory?.latestVersion,
                  )}{" "}
                  · {row.instanceId}
                </div>
                <div className="break-words font-mono text-xs leading-4 text-muted-foreground">
                  {row.provider.versionAdvisory?.updateCommand ?? "External installer"}
                </div>
                <div
                  role="status"
                  data-tone={results[row.key]?.tone ?? "idle"}
                  className={cn(
                    "flex items-center gap-1.5 pt-1 text-xs",
                    results[row.key]?.tone === "success" && "text-success-foreground",
                    results[row.key]?.tone === "warning" && "text-warning-foreground",
                    results[row.key]?.tone === "error" && "text-destructive-foreground",
                  )}
                >
                  {results[row.key]?.tone === "progress" && <Spinner className="size-3" />}
                  {results[row.key]?.text ?? row.reason ?? "Ready"}
                </div>
                {results[row.key]?.inUse && !busy && (
                  <Button
                    className="mt-2"
                    size="xs"
                    variant="outline"
                    onClick={(event) => {
                      // Inside the row's label: do not toggle its checkbox.
                      event.preventDefault();
                      void start([row], true);
                    }}
                  >
                    Update anyway
                  </Button>
                )}
              </div>
            </label>
          ))}
          {notApplicable.length > 0 && (
            <p className="text-xs text-muted-foreground" data-provider-update-not-applicable="">
              Not installed or turned off on{" "}
              {notApplicable.map((row) => row.machineLabel).join(", ")}. Nothing to update there.
            </p>
          )}
          {rows.length === 0 && (
            <p className="text-sm">
              No matching provider snapshots. Connect the machine and refresh Providers.
            </p>
          )}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Two updates at a time. Keep this page open until the batch finishes. Cancel stops queued
          items; an installer already running finishes normally. Retry by selecting failed items
          again.
        </p>
      </DialogPanel>
      <DialogFooter>
        {summary && !busy && (
          <p role="status" className="mr-auto self-center text-sm" data-provider-update-summary="">
            {summary}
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
        <Button disabled={busy || chosen.length === 0} onClick={() => void start(chosen)}>
          {busy ? "Updating…" : `Update ${chosen.length} selected`}
        </Button>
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
  // Controlled selected-provider entry mounts only when the user opens its action.
  const [targetRows] = useState(rows);
  const displayedRows = target ? targetRows : plan;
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
