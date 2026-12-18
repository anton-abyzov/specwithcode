import { TrackCodexSpeed } from "./TrackCodexSpeed";
import { projectThreadModel } from "@specweave-studio/shared/projectSettings";
import {
  complexFallsBackToDaily,
  isComplexTrackEmpty,
  MAX_LANE_MODELS,
  MODEL_TRACK_LABELS,
  type ModelLanes,
  type ModelSelection,
  type ModelTrack,
  type ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import {
  describeReviewRule,
  REVIEWER_SKIP_NOTES,
  type ReviewRuleLine,
  usageNeverRead,
} from "@specweave-studio/shared/adversarialReview";
import { MODEL_FAMILY_LABELS, type ModelFamily } from "@specweave-studio/shared/fallbackOptions";
import { createModelSelection } from "@specweave-studio/shared/model";
import {
  effortLabel,
  isEffortSelection,
  findEffortDescriptor,
  resolveEffort,
  withEffortSelection,
} from "@specweave-studio/shared/effortLevel";
import { describeModel } from "@specweave-studio/shared/modelIdentity";
import {
  addTrackEntry,
  describeSources,
  describeTrack,
  moveSource,
  moveTrackEntry,
  savedBuiltInTrack,
  singleReviewFamily,
  type SourceMoveRefusal,
  type SourceRow,
  type SourceStatus,
  type TrackEntryRefusal,
  trackEntryRefusal,
  trackEntrySource,
  type TrackRow,
  type TrackSource,
} from "@specweave-studio/shared/modelTrackRules";
import {
  TRACK_LANES,
  trackEntryEffort,
  trackEntryOffersUltracode,
  trackEntryUltracode,
  withTrackUltracode,
} from "@specweave-studio/shared/modelTracks";
import { modelFamily } from "@specweave-studio/shared/modelVendor";
import type { UsageUnknownReason } from "@specweave-studio/shared/providerFallback";
import { ChevronDownIcon, Code2Icon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useMixedSwitch } from "./useMixedSwitch";
import { ComplexDailyFallbackSwitch } from "./ComplexDailyFallbackSwitch";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { complexEmptyNote, savedModelTracks } from "../../onboarding/firstRunModels.logic";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  resolveDefaultProviderModelSelection,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { useEnvironments } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { clock } from "./FallbackOrderList";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  announceOrderMove,
  SortableOrderList,
  SortableOrderRow,
  useOrderSave,
} from "./SortableOrderList";
import {
  PolicyTooltip,
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  useRelativeTimeTick,
} from "./settingsLayout";
import {
  ADVERSARIAL_REVIEW_TIME_NOTE,
  AUTO_REVIEW_COVERAGE_NOTE,
  SLOWER_WORK_NOTE_LABEL,
} from "./slowerWorkNotes";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { useProjectPartMode } from "./projectPartMode";

/** A source's mark: its bundled logo, its registry icon, or its initials. */
function SourceIcon({
  provider,
  name,
}: {
  readonly provider: ServerProvider;
  readonly name: string;
}) {
  return (
    <ProviderInstanceIcon
      driverKind={provider.driver}
      displayName={name}
      acpRegistryIconUrl={provider.driver === "acpRegistry" ? provider.iconUrl : undefined}
      openModelPreset={provider.openModelPreset}
      className="size-4"
      iconClassName="size-3.5"
    />
  );
}

type Tx = ReturnType<typeof useTx>;

const TRACK_HINTS: Record<ModelTrack, string> = {
  daily: "Routine work, and where a limited thread continues",
  complex: "Hard, open-ended work. Never drops to a free model.",
  review: "A different model family checks finished work",
};

export const TRACK_ENTRY_REFUSALS: Record<TrackEntryRefusal, string> = {
  duplicate: "That model is already in this list.",
  full: "This list is full. Remove a model first.",
  "free-in-hard-track": "Free models only close Daily. Hard work and reviews wait for a reset.",
  "free-not-last":
    "A free model stays last on Daily, so it is only used when nothing else has room.",
  "open-model-review":
    "Reviews never run on an open-model route. Add it to Daily or Complex, or pick it for one thread.",
  "per-token":
    "Only sources billed per use serve that model here, so a track never starts work on it. Pick it for one thread instead.",
  "unknown-billing":
    "Every source that serves that model here is billed per use or does not say how it bills, so a track never starts work on it. Pick it for one thread instead.",
};

/** What a source billed per use, or with unknown billing, does for a row. */
function holdNote(source: TrackSource, track: ModelTrack, tx: Tx): string | null {
  if (source.hold === null) return null;
  const billing = source.hold === "per-token" ? tx("Billed per use") : tx("Billing unknown");
  if (source.used) return billing;
  return track === "review"
    ? `${billing}, ${tx("never reviews")}`
    : `${billing}, ${tx("never automatic")}`;
}

const SOURCE_REFUSALS: Record<SourceMoveRefusal, string> = {
  "held-source": "Billed per use or with unknown billing, so it is never picked on its own.",
  "into-held": "Sources picked automatically stay above the ones that are not.",
};

/** A chip, and for a spent source that still runs its included models, the note that says so. */
interface StatusChip {
  readonly label: string;
  readonly variant: "success" | "warning" | "outline";
  readonly note?: string | undefined;
}

function statusChip(status: SourceStatus, tx: Tx, nowMs: number): StatusChip {
  switch (status.state) {
    case "ready":
      return { label: tx("Ready"), variant: "success" };
    case "limited":
      return {
        label:
          status.until === null
            ? tx("Limit reached")
            : `${tx("Limit until")} ${clock(status.until, nowMs)}`,
        variant: "warning",
        note: status.stillRuns ? tx("included models still run") : undefined,
      };
    case "sign-in":
      return { label: tx("Sign in"), variant: "warning" };
    case "not-installed":
      return { label: tx("Not installed"), variant: "outline" };
    case "not-ready":
      return { label: tx("Not ready"), variant: "outline" };
  }
}

/** The chip's words with its note, for labels and tooltips. */
const chipText = (chip: StatusChip) => (chip.note ? `${chip.label}, ${chip.note}` : chip.label);

/** The chip, its note on hover and read out after the label. */
function StatusBadge(props: { readonly chip: StatusChip }) {
  const { chip } = props;
  return (
    <Badge variant={chip.variant} size="sm" title={chip.note}>
      {chip.label}
      {chip.note ? <span className="sr-only">{`, ${chip.note}`}</span> : null}
    </Badge>
  );
}

/** What the top entry of each track is for; the entries under it are its fallbacks. */
const TRACK_FIRST: Record<ModelTrack, string> = {
  daily: "New threads start here",
  complex: "Hard work starts here",
  review: "Reviews first",
};

/**
 * The reasoning effort one track entry runs at, from the levels its source
 * offers: the saved level, else the start level (`TrackRow.effort`, Medium
 * unless the built-in order names one), matched to the nearest level, which
 * is also what a launch from the entry uses. When the entry's own source does
 * not list the model, the levels come from the first source that does, where
 * it runs. A model no source offers effort for shows none, and a model no
 * source here lists shows its start level read-only. Never an empty picker.
 */
export function TrackEffortSelect(props: {
  readonly selection: ModelSelection | null;
  /** The row's start level (`TrackRow.effort`), shown read-only while nothing lists the model. */
  readonly effort: string | null;
  /** Where the row runs, first tried first (`TrackRow.sources`). */
  readonly sources?: ReadonlyArray<{ readonly provider: ServerProvider; readonly slug: string }>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly label: string;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const tx = useTx();
  const { selection } = props;
  const listedOn = (provider: ServerProvider | undefined, slug: string) =>
    provider?.models.find((model) => model.slug === slug);
  const own =
    selection === null
      ? undefined
      : listedOn(
          props.providers.find((provider) => provider.instanceId === selection.instanceId),
          selection.model,
        );
  const candidates = [
    ...(selection === null ? [] : [{ instanceId: selection.instanceId, listed: own }]),
    ...(props.sources ?? []).map((source) => ({
      instanceId: source.provider.instanceId,
      listed: listedOn(source.provider, source.slug),
    })),
  ];
  const target = candidates.find(
    (candidate) =>
      findEffortDescriptor(candidate.listed?.capabilities?.optionDescriptors) !== undefined,
  );
  const descriptor = findEffortDescriptor(target?.listed?.capabilities?.optionDescriptors);
  const effort =
    selection === null || target?.listed === undefined
      ? null
      : trackEntryEffort(
          { ...selection, instanceId: target.instanceId, model: target.listed.slug },
          [...props.providers, ...(props.sources ?? []).map((source) => source.provider)].filter(
            (provider) => provider.instanceId === target.instanceId,
          ),
          props.effort ?? undefined,
        );
  if (selection === null || descriptor === undefined || effort === null) {
    const listedSomewhere = candidates.some((candidate) => candidate.listed !== undefined);
    if (listedSomewhere || props.effort === null) return null;
    return (
      <Badge
        variant="outline"
        size="sm"
        aria-label={`${props.label}: ${effortLabel(props.effort)}, ${tx("set once a source lists it")}`}
        title={tx("Set once a source on this machine lists it")}
      >
        {effortLabel(props.effort)}
      </Badge>
    );
  }
  const value = effort.value;
  return (
    <Select
      value={value}
      disabled={props.disabled}
      onValueChange={(next) => {
        if (typeof next !== "string" || next === value) return;
        // Saved under the option id the entry's own source reads, at its nearest
        // level; the levels shown may come from another source that lists the model.
        // A source that no longer lists the model still names its option id on its other models.
        const ownProvider = props.providers.find(
          (provider) => provider.instanceId === selection.instanceId,
        );
        const ownDescriptors =
          own?.capabilities?.optionDescriptors ??
          ownProvider?.models.find(
            (model) => findEffortDescriptor(model.capabilities?.optionDescriptors) !== undefined,
          )?.capabilities?.optionDescriptors;
        const ownLevel =
          own === undefined
            ? {
                ok: true as const,
                optionId: findEffortDescriptor(ownDescriptors)?.id ?? descriptor.id,
                value: next,
              }
            : resolveEffort(next, ownDescriptors);
        props.onChange({
          ...selection,
          options: withEffortSelection(
            (selection.options ?? []).filter((option) => !isEffortSelection(option)),
            ownLevel.ok ? ownLevel : { optionId: descriptor.id, value: next },
          ),
        });
      }}
    >
      <SelectTrigger size="xs" className="w-auto min-w-0" aria-label={props.label}>
        <SelectValue>
          {levelLabel(descriptor.options.find((choice) => choice.id === value) ?? { id: value })}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {descriptor.options.map((choice) => (
          <SelectItem key={choice.id} value={choice.id}>
            {levelLabel(choice)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/**
 * An effort level's name as every track row shows it. GitHub Copilot and other
 * ACP agents name a level by its id ("xhigh"); those read as the shared ladder
 * names ("Extra High"), so one level reads the same on every row (1807). A
 * level a source names in its own words keeps them.
 */
function levelLabel(choice: { readonly id: string; readonly label?: string }): string {
  const own = choice.label?.trim();
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  return own === undefined || own.length === 0 || plain(own) === plain(choice.id)
    ? effortLabel(choice.id)
    : own;
}

/**
 * Ultracode for the threads that start on one track entry, saved in the
 * entry's options beside its effort. Shown only where the entry's own source
 * lists the model with the switch (Claude Code models with Extra High), on
 * every track: a review picked from the Review order launches with its row's
 * options too, fitted to the model that runs (1807). Off removes the option,
 * so such a thread follows the Claude workflow mode.
 */
export function TrackUltracodeToggle(props: {
  /** Review rows say which reviews take the switch. */
  readonly track?: ModelTrack;
  readonly selection: ModelSelection | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** Where the row runs (`TrackRow.sources`): a saved row can run on a newer release of its family. */
  readonly sources?: ReadonlyArray<{ readonly provider: ServerProvider; readonly slug: string }>;
  /** The model's name, for the accessible label. */
  readonly name: string;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const tx = useTx();
  const { selection } = props;
  if (selection === null) return null;
  // The entry as saved, else the release its own source runs it on, as a launch fits it.
  const offered =
    trackEntryOffersUltracode(selection, props.providers) ||
    (props.sources ?? []).some(
      (source) =>
        source.provider.instanceId === selection.instanceId &&
        trackEntryOffersUltracode({ instanceId: selection.instanceId, model: source.slug }, [
          source.provider,
        ]),
    );
  if (!offered) return null;
  const on = trackEntryUltracode(selection);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-pressed={on}
            aria-label={`${tx("Ultracode for")} ${props.name}`}
            disabled={props.disabled}
            className={cn(
              "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-(--disabled-opacity)",
              // Off is dashed and says so: a plain outlined pill read as a label that was on (1506).
              on
                ? "border-primary/45 bg-primary/12 text-foreground"
                : "border-dashed border-border text-muted-foreground hover:text-foreground",
            )}
            onClick={() => props.onChange(withTrackUltracode(selection, !on))}
            data-track-ultracode={on ? "on" : "off"}
          >
            <Code2Icon className="size-3" aria-hidden />
            {/* A phone-width row keeps the model's name readable: the icon alone, tinted when on. */}
            <span className="max-sm:sr-only">{on ? tx("Ultracode on") : tx("Ultracode off")}</span>
          </button>
        }
      />
      <TooltipPopup>
        {props.track === "review"
          ? tx(
              "Reviews this row runs use multi-agent workflows on every task. Uses more of your Claude limit. A review that names its model keeps its own.",
            )
          : tx(
              "Threads that start on this model run multi-agent workflows on every task. Uses more of your Claude limit. Each thread can still change its own.",
            )}
      </TooltipPopup>
    </Tooltip>
  );
}

/** The newer release a row runs on, as the source that lists it names it (GPT-6.2 Sol). */
function followsName(row: TrackRow, providers: ReadonlyArray<ServerProvider>): string {
  const slug = row.follows ?? row.model;
  const source = providers.find((provider) => provider.instanceId === row.selection?.instanceId);
  return describeModel(source, slug).name ?? slug;
}

/** Why a Review source's usage is unknown, as a clause. */
function usageReasonText(reason: UsageUnknownReason, nowMs: number, tx: Tx): string {
  switch (reason.kind) {
    case "cannot-report":
      return tx("this sign-in does not report usage (an API key or a cloud account)");
    case "check-failed":
      return reason.message === null
        ? tx("the last usage check failed")
        : `${tx("the last usage check failed")}: ${reason.message}`;
    case "stale":
      return reason.readAt === null
        ? tx("no usage reading yet")
        : `${tx("last usage reading")} ${Math.max(1, Math.round((nowMs - reason.readAt) / 60_000))} ${tx("min ago; a review needs one from the last 5 minutes")}`;
    case "no-model-window":
      return tx("the last check returned no usage window for this model");
    case "refused":
      return tx("a turn was refused after the last usage reading");
    case "reset-passed":
      return tx("a limit reset passed since the last usage reading");
    case "sign-in-unconfirmed":
      return tx("the sign-in is not confirmed yet");
  }
}

/** "Claude Opus 5.5 or Claude Fable 5.2"; "A, B or C". */
function orList(names: ReadonlyArray<string>, tx: Tx): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${tx("or")} ${names[names.length - 1]}`;
}

function Card(props: {
  readonly id: string;
  readonly title: string;
  readonly hint: string;
  readonly control?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section
      id={props.id}
      aria-label={props.title}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/70 px-3 py-2.5">
        <h3 className="text-sm font-semibold">{props.title}</h3>
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{props.hint}</p>
        {props.control}
      </header>
      {props.children}
    </section>
  );
}

const Note = (props: { readonly tone?: "warning"; readonly children: ReactNode }) => (
  <p
    role={props.tone === "warning" ? "alert" : undefined}
    className={cn(
      "border-t border-border/70 px-3 py-2 text-xs",
      props.tone === "warning" ? "text-warning-foreground" : "text-muted-foreground",
    )}
  >
    {props.children}
  </p>
);

const DOT: Record<"success" | "warning" | "outline", string> = {
  success: "bg-success",
  warning: "bg-warning",
  outline: "bg-muted-foreground/50",
};

/**
 * Where a model runs, kept to one line (1709): the first source with its
 * status, then the rest as small icons with a status dot. Expanded, the chain
 * is a list that reorders like the tracks, where moving a source to the top
 * runs the model there first.
 */
/** A held source, or one Review never runs on (an open-model route), is not moved to first in a row. */
function neverFirst(source: TrackSource, track: ModelTrack): boolean {
  return source.hold !== null || (track === "review" && !source.used);
}

function TrackRouteChain(props: {
  readonly row: TrackRow;
  readonly track: ModelTrack;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onReorder: (from: number, to: number) => void;
  readonly sourceName: (provider: ServerProvider) => string;
  readonly note: string | null;
  /** The page changes several machines that differ: nothing moves. */
  readonly locked?: boolean;
  readonly nowMs: number;
}) {
  const tx = useTx();
  const { row } = props;
  if (row.sources.length === 0) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        <Badge variant="outline" size="sm">
          {tx("Not installed")}
        </Badge>{" "}
        {tx("No source on this machine lists it.")}
      </p>
    );
  }
  const chip = (source: TrackSource): StatusChip =>
    source.used && source.usage !== null && source.status.state === "ready"
      ? { label: tx("Usage unknown"), variant: "outline" }
      : statusChip(source.status, tx, props.nowMs);
  const [first, ...rest] = row.sources;
  const firstChip = chip(first!);
  const hold = holdNote(first!, props.track, tx);
  const chainLabel = row.sources
    .map((source) => `${props.sourceName(source.provider)} ${chipText(chip(source))}`)
    .join(` ${tx("then")} `);
  return (
    <div className="mt-0.5 min-w-0">
      <div
        className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        aria-label={`${tx("Sources for")} ${row.name}: ${chainLabel}`}
      >
        <SourceIcon provider={first!.provider} name={props.sourceName(first!.provider)} />
        <span className="truncate text-foreground">{props.sourceName(first!.provider)}</span>
        <StatusBadge chip={firstChip} />
        {hold !== null ? (
          <Badge variant="warning" size="sm">
            {hold}
          </Badge>
        ) : null}
        {rest.length > 0 ? (
          <button
            type="button"
            onClick={props.onToggle}
            aria-expanded={props.expanded}
            aria-label={tx("Show the {count} other sources for {name}", {
              count: rest.length,
              name: row.name,
            })}
            className="flex shrink-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring outline-none"
            data-route-chain-toggle=""
          >
            {rest.map((source) => {
              const name = props.sourceName(source.provider);
              return (
                <Tooltip key={source.provider.instanceId}>
                  <TooltipTrigger render={<span className="relative flex" />}>
                    <span aria-hidden>→</span>
                    <SourceIcon provider={source.provider} name={name} />
                    <span
                      className={cn(
                        "absolute -end-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-background",
                        DOT[chip(source).variant],
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipPopup side="top">{`${name}: ${chipText(chip(source))}`}</TooltipPopup>
                </Tooltip>
              );
            })}
            <ChevronDownIcon
              className={cn("size-3 transition-transform", props.expanded && "rotate-180")}
            />
          </button>
        ) : null}
      </div>
      {props.expanded ? (
        <div className="mt-1.5 rounded-md border border-border/70 bg-muted/30">
          <SortableOrderList
            compact
            label={`${tx("Sources for")} ${row.name}`}
            ids={row.sources.map((source) => source.provider.instanceId)}
            labels={
              new Map(
                row.sources.map(
                  (source) =>
                    [
                      source.provider.instanceId as string,
                      props.sourceName(source.provider),
                    ] as const,
                ),
              )
            }
            onMove={props.onReorder}
          >
            {row.sources.map((source, at) => {
              const status = chip(source);
              const sourceHold = holdNote(source, props.track, tx);
              return (
                <SortableOrderRow
                  key={source.provider.instanceId}
                  id={source.provider.instanceId}
                  position={at + 1}
                  locked={
                    row.selection === null ||
                    props.locked === true ||
                    neverFirst(source, props.track)
                  }
                >
                  <SourceIcon provider={source.provider} name={props.sourceName(source.provider)} />
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                    {props.sourceName(source.provider)}
                  </span>
                  <StatusBadge chip={status} />
                  {sourceHold !== null ? (
                    <Badge variant="warning" size="sm">
                      {sourceHold}
                    </Badge>
                  ) : null}
                </SortableOrderRow>
              );
            })}
          </SortableOrderList>
          {props.note !== null ? (
            <p className="px-3 py-1.5 text-xs text-muted-foreground">{props.note}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function TrackCard(props: {
  readonly track: ModelTrack;
  readonly saved: ReadonlyArray<ModelSelection>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sourceOrder: ReadonlyArray<ProviderInstanceId>;
  readonly sourceName: (provider: ServerProvider) => string;
  readonly nowMs: number;
  readonly mixed: boolean;
  readonly picker: (onPick: (selection: ModelSelection) => void, disabled: boolean) => ReactNode;
  readonly control?: ReactNode;
  /** A line under the list, such as when the track applies. */
  readonly note?: ReactNode;
  /** Review: the families whose work this list reviews here; their own rows are skipped. */
  readonly authorFamilies?: ReadonlySet<ModelFamily>;
  /** Review: who reviews each author family's work now. */
  readonly rule?: ReactNode;
  /** Review: read a source's usage again. */
  readonly onCheckUsage?: (provider: ServerProvider) => void;
  /** `empty`: true saves the track with no models by choice, false the built-in order. */
  readonly onSave: (models: ReadonlyArray<ModelSelection>, empty?: boolean) => void;
  /** A project's part: no "Use the built-in order", since the part's own reset follows global again. */
  readonly projectPart?: boolean;
  /** Complex has no models by choice (1934): the empty-state row shows instead of the built-in rows. */
  readonly empty?: boolean;
  /** The empty-state row's words. */
  readonly emptyNote?: string;
  /** Removing the last runnable row leaves the track with no models, not the built-in order. */
  readonly emptyOnRemoveLast?: boolean;
}) {
  const tx = useTx();
  const { track, saved, providers } = props;
  const [refusal, setRefusal] = useState<TrackEntryRefusal | null>(null);
  const order = useOrderSave((change: { models: ReadonlyArray<ModelSelection>; empty?: boolean }) =>
    props.onSave(change.models, change.empty),
  );
  const save = (models: ReadonlyArray<ModelSelection>) => order.save({ models });
  const undoTo = (models: ReadonlyArray<ModelSelection>) => order.undoTo({ models });
  const rows = describeTrack({
    track,
    saved,
    empty: props.empty,
    providers,
    sourceOrder: props.sourceOrder,
    nowMs: props.nowMs,
  });
  const title = MODEL_TRACK_LABELS[track];
  // Reordering or removing a built-in row saves the list as the person's own.
  const current = rows.flatMap((row) => (row.selection === null ? [] : [row.selection]));
  const key = (row: TrackRow) => `${row.selection?.instanceId ?? "none"}:${row.model}`;
  const movable = rows.filter((row) => row.selection !== null);
  const sameFamily = track === "review" ? singleReviewFamily(rows) : null;

  const add = (selection: ModelSelection) => {
    const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
    const reason = trackEntryRefusal({
      track,
      model: describeModel(provider, selection.model),
      existing: current,
      providers,
      instanceId: selection.instanceId,
      sourceOrder: props.sourceOrder,
    });
    setRefusal(reason);
    // A pick on a source a track never starts on is saved on a subscription that lists the model.
    const entry =
      reason === null
        ? trackEntrySource({ entry: selection, providers, sourceOrder: props.sourceOrder })
        : null;
    if (entry !== null) save(addTrackEntry({ track, entries: current, providers, entry }));
  };
  const move = (from: number, to: number) => {
    const result = moveTrackEntry({ track, entries: current, providers, from, to });
    if ("refused" in result) return setRefusal(result.refused);
    setRefusal(null);
    // Undo puts back what was saved, so a built-in track stays built-in.
    save(result.entries);
    announceOrderMove({
      name: movable[from]?.name ?? "",
      position: to + 1,
      undo: undoTo(saved),
      tx,
    });
  };
  // Which source a model runs on first: the entry names it; the others follow
  // the Sources order, so only a new first source is saved.
  const runFirstOn = (row: TrackRow, index: number, source: TrackSource) => {
    if (row.selection === null) return;
    const was = providers.find((entry) => entry.instanceId === row.selection?.instanceId);
    const { options, ...rest } = row.selection;
    const selection: ModelSelection = {
      ...rest,
      instanceId: source.provider.instanceId,
      model: source.slug,
      ...(options !== undefined && was?.driver === source.provider.driver ? { options } : {}),
    } as ModelSelection;
    saveRow(row, index, selection, "source");
    announceOrderMove({
      name: props.sourceName(source.provider),
      position: 1,
      undo: undoTo(saved),
      tx,
    });
  };
  const [expanded, setExpanded] = useState<string | null>(null);
  const [chainNote, setChainNote] = useState<string | null>(null);
  const unlisted = rows.filter((row) => row.selection === null);
  // The only runnable row: removing it leaves the track empty, not built-in.
  const leavesEmpty = props.emptyOnRemoveLast === true && current.length === 1;
  // One row's options changed (its effort, its Ultracode). A built-in track
  // saves every built-in entry as it is, with only this row different.
  // "source" also moves the row to another source; otherwise only its options change.
  const saveRow = (
    row: TrackRow,
    index: number,
    selection: ModelSelection,
    change: "options" | "source" = "options",
  ) =>
    save(
      row.builtIn
        ? savedBuiltInTrack({ rows, at: index, selection, replaceSource: change === "source" })
        : current.map((entry, at) => (at === movable.indexOf(row) ? selection : entry)),
    );

  return (
    <Card
      id={`model-track-${track}`}
      title={tx(title)}
      hint={tx(TRACK_HINTS[track])}
      control={props.control}
    >
      {props.empty ? (
        <p className="px-3 py-2.5 text-sm text-muted-foreground" data-track-empty>
          {tx(props.emptyNote ?? "No models.")}
        </p>
      ) : null}
      <SortableOrderList
        label={`${title} ${tx("order")}`}
        ids={movable.map(key)}
        labels={new Map(rows.map((row) => [key(row), row.name] as const))}
        onMove={move}
      >
        {rows.map((row, index) => (
          <SortableOrderRow
            key={key(row)}
            id={key(row)}
            position={index + 1}
            locked={row.selection === null || props.mixed}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-medium">{row.name}</span>
                {row.selection !== null &&
                rows.findIndex(
                  (entry) =>
                    entry.selection !== null && entry.sources.some((source) => source.used),
                ) === index &&
                // A Review row skipped for the work done here does not review it first.
                !(
                  track === "review" &&
                  props.authorFamilies?.has(modelFamily({ slug: row.model, name: row.name }))
                ) ? (
                  <Badge variant="outline" size="sm">
                    {tx(TRACK_FIRST[track])}
                  </Badge>
                ) : null}
                {track === "review" ? (
                  <ReviewFamilyBadges
                    family={modelFamily({ slug: row.model, name: row.name })}
                    authorFamilies={props.authorFamilies}
                  />
                ) : null}
                {row.free ? (
                  <Badge variant="info" size="sm">
                    {tx("Free, used last")}
                  </Badge>
                ) : null}
                {row.misplaced ? (
                  <Badge variant="warning" size="sm">
                    {tx("Free model: remove it, hard work waits for a reset")}
                  </Badge>
                ) : null}
                {row.follows !== null ? (
                  <Badge variant="outline" size="sm">
                    {`${tx("Follows newest")}: ${followsName(row, providers)}`}
                  </Badge>
                ) : null}
              </div>
              <TrackRouteChain
                row={row}
                track={track}
                expanded={expanded === key(row)}
                onToggle={() => {
                  setChainNote(null);
                  setExpanded((open) => (open === key(row) ? null : key(row)));
                }}
                sourceName={props.sourceName}
                note={expanded === key(row) ? chainNote : null}
                locked={props.mixed}
                nowMs={props.nowMs}
                onReorder={(from, to) => {
                  const arranged = [...row.sources];
                  const [moved] = arranged.splice(from, 1);
                  if (moved) arranged.splice(to, 0, moved);
                  const first = arranged[0];
                  if (!first || first === row.sources[0]) {
                    setChainNote(
                      tx(
                        "Only the first source is kept for a model; the others follow the Sources order below.",
                      ),
                    );
                    return;
                  }
                  // A held source never runs by itself; Sources below names it on purpose.
                  if (neverFirst(first, track)) {
                    setChainNote(
                      tx(
                        "This source never runs first by itself here: it is billed per use, its billing is unknown, or this track does not run on it.",
                      ),
                    );
                    return;
                  }
                  setChainNote(null);
                  runFirstOn(row, index, first);
                }}
              />
              <UsageUnknownNote
                sources={row.sources}
                nowMs={props.nowMs}
                sourceName={props.sourceName}
                onCheckUsage={props.onCheckUsage}
              />
            </div>
            {/* The same controls on every track: a review launches with its row's options (1807). */}
            <TrackUltracodeToggle
              track={track}
              selection={row.selection}
              providers={providers}
              sources={row.sources}
              name={row.name}
              disabled={props.mixed}
              onChange={(selection) => saveRow(row, index, selection)}
            />
            <TrackEffortSelect
              selection={row.selection}
              effort={row.effort}
              sources={row.sources}
              providers={providers}
              label={`${tx("Effort for")} ${row.name}`}
              disabled={props.mixed}
              onChange={(selection) => saveRow(row, index, selection)}
            />
            <TrackCodexSpeed
              selection={row.selection}
              providers={providers}
              sources={row.sources}
              name={row.name}
              disabled={props.mixed}
              onChange={(selection) => saveRow(row, index, selection)}
            />
            {row.selection !== null ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                aria-label={`${tx("Remove")} ${row.name}`}
                disabled={props.mixed}
                onClick={() =>
                  leavesEmpty
                    ? order.save({ models: [], empty: true })
                    : save(current.filter((_, at) => at !== movable.indexOf(row)))
                }
              >
                <XIcon className="size-3" />
              </Button>
            ) : null}
          </SortableOrderRow>
        ))}
      </SortableOrderList>
      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-3 py-2">
        {props.picker(add, props.mixed || current.length >= MAX_LANE_MODELS)}
        {props.projectPart && !props.empty ? null : saved.length > 0 || props.empty ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={props.mixed}
            onClick={() => order.save({ models: [], empty: false })}
          >
            {tx("Use the built-in order")}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">
            {tx("Built-in order. Drag, or use ⌥↑ and ⌥↓, to make it yours.")}
          </span>
        )}
      </div>
      {refusal !== null ? <Note tone="warning">{tx(TRACK_ENTRY_REFUSALS[refusal])}</Note> : null}
      {leavesEmpty ? (
        <Note>
          {tx("Removing {name} leaves this track with no models.", {
            name: movable[0]?.name ?? "",
          })}
        </Note>
      ) : null}
      {!props.projectPart && saved.length === 0 && unlisted.length > 0 ? (
        <Note>
          {`${tx(leavesEmpty ? "Other changes save it as yours without" : "Changing this list saves it as yours without")} ${unlisted
            .map((row) => row.name)
            .join(", ")}${tx(
            ': nothing here runs it yet. "Use the built-in order" brings it back.',
          )}`}
        </Note>
      ) : null}
      {props.rule ?? null}
      {props.note ?? null}
      {sameFamily !== null ? (
        <Note tone="warning">
          {tx(
            "Every reviewer here is from one model family, so work by that family gets no review.",
          )}
        </Note>
      ) : null}
    </Card>
  );
}

/** A Review row's family, and that it is skipped for its own family's work. */
function ReviewFamilyBadges(props: {
  readonly family: ModelFamily;
  readonly authorFamilies: ReadonlySet<ModelFamily> | undefined;
}) {
  const tx = useTx();
  const label = MODEL_FAMILY_LABELS[props.family];
  return (
    <>
      <Badge variant="outline" size="sm">
        {props.family === "other" ? tx("Other family") : `${label} ${tx("family")}`}
      </Badge>
      {props.family !== "other" && props.authorFamilies?.has(props.family) ? (
        <Badge variant="warning" size="sm">
          {`${tx("Skipped for")} ${label} ${tx("work")}`}
        </Badge>
      ) : null}
    </>
  );
}

/** Why each used source of a Review row has no usage reading, and how to get one. */
function UsageUnknownNote(props: {
  readonly sources: ReadonlyArray<TrackSource>;
  readonly nowMs: number;
  readonly sourceName: (provider: ServerProvider) => string;
  readonly onCheckUsage: ((provider: ServerProvider) => void) | undefined;
}) {
  const tx = useTx();
  return props.sources.map((source) => {
    if (!source.used || source.usage === null || source.status.state !== "ready") return null;
    const canCheck = source.usage.kind !== "cannot-report" && props.onCheckUsage !== undefined;
    const effect = usageNeverRead(source.provider)
      ? tx("A review still uses it in this place.")
      : tx("A review tries a ready model below first.");
    return (
      <p
        key={source.provider.instanceId}
        className="mt-1 text-xs text-muted-foreground"
        data-usage-unknown={source.usage.kind}
      >
        {`${tx("Usage unknown on")} ${props.sourceName(source.provider)}: ${usageReasonText(source.usage, props.nowMs, tx)}. ${effect}`}
        {canCheck ? (
          <>
            {" "}
            <button
              type="button"
              className="font-medium text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
              onClick={() => props.onCheckUsage?.(source.provider)}
            >
              {tx("Check now")}
            </button>
          </>
        ) : null}
      </p>
    );
  });
}

/** "Who reviews now": one line per family whose work this list reviews. */
function ReviewRuleNote(props: {
  readonly lines: ReadonlyArray<ReviewRuleLine>;
  readonly modelName: (selection: ModelSelection) => string;
  /** The model alone, without its source: a skipped model is skipped on every source. */
  readonly shortName: (selection: ModelSelection) => string;
}) {
  const tx = useTx();
  if (props.lines.length === 0) return null;
  return (
    <div
      className="border-t border-border/70 px-3 py-2 text-xs"
      aria-label={tx("Who reviews now")}
      data-review-rule
    >
      <p className="mb-1 font-medium text-muted-foreground">{tx("Who reviews now")}</p>
      <ul className="flex flex-col gap-0.5">
        {props.lines.map((line) => {
          const skipped = line.sameFamily.map(props.shortName);
          const unique = skipped.filter((name, at) => skipped.indexOf(name) === at);
          const blocker = line.skipped.find((skip) => skip.reason !== "same-family");
          return (
            <li key={`${line.family}:${line.authors.join(",")}`}>
              <span className="text-muted-foreground">{`${tx("Work by")} ${orList(line.authors, tx)}`}</span>
              <span aria-hidden className="px-1 text-muted-foreground">
                →
              </span>
              {line.reviewer === null ? (
                <span className="text-warning-foreground">
                  {blocker !== undefined
                    ? `${tx("no reviewer can run now")} (${props.modelName(blocker.selection)}: ${REVIEWER_SKIP_NOTES[blocker.reason]})`
                    : line.skipped.length > 0 && line.family !== "other"
                      ? `${tx("no reviewer: every model here is")} ${MODEL_FAMILY_LABELS[line.family]}`
                      : tx("no reviewer can run now")}
                </span>
              ) : (
                <span className="font-medium text-foreground">
                  {props.modelName(line.reviewer)}
                </span>
              )}
              {unique.length > 0 && line.reviewer !== null ? (
                <span className="text-muted-foreground">
                  {` · ${orList(unique, tx)} ${tx("skipped: same family")}`}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function sourceKind(row: SourceRow, tx: Tx): string {
  if (row.hold === "per-token") return tx("Billed per use, never automatic");
  if (row.hold === "unknown-billing") return tx("Billing unknown, never automatic");
  if (row.free) return tx("Free plan");
  return row.home === null ? tx("Subscription") : tx("Harness");
}

function SourcesCard(props: {
  readonly rows: ReadonlyArray<SourceRow>;
  readonly order: ReadonlyArray<ProviderInstanceId>;
  readonly saved: boolean;
  readonly sourceName: (provider: ServerProvider) => string;
  readonly onSave: (order: ReadonlyArray<ProviderInstanceId>) => void;
  readonly nowMs: number;
}) {
  const tx = useTx();
  const [refusal, setRefusal] = useState<SourceMoveRefusal | null>(null);
  const { rows } = props;
  const { save, undoTo } = useOrderSave(props.onSave);
  const move = (from: number, to: number) => {
    const result = moveSource(rows, from, to, props.order);
    if ("refused" in result) return setRefusal(result.refused);
    setRefusal(null);
    const before = props.order;
    save(result.order);
    const moved = rows[from];
    announceOrderMove({
      name: moved ? props.sourceName(moved.provider) : "",
      position: to + 1,
      undo: undoTo(before),
      tx,
    });
  };
  return (
    <Card
      id="model-sources"
      title={tx("Sources")}
      hint={tx("Where a model runs, first to last. A model's own harness comes first.")}
    >
      <SortableOrderList
        label={tx("Sources order")}
        ids={rows.map((row) => row.provider.instanceId)}
        labels={
          new Map(
            rows.map(
              (row) => [row.provider.instanceId as string, props.sourceName(row.provider)] as const,
            ),
          )
        }
        onMove={move}
      >
        {rows.map((row, index) => {
          const chip = statusChip(row.status, tx, props.nowMs);
          const name = props.sourceName(row.provider);
          return (
            <SortableOrderRow
              key={row.provider.instanceId}
              id={row.provider.instanceId}
              position={index + 1}
              locked={row.hold !== null}
            >
              <SourceIcon provider={row.provider} name={name} />
              <div className="min-w-0 flex-1">
                <span className="truncate text-sm font-medium">{name}</span>
                <p className="text-xs text-muted-foreground">
                  {chip.note ? `${sourceKind(row, tx)} · ${chip.note}` : sourceKind(row, tx)}
                </p>
              </div>
              <Badge variant={chip.variant} size="sm" title={chip.note}>
                {chip.label}
              </Badge>
            </SortableOrderRow>
          );
        })}
      </SortableOrderList>
      {props.saved ? (
        <div className="border-t border-border/70 px-3 py-2">
          <Button type="button" size="xs" variant="outline" onClick={() => save([])}>
            {tx("Use the built-in order")}
          </Button>
        </div>
      ) : null}
      {refusal !== null ? <Note tone="warning">{tx(SOURCE_REFUSALS[refusal])}</Note> : null}
    </Card>
  );
}

/**
 * The three model tracks and the Sources order: which model does routine
 * work, hard work and reviews, and which harness or subscription each model
 * runs on first. Lists reorder by drag and by keyboard; a move that cannot
 * work is refused with its reason. `sources={false}` leaves the Sources order
 * out, for a project dialog: that order is one list for the whole machine.
 */
export function ModelTracksSettings(
  props: {
    /** Whether the Sources order shows; a project dialog leaves it out. */
    readonly sources?: boolean;
    /** The tracks to show; Project settings shows only Review. Sources shows with all three. */
    readonly tracks?: ReadonlyArray<ModelTrack>;
    /** Whether the Review card carries the "Review finished features" switch. */
    readonly reviewSwitch?: boolean;
  } = {},
) {
  const tx = useTx();
  const tracks = props.tracks ?? (["daily", "complex", "review"] as const);
  const { scope, target, targets } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { environments } = useEnvironments();
  const hostConfig = environments.find(
    (environment) => environment.environmentId === target?.environmentId,
  )?.serverConfig;
  const providers = hostConfig?.providers ?? EMPTY_SERVER_PROVIDERS;
  const entries = sortProviderInstanceEntries(
    applyProviderInstanceSettings(deriveProviderInstanceEntries(providers), settings),
  );
  // Limit chips follow the clock, so a reset that passes while the page is open shows.
  const nowMs = useRelativeTimeTick(60_000);
  const mixedLanes = useScopedSettingsMixed(["modelLanes"]);
  const mixedReview = useScopedSettingsMixed(["adversarialReview"]);
  const reviewAutoWords = useMixedSwitch(
    (candidate) => candidate.adversarialReview?.autoOnFeatureComplete === true,
  );
  const fallbackWords = useMixedSwitch((candidate) =>
    complexFallsBackToDaily(candidate.modelLanes),
  );
  // An empty Complex track and its Daily switch (1934), only where every server in view stores them.
  const emptyComplex = (targets?.length ? targets : [target]).every(
    (candidate) =>
      environments.find((environment) => environment.environmentId === candidate?.environmentId)
        ?.serverConfig?.environment?.capabilities.emptyComplexTrack === true,
  );
  const complexEmpty = isComplexTrackEmpty(settings.modelLanes);
  const fallsBack = complexFallsBackToDaily(settings.modelLanes);

  const review = settings.adversarialReview;
  const sourceOrder = settings.defaultModelProviders ?? [];
  // The same lists the first-run Models block reads (`modelTrackLists` fits them).
  const saved = savedModelTracks(settings);
  // Inside a project's model part (1733) a save goes to every machine and the
  // part around the card resets it, so the card has no reset or lock of its own.
  const projectPart = useProjectPartMode() !== null;
  const save = (track: ModelTrack, models: ReadonlyArray<ModelSelection>, empty?: boolean) =>
    track === "review"
      ? updateSettings({ adversarialReview: { reviewers: [...models] } })
      : // Only the edited lane: every machine and project keeps its own other lane.
        updateSettings({
          modelLanes: {
            [TRACK_LANES[track]]: [...models],
            // Any Complex save says whether it is empty by choice, so adding a model leaves that state.
            ...(track === "complex" && emptyComplex ? { complexEmpty: empty === true } : {}),
          } as unknown as ModelLanes,
        });

  const sourceName = (provider: ServerProvider) =>
    entries.find((entry) => entry.instanceId === provider.instanceId)?.displayName ??
    provider.displayName ??
    provider.instanceId;
  // Whose work a review reads: the first model of Daily and of Complex, the
  // ones a new thread starts on. Their families' rows are skipped for it.
  const projectScope = scope.kind === "project" || scope.kind === "checkout";
  const project = projectScope
    ? scope.members.find(
        (member) =>
          member.environmentId === target?.environmentId && member.id === target?.projectId,
      )
    : undefined;
  const projectModel =
    (project && hostConfig?.settings
      ? projectThreadModel(hostConfig.settings, project.id, project)
      : null) ?? settings.defaultModelSelection;
  const authors =
    projectScope && settings.threadModelMode !== "tracks"
      ? projectModel
        ? [projectModel]
        : []
      : (["daily", "complex"] as const).flatMap((track) => {
          const first = describeTrack({
            track,
            saved: saved[track],
            empty: track === "complex" && complexEmpty,
            providers,
            sourceOrder,
            nowMs,
          }).find((row) => row.selection !== null)?.selection;
          return first === undefined || first === null ? [] : [first];
        });
  const ruleLines = describeReviewRule({
    providers,
    authors,
    reviewers: review.reviewers,
    tier: review.tier,
    tiers: settings.modelTiers,
    sourceOrder,
    excludedModels: settings.providerLimitExcludedModels,
    nowMs,
  });
  const authorFamilies = new Set(
    ruleLines.flatMap((line) => (line.family === "other" ? [] : [line.family])),
  );
  const shortName = (selection: ModelSelection) =>
    describeModel(
      providers.find((entry) => entry.instanceId === selection.instanceId),
      selection.model,
    ).name ?? selection.model;
  const modelName = (selection: ModelSelection) => {
    const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
    return provider === undefined
      ? shortName(selection)
      : `${shortName(selection)} ${tx("on")} ${sourceName(provider)}`;
  };
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const checkUsage = (provider: ServerProvider) => {
    if (target?.environmentId === undefined) return;
    void refreshProviders({
      environmentId: target.environmentId,
      input: { instanceId: provider.instanceId, fresh: true },
    });
  };
  const pickerSelection = resolveDefaultProviderModelSelection(providers, saved.daily[0] ?? null);
  const picker =
    (track: ModelTrack) => (onPick: (selection: ModelSelection) => void, disabled: boolean) =>
      pickerSelection ? (
        <ProviderModelPicker
          activeInstanceId={pickerSelection.instanceId}
          model={pickerSelection.model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={getCustomModelOptionsByInstance(
            settings,
            providers,
            pickerSelection.instanceId,
            pickerSelection.model,
          )}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          triggerLabel="Add model"
          triggerAriaLabel={`${tx("Add model to")} ${MODEL_TRACK_LABELS[track]}`}
          disabled={disabled}
          onInstanceModelChange={(instanceId, model) =>
            onPick(createModelSelection(instanceId, model))
          }
        />
      ) : null;

  return (
    <div className="flex flex-col gap-4">
      {tracks.map((track) => (
        <TrackCard
          key={track}
          track={track}
          saved={saved[track]}
          providers={providers}
          sourceOrder={sourceOrder}
          sourceName={sourceName}
          nowMs={nowMs}
          mixed={track === "review" ? mixedReview : mixedLanes}
          projectPart={projectPart}
          picker={picker(track)}
          onSave={(models, empty) => save(track, models, empty)}
          {...(track === "complex"
            ? {
                empty: complexEmpty,
                emptyNote: complexEmptyNote(fallsBack),
                emptyOnRemoveLast: emptyComplex,
              }
            : {})}
          {...(track === "review"
            ? {
                authorFamilies,
                rule: (
                  <ReviewRuleNote lines={ruleLines} modelName={modelName} shortName={shortName} />
                ),
                onCheckUsage: checkUsage,
              }
            : {})}
          note={
            track === "review" && review.tier === "frontier" ? (
              <Note>
                {tx(
                  "Review depth is set to Frontier, so a review uses each source's strongest model while this list is the built-in one. A list you save here is used as it is.",
                )}
              </Note>
            ) : null
          }
          control={
            track === "complex" && emptyComplex ? (
              <ComplexDailyFallbackSwitch
                checked={fallsBack}
                mixedWords={fallbackWords}
                onCheckedChange={(checked) =>
                  updateSettings({
                    modelLanes: { complexFallsBackToDaily: checked } as unknown as ModelLanes,
                  })
                }
              />
            ) : track === "review" && props.reviewSwitch !== false ? (
              // The note sits outside the label: a button inside it would take the label's click.
              <span className="flex items-center gap-1">
                <label
                  className="flex items-center gap-2 text-xs text-muted-foreground"
                  title={`${tx(
                    "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.",
                  )} ${tx(AUTO_REVIEW_COVERAGE_NOTE)}`}
                >
                  {tx("Review each finished increment")}
                  <Switch
                    size="sm"
                    mixed={reviewAutoWords !== null}
                    mixedWords={reviewAutoWords}
                    checked={reviewAutoWords !== null ? false : review.autoOnFeatureComplete}
                    aria-label={tx("Review each finished increment automatically")}
                    onCheckedChange={(checked) =>
                      updateSettings({ adversarialReview: { autoOnFeatureComplete: checked } })
                    }
                  />
                </label>
                <PolicyTooltip
                  label={tx(SLOWER_WORK_NOTE_LABEL, {
                    setting: tx("Review each finished increment automatically"),
                  })}
                >
                  {tx(ADVERSARIAL_REVIEW_TIME_NOTE)}
                </PolicyTooltip>
              </span>
            ) : undefined
          }
        />
      ))}
      {props.sources === false || tracks.length < 3 ? null : (
        <SourcesCard
          rows={describeSources({ providers, order: sourceOrder, nowMs })}
          order={sourceOrder}
          saved={sourceOrder.length > 0}
          sourceName={sourceName}
          onSave={(order) => updateSettings({ defaultModelProviders: [...order] })}
          nowMs={nowMs}
        />
      )}
    </div>
  );
}
