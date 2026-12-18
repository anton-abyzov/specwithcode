import { keepsProviderKey } from "../usageProviderFilter";
import type { UsageLimitHistorySeries } from "@specweave-studio/contracts";
import {
  formatDateTimeShort,
  formatDayShort,
  formatPercent,
} from "@specweave-studio/shared/usageFormat";
import {
  type ShareMachineInput,
  type ShareMeasure,
  type SubscriptionMachine,
  measureOf,
  shareBreakdown,
} from "@specweave-studio/shared/usageMachineShare";
import type { OutsideResult } from "@specweave-studio/shared/usageOutsideEstimate";
import { usageAccountKeyDriver } from "@specweave-studio/shared/usageAccountKey";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "../../ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../ui/table";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import {
  OUTSIDE_LABEL,
  type ShareIdentityOf,
  ShareBar,
  ShareRank,
  ShareSwatch,
  ShareTrend,
  formatMeasure,
} from "./UsageMachinesCharts";
import {
  SHARE_MEASURE_OPTIONS,
  type SharePeriod,
  type SubscriptionView,
  VIEWER_TIME_ZONE,
  buildSubscriptionViews,
} from "./machineShareView";
import { MachineAccounts } from "./MachineAccounts";
import {
  noUseWords,
  unpricedNote,
  unpricedOnly,
  unpricedUseWords,
  useFromLastReport,
  useUnknown,
} from "./machineUseWords";
import { UsageMachinesSkeleton } from "./UsageMachinesSkeleton";
import type { AccountGrid } from "./machineAccountGridModel";
import type { MachineReadState } from "./machineReadState";
import "./usage-machines.css";

const MEASURE_NOUN: Record<ShareMeasure, string> = {
  cost: "API-equivalent cost",
  tokens: "tokens",
  requests: "requests",
};

const WINDOW_NOUN: Record<string, string> = { weekly: "weekly", monthly: "monthly" };

function instant(atMs: number): string {
  return formatDateTimeShort(new Date(atMs).toISOString());
}

/** The sentence under a bar that says what was used on no reporting machine. */
function EstimateLine({
  view,
  measure,
}: {
  readonly view: SubscriptionView;
  readonly measure: ShareMeasure;
}) {
  const estimate: OutsideResult = view.estimate;
  const checked =
    estimate.lastCheckedAt === null ? null : `Limit last read ${instant(estimate.lastCheckedAt)}`;
  if (estimate.kind === "unavailable") {
    return (
      <p className="text-xs text-muted-foreground" data-share-estimate="unavailable">
        <span className="font-medium text-foreground">No estimate of use elsewhere.</span>{" "}
        {estimate.detail}
        {checked ? ` ${checked}.` : null}
      </p>
    );
  }
  const noun = WINDOW_NOUN[estimate.windowKind] ?? "";
  const outside = view.segments.find((segment) => segment.kind === "outside");
  const tail = `Estimate, ${estimate.confidence} confidence. ${checked}.`;
  return (
    <div
      className="flex flex-col gap-0.5 text-xs text-muted-foreground"
      data-share-estimate={estimate.detected ? "detected" : "none"}
    >
      {estimate.detected ? (
        <p>
          <span className="font-medium text-foreground">
            About{" "}
            {formatPercent(estimate.outsidePoints / Math.max(estimate.consumedPoints, 1e-9), 0)} was
            used outside your machines
          </span>
          : {estimate.outsidePoints} of the {estimate.consumedPoints} points the {noun} limit moved
          {outside?.value != null ? `, about ${formatMeasure(outside.value, measure)}` : ""}
          {estimate.highPoints - estimate.lowPoints >= 1
            ? ` (between ${estimate.lowPoints} and ${estimate.highPoints} points)`
            : ""}
          . {tail}
        </p>
      ) : (
        <p>
          <span className="font-medium text-foreground">
            No use outside your machines detected.
          </span>{" "}
          They explain the {estimate.consumedPoints} points the {noun} limit moved. {tail}
        </p>
      )}
      {estimate.reasons.length > 0 ? <p>{estimate.reasons.join(" ")}</p> : null}
    </div>
  );
}

function machineDetail(
  machine: SubscriptionMachine,
  measure: ShareMeasure,
  state: MachineReadState | undefined,
): string {
  const parts: string[] = [];
  const app = measureOf(machine.app, measure);
  const native = measureOf(machine.native, measure);
  const unsplit = measureOf(machine.unsplit, measure);
  if (app > 0) parts.push(`in Persi ${formatMeasure(app, measure)}`);
  if (native > 0) parts.push(`outside the app ${formatMeasure(native, measure)}`);
  if (unsplit > 0) parts.push(`not split ${formatMeasure(unsplit, measure)}`);
  if (parts.length === 0) {
    // Nothing recorded means no use only when a report stands for the machine.
    if (state && useUnknown(state)) return `Use not known: ${state.words.toLowerCase()}`;
    if (unpricedOnly(measure, machine.total)) return unpricedUseWords(machine.total);
    return noUseWords(state, machine.holds);
  }
  return parts.join(" · ");
}

function SubscriptionCard({
  view,
  measure,
  unpriced,
  identityOf,
  states,
  open,
  onToggle,
}: {
  readonly view: SubscriptionView;
  readonly states: ReadonlyMap<string, MachineReadState>;
  readonly measure: ShareMeasure;
  /** Cost was asked for and this subscription's use has no price, so it shows tokens. */
  readonly unpriced: boolean;
  readonly identityOf: ShareIdentityOf;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const [machineId, setMachineId] = useState<string | null>(null);
  const selected =
    machineId !== null && view.subscription.machines.some((entry) => entry.machineId === machineId)
      ? machineId
      : null;
  const breakdown = useMemo(
    () => (open ? shareBreakdown(view.share, view.accountKey, selected, measure) : null),
    [open, view.share, view.accountKey, selected, measure],
  );
  const outside = view.segments.find((segment) => segment.kind === "outside");
  const shareOf = (machine: SubscriptionMachine) =>
    view.segments
      .filter((segment) => segment.machineId === machine.machineId)
      .reduce((sum, segment) => sum + segment.share, 0);
  const reading = view.reading;
  const noun = view.window ? (WINDOW_NOUN[view.window.windowKind] ?? "") : "";
  const DisclosureIcon = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-border p-4"
      data-share-subscription={view.accountKey}
    >
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
          {view.provider}
          <span className="font-normal text-muted-foreground">
            {" · "}
            {view.account ?? (view.subscription.unknown ? "account not known" : "one account")}
          </span>
        </h3>
        <span className="ms-auto text-sm text-foreground tabular-nums">
          {formatMeasure(measureOf(view.subscription.total, measure), measure)}{" "}
          <span className="text-xs text-muted-foreground">
            {MEASURE_NOUN[measure]} on your machines
          </span>
        </span>
        <p className="w-full text-xs text-muted-foreground">
          {view.sinceReset
            ? `Since the limit reset on ${instant(view.period.startMs)}`
            : `${formatDayShort(view.period.sinceDay)} to ${formatDayShort(view.period.untilDay)}`}
          {reading
            ? ` · ${noun} limit ${Math.round(reading.usedPercent)}% used${
                reading.resetsAt !== null && reading.resetsAt > view.period.endMs
                  ? `, resets ${instant(reading.resetsAt)}`
                  : ""
              }`
            : ""}
          {unpriced ? " · no price is known for this provider, so it is shown in tokens" : ""}
          {measure === "cost" && unpricedNote(view.subscription.total.unpricedRequests)
            ? ` · ${unpricedNote(view.subscription.total.unpricedRequests)}`
            : ""}
          {view.resetDayWhole
            ? ` · ${formatDayShort(view.period.sinceDay)} is counted as a whole day for a machine with no hourly record of it`
            : ""}
        </p>
      </header>

      <ShareBar
        view={view}
        measure={measure}
        identityOf={identityOf}
        selectedMachineId={open ? selected : null}
        onSelectMachine={(next) => {
          setMachineId(next);
          if (!open) onToggle();
        }}
      />

      <ul className="usage-share-machines text-xs" aria-label="Machines">
        {view.subscription.machines.map((machine) => {
          const identity = identityOf(machine.machineId);
          const silent = view.subscription.silentHolders.includes(identity.name);
          // A machine with no report has no amount or share to show, only why.
          const unknown = useUnknown(states.get(machine.machineId));
          return (
            <li key={machine.machineId} className="usage-share-machine">
              <span className="translate-y-px">
                <ShareSwatch kind="app" machineId={machine.machineId} identityOf={identityOf} />
              </span>
              <span className="usage-share-machine-name font-medium text-foreground [overflow-wrap:anywhere]">
                {identity.name}
              </span>
              <span className="usage-share-machine-value tabular-nums">
                <span className={unknown ? "text-muted-foreground" : "text-foreground"}>
                  {unknown
                    ? "Not known"
                    : unpricedOnly(measure, machine.total)
                      ? "No price"
                      : formatMeasure(measureOf(machine.total, measure), measure)}
                </span>
                <span className="min-w-9 text-right text-muted-foreground">
                  {unknown || unpricedOnly(measure, machine.total)
                    ? ""
                    : formatPercent(shareOf(machine), 0)}
                </span>
              </span>
              <span className="usage-share-machine-detail text-muted-foreground">
                {machineDetail(machine, measure, states.get(machine.machineId))}
                {silent ? " · did not report the whole period" : ""}
              </span>
            </li>
          );
        })}
        {outside ? (
          <li className="usage-share-machine">
            <span className="translate-y-px">
              <ShareSwatch kind="outside" machineId={null} identityOf={identityOf} />
            </span>
            <span className="usage-share-machine-name font-medium text-foreground">
              {OUTSIDE_LABEL}
            </span>
            <span className="usage-share-machine-value tabular-nums">
              <span className="text-foreground">
                {outside.value === null ? "" : `≈ ${formatMeasure(outside.value, measure)}`}
              </span>
              <span className="min-w-9 text-right text-muted-foreground">
                {formatPercent(outside.share, 0)}
              </span>
            </span>
          </li>
        ) : null}
      </ul>

      <EstimateLine view={view} measure={measure} />
      {view.subscription.unknown ? (
        <p className="text-xs text-muted-foreground">
          Sessions no record on their machine names an account for: they ran before Persi kept
          sign-ins there, in a Claude Code too old to write who ran the session, or in a folder
          several accounts shared.
        </p>
      ) : view.subscription.identity === "current" ? (
        <p className="text-xs text-muted-foreground">
          Some sessions were matched by the account signed in now, not the one recorded at the time.
        </p>
      ) : null}

      <button
        type="button"
        className="flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        onClick={onToggle}
      >
        <DisclosureIcon className="size-3.5" aria-hidden />
        Days and breakdown
      </button>

      {open && breakdown ? (
        <div className="flex flex-col gap-5 pt-1">
          <ShareTrend view={view} measure={measure} identityOf={identityOf} />
          <div className="flex flex-col gap-3">
            <ToggleGroup
              aria-label="Machine shown in the breakdown"
              variant="segmented"
              className="max-w-full flex-wrap"
              value={[selected ?? ""]}
              onValueChange={(next) => setMachineId(next[0] ? next[0] : null)}
            >
              <Toggle value="">All machines</Toggle>
              {view.subscription.machines
                .filter((machine) => machine.total.requests > 0 || machine.total.tokens > 0)
                .map((machine) => (
                  <Toggle key={machine.machineId} value={machine.machineId}>
                    {identityOf(machine.machineId).name}
                  </Toggle>
                ))}
            </ToggleGroup>
            <div className="usage-share-breakdown" data-share-breakdown={selected ?? "all"}>
              <ShareRank
                title="By model"
                entries={breakdown.models}
                measure={measure}
                color={selected === null ? null : identityOf(selected).color}
              />
              <ShareRank
                title="By project"
                entries={breakdown.projects}
                measure={measure}
                color={selected === null ? null : identityOf(selected).color}
              />
              <ShareRank
                title="By day"
                entries={breakdown.days}
                measure={measure}
                color={selected === null ? null : identityOf(selected).color}
                formatLabel={formatDayShort}
                keepOrder
              />
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

const TABLE_UNIT: Record<ShareMeasure, string> = {
  cost: "API-equivalent cost",
  tokens: "tokens",
  requests: "requests",
};

/** Every subscription's machines as rows under its own heading, each in its own unit. */
function ShareTable({
  views,
  identityOf,
  states,
  measure: pageMeasure,
}: {
  readonly views: readonly SubscriptionView[];
  readonly identityOf: ShareIdentityOf;
  readonly states: ReadonlyMap<string, MachineReadState>;
  readonly measure: ShareMeasure;
}) {
  const unsplit = views.some((view) =>
    view.subscription.machines.some((machine) => measureOf(machine.unsplit, view.measure) > 0),
  );
  const columns = unsplit ? 6 : 5;
  return (
    <Table data-share-table aria-label="Each subscription by machine">
      <TableHeader>
        <TableRow>
          <TableHead>Machine</TableHead>
          <TableHead className="text-right">In Persi</TableHead>
          <TableHead className="text-right">Outside the app</TableHead>
          {unsplit ? <TableHead className="text-right">Not split</TableHead> : null}
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="text-right">Share</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {views.flatMap((view) => {
          const name = `${view.provider}${view.account ? ` · ${view.account}` : ""}`;
          const outside = view.segments.find((segment) => segment.kind === "outside");
          // Each subscription is in its own measure: tokens where its use has no price.
          const measure = view.measure;
          const cell = (value: number) => (value > 0 ? formatMeasure(value, measure) : "");
          const heading = (
            <TableRow key={`${view.accountKey}:heading`} data-share-table-group>
              <TableCell colSpan={columns} className="whitespace-normal">
                <span className="font-medium text-foreground [overflow-wrap:anywhere]">{name}</span>
                <span className="text-muted-foreground">
                  {" · "}
                  {TABLE_UNIT[measure]}
                  {measure !== pageMeasure ? " (no price is known)" : ""}
                </span>
              </TableCell>
            </TableRow>
          );
          const rows = view.subscription.machines.map((machine) => {
            const state = states.get(machine.machineId);
            const unknown = useUnknown(state);
            return (
              <TableRow
                key={`${view.accountKey}:${machine.machineId}`}
                data-use-known={unknown ? "no" : "yes"}
              >
                <TableCell className="whitespace-normal">
                  <span className="flex min-w-36 items-center gap-1.5">
                    <ShareSwatch kind="app" machineId={machine.machineId} identityOf={identityOf} />
                    {identityOf(machine.machineId).name}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {cell(measureOf(machine.app, measure))}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {cell(measureOf(machine.native, measure))}
                </TableCell>
                {unsplit ? (
                  <TableCell className="text-right tabular-nums">
                    {cell(measureOf(machine.unsplit, measure))}
                  </TableCell>
                ) : null}
                <TableCell className="text-right tabular-nums">
                  {unknown
                    ? `Not known: ${state?.words.toLowerCase() ?? ""}`
                    : unpricedOnly(measure, machine.total)
                      ? "No price"
                      : formatMeasure(measureOf(machine.total, measure), measure)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {unknown || unpricedOnly(measure, machine.total)
                    ? ""
                    : formatPercent(
                        view.segments
                          .filter((segment) => segment.machineId === machine.machineId)
                          .reduce((sum, segment) => sum + segment.share, 0),
                        0,
                      )}
                </TableCell>
              </TableRow>
            );
          });
          const estimate = outside ? (
            <TableRow key={`${view.accountKey}:outside`}>
              <TableCell className="whitespace-normal">
                <span className="flex items-center gap-1.5">
                  <ShareSwatch kind="outside" machineId={null} identityOf={identityOf} />
                  {OUTSIDE_LABEL}
                </span>
              </TableCell>
              <TableCell />
              <TableCell />
              {unsplit ? <TableCell /> : null}
              <TableCell className="text-right tabular-nums">
                {outside.value === null ? "" : `≈ ${formatMeasure(outside.value, measure)}`}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatPercent(outside.share, 0)}
              </TableCell>
            </TableRow>
          ) : null;
          return [heading, ...rows, ...(estimate ? [estimate] : [])];
        })}
      </TableBody>
    </Table>
  );
}

export interface UsageMachinesProps {
  readonly inputs: readonly ShareMachineInput[];
  /** Where each machine's usage stands, by machine id (`machineReadState`). */
  readonly machineStates: ReadonlyMap<string, MachineReadState>;
  /** Who each machine is signed in to, per provider, with its use. */
  readonly grid: AccountGrid;
  readonly histories: ReadonlyArray<ReadonlyArray<UsageLimitHistorySeries>>;
  readonly scopedWindowIds: ReadonlySet<string>;
  readonly identityOf: ShareIdentityOf;
  readonly now: number;
  readonly period: SharePeriod;
  /** The page range's label, such as "30 days" or "Nov 1 – Nov 15". */
  readonly pageRangeLabel: string;
  readonly onFollowResetChange: (followReset: boolean) => void;
  /** Provider keys to keep (`usageProviderFilter`); empty keeps every subscription. */
  readonly drivers: ReadonlySet<string>;
  /** The provider key of an account, so each registry agent filters as itself (1571). */
  readonly providerKeyOf?: (accountKey: string, providerName: string) => string;
  /** Reads every machine again, after they all failed. */
  readonly onRetry: () => void;
}

/** One status per machine, in words, with a quiet pulse while it reads. */
function MachineStatusList({
  inputs,
  states,
  identityOf,
}: {
  readonly inputs: readonly ShareMachineInput[];
  readonly states: ReadonlyMap<string, MachineReadState>;
  readonly identityOf: ShareIdentityOf;
}) {
  return (
    <ul className="usage-machines-status" aria-label="Machines" data-share-machines>
      {inputs.map((input) => {
        const state = states.get(input.machineId);
        return (
          <li key={input.machineId} data-machine-state={state?.kind}>
            <span className="translate-y-px">
              <ShareSwatch kind="app" machineId={input.machineId} identityOf={identityOf} />
            </span>
            {/* One line of text that wraps between words, never a squeezed column. */}
            <span className="min-w-0">
              <span className="font-medium text-foreground [overflow-wrap:anywhere]">
                {identityOf(input.machineId).name}
              </span>{" "}
              {state?.pending ? <span className="usage-machines-pulse" aria-hidden /> : null}
              <span className="text-muted-foreground">{state?.words ?? ""}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The key to the bar, naming only the kinds of use the cards show. */
function ShareKey({
  views,
  identityOf,
}: {
  readonly views: readonly SubscriptionView[];
  readonly identityOf: ShareIdentityOf;
}) {
  const kinds = new Set(views.flatMap((view) => view.segments.map((segment) => segment.kind)));
  const items: Array<{ kind: "app" | "native" | "unsplit" | "outside"; text: string }> = [
    { kind: "app", text: "In Persi, in the machine's colour" },
    { kind: "native", text: "Outside the app on that machine" },
    { kind: "unsplit", text: "From an older version that does not split the two" },
    { kind: "outside", text: OUTSIDE_LABEL },
  ];
  const shown = items.filter((item) => kinds.has(item.kind));
  if (shown.length <= 1) return null;
  return (
    <ul
      className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
      aria-label="Key to the bars"
    >
      {shown.map((item) => (
        <li key={item.kind} className="flex items-center gap-1.5">
          <ShareSwatch kind={item.kind} machineId={null} identityOf={identityOf} />
          {item.text}
        </li>
      ))}
    </ul>
  );
}

/**
 * Usage > Machines: the machines and where each stands, who each is signed in
 * to with its use, then each subscription as a bar split by the machines that
 * used it, with the days and the breakdown behind it.
 */
export function UsageMachines({
  inputs,
  machineStates,
  grid,
  histories,
  scopedWindowIds,
  identityOf,
  now,
  period,
  pageRangeLabel,
  onFollowResetChange,
  drivers,
  providerKeyOf = (accountKey) => usageAccountKeyDriver(accountKey),
  onRetry,
}: UsageMachinesProps) {
  const [measure, setMeasure] = useState<ShareMeasure>("cost");
  const [layout, setLayout] = useState<"chart" | "table">("chart");
  const [opened, setOpened] = useState<ReadonlySet<string> | null>(null);
  const views = useMemo(
    () =>
      buildSubscriptionViews({
        inputs,
        histories,
        scopedWindowIds,
        period,
        measure,
        now,
        timeZone: VIEWER_TIME_ZONE,
      }),
    [inputs, histories, scopedWindowIds, period, measure, now],
  );
  const states = [...machineStates.values()];
  const pendingMachines = inputs.filter((input) => machineStates.get(input.machineId)?.pending);
  const anyReport = states.some((state) => state.hasReport);
  // A report kept from an out-of-reach machine alone is not enough to draw totals from while
  // the others read: they would look final. The first load waits for a machine read now.
  const anyRead = states.some((state) => state.hasReport && state.kind !== "outOfReach");
  const firstLoad = pendingMachines.length > 0 && !anyRead;
  const refreshing = pendingMachines.length > 0 && anyRead;
  const failedMachines = inputs.filter(
    (input) => machineStates.get(input.machineId)?.kind === "failed",
  );
  const allFailed =
    inputs.length > 0 && pendingMachines.length === 0 && !anyReport && failedMachines.length > 0;
  // Some reads failed, and kept reports or other machines fill in: say so, and offer a retry.
  const someFailed = pendingMachines.length === 0 && !allFailed && failedMachines.length > 0;
  // An account held by a machine still reading, or with no report at all, may have use
  // nobody can see yet: it is not listed as idle.
  const waitingKeys = new Set(
    inputs
      .filter((input) => {
        const state = machineStates.get(input.machineId);
        // No report, a read still under way, or only an old report: "no use" cannot be said.
        return !state?.hasReport || state.pending || useFromLastReport(state);
      })
      .flatMap((input) => input.heldAccountKeys),
  );
  const kept = views.filter((view) =>
    keepsProviderKey(drivers, providerKeyOf(view.accountKey, view.provider)),
  );
  const used = kept.filter((view) => view.segments.length > 0);
  // Idle only when every holder reported for the whole period and nothing at all was used:
  // a holder seen only in an old or summary report, or requests with no price, rule it out.
  const idle = kept.filter(
    (view) =>
      view.segments.length === 0 &&
      !waitingKeys.has(view.accountKey) &&
      view.subscription.silentHolders.length === 0 &&
      view.subscription.total.tokens <= 0 &&
      view.subscription.total.requests <= 0,
  );
  const rangeLabel = period.kind === "reset" ? "the reset window" : pageRangeLabel;
  // The most used subscription starts open; after that the reader decides.
  const open = opened ?? new Set(used[0] ? [used[0].accountKey] : []);
  const answered = inputs.length - pendingMachines.length;

  return (
    <div className="flex min-w-0 flex-col gap-5" data-usage-machines aria-busy={firstLoad}>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ToggleGroup
            aria-label="Period"
            variant="segmented"
            className="max-w-full flex-wrap"
            value={[period.kind === "reset" ? "reset" : "page"]}
            onValueChange={(next) => {
              if (next[0] === "reset" || next[0] === "page")
                onFollowResetChange(next[0] === "reset");
            }}
          >
            <Toggle value="page">{pageRangeLabel}</Toggle>
            <Toggle value="reset">Reset window</Toggle>
          </ToggleGroup>
          <div className="ms-auto flex max-w-full flex-wrap items-center gap-2">
            <ToggleGroup
              aria-label="Measure"
              variant="segmented"
              className="max-w-full flex-wrap"
              value={[measure]}
              onValueChange={(next) => {
                const option = SHARE_MEASURE_OPTIONS.find((entry) => entry.value === next[0]);
                if (option) setMeasure(option.value);
              }}
            >
              {SHARE_MEASURE_OPTIONS.map((option) => (
                <Toggle key={option.value} value={option.value}>
                  {option.value === "cost" ? "API-equivalent cost" : option.label}
                </Toggle>
              ))}
            </ToggleGroup>
            <ToggleGroup
              aria-label="View"
              variant="segmented"
              value={[layout]}
              onValueChange={(next) => {
                if (next[0] === "chart" || next[0] === "table") setLayout(next[0]);
              }}
            >
              <Toggle value="chart">Charts</Toggle>
              <Toggle value="table">Table</Toggle>
            </ToggleGroup>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {period.kind === "reset"
            ? "Each subscription from its current limit window's start. "
            : ""}
          {measure === "cost"
            ? "API-equivalent cost is what the tokens would cost at API list prices. It is not what you were charged."
            : measure === "tokens"
              ? "Tokens are input and output tokens, with cache reads."
              : "Requests are model responses for transcript providers, and turns for the others."}
        </p>
      </div>

      <MachineStatusList inputs={inputs} states={machineStates} identityOf={identityOf} />
      <p className="sr-only" role="status" aria-live="polite">
        {firstLoad
          ? "Reading each machine's usage."
          : refreshing
            ? `Updating: ${answered} of ${inputs.length} machines answered.`
            : ""}
      </p>
      {refreshing ? (
        <p className="-mt-3 text-xs text-muted-foreground" data-machines-updating>
          Updating. Showing what is known; still reading{" "}
          {pendingMachines.length <= 3
            ? pendingMachines.map((input) => identityOf(input.machineId).name).join(", ")
            : `${pendingMachines.length} machines`}
          .
        </p>
      ) : null}

      {someFailed ? (
        <div
          className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
          data-machines-some-failed
        >
          <span role="status">
            Could not read{" "}
            {failedMachines.length <= 3
              ? failedMachines.map((input) => identityOf(input.machineId).name).join(", ")
              : `${failedMachines.length} machines`}
            . Their use is from their last report, or not known.
          </span>
          <Button size="xs" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : null}

      {firstLoad ? (
        <UsageMachinesSkeleton machines={inputs.length} />
      ) : allFailed ? (
        <div
          className="flex flex-col items-start gap-2 rounded-lg border border-border p-4 text-sm"
          role="alert"
          data-machines-failed
        >
          <p className="font-medium text-foreground">Could not read usage from any machine.</p>
          <p className="text-xs text-muted-foreground">
            No machine answered, so nothing here means no use. Machines that are out of reach are
            listed above.
          </p>
          <Button size="sm" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <MachineAccounts
            grid={grid}
            measure={measure}
            identityOf={identityOf}
            states={machineStates}
            rangeLabel={rangeLabel}
          />
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-medium text-foreground">Each subscription by machine</h3>
            {layout === "chart" ? <ShareKey views={used} identityOf={identityOf} /> : null}
            {used.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {inputs.length === 0
                  ? "No machine to ask."
                  : pendingMachines.length > 0
                    ? "No use reported yet. Some machines are still reading."
                    : !states.some((state) => state.hasReport)
                      ? "No machine sent a report for this period. Each one's state is listed above."
                      : states.some((state) => !state.hasReport || useFromLastReport(state))
                        ? "No use in the reports shown. Some machines have no report or only an old one, listed above."
                        : "No subscription use recorded on these machines in this period."}
              </p>
            ) : layout === "table" ? (
              <ShareTable
                views={used}
                identityOf={identityOf}
                states={machineStates}
                measure={measure}
              />
            ) : (
              used.map((view) => (
                <SubscriptionCard
                  key={view.accountKey}
                  view={view}
                  measure={view.measure}
                  unpriced={view.measure !== measure}
                  identityOf={identityOf}
                  states={machineStates}
                  open={open.has(view.accountKey)}
                  onToggle={() => {
                    const next = new Set(open);
                    if (!next.delete(view.accountKey)) next.add(view.accountKey);
                    setOpened(next);
                  }}
                />
              ))
            )}
            {idle.length > 0 ? (
              <p className="text-xs text-muted-foreground" data-share-idle>
                Signed in, no use in this period:{" "}
                {idle
                  .map((view) => `${view.provider}${view.account ? ` (${view.account})` : ""}`)
                  .join(", ")}
                .
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
