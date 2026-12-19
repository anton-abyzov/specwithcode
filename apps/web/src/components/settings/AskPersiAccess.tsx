import { screenShareControlListName } from "@specweave-studio/contracts";
import type {
  LiveAgentPermissionName,
  LiveAgentPermissionReport,
  LiveAgentPermissionState,
} from "@specweave-studio/shared/liveAgent/protocol";
import { EarIcon, EyeIcon, KeyboardIcon, MousePointer2Icon, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { reducedMotion } from "./askPersiMotion";
import { speechGrantMet, type AppleSpeechRole } from "./speechAccess";

export type AccessGroupId = "act" | "see" | "hear" | "stop";

type GroupSpec = {
  readonly id: AccessGroupId;
  readonly title: string;
  readonly purpose: string;
  /**
   * What macOS calls the switch, so the reader can find it in System Settings. Act's list has
   * another name on macOS 27 and later; the permission report says which this Mac uses.
   */
  readonly macName: string;
  readonly names: readonly LiveAgentPermissionName[];
  readonly Icon: LucideIcon;
};

/** The three things Ask Persi asks macOS for, in the order the page lists them. */
export const ACCESS_GROUPS: readonly GroupSpec[] = [
  {
    id: "act",
    title: "Act",
    purpose: "Click, type and press keys for you, only when you ask.",
    macName: "Device Control and Data Access",
    names: ["accessibility"],
    Icon: MousePointer2Icon,
  },
  {
    id: "see",
    title: "See",
    purpose: "See your screen while it helps, so it knows where to click.",
    macName: "Screen Recording",
    names: ["screen"],
    Icon: EyeIcon,
  },
  {
    id: "hear",
    title: "Hear",
    purpose: "Hear spoken requests. Choose where speech becomes text in Voice.",
    macName: "Microphone and Speech Recognition",
    names: ["microphone", "speech"],
    Icon: EarIcon,
  },
];

/** Only when Accessibility cannot run the stop keys: Esc twice must work from any app. */
const STOP_GROUP: GroupSpec = {
  id: "stop",
  title: "Stop keys",
  purpose: "Hear Esc pressed twice in any app, so you can always stop it.",
  macName: "Input Monitoring",
  names: ["inputMonitoring"],
  Icon: KeyboardIcon,
};

export interface AccessGroup {
  readonly spec: GroupSpec;
  /** The list's name as this Mac's System Settings shows it. */
  readonly macName: string;
  /** Every permission in it was read as allowed. Never true before a reading. */
  readonly granted: boolean;
  /** None of its permissions is needed to start; it can wait. */
  readonly optional: boolean;
  /** The first permission still to allow, and what macOS said about it. */
  readonly pending: {
    readonly name: LiveAgentPermissionName;
    readonly state: LiveAgentPermissionState;
  } | null;
  /** Permissions in it already allowed, when it needs more than one. */
  readonly done: readonly LiveAgentPermissionName[];
  /**
   * Hear with OpenAI speech: Speech Recognition is only the backup, so Hear is allowed with the
   * Microphone alone. Its state while not allowed, so the row can still offer it, marked optional.
   */
  readonly backup?: LiveAgentPermissionState;
}

const allowed = (state: LiveAgentPermissionState | undefined) =>
  state === "granted" || state === "notRequired";

/**
 * Act, See and Hear from one reading of macOS. Without a reading nothing is allowed and nothing
 * is counted: the page never claims a permission it did not read.
 */
export function accessSummary(
  report: LiveAgentPermissionReport | null,
  speechRole: AppleSpeechRole = "required",
) {
  const group = (spec: GroupSpec): AccessGroup => {
    // As OpenAI's backup, Speech Recognition never holds Hear back.
    const backup = spec.id === "hear" && speechRole === "backup";
    const met = (name: LiveAgentPermissionName) =>
      backup && name === "speech"
        ? speechGrantMet(speechRole, report?.permissions.speech)
        : allowed(report?.permissions[name]);
    const first = report ? spec.names.find((name) => !met(name)) : spec.names[0];
    // The local speech model needs no Speech Recognition: the Hear row never names it then.
    const localSpeech = spec.id === "hear" && report?.permissions.speech === "notRequired";
    return {
      spec,
      macName:
        spec.id === "act"
          ? screenShareControlListName(report?.controlList)
          : localSpeech || backup
            ? "Microphone"
            : spec.macName,
      granted: !!report && spec.names.every(met),
      optional: !!report && !spec.names.some((name) => report.required.includes(name)),
      pending: report && first ? { name: first, state: report.permissions[first] } : null,
      done: report
        ? spec.names.filter(
            (name) =>
              allowed(report.permissions[name]) &&
              !(localSpeech && name === "speech") &&
              !(backup && name === "speech"),
          )
        : [],
      ...(backup && report && !allowed(report.permissions.speech)
        ? { backup: report.permissions.speech }
        : {}),
    };
  };
  const groups = ACCESS_GROUPS.map(group);
  const denied = (g: ReturnType<typeof group>) => !g.granted && g.pending?.state === "denied";
  // Input Monitoring is shown only when it is needed and Accessibility cannot cover it.
  const stopNeeded =
    !!report &&
    report.required.includes("inputMonitoring") &&
    !allowed(report.permissions.inputMonitoring) &&
    (!report.required.includes("accessibility") || allowed(report.permissions.accessibility));
  const stop = stopNeeded ? group(STOP_GROUP) : null;
  return {
    read: !!report,
    groups,
    stop,
    allowed: groups.filter((g) => g.granted).length,
    /** How many macOS turned down, the Stop keys row included: the count says so in a warning tone. */
    blocked: groups.filter(denied).length + (stop !== null && denied(stop) ? 1 : 0),
    total: groups.length,
    /** What starting needs is allowed, as macOS reported it. */
    ready: !!report?.ready,
    all: !!report?.ready && groups.every((g) => g.granted),
  };
}

/** A tick that draws itself once, as macOS reports the grant. Whole at once with reduced motion. */
export function Tick() {
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    const el = path.current;
    if (!el || typeof el.animate !== "function" || reducedMotion()) return;
    el.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
      duration: 300,
      easing: "cubic-bezier(.2,.7,.3,1)",
    });
  }, []);
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none">
      <circle cx="8" cy="8" r="7.2" fill="currentColor" opacity=".14" />
      <path
        ref={path}
        d="m4.6 8.3 2.3 2.3 4.5-4.9"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray="1 1"
      />
    </svg>
  );
}

const PART_NAMES: Partial<Record<LiveAgentPermissionName, string>> = {
  microphone: "Microphone",
  speech: "Speech Recognition",
};

const CAN_DRAG = new Set<LiveAgentPermissionName>(["accessibility", "screen", "inputMonitoring"]);

/** One row: what it is for, what macOS calls it, and the one way forward. Allowed rows stay. */
export function AccessRow({
  group,
  busy,
  host,
  paneOpened,
  canRelaunch,
  onAllow,
  onReveal,
  onRelaunch,
}: {
  group: AccessGroup;
  busy: boolean;
  host: string;
  /** System Settings was opened for this row and macOS has not reported the grant yet. */
  paneOpened: boolean;
  canRelaunch: boolean;
  onAllow: (name: LiveAgentPermissionName) => void;
  onReveal: (name: LiveAgentPermissionName) => void;
  onRelaunch: () => void;
}) {
  const tx = useTx();
  const { spec, granted, pending, optional } = group;
  const state = pending?.state;
  const Icon = spec.Icon;
  const list = tx(pending ? (PART_NAMES[pending.name] ?? group.macName) : group.macName);
  // Turned off before, or a list macOS opens on its own page: the button names where it goes.
  const opensSettings = state === "denied" || (state === "missing" && paneOpened);
  const denied = state === "denied" && !granted;
  const note =
    state === "relaunch"
      ? tx("Quit and reopen {host} to apply this change.", { host })
      : state === "restricted"
        ? tx("Blocked by this Mac’s administrator.")
        : paneOpened && pending
          ? CAN_DRAG.has(pending.name)
            ? tx("Switch on {host} in {list}. If it is missing, drag it in from the card.", {
                host,
                list,
              })
            : tx("Switch on {host} in {list} in System Settings, then come back.", { host, list })
          : denied
            ? tx("macOS blocked this. Switch on {host} in {list} in System Settings.", {
                host,
                list,
              })
            : null;
  return (
    <div
      data-access={spec.id}
      data-granted={granted || undefined}
      className={cn(
        "rounded-xl border bg-background/80 px-3.5 py-3 text-left shadow-xs motion-safe:transition-colors motion-safe:duration-300",
        granted && "border-success/30 bg-success/5",
        denied && "border-warning/40 bg-warning/8",
      )}
      data-denied={denied || undefined}
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-lg motion-safe:transition-colors motion-safe:duration-300",
            granted ? "bg-success/12 text-success-foreground" : "bg-primary/10 text-primary",
          )}
        >
          <Icon aria-hidden className="size-4.5" strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-semibold">{tx(spec.title)}</span>
            <span className="text-xs text-muted-foreground">{tx(group.macName)}</span>
            {optional && !granted && (
              <span className="text-xs text-muted-foreground">· {tx("Optional")}</span>
            )}
          </div>
          <p className="mt-0.5 text-compact text-muted-foreground">{tx(spec.purpose)}</p>
          {!granted && pending && group.done.length > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {tx("{done} is allowed. {next} is next.", {
                done: tx(PART_NAMES[group.done[0]!] ?? group.done[0]!),
                next: tx(PART_NAMES[pending.name] ?? pending.name),
              })}
            </p>
          )}
        </div>
        {granted ? (
          <span
            role="status"
            className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-success-foreground"
          >
            <Tick />
            {tx("Allowed")}
          </span>
        ) : !pending ? (
          <span className="shrink-0 text-sm text-muted-foreground">{tx("Not checked")}</span>
        ) : state === "relaunch" ? (
          canRelaunch && (
            <Button size="sm" disabled={busy} onClick={onRelaunch}>
              {tx("Quit and reopen")}
            </Button>
          )
        ) : state === "restricted" ? null : (
          <Button
            // Hear can move from Microphone to Speech Recognition. Retire the old button so
            // the dialog resets focus as it does when any other permission is granted.
            key={pending.name}
            size="sm"
            variant={opensSettings ? "outline" : "default"}
            disabled={busy}
            onClick={() => onAllow(pending.name)}
          >
            {opensSettings ? tx("Open System Settings") : tx("Allow")}
          </Button>
        )}
      </div>
      {group.backup && group.backup !== "restricted" && (
        <div
          data-access-backup="speech"
          className="mt-2.5 flex flex-wrap items-center gap-x-2 border-t pt-2.5 text-sm text-muted-foreground"
        >
          <span className="min-w-0 flex-1">
            {tx("Speech Recognition · Optional. The backup when OpenAI can’t hear you.")}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onAllow("speech")}
          >
            {group.backup === "denied" ? tx("Open System Settings") : tx("Allow")}
          </Button>
        </div>
      )}
      {note && (
        <div
          className={cn(
            "mt-2.5 flex flex-wrap items-center gap-x-1 border-t pt-2.5 text-sm text-muted-foreground",
            denied && "border-warning/30 text-warning-foreground",
          )}
        >
          <span role={denied ? "status" : undefined}>{note}</span>
          {pending && CAN_DRAG.has(pending.name) && (
            <Button
              size="sm"
              variant="link"
              className="h-auto px-1"
              disabled={busy}
              onClick={() => onReveal(pending.name)}
            >
              {tx("Show in Finder")}
            </Button>
          )}
          {state === "relaunch" && (
            <Button
              size="sm"
              variant="link"
              className="h-auto px-1"
              disabled={busy}
              onClick={() => onAllow(pending!.name)}
            >
              {tx("Open System Settings")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** "2 of 3 allowed", only from a reading. */
export function AccessCount({ summary }: { summary: ReturnType<typeof accessSummary> }) {
  const tx = useTx();
  return (
    <span
      data-count={summary.read ? summary.allowed : undefined}
      className={cn(
        "rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums",
        summary.all
          ? "bg-success/12 text-success-foreground"
          : summary.blocked > 0
            ? "bg-warning/10 text-warning-foreground"
            : "bg-muted text-muted-foreground",
      )}
    >
      {summary.read
        ? summary.blocked > 1
          ? tx("{count} of {total} allowed, {blocked} blocked", {
              count: String(summary.allowed),
              total: String(summary.total),
              blocked: String(summary.blocked),
            })
          : summary.blocked === 1
            ? tx("{count} of {total} allowed, one blocked", {
                count: String(summary.allowed),
                total: String(summary.total),
              })
            : tx("{count} of {total} allowed", {
                count: String(summary.allowed),
                total: String(summary.total),
              })
        : tx("Not checked yet")}
    </span>
  );
}
