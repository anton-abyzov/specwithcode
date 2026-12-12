import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
/**
 * Usage beside the model choice: a small meter on the composer's model
 * trigger, a status line on each model row, and the selected provider's
 * windows at the top of the picker. Everything reads the provider snapshots
 * the picker already holds, so showing it asks no provider for anything.
 */
import type {
  ProviderInstanceId,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import { formatDuration } from "@specweave-studio/shared/usageLimits";
import {
  blockingWindow,
  isLiveWindow,
  windowModelScope,
  windowName,
  windowTitle,
} from "@specweave-studio/shared/usageWindows";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@specweave-studio/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { usePrimarySettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  foldMachineAccountSwitches,
  planLabel,
  type MachineAccountSwitches,
  type SeenAccount,
} from "../../studio/accountSwitches";
import {
  USAGE_FRESH_MS,
  accountEmailLine,
  accountLimitPhrase,
  availabilityText,
  isAvailabilityBlocking,
  modelAvailability,
  railLimitSentence,
  roomLeftPercent,
  type AvailabilityText,
  type ModelAvailability,
} from "../../studio/modelAvailability";
import { usageTone } from "../../studio/usageIndicatorModel";
import { useMachineNicknames } from "../../studio/machineNickname";
import {
  sharedAccountReading,
  sharedReadingSignature,
  withSharedReading,
  type SharedAccountReading,
} from "../../studio/sharedAccountReading";
import { environmentPresentations } from "../../state/presentation";
import {
  chipNeedsUsageRecheck,
  ON_DEMAND_USAGE_DRIVERS,
  CHIP_RECHECK_THROTTLE_MS,
  needsUsageRecheck,
  planUsageRecheck,
  USAGE_RECHECK_MAX_PER_OPEN,
  USAGE_RECHECK_THROTTLE_MS,
  USAGE_RECHECK_TIMEOUT_MS,
} from "../../studio/usageRecheck";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { codexSignInCanSwitch } from "../onboarding/signInAccount";
import "../studio/shell/usage.css";

/** What a chat composer tells its picker about where and what is running. */
export interface ModelPickerUsageConfig {
  /** False while the thread's machine is not connected. */
  readonly connected: boolean;
  /** The machine whose provider snapshots the picker shows; scopes account-switch memory. */
  readonly environmentId: string;
  readonly machineLabel: string | null;
  /** The model the current turn runs on, while one runs. */
  readonly running: { readonly instanceId: ProviderInstanceId; readonly model: string } | null;
  /**
   * The model the host moves the next turn to while the chip's model is out of
   * room, when a fallback is on and one is eligible. Null says the turn waits.
   */
  readonly nextOnLimit?: string | null;
  /** Which chat the picker serves, for the marker on the account line. */
  readonly surface?: "thread" | "coordinator";
}

/** The picker's resolved usage view: one clock, one formatter, every model's state. */
export interface ModelPickerUsage extends ModelPickerUsageConfig {
  readonly nowMs: number;
  availability(instanceId: ProviderInstanceId, model: string | null): ModelAvailability;
  text(instanceId: ProviderInstanceId, availability: ModelAvailability): AvailabilityText;
  /** Advisory usage warning; deliberate model selection remains available. */
  warningReason(instanceId: ProviderInstanceId, model: string): string | null;
  /** The same account's reading on another machine or hub, when the instance borrows one. */
  sharedLimits?(instanceId: ProviderInstanceId): ServerProviderUsageLimits | null;
  refreshQuota?(instanceId: ProviderInstanceId): Promise<boolean>;
  formatAt(ms: number): string;
}

/**
 * Resolve usage against the picker's entries. The clock advances when the
 * picker opens and whenever a provider snapshot arrives, never on a timer, so
 * the composer does not repaint for nothing.
 */
export function useModelPickerUsage(
  config: ModelPickerUsageConfig | undefined,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  open: boolean,
  /** The instance the composer chip shows, re-read while closed when its limit is unsure. */
  chipInstanceId?: ProviderInstanceId | null,
): ModelPickerUsage | undefined {
  const [nowMs, setNowMs] = useState(Date.now);
  const shared = useSharedAccountReadings(config?.environmentId ?? null, entries);
  useEffect(() => {
    setNowMs(Date.now());
  }, [entries, open, shared]);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const byId = useMemo(
    () => new Map(entries.map((entry) => [entry.instanceId, entry] as const)),
    [entries],
  );
  const formatAt = useCallback(
    (ms: number) => formatUpcomingTimestamp(new Date(ms).toISOString(), timestampFormat, nowMs),
    [nowMs, timestampFormat],
  );
  const connected = config?.connected;
  const machineLabel = config?.machineLabel ?? null;
  const switchedAt = useAccountSwitches(config?.environmentId ?? "", entries);
  const readInput = useCallback(
    (instanceId: ProviderInstanceId, model: string | null) => ({
      provider: byId.get(instanceId)?.snapshot,
      model,
      nowMs,
      ...(connected === undefined ? {} : { connected }),
      machineLabel,
      previousAccountReadAt: switchedAt.get(instanceId) ?? null,
    }),
    [byId, connected, machineLabel, nowMs, switchedAt],
  );
  // Rechecks follow this machine's own reading: re-reading it can't refresh another machine's.
  const readState = useCallback(
    (instanceId: ProviderInstanceId, model: string | null) =>
      modelAvailability(readInput(instanceId, model)),
    [readInput],
  );
  const checking = useUsageRecheck({
    environmentId: config?.environmentId ?? null,
    connected: connected !== false,
    entries,
    open,
    chipInstanceId: chipInstanceId ?? null,
    readState,
  });
  const availability = useCallback(
    (instanceId: ProviderInstanceId, model: string | null): ModelAvailability => {
      const own = readState(instanceId, model);
      const state = withSharedReading(
        own,
        readInput(instanceId, model),
        shared.get(instanceId) ?? null,
      );
      if (state !== own) return state;
      // An unsure reading being read again says so instead of its old words.
      // A confirmed limit keeps warning while it is read again.
      return checking.has(instanceId) &&
        needsUsageRecheck(state, nowMs) &&
        !isAvailabilityBlocking(state)
        ? { kind: "loading", refreshing: true }
        : state;
    },
    [checking, nowMs, readInput, readState, shared],
  );
  const text = useCallback(
    (instanceId: ProviderInstanceId, state: ModelAvailability) => {
      const entry = byId.get(instanceId);
      return availabilityText(state, {
        provider: entry?.displayName ?? "This provider",
        account: entry ? planLabel(entry.snapshot.auth) : null,
        identity: entry?.snapshot.auth.email ?? null,
        machine: machineLabel,
        nowMs,
        formatAt,
      });
    },
    [byId, formatAt, machineLabel, nowMs],
  );
  const refreshProvider = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const environmentId = config?.environmentId as EnvironmentId | undefined;
  const refreshQuota = useCallback(
    async (instanceId: ProviderInstanceId) => {
      if (
        !environmentId ||
        !connected ||
        !readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
      )
        return false;
      const result = await refreshProvider({
        environmentId,
        input: { instanceId, refreshModels: true },
      });
      return result._tag === "Success";
    },
    [environmentId, connected, refreshProvider],
  );
  const warningReason = useCallback(
    (instanceId: ProviderInstanceId, model: string) => {
      const state = availability(instanceId, model);
      return isAvailabilityBlocking(state) ? text(instanceId, state).long : null;
    },
    [availability, text],
  );
  const sharedLimits = useCallback(
    (instanceId: ProviderInstanceId) => shared.get(instanceId)?.limits ?? null,
    [shared],
  );
  return useMemo(
    () =>
      config
        ? {
            ...config,
            nowMs,
            availability,
            text,
            warningReason,
            formatAt,
            sharedLimits,
            refreshQuota,
          }
        : undefined,
    [availability, warningReason, config, formatAt, nowMs, sharedLimits, text, refreshQuota],
  );
}

const NO_SHARED: ReadonlyMap<ProviderInstanceId, SharedAccountReading> = new Map();

/**
 * For each instance, the freshest reading of its account on another machine or
 * hub (see sharedAccountReading). The result keeps its identity until one of
 * those readings changes, so another machine's provider tick doesn't repaint
 * the composer for nothing.
 */
function useSharedAccountReadings(
  environmentId: string | null,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyMap<ProviderInstanceId, SharedAccountReading> {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const nickname = useMachineNicknames();
  const readings = useMemo(() => {
    if (environmentId === null) return NO_SHARED;
    const found = new Map<ProviderInstanceId, SharedAccountReading>();
    for (const entry of entries) {
      const reading = sharedAccountReading(
        entry.snapshot,
        { environmentId, instanceId: entry.instanceId },
        presentations,
        nickname,
      );
      if (reading) found.set(entry.instanceId, reading);
    }
    return found.size === 0 ? NO_SHARED : found;
  }, [entries, environmentId, nickname, presentations]);
  const signature = [...readings]
    .map(([instanceId, reading]) => `${instanceId}\u0001${sharedReadingSignature(reading)}`)
    .join("\u0002");
  // Only a changed reading gives a new map, so the picker's callbacks keep their identity.
  const [stable, setStable] = useState(() => ({ signature, readings }));
  useEffect(() => {
    if (stable.signature !== signature) setStable({ signature, readings });
  }, [readings, signature, stable.signature]);
  return stable.signature === signature ? stable.readings : readings;
}

/** When each instance was last asked for a fresh read, by `${environmentId}\0${instanceId}`. */
const lastUsageRecheckAt = new Map<string, number>();
const usageRechecksInFlight = new Set<string>();
const NO_CHECKING: ReadonlySet<ProviderInstanceId> = new Set();

/**
 * Reads usage again on the chat's machine when a reading is old or unsure:
 * every enabled provider when the picker opens, and the chip's own provider
 * while it shows a limit it can't vouch for. Returns the instances being read.
 */
function useUsageRecheck(input: {
  readonly environmentId: string | null;
  readonly connected: boolean;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly open: boolean;
  readonly chipInstanceId: ProviderInstanceId | null;
  readonly readState: (instanceId: ProviderInstanceId, model: string | null) => ModelAvailability;
}): ReadonlySet<ProviderInstanceId> {
  const { environmentId, connected, entries, open, chipInstanceId, readState } = input;
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false });
  const [checking, setChecking] = useState<ReadonlySet<ProviderInstanceId>>(NO_CHECKING);
  // While the closed chip shows a limit it can't vouch for, ask again each
  // throttle period even when nothing else changes.
  const [tick, setTick] = useState(0);
  const chipReadsOnDemand =
    chipInstanceId !== null &&
    entries.some(
      (entry) =>
        entry.instanceId === chipInstanceId && ON_DEMAND_USAGE_DRIVERS.has(entry.snapshot.driver),
    );
  // An on-demand chip ticks while it shows, since its reading only ages.
  const chipUnsure =
    !open &&
    chipInstanceId !== null &&
    (chipReadsOnDemand || chipNeedsUsageRecheck(readState(chipInstanceId, null)));
  useEffect(() => {
    if (!chipUnsure) return;
    const timer = setInterval(() => setTick((value) => value + 1), CHIP_RECHECK_THROTTLE_MS);
    return () => clearInterval(timer);
  }, [chipUnsure]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (environmentId === null || !connected) return;
    const env = environmentId as EnvironmentId;
    if (!readEnvironmentScope(env, AuthOrchestrationReadScope)) return;
    const nowMs = Date.now();
    const scope = `${environmentId}\u0000`;
    const lastAskedAt = new Map(
      [...lastUsageRecheckAt].flatMap(([key, at]) =>
        key.startsWith(scope) ? [[key.slice(scope.length), at] as const] : [],
      ),
    );
    const inFlight = new Set(
      [...usageRechecksInFlight].flatMap((key) =>
        key.startsWith(scope) ? [key.slice(scope.length)] : [],
      ),
    );
    const due = open
      ? planUsageRecheck({
          // The chip's own provider first; a full check per provider is not
          // free, so one opening asks a few at most.
          candidates: entries
            .filter((entry) => entry.enabled && entry.installed)
            .toSorted(
              (left, right) =>
                Number(right.instanceId === chipInstanceId) -
                Number(left.instanceId === chipInstanceId),
            )
            .map((entry) => ({
              instanceId: entry.instanceId,
              state: readState(entry.instanceId, null),
              readsOnDemand: ON_DEMAND_USAGE_DRIVERS.has(entry.snapshot.driver),
            })),
          nowMs,
          lastAskedAt,
          inFlight,
          throttleMs: USAGE_RECHECK_THROTTLE_MS,
        }).slice(0, USAGE_RECHECK_MAX_PER_OPEN)
      : chipInstanceId !== null &&
          entries.some((entry) => entry.instanceId === chipInstanceId && entry.enabled)
        ? planUsageRecheck({
            candidates: [{ instanceId: chipInstanceId, state: readState(chipInstanceId, null) }],
            nowMs,
            lastAskedAt,
            inFlight,
            throttleMs: CHIP_RECHECK_THROTTLE_MS,
            needs: (state, at) =>
              chipNeedsUsageRecheck(state, { readsOnDemand: chipReadsOnDemand, nowMs: at }),
          })
        : [];
    for (const instanceId of due) {
      const key = `${scope}${instanceId}`;
      lastUsageRecheckAt.set(key, nowMs);
      usageRechecksInFlight.add(key);
      setChecking((previous) => new Set(previous).add(instanceId));
      const done = () => {
        usageRechecksInFlight.delete(key);
        if (!mounted.current) return;
        setChecking((previous) => {
          if (!previous.has(instanceId)) return previous;
          const next = new Set(previous);
          next.delete(instanceId);
          return next;
        });
      };
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, USAGE_RECHECK_TIMEOUT_MS));
      void Promise.race([
        refresh({ environmentId: env, input: { instanceId } }).then(
          () => undefined,
          () => undefined,
        ),
        timeout,
      ]).finally(done);
    }
  }, [
    chipInstanceId,
    chipReadsOnDemand,
    connected,
    entries,
    environmentId,
    open,
    readState,
    refresh,
    tick,
  ]);
  return checking;
}

/**
 * For each instance this client saw sign in to another account on the
 * picker's machine, the time of the last read it held before the change. That
 * read and older ones are the previous account's and never show; the new
 * account's first read does. A probe that names nobody, or only a key where
 * the last named an email, is no switch (see `foldAccountSwitches`). Memory is
 * kept per machine: the picker is not remounted when the thread moves to
 * another machine, whose same instance may be signed in to another account.
 */
function useAccountSwitches(
  machine: string,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyMap<ProviderInstanceId, number> {
  const seen = useRef(new Map<string, Map<ProviderInstanceId, SeenAccount>>());
  const [switched, setSwitched] = useState<MachineAccountSwitches>(NO_MACHINE_SWITCHES);
  useEffect(() => {
    const next = foldMachineAccountSwitches(seen.current, switched, machine, entries);
    if (next) setSwitched(next);
  }, [entries, machine, switched]);
  return switched.get(machine) ?? NO_SWITCHES;
}

/**
 * A provider's mark on the picker's rail, from its account-wide windows only (a spent
 * Fable weekly never marks all of Claude): red when every model is blocked, amber when
 * little is left or a spent limit still takes extra usage.
 */
export function providerRailUsageMark(
  usage: ModelPickerUsage | undefined,
  entry: ProviderInstanceEntry,
): { readonly tone: "warn" | "full"; readonly text: string } | null {
  if (!usage) return null;
  const state = usage.availability(entry.instanceId, null);
  const sentence = () =>
    railLimitSentence(state, {
      nowMs: usage.nowMs,
      label: usage.text(entry.instanceId, state).label,
    });
  if (isAvailabilityBlocking(state)) return { tone: "full", text: sentence() };
  if (state.kind === "exhausted") return { tone: "warn", text: sentence() };
  if (state.kind === "room" && state.tone !== "ok") return { tone: "warn", text: sentence() };
  return null;
}

const NO_MACHINE_SWITCHES: MachineAccountSwitches = new Map();
const NO_SWITCHES: ReadonlyMap<ProviderInstanceId, number> = new Map();

const TONE_TEXT: Record<AvailabilityText["tone"], string> = {
  muted: "text-muted-foreground",
  ok: "text-muted-foreground",
  warn: "text-warning-foreground",
  full: "text-destructive-foreground",
};

/**
 * What a model row reads: under an account-wide binding, the family window the
 * row's model also has (the account-wide room is the band's, not the row's).
 */
export function rowAvailability(state: ModelAvailability): ModelAvailability {
  if (state.kind !== "room" || !state.familyRoom) return state;
  const { familyRoom, ...room } = state;
  return { ...room, ...familyRoom };
}

/**
 * Which states a model row names. Room on an account-wide window belongs to the
 * account, not the model, so rows never repeat it; the band or the account line
 * says it once. Family windows, blocks and the denied, stale and unknown states
 * stay on the row. Providers that never report say so once, in the band.
 */
export function rowShowsAvailability(state: ModelAvailability, inProviderTab: boolean): boolean {
  if (state.kind === "room") return state.binding.scope === "model" || !!state.familyRoom;
  if (state.kind === "unreported" || state.kind === "perToken" || state.kind === "loading") {
    return !inProviderTab;
  }
  return true;
}

/** The status part of a model row's provider line: `62% left · resets in 2h 4m`. */
export function ModelRowAvailability({ text }: { readonly text: AvailabilityText }) {
  return (
    <span
      className={cn(
        "min-w-0 tabular-nums",
        // A reason must be read whole; plain readings may truncate.
        text.tone === "full" || text.tone === "warn" ? "line-clamp-2" : "truncate",
        TONE_TEXT[text.tone],
      )}
      data-model-usage-tone={text.tone}
    >
      {text.short}
    </span>
  );
}

/** A 12px ring filled clockwise by the share left; dashed when the read can't be relied on. */
export function MeterRing({
  percent,
  tone,
  dashed,
  chip,
}: {
  readonly percent: number | null;
  readonly tone: "ok" | "warn" | "full" | "muted";
  readonly dashed: boolean;
  readonly chip?: boolean | undefined;
}) {
  const left = Math.min(100, Math.max(0, percent ?? 0));
  return (
    <svg
      // Status fills colour the strokes; text classes stay on their -foreground pairs.
      className={cn(
        "size-3 shrink-0",
        tone === "full"
          ? "stroke-destructive"
          : tone === "warn"
            ? "stroke-warning"
            : "stroke-muted-foreground",
      )}
      viewBox="0 0 12 12"
      aria-hidden
      {...(chip ? { "data-model-chip-part": "usage-ring" } : {})}
    >
      {/* pathLength keeps the fill right whatever radius the CSS gives the ring. */}
      <circle
        cx="6"
        cy="6"
        r="4.75"
        pathLength={100}
        fill="none"
        strokeWidth="1.75"
        strokeOpacity={tone === "full" ? 1 : dashed ? 0.7 : 0.25}
        {...(dashed ? { strokeDasharray: "5 4" } : {})}
      />
      {percent === null || left === 0 || dashed ? null : (
        <circle
          cx="6"
          cy="6"
          r="4.75"
          pathLength={100}
          fill="none"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeDasharray={`${left} 100`}
          transform="rotate(-90 6 6)"
        />
      )}
    </svg>
  );
}

/** The ring, number and detail a meter draws for a state; null when it draws nothing. */
export function meterParts(
  state: ModelAvailability,
  text: AvailabilityText,
  input: { readonly nowMs: number; readonly nextOnLimit?: string | null },
): {
  readonly ring: {
    percent: number | null;
    tone: "ok" | "warn" | "full" | "muted";
    dashed: boolean;
  };
  readonly value: string;
  /** What a spent limit means for the next turn: `next on Opus 5.5`, `resets in 5d 23h`. */
  readonly detail: string | null;
} | null {
  switch (state.kind) {
    case "room":
      return {
        ring: { percent: state.leftPercent, tone: state.tone, dashed: false },
        value: `${state.leftPercent}%`,
        detail: null,
      };
    case "exhausted":
    case "denied": {
      // Extra usage still runs turns: amber, and never the word Limit.
      if (!isAvailabilityBlocking(state)) {
        return { ring: { percent: 0, tone: "warn", dashed: false }, value: "Extra", detail: null };
      }
      const resetsAt = state.kind === "exhausted" ? state.binding.resetsAt : state.resetsAt;
      const detail = input.nextOnLimit
        ? `next on ${input.nextOnLimit}`
        : resetsAt !== null && resetsAt > input.nowMs
          ? `resets in ${formatDuration(resetsAt - input.nowMs)}`
          : null;
      return { ring: { percent: 0, tone: "full", dashed: false }, value: "Limit", detail };
    }
    // A dashed ring and a word: the reading can't be vouched for, and says so.
    // A limit that reset since the read is good news, not a state to act on: the
    // chip shows no meter, and the tooltip and picker header say what happened.
    case "stale":
      if (state.resetSinceRead && !state.wasExhausted) return null;
      return {
        ring: { percent: null, tone: state.wasExhausted ? "warn" : "muted", dashed: true },
        value: state.wasExhausted
          ? "Limit?"
          : state.leftPercent === null || state.leftPercent >= 100
            ? "Old"
            : `~${state.leftPercent}%`,
        detail: null,
      };
    case "loading":
      return {
        ring: { percent: null, tone: "muted", dashed: true },
        value: "Checking",
        detail: null,
      };
    case "unknown":
      return {
        ring: { percent: null, tone: "muted", dashed: true },
        value: text.short,
        detail: null,
      };
    case "offline":
      return {
        ring: { percent: null, tone: "muted", dashed: true },
        value: "Offline",
        detail: null,
      };
    // No reader here or on any other machine knows the limit: a muted dashed
    // ring says so, rather than leaving the chip looking like it never asked.
    case "unreported":
      return {
        ring: { percent: null, tone: "muted", dashed: true },
        value: "Usage unknown",
        detail: null,
      };
    // Per token gets a tag, not a ring; a switched account shows nothing.
    case "perToken":
      return {
        ring: { percent: null, tone: "muted", dashed: false },
        value: "per token",
        detail: null,
      };
    default:
      return null;
  }
}

const RING_TONE_TEXT = {
  full: "text-destructive-foreground",
  warn: "text-warning-foreground",
  ok: "text-muted-foreground",
  muted: "text-muted-foreground",
} as const;

/**
 * The composer trigger's meter for the selected model. It names only what a
 * read supports: room, a reached limit, or an old read; a provider no reader
 * knows shows a muted dashed ring ("Usage unknown") rather than a guess. Its words reach assistive
 * technology through the trigger's name and description, so the meter itself
 * is hidden from them.
 */
export function ModelUsageMeter({
  state,
  text,
  nowMs = Date.now(),
  nextOnLimit,
  hideValueClassName,
  chip,
  ringPart = true,
}: {
  readonly state: ModelAvailability;
  readonly text: AvailabilityText;
  readonly nowMs?: number;
  readonly nextOnLimit?: string | null;
  /** Classes that hide the number when the composer is narrow; the ring stays. */
  readonly hideValueClassName?: string;
  /** The number is a part of an enclosing model chip, whose fit decides when it shows. */
  readonly chip?: boolean;
  /** False when the chip's usage button is the ring's part, so the ring is not one twice. */
  readonly ringPart?: boolean;
}) {
  const parts = meterParts(state, text, { nowMs, nextOnLimit: nextOnLimit ?? null });
  if (parts === null) return null;
  const { ring, value, detail } = parts;
  const perToken = state.kind === "perToken";
  // On a model chip the ring says how much is left; the number joins it only once it
  // matters (80% used, a limit, extra usage). The tooltip always has the sentence.
  const quiet = chip === true && !perToken && ring.tone !== "warn" && ring.tone !== "full";
  return (
    <span
      className="flex shrink-0 items-center gap-1 tabular-nums"
      data-model-usage-meter={state.kind}
      aria-hidden
    >
      {perToken ? null : <MeterRing {...ring} chip={chip === true && ringPart} />}
      {quiet ? null : (
        <span
          className={cn(
            "text-xs",
            perToken
              ? "rounded-sm border border-border px-1 text-muted-foreground"
              : // On a chip the ring carries the tone: the chip's pressed tint is too
                // close to the warning text color for it to stay readable.
                chip && ring.tone === "warn"
                ? "text-foreground"
                : RING_TONE_TEXT[ring.tone],
            hideValueClassName,
          )}
          {...(chip ? { "data-model-chip-part": "usage-value" } : {})}
        >
          {value}
        </span>
      )}
      {detail ? (
        <span
          className={cn("text-xs", RING_TONE_TEXT[ring.tone], hideValueClassName)}
          {...(chip ? { "data-model-chip-part": "usage-detail" } : {})}
        >
          · {detail}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The meter at the chip's leanest fit: a ring around the provider mark, so the
 * mark and the usage take the room of one icon. Out of flow, so it never adds
 * to the chip's width; the chip's CSS shows it only at the `icon` fit.
 */
export function ModelUsageMarkRing({
  state,
  text,
}: {
  readonly state: ModelAvailability;
  readonly text: AvailabilityText;
}) {
  const parts = meterParts(state, text, { nowMs: 0 });
  if (parts === null || state.kind === "perToken") return null;
  return (
    <span className="sws-model-mark-ring" data-model-mark-ring={state.kind} aria-hidden>
      <MeterRing {...parts.ring} />
    </span>
  );
}

function scopedLabel(window: ServerProviderUsageWindow): { label: string; family: string | null } {
  const family = windowModelScope(window);
  return { label: windowTitle(window), family };
}

// Share meter and reset columns across windows. On a narrow band the label gets its own line.
const BAND_LIST =
  "grid grid-cols-[minmax(0,5.5rem)_minmax(1.5rem,1fr)_minmax(0,max-content)_minmax(0,max-content)] gap-x-2 gap-y-1 @max-[18rem]/usage:grid-cols-[minmax(1.5rem,1fr)_minmax(0,max-content)_minmax(0,max-content)]";
const BAND_ROW = "col-span-full grid grid-cols-subgrid items-center gap-y-0.5";
const BAND_LABEL = "text-muted-foreground @max-[18rem]/usage:col-span-full";

/**
 * One window: label, bar of what is left, the value, and when it resets. An
 * untrusted read (old, or the probe failed) draws a faded bar and an
 * approximate value, never a firm number.
 */
function BandWindow({
  window,
  windows,
  usage,
  trusted,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly usage: ModelPickerUsage;
  readonly trusted: boolean;
}) {
  const { nowMs } = usage;
  const left = roomLeftPercent(window.usedPercent);
  const tone = trusted ? usageTone(left) : "ok";
  const resetAt = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  const resetKnown = Number.isFinite(resetAt) && resetAt > nowMs;
  const blocker = blockingWindow(window, windows, nowMs);
  const { label, family } = scopedLabel(window);
  const spent = window.usedPercent >= 100;
  const value = !trusted
    ? spent
      ? "Limit?"
      : `~${left}% left`
    : blocker
      ? "Blocked"
      : spent
        ? "Limit reached"
        : `${left}% left`;
  const reset = resetKnown ? formatDuration(resetAt - nowMs) : "";
  const reading = !trusted
    ? `${spent ? "limit reached" : `${left}% left`} when last read, too old to rely on`
    : blocker
      ? `${left}% left but blocked by the ${windowName(blocker)} limit`
      : value;
  const description = `${label}${family ? `, only ${family} models` : ", every model on this account"}: ${reading}${
    resetKnown ? `, resets ${usage.formatAt(resetAt)} (in ${reset})` : ""
  }`;
  return (
    <li
      className={BAND_ROW}
      aria-label={description}
      data-model-usage-window={window.id}
      data-scope={family ? "model" : "account"}
    >
      <span title={label} className={cn(BAND_LABEL, blocker && trusted && "opacity-70")}>
        {label}
      </span>
      <span
        className={cn("sws-usage-bar", !trusted && "opacity-45")}
        data-tone={blocker && trusted ? "blocked" : tone}
        aria-hidden
      >
        <span style={{ width: `${left}%` }} />
      </span>
      <span
        className={cn(
          "text-right tabular-nums",
          !reset && "col-span-2",
          blocker || !trusted
            ? "text-muted-foreground"
            : tone === "full"
              ? "text-destructive-foreground"
              : tone === "warn"
                ? "text-warning-foreground"
                : "text-foreground",
        )}
      >
        {value}
      </span>
      {reset ? (
        <span className="text-right text-muted-foreground tabular-nums">{reset}</span>
      ) : null}
    </li>
  );
}

/** A window whose reset passed since the read: its room is unknown until the next read. */
function ResetWindow({ window }: { readonly window: ServerProviderUsageWindow }) {
  const tx = useTx();
  return (
    <li
      className={BAND_ROW}
      aria-label={`${windowTitle(window)}: reset since the last read, not read since`}
      data-model-usage-window={window.id}
      data-reset-since-read="true"
    >
      <span className={BAND_LABEL}>{windowTitle(window)}</span>
      <span
        className="h-1.5 rounded-full border border-dashed border-muted-foreground/50"
        aria-hidden
      />
      <span className="col-span-2 text-right text-muted-foreground">
        {tx("Reset, not read since")}
      </span>
    </li>
  );
}

function readAgo(checkedAt: string | undefined, nowMs: number): string | null {
  const at = checkedAt === undefined ? Number.NaN : Date.parse(checkedAt);
  if (!Number.isFinite(at)) return null;
  const ms = nowMs - at;
  return ms < 60_000 ? "read just now" : `read ${formatDuration(ms)} ago`;
}

/**
 * The selected provider's usage above its model list: every live window with
 * what is left, which windows are shared by the whole account and which cap
 * one model family, and the machine the account is signed in on. States
 * without bars get one plain sentence.
 */
export function ModelPickerUsageBand({
  entry,
  usage,
  onSwitchAccount,
}: {
  readonly entry: ProviderInstanceEntry;
  readonly usage: ModelPickerUsage;
  /**
   * Opens the place where this provider's account is changed. Codex only: its
   * sign-in here is the command line's, which the Codex app does not share, so
   * the account shown can differ from the one that app uses.
   */
  readonly onSwitchAccount?: (() => void) | undefined;
}) {
  const tx = useTx();
  const [refreshState, setRefreshState] = useState<"idle" | "loading" | "failed">("idle");
  const state = usage.availability(entry.instanceId, null);
  // A reading borrowed from another machine draws its bars, as the ring does.
  const readOn = "readOn" in state ? state.readOn : undefined;
  const limits =
    (readOn ? usage.sharedLimits?.(entry.instanceId) : null) ?? entry.snapshot.usageLimits;
  const all = limits?.windows ?? [];
  const windows = all.filter((window) => isLiveWindow(window, usage.nowMs));
  const resetSinceRead = all.filter((window) => !isLiveWindow(window, usage.nowMs));
  // While the account switches, the windows on hand belong to the previous
  // account: show the sentence, never their numbers.
  const showBars =
    all.length > 0 &&
    state.kind !== "offline" &&
    state.kind !== "perToken" &&
    state.kind !== "switching";
  const heading = `${entry.displayName}${usage.machineLabel ? ` on ${usage.machineLabel}` : ""}${
    readOn ? ` · read on ${readOn}` : ""
  }`;
  const accountLine = accountEmailLine(entry.displayName, entry.snapshot);
  const switchAccount =
    accountLine !== null && codexSignInCanSwitch(entry.snapshot) ? onSwitchAccount : undefined;
  // The same read time the state is judged on.
  const ago = readAgo(limits?.nativeAllowanceObservedAt ?? limits?.checkedAt, usage.nowMs);
  const sentence = usage.text(entry.instanceId, state);
  const scopedOnly =
    state.kind === "unknown" &&
    state.reason === "noWindows" &&
    all.length > 0 &&
    all.every((window) => windowModelScope(window) !== null);
  const age = usage.nowMs - Date.parse(limits?.checkedAt ?? "");
  const trusted = scopedOnly
    ? age >= -60_000 && age <= USAGE_FRESH_MS
    : state.kind !== "stale" && state.kind !== "unknown";
  const tier =
    entry.snapshot.driver === "antigravity" &&
    state.kind !== "switching" &&
    state.kind !== "offline"
      ? limits?.planLabel
      : undefined;
  const isAccountWide = (window: ServerProviderUsageWindow) => windowModelScope(window) === null;
  const accountWide = windows.filter(isAccountWide);
  const scoped = windows.filter((window) => !isAccountWide(window));
  const accountReset = resetSinceRead.filter(isAccountWide);
  const scopedReset = resetSinceRead.filter((window) => !isAccountWide(window));
  return (
    <section
      className="@container/usage shrink-0 border-b border-border/70 px-3 pt-2 pb-2.5 text-xs leading-snug wrap-anywhere"
      aria-label={`${heading} usage`}
      data-model-picker-usage-band={state.kind}
    >
      <header className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 font-medium text-foreground">{heading}</span>
        {showBars && ago ? (
          <span
            className={cn(
              "ms-auto shrink-0 tabular-nums",
              state.kind === "stale" || (scopedOnly && !trusted)
                ? "text-warning-foreground"
                : "text-muted-foreground",
            )}
          >
            {ago}
          </span>
        ) : null}
      </header>
      {entry.snapshot.driver === "antigravity" &&
      entry.snapshot.installed &&
      entry.snapshot.auth.status === "authenticated" &&
      usage.connected &&
      usage.refreshQuota ? (
        <div className="mt-0.5 flex items-center gap-2">
          <button
            type="button"
            className="text-foreground underline underline-offset-2"
            disabled={refreshState === "loading"}
            onClick={async () => {
              setRefreshState("loading");
              try {
                const refreshed = await usage.refreshQuota?.(entry.instanceId);
                setRefreshState(refreshed ? "idle" : "failed");
              } catch {
                setRefreshState("failed");
              }
            }}
          >
            {tx(refreshState === "loading" ? "Refreshing quota…" : "Refresh quota")}
          </button>
          {refreshState === "failed" ? (
            <span role="status">{tx("Quota refresh failed.")}</span>
          ) : null}
        </div>
      ) : null}
      {tier ? <p className="mt-0.5 text-muted-foreground">{tier}</p> : null}
      {accountLine ? (
        <p className="mt-0.5 text-muted-foreground select-text" data-model-picker-band-account="">
          {accountLine}
          {switchAccount ? (
            <>
              {" · "}
              <button
                type="button"
                className="rounded-sm text-foreground underline underline-offset-2 outline-none select-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={switchAccount}
                data-model-picker-switch-account=""
              >
                {tx("Switch account")}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {switchAccount && isAvailabilityBlocking(state) ? (
        <p className="mt-0.5 text-muted-foreground" data-model-picker-account-source="">
          {tx(
            "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.",
          )}
        </p>
      ) : null}
      {showBars ? (
        <>
          <ul className={cn(BAND_LIST, "mt-1.5")} aria-label={tx("Shared by every model")}>
            {accountWide.map((window) => (
              <BandWindow
                key={window.id}
                window={window}
                windows={windows}
                usage={usage}
                trusted={trusted}
              />
            ))}
            {accountReset.map((window) => (
              <ResetWindow key={window.id} window={window} />
            ))}
          </ul>
          {scoped.length > 0 || scopedReset.length > 0 ? (
            <ul className={cn(BAND_LIST, "mt-1")} aria-label={tx("Limits for one model family")}>
              {scoped.map((window) => (
                <BandWindow
                  key={window.id}
                  window={window}
                  windows={windows}
                  usage={usage}
                  trusted={trusted}
                />
              ))}
              {scopedReset.map((window) => (
                <ResetWindow key={window.id} window={window} />
              ))}
            </ul>
          ) : null}
          {isAvailabilityBlocking(state) || (!trusted && !scopedOnly) ? (
            <p className={cn("mt-1.5", TONE_TEXT[sentence.tone])} role="note">
              {sentence.long}
            </p>
          ) : scopedOnly && !trusted ? (
            <p className="mt-1.5 text-warning-foreground" role="note">
              {tx("These readings are old; usage may have changed since. Refresh to read again.")}
            </p>
          ) : null}
        </>
      ) : (
        <p className={cn("mt-0.5", TONE_TEXT[sentence.tone])}>{sentence.long}</p>
      )}
    </section>
  );
}

/** While a turn runs, a pick changes the next message, not the one already running. */
export function ModelPickerRunningNote({
  runningLabel,
  pickLabel,
}: {
  readonly runningLabel: string;
  /** The pick when it differs from the running model; null when they match. */
  readonly pickLabel: string | null;
}) {
  const tx = useTx();
  return (
    <p
      className="shrink-0 border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground"
      data-model-picker-running-note={pickLabel ? "differs" : "same"}
    >
      {pickLabel ? (
        <>
          {renderRich(tx("{span} Your pick, {pickLabel}, starts with your next message."), {
            span: (
              <span className="text-foreground">
                {renderRich(tx("This turn stays on {runningLabel}."), {
                  runningLabel: runningLabel,
                })}
              </span>
            ),
            pickLabel: pickLabel,
          })}
        </>
      ) : (
        tx("Picks apply from your next message.")
      )}
    </p>
  );
}
