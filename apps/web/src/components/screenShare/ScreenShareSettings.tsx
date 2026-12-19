/**
 * Settings > Machines: screen sharing for the machine this app runs on (1490).
 *
 * Everything here goes through the desktop bridge to this machine's own app
 * and nowhere else: the switch is turned on only at the machine itself, and no
 * window, browser tab or other machine has a way to it. A page with no bridge
 * shows where to go instead of a control.
 */
import {
  SCREEN_SHARE_UNLOCK_GRANT_ID_PREFIX,
  type ScreenShareAuditEntry,
  type ScreenShareEndReason,
  type ScreenShareLocalState,
  screenShareControlListName,
} from "@specweave-studio/contracts";
import { EyeIcon, ShieldAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { useTx } from "../../i18n";
import {
  formatDayAwareTimestamp,
  formatRelativeTimeLabel,
  formatShortTimestamp,
  parseTimestampDate,
} from "../../timestampFormat";
import { SettingsSection } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { DeviceName, deviceNameText } from "../devices/DeviceName";

const SECTION_TITLE = "Screen sharing";
const SESSIONS_SHOWN = 8;
const ROW = "px-3 py-3 sm:px-4";

/** Why a session was not shown or ended, as this machine's own list says it. */
const REASON_HERE: Readonly<Partial<Record<ScreenShareEndReason, string>>> = {
  off: "sharing was off",
  busy: "another view was open",
  cooldown: "asked too often",
  no_permission: "no Screen Recording permission",
  denied: "denied here",
  prompt_timeout: "nobody answered",
  stopped_at_machine: "stopped here",
  viewer_ended: "ended by the device",
  viewer_silent: "the device went quiet",
  time_limit: "2 hour limit",
  device_removed: "device removed",
  handshake_failed: "secure session failed",
  protocol_error: "ended to be safe",
  banner_lost: "the notice could not be shown",
  app_quit: "the app was closed",
  turned_off: "sharing was turned off",
  wrong_code: "wrong code",
  grant_removed: "device removed here",
  no_host: "connection lost",
  host_refused: "this machine's server refused the app",
  host_replaced: "another program took the link",
};

/**
 * 1958 (AC-76): what Can unlock means, word for word as the consent prompt at
 * this Mac says it.
 */
export const SCREEN_SHARE_UNLOCK_SENTENCE =
  "It can also type this Mac's login password at the lock screen to unlock it. That password also opens the keychain and FileVault. Persi never keeps it.";

/** 1958: a Can unlock change made here, outside any session, has an entry of its own. */
const isUnlockGrantEntry = (entry: ScreenShareAuditEntry): boolean =>
  entry.id.startsWith(SCREEN_SHARE_UNLOCK_GRANT_ID_PREFIX) && entry.lock !== undefined;

/**
 * 1958: what happened at the lock screen in one session, in a few words. Kinds
 * only: the list never holds anything about the password. `warn` when the Mac
 * was meant to lock again and did not.
 */
const lockSummary = (
  entry: ScreenShareAuditEntry,
): { readonly parts: ReadonlyArray<string>; readonly warn: boolean } | null => {
  const events = new Set((entry.lock ?? []).map((item) => item.event));
  const parts = [
    events.has("unlock_grant_added") ? "Can unlock turned on" : undefined,
    events.has("unlock_grant_removed") ? "Can unlock turned off" : undefined,
    events.has("unlock_ok")
      ? "unlocked this Mac"
      : events.has("unlock_failed")
        ? "could not unlock this Mac"
        : undefined,
    events.has("relock_failed")
      ? "could not lock this Mac again"
      : events.has("relocked")
        ? "locked this Mac again"
        : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? null : { parts, warn: events.has("relock_failed") };
};

const sessionOutcome = (entry: ScreenShareAuditEntry): string =>
  isUnlockGrantEntry(entry)
    ? entry.outcome === "refused"
      ? "Can unlock turned off here"
      : "Can unlock turned on here"
    : entry.outcome === "refused"
      ? "Not shown"
      : entry.outcome === "allowed_once"
        ? "Allowed once"
        : entry.outcome === "allowed_always"
          ? "Allowed, now always"
          : "Always allowed";

const sameCalendarDay = (aIso: string, bIso: string): boolean => {
  const a = parseTimestampDate(aIso);
  const b = parseTimestampDate(bIso);
  return (
    a !== null &&
    b !== null &&
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
};

const sessionTimes = (entry: ScreenShareAuditEntry, tx: ReturnType<typeof useTx>): string => {
  if (entry.startedAt !== undefined) {
    const start = formatDayAwareTimestamp(entry.startedAt, "locale");
    if (entry.endedAt !== undefined) {
      const end = sameCalendarDay(entry.startedAt, entry.endedAt)
        ? formatShortTimestamp(entry.endedAt, "locale")
        : formatDayAwareTimestamp(entry.endedAt, "locale");
      if (start !== "" && end !== "") return tx("{start} to {end}", { start, end });
    }
    if (start !== "") return tx("Started {start}", { start });
  }
  const at = entry.endedAt ?? entry.at;
  return formatDayAwareTimestamp(at, "locale") || formatRelativeTimeLabel(entry.at);
};

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className={`flex items-start gap-3 ${ROW}`} data-screen-share-notice="">
      <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">{children}</p>
    </div>
  );
}

function ShortId({ id }: { id: string }) {
  return id === "" ? null : (
    <span className="shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-xs font-normal text-muted-foreground">
      {id}
    </span>
  );
}

export interface ScreenShareSettingsViewProps {
  /**
   * `here`: this window belongs to the app on this machine. `elsewhere`: a
   * browser tab or another machine's page, which has no way to the switch.
   */
  place: "here" | "elsewhere";
  /** Null until the app answered. */
  state: ScreenShareLocalState | null;
  /** A change is under way: the system may be asking for Touch ID or the password. */
  busy: boolean;
  onSetEnabled: (enabled: boolean) => void;
  onRemoveGrant: (thumbprint: string) => void;
  /**
   * 1958: Can unlock on or off for a device that may control this screen.
   * Turning it on asks for Touch ID or the password. Absent on an app without it.
   */
  onSetUnlock?: ((thumbprint: string, on: boolean) => void) | undefined;
  /** Opens macOS's list that gives the app control, asking first where the system prompt has not been answered. */
  onOpenAccessibility?: (() => void) | undefined;
  /**
   * Clears this app's entry in that list and asks again: a switch macOS kept
   * for another build reads as on while this app is still refused.
   */
  onResetAccessibility?: (() => Promise<void>) | undefined;
  /** Shows macOS's Screen Recording prompt the first time, then its pane (1519). */
  onOpenScreenRecording?: (() => void) | undefined;
  /** Quits and reopens the app, which macOS needs before a new Screen Recording grant applies. */
  onRelaunch?: (() => void) | undefined;
}

type ResetState =
  | { readonly kind: "idle" | "busy" | "done" }
  | { readonly kind: "failed"; readonly error: string };

/**
 * Whether a device could control this screen: the app turned on in macOS's
 * list (Device Control and Data Access, Accessibility on older macOS), and
 * the input helper in this build (1519). Shown once the app checked.
 */
function ControlReadiness({
  blocked,
  list,
  wasAllowed,
  onOpenAccessibility,
  onResetAccessibility,
}: {
  readonly blocked: string | null;
  readonly list: string | undefined;
  /** Allowed on another version of the app and refused on this one: the switch is likely stale. */
  readonly wasAllowed: boolean;
  readonly onOpenAccessibility: (() => void) | undefined;
  readonly onResetAccessibility: (() => Promise<void>) | undefined;
}) {
  const tx = useTx();
  const permission = screenShareControlListName(list);
  const [reset, setReset] = useState<ResetState>({ kind: "idle" });
  const resetNow =
    onResetAccessibility === undefined
      ? undefined
      : () => {
          setReset({ kind: "busy" });
          void onResetAccessibility().then(
            () => setReset({ kind: "done" }),
            (error: unknown) =>
              setReset({
                kind: "failed",
                error: error instanceof Error ? error.message : String(error),
              }),
          );
        };
  return (
    <div
      className={`flex flex-wrap items-start gap-x-4 gap-y-2 ${ROW}`}
      data-screen-share-control-ready={blocked ?? "ready"}
      data-screen-share-control-list={list}
    >
      <div className="min-w-0 flex-1 basis-72">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {tx("Control from your devices")}
          {blocked === null ? (
            <Badge variant="success" size="sm">
              {tx("Allowed")}
            </Badge>
          ) : (
            <Badge variant="warning" size="sm">
              {blocked === "accessibility" ? tx("Not allowed in macOS") : tx("Not available")}
            </Badge>
          )}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {blocked === null
            ? tx(
                "A device viewing this screen can ask to click and type here. Someone at this machine still allows it.",
              )
            : blocked === "accessibility"
              ? tx(
                  "Devices can view this screen but not click or type here. Turn on Persi in System Settings > Privacy & Security > {permission}. A view that is open gets Request control within about 15 seconds.",
                  { permission },
                )
              : tx(
                  "This version of Persi cannot be controlled from another device. Update Persi on this machine.",
                )}
        </p>
        {blocked === "accessibility" ? (
          <p
            className={`mt-1 text-xs ${wasAllowed ? "text-warning-foreground" : "text-muted-foreground"}`}
            data-screen-share-control-stale={wasAllowed ? "likely" : ""}
          >
            {wasAllowed
              ? tx(
                  "Control worked here on an earlier version of Persi, so the switch in {permission} likely still reads as on for that version.",
                  { permission },
                )
              : tx("Already on there?")}{" "}
            {resetNow === undefined
              ? tx(
                  "Turn Persi off and on again in the list. If control is still refused, select Persi, remove it with the minus button, then add it again with the plus button.",
                )
              : tx(
                  "Turn Persi off and on again in the list. If control is still refused, click Reset and ask again, or remove Persi with the minus button and add it again with the plus button.",
                )}
          </p>
        ) : null}
        {reset.kind === "done" && blocked === "accessibility" ? (
          <p className="mt-1 text-xs" role="status" data-screen-share-control-reset="done">
            {tx("Reset. Turn on Persi in the list System Settings opened.")}
          </p>
        ) : null}
        {reset.kind === "failed" ? (
          <p
            className="mt-1 text-xs text-destructive-foreground"
            role="alert"
            data-screen-share-control-reset="failed"
          >
            {tx(
              "Could not reset: {error}. In the list, remove Persi with the minus button, then add it again with the plus button.",
              { error: reset.error },
            )}
          </p>
        ) : null}
      </div>
      {blocked === "accessibility" ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          {onOpenAccessibility === undefined ? null : (
            <Button
              size="compact"
              variant="outline"
              onClick={onOpenAccessibility}
              data-screen-share-open-accessibility=""
            >
              {tx("Open System Settings")}
            </Button>
          )}
          {resetNow === undefined ? null : (
            <Button
              size="compact"
              variant="outline"
              disabled={reset.kind === "busy"}
              onClick={resetNow}
              data-screen-share-reset-accessibility=""
            >
              {tx("Reset and ask again")}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Whether this Mac lets the app record its screen (1519). macOS applies a new
 * grant only after the app is reopened. Never advised: removing the entry with
 * the minus button, which can stop macOS asking again until a restart.
 */
function ScreenRecordingReadiness({
  allowed,
  pending = false,
  onOpen,
  onRelaunch,
}: {
  readonly allowed: boolean;
  /** Allowed in macOS since the app started: it applies once the app is reopened. */
  readonly pending?: boolean;
  readonly onOpen: (() => void) | undefined;
  readonly onRelaunch: (() => void) | undefined;
}) {
  const tx = useTx();
  return (
    <div
      className={`flex flex-wrap items-start gap-x-4 gap-y-2 ${ROW}`}
      data-screen-share-recording-ready={allowed ? "ready" : pending ? "pending" : "blocked"}
    >
      <div className="min-w-0 flex-1 basis-72">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {tx("Show this screen")}
          <Badge variant={allowed ? "success" : "warning"} size="sm">
            {allowed
              ? tx("Allowed")
              : pending
                ? tx("Allowed, reopen to apply")
                : tx("Not allowed in macOS")}
          </Badge>
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {allowed
            ? tx("macOS lets Persi record this screen, so a device can view it.")
            : pending
              ? tx(
                  "macOS now lets Persi record this screen. It takes effect when Persi is quit and reopened.",
                )
              : tx(
                  "Nothing can be shown until Persi may record this screen. Turn it on in System Settings > Privacy & Security > Screen & System Audio Recording, then quit and reopen Persi. Already on? Turn it off and on again, then quit and reopen.",
                )}
        </p>
      </div>
      {allowed ? null : (
        <div className="flex shrink-0 flex-wrap gap-2">
          {onOpen === undefined || pending ? null : (
            <Button
              size="compact"
              variant="outline"
              onClick={onOpen}
              data-screen-share-open-recording=""
            >
              {tx("Open System Settings")}
            </Button>
          )}
          {onRelaunch === undefined ? null : (
            <Button
              size="compact"
              variant="outline"
              onClick={onRelaunch}
              data-screen-share-relaunch=""
            >
              {tx("Quit and reopen")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function ScreenShareSettingsView({
  place,
  state,
  busy,
  onSetEnabled,
  onRemoveGrant,
  onSetUnlock,
  onOpenAccessibility,
  onResetAccessibility,
  onOpenScreenRecording,
  onRelaunch,
}: ScreenShareSettingsViewProps) {
  const tx = useTx();
  const [showAllSessions, setShowAllSessions] = useState(false);
  if (place === "elsewhere")
    return (
      <SettingsSection id="screen-sharing" title={tx(SECTION_TITLE)}>
        <p className={`text-sm text-muted-foreground ${ROW}`} data-screen-share-elsewhere="">
          {tx(
            "Turn this on at that machine. Screen sharing is switched on only in the Persi app on the machine whose screen is shown, by a person at it.",
          )}
        </p>
      </SettingsSection>
    );
  if (state === null)
    return (
      <SettingsSection id="screen-sharing" title={tx(SECTION_TITLE)}>
        <p className={`text-sm text-muted-foreground ${ROW}`}>{tx("Checking…")}</p>
      </SettingsSection>
    );
  if (!state.supported)
    return (
      <SettingsSection id="screen-sharing" title={tx(SECTION_TITLE)}>
        <p className={`text-sm text-muted-foreground ${ROW}`} data-screen-share-unsupported="">
          {tx(
            "This machine cannot show its screen yet. Screen sharing needs the Persi app on a Mac.",
          )}
        </p>
      </SettingsSection>
    );

  const hasMoreSessions = state.audit.length > SESSIONS_SHOWN;
  const sessions = showAllSessions ? state.audit : state.audit.slice(0, SESSIONS_SHOWN);
  // Each device once, with what it may do: view, control, or both (1519).
  const devices = [...state.grants, ...(state.controlGrants ?? [])]
    .filter(
      (grant, index, all) =>
        all.findIndex((other) => other.thumbprint === grant.thumbprint) === index,
    )
    .map((grant) => ({
      grant,
      view: state.grants.find((other) => other.thumbprint === grant.thumbprint),
      control: state.controlGrants?.find((other) => other.thumbprint === grant.thumbprint),
      unlock: state.unlockGrants?.find((other) => other.thumbprint === grant.thumbprint),
    }));
  return (
    <SettingsSection
      id="screen-sharing"
      title={tx(SECTION_TITLE)}
      headerAction={
        state.active ? (
          <Badge variant="success" size="sm">
            {tx("Being viewed")}
          </Badge>
        ) : null
      }
    >
      <div className="divide-y divide-border/60" data-screen-share-settings="">
        <div className={`flex items-start gap-4 ${ROW}`}>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium" id="screen-share-switch-label">
              {tx("Let your approved devices view this machine's screen")}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {tx(
                "Off until you turn it on here. Turning it on asks for Touch ID or your password. A device's first view is allowed by someone at this machine, and a notice stays on screen the whole time it is viewed. Viewing is view only. A device can click and type here only after someone at this machine allows control for it, with Touch ID.",
              )}
            </p>
          </div>
          <Switch
            aria-labelledby="screen-share-switch-label"
            checked={state.enabled}
            disabled={busy}
            onCheckedChange={(checked) => onSetEnabled(checked)}
            data-screen-share-switch=""
          />
        </div>

        <ScreenRecordingReadiness
          allowed={state.screenRecording}
          pending={state.screenRecordingPending === true}
          onOpen={onOpenScreenRecording}
          onRelaunch={onRelaunch}
        />

        {state.controlBlocked === undefined ? null : (
          <ControlReadiness
            // A new answer from the Mac starts the row afresh: no reset note outlives what it was about.
            key={state.controlBlocked ?? "ready"}
            blocked={state.controlBlocked}
            list={state.controlList}
            wasAllowed={state.controlWasAllowed === true}
            onOpenAccessibility={onOpenAccessibility}
            onResetAccessibility={onResetAccessibility}
          />
        )}

        {state.storeHealthy ? null : (
          <Notice>
            {tx(
              "The saved screen sharing settings on this machine could not be read. Sharing is off and every device is asked again until you turn it on.",
            )}
          </Notice>
        )}
        {state.storeWritable ? null : (
          <Notice>
            {tx(
              "Screen sharing could not save a change on this machine. A choice you just made may not have been kept, and a session that cannot be listed does not start.",
            )}
          </Notice>
        )}
        {state.link === "refused" || state.link === "replaced" ? (
          <Notice>
            {tx(
              "Another program holds this machine's screen sharing link, so no device can view this screen through Persi right now. The app tries again every minute. If you did not start that program, turn screen sharing off.",
            )}
          </Notice>
        ) : null}

        {state.active ? (
          <div className={`flex items-center gap-3 ${ROW}`} data-screen-share-active="">
            <EyeIcon className="size-4 shrink-0 text-success-foreground" aria-hidden />
            <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm">
              <span>
                {tx(
                  state.active.controlling === true
                    ? "{device} is controlling this screen, viewing since {when}."
                    : "{device} is viewing this screen, since {when}.",
                  {
                    device: deviceNameText(state.active.label, state.active.machine),
                    when: formatRelativeTimeLabel(state.active.startedAt),
                  },
                )}
              </span>
              <ShortId id={state.active.shortId} />
            </p>
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={busy}
              onClick={() => onSetEnabled(false)}
            >
              {tx("Stop and turn off")}
            </Button>
          </div>
        ) : null}

        <div className={`space-y-2 ${ROW}`} data-screen-share-grants="">
          <p className="text-xs font-medium text-foreground">{tx("Always allowed devices")}</p>
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tx(
                "None. Each device asks at this machine before it views, until you choose Always allow for it.",
              )}
            </p>
          ) : (
            <ul className="space-y-2">
              {devices.map(({ grant, view, control, unlock }) => (
                <li
                  key={grant.thumbprint}
                  className="flex items-start gap-3"
                  data-screen-share-grant={grant.shortId}
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <DeviceName label={grant.label} machine={grant.machine} />
                      <ShortId id={grant.shortId} />
                    </p>
                    {view ? (
                      <p className="text-xs text-muted-foreground">
                        {tx("Allowed {allowed}, last viewed {viewed}. Ends after 30 days unused.", {
                          allowed: formatRelativeTimeLabel(view.grantedAt),
                          viewed: formatRelativeTimeLabel(view.lastUsedAt),
                        })}
                      </p>
                    ) : null}
                    {control ? (
                      <p
                        className="text-xs text-warning-foreground"
                        data-screen-share-control-grant=""
                      >
                        {tx(
                          "May also control this screen with nobody here, last {used}. Ends after 30 days unused.",
                          { used: formatRelativeTimeLabel(control.lastUsedAt) },
                        )}
                      </p>
                    ) : null}
                    {control ? (
                      <div className="mt-2 flex items-start gap-3" data-screen-share-unlock-row="">
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-xs font-medium text-foreground"
                            id={`screen-share-unlock-${grant.thumbprint}`}
                          >
                            {tx("Can unlock this Mac")}
                          </p>
                          <p
                            className="text-xs text-muted-foreground"
                            id={`screen-share-unlock-note-${grant.thumbprint}`}
                          >
                            {tx(SCREEN_SHARE_UNLOCK_SENTENCE)}
                          </p>
                          {unlock ? (
                            <p
                              className="text-xs text-muted-foreground"
                              data-screen-share-unlock-used=""
                            >
                              {tx("Last used {used}. Ends after 30 days unused.", {
                                used: formatRelativeTimeLabel(unlock.lastUsedAt),
                              })}
                            </p>
                          ) : null}
                        </div>
                        <Switch
                          aria-labelledby={`screen-share-unlock-${grant.thumbprint}`}
                          aria-describedby={`screen-share-unlock-note-${grant.thumbprint}`}
                          checked={unlock !== undefined}
                          disabled={busy || onSetUnlock === undefined}
                          onCheckedChange={(on) => onSetUnlock?.(grant.thumbprint, on)}
                          data-screen-share-unlock-grant=""
                        />
                      </div>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => onRemoveGrant(grant.thumbprint)}
                  >
                    {tx("Remove")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={`space-y-2 ${ROW}`} data-screen-share-sessions="">
          <p className="text-xs font-medium text-foreground">{tx("Recent sessions")}</p>
          {sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tx("No device has asked yet.")}</p>
          ) : (
            <>
              <ul
                className={
                  showAllSessions ? "max-h-96 space-y-1.5 overflow-y-auto pr-1" : "space-y-1.5"
                }
              >
                {sessions.map((entry) => {
                  const lock = isUnlockGrantEntry(entry) ? null : lockSummary(entry);
                  const reason = entry.reason === undefined ? undefined : REASON_HERE[entry.reason];
                  return (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
                      data-screen-share-session={entry.outcome}
                    >
                      <DeviceName label={entry.label} machine={entry.machine} />
                      <ShortId id={entry.shortId} />
                      <span
                        className={
                          entry.outcome === "refused"
                            ? "text-muted-foreground"
                            : "text-success-foreground"
                        }
                      >
                        {tx(sessionOutcome(entry))}
                        {entry.control !== undefined && entry.control.outcome !== "refused"
                          ? tx(", and controlled")
                          : null}
                      </span>
                      {reason ? (
                        <span className="text-xs text-muted-foreground">{tx(reason)}</span>
                      ) : null}
                      {lock ? (
                        <span
                          className={`text-xs ${lock.warn ? "text-warning-foreground" : "text-muted-foreground"}`}
                          data-screen-share-lock=""
                        >
                          {lock.parts.map((part) => tx(part)).join(", ")}
                        </span>
                      ) : null}
                      <span
                        className="ml-auto text-xs text-muted-foreground tabular-nums"
                        data-screen-share-session-times=""
                      >
                        {sessionTimes(entry, tx)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {hasMoreSessions ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start"
                  onClick={() => setShowAllSessions((shown) => !shown)}
                  data-screen-share-sessions-toggle=""
                >
                  {showAllSessions
                    ? tx("Show fewer")
                    : tx("Show all {count} attempts", { count: state.audit.length })}
                </Button>
              ) : null}
            </>
          )}
          <p className="text-xs text-muted-foreground">
            {tx(
              "This list records what other devices did. It is no proof against programs running on this machine itself.",
            )}
          </p>
        </div>
      </div>
    </SettingsSection>
  );
}

/**
 * The block wired to this machine's own app. In a browser tab it only says
 * where to go, and so does an app window whose page is about another machine:
 * the switch would act on the Mac the window is on, not the one being read about.
 */
export function ScreenShareSettings({ otherMachine = false }: { readonly otherMachine?: boolean }) {
  const bridge =
    typeof window === "undefined" || otherMachine ? undefined : window.desktopBridge?.screenShare;
  const [state, setState] = useState<ScreenShareLocalState | null>(null);
  const [busy, setBusy] = useState(false);
  // The system prompt the first time, then the Accessibility list with the drag-to-allow helper.
  const requestPermission =
    typeof window === "undefined" || otherMachine
      ? undefined
      : window.desktopBridge?.requestComputerUsePermission;
  const resetPermission =
    typeof window === "undefined" || otherMachine
      ? undefined
      : window.desktopBridge?.resetComputerUsePermission;
  const relaunch =
    typeof window === "undefined" || otherMachine
      ? undefined
      : window.desktopBridge?.relaunchForComputerUse;

  useEffect(() => {
    if (bridge === undefined) return;
    let gone = false;
    const read = () =>
      void bridge.getState().then(
        (next) => {
          if (!gone) setState(next);
        },
        () => undefined,
      );
    read();
    // Who is viewing and the session list change without this window doing anything.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") read();
    }, 5_000);
    // Back from System Settings (1519): read at once, so a new grant shows without waiting.
    const back = () => {
      if (document.visibilityState === "visible") read();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [bridge]);

  if (bridge === undefined)
    return (
      <ScreenShareSettingsView
        place="elsewhere"
        state={null}
        busy={false}
        onSetEnabled={() => {}}
        onRemoveGrant={() => {}}
      />
    );
  // 1958: an app from before Can unlock has no such call; the switch then stays off and disabled.
  const setUnlock = bridge.setUnlock;
  const change = (ask: Promise<ScreenShareLocalState>) => {
    setBusy(true);
    void ask
      .then(
        (next) => setState(next),
        () => undefined,
      )
      .then(() => setBusy(false));
  };
  return (
    <ScreenShareSettingsView
      place="here"
      state={state}
      busy={busy}
      // The app's main process asks the system for Touch ID or the password; the answer says what is true afterwards.
      onSetEnabled={(enabled) => change(bridge.setEnabled(enabled))}
      onRemoveGrant={(thumbprint) => change(bridge.removeGrant(thumbprint))}
      onSetUnlock={
        setUnlock === undefined ? undefined : (thumbprint, on) => change(setUnlock(thumbprint, on))
      }
      onOpenScreenRecording={
        requestPermission === undefined
          ? undefined
          : () => void requestPermission("screen-recording").catch(() => undefined)
      }
      onRelaunch={relaunch === undefined ? undefined : () => void relaunch().catch(() => undefined)}
      onOpenAccessibility={
        requestPermission === undefined
          ? undefined
          : () => void requestPermission("accessibility").catch(() => undefined)
      }
      onResetAccessibility={
        resetPermission === undefined
          ? undefined
          : () =>
              resetPermission("accessibility").then(() =>
                bridge.getState().then(
                  (next) => setState(next),
                  () => undefined,
                ),
              )
      }
    />
  );
}
