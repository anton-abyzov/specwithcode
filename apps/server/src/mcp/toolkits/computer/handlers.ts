import {
  type AccessRequestSubject,
  type ComputerToolActionResult,
  type ComputerUseAction,
  type ComputerUseActionResult,
  ComputerUseToolError,
} from "@specweave-studio/contracts";
import { isPersiBundleId } from "@specweave-studio/shared/liveAgent/protectedApps";
import { teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../../../teamRules/TeamRules.ts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import * as AccessGate from "../../../access/accessGate.ts";
import * as AccessRequests from "../../../access/AccessRequests.ts";
import * as ComputerUseBroker from "../../../computerUse/ComputerUseBroker.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ComputerScreenshotToolkit, ComputerStandardToolkit, ComputerToolkit } from "./tools.ts";

const requireComputerAccess = McpInvocationContext.requireThreadMcpCapability("computer").pipe(
  Effect.mapError(
    () =>
      new ComputerUseToolError({
        reason:
          "Computer use is turned off for this project. Ask the user to turn on Agent computer access in Settings > Integrations > Agent access, then send another message.",
      }),
  ),
);

/** Actions that change something inside an app. */
const INPUT_ACTIONS: ReadonlySet<ComputerUseAction["kind"]> = new Set([
  "click",
  "drag",
  "scroll",
  "type",
  "key",
]);

/** System Settings panes open by URL, in System Settings. */
const SYSTEM_SETTINGS = "System Settings";
/** The bundle macOS opens a settings-pane URL in, whatever app the call names. */
const SYSTEM_SETTINGS_BUNDLE_ID = "com.apple.systempreferences";

type Broker = ComputerUseBroker.ComputerUseBroker["Service"];
type AppIdentity = AccessGate.AppIdentity;

const nonEmpty = (name: string | undefined) =>
  name === undefined || name.trim().length === 0 ? undefined : name.trim();

/** What the agent is told when the app an input action would reach is unknown. */
export const UNKNOWN_TARGET_REFUSAL =
  "Could not tell which app is in front, so the action did not run. Take a screenshot and try again.";

const CAPTURE_MISMATCH_REFUSAL =
  "The target does not match the captured window. Take a fresh computer_screenshot of the target app or display first.";

const CAPTURED_APPS_MAX_ENTRIES = 128;
/** Each thread's captured window: the name it was asked by and the bundle id the host reported. */
const capturedApplicationByThread = new Map<string, AppIdentity>();
/** Non-evicting sticky set of threads whose last screenshot was a targeted window capture. */
const windowCaptureThreads = new Set<string>();
const captureContextVersionByThread = new Map<string, number>();
/** The app whose background field a click selected, by the bundle id the host checked at the click. */
const selectedInputApplicationByThread = new Map<string, AppIdentity>();
/** Non-evicting sticky set of threads whose last click selected a background AX editable field. */
const selectedInputFieldThreads = new Set<string>();
/** Count of in-flight screenshot/open broker invocations per thread that will mutate capture context. */
const inFlightCaptureMutationCountByThread = new Map<string, number>();
/** Threads whose last dispatched screenshot/open was interrupted or failed, leaving desktop capture state uncertain until a fresh screenshot succeeds. */
const captureContextUncertainByThread = new Set<string>();

const bumpCaptureContextVersion = (threadId: string) => {
  captureContextVersionByThread.set(
    threadId,
    (captureContextVersionByThread.get(threadId) ?? 0) + 1,
  );
};

const trackInFlightCaptureMutation = <A, E, R>(
  threadId: string,
  actionKind: "screenshot" | "open",
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    bumpCaptureContextVersion(threadId);
    inFlightCaptureMutationCountByThread.set(
      threadId,
      (inFlightCaptureMutationCountByThread.get(threadId) ?? 0) + 1,
    );
    return effect.pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          const next = (inFlightCaptureMutationCountByThread.get(threadId) ?? 1) - 1;
          if (next <= 0) inFlightCaptureMutationCountByThread.delete(threadId);
          else inFlightCaptureMutationCountByThread.set(threadId, next);
          if (!Exit.isSuccess(exit)) {
            capturedApplicationByThread.delete(threadId);
            windowCaptureThreads.delete(threadId);
            captureContextUncertainByThread.add(threadId);
            bumpCaptureContextVersion(threadId);
          } else if (actionKind === "screenshot" && next <= 0) {
            captureContextUncertainByThread.delete(threadId);
          }
        }),
      ),
    );
  });

/** Test hook: clears per-thread capture/input routing caches between isolated test cases. */
export const clearComputerHandlerState = () => {
  capturedApplicationByThread.clear();
  windowCaptureThreads.clear();
  captureContextVersionByThread.clear();
  inFlightCaptureMutationCountByThread.clear();
  captureContextUncertainByThread.clear();
  selectedInputApplicationByThread.clear();
  selectedInputFieldThreads.clear();
};

const clearSelectedInputField = (threadId: string) => {
  selectedInputApplicationByThread.delete(threadId);
  selectedInputFieldThreads.delete(threadId);
};

const sameAppName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const setBoundedThreadApp = (
  map: Map<string, AppIdentity>,
  threadId: string,
  application: AppIdentity,
) => {
  map.delete(threadId);
  map.set(threadId, application);
  if (map.size > CAPTURED_APPS_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
};

const setCapturedApplication = (threadId: string, application: AppIdentity) =>
  setBoundedThreadApp(capturedApplicationByThread, threadId, application);

const setSelectedInputApplication = (threadId: string, application: AppIdentity) =>
  setBoundedThreadApp(selectedInputApplicationByThread, threadId, application);

/** An app the host read, its bundle id still to be checked. */
type ReadApp = { readonly name: string; readonly bundleId: string | undefined };

const readApp = (name: string | undefined, bundleId: string | undefined): ReadApp | undefined => {
  const trimmed = nonEmpty(name);
  return trimmed === undefined ? undefined : { name: trimmed, bundleId: nonEmpty(bundleId) };
};

/**
 * An app with the bundle id its process reported. Without one nothing runs
 * and nothing falls back to the name: an older desktop app is told to
 * update (1973 AC-04), and an app with no bundle id is refused.
 */
const withBundleId = (broker: Broker, app: ReadApp) =>
  app.bundleId !== undefined
    ? Effect.succeed<AppIdentity>({ name: app.name, bundleId: app.bundleId })
    : Effect.flatMap(broker.bundleIdChecks, (checks) =>
        Effect.fail(
          checks
            ? AccessGate.noBundleId(app.name)
            : new ComputerUseToolError({ reason: ComputerUseBroker.BUNDLE_ID_CHECKS_REASON }),
        ),
      );

/**
 * System Settings, where a settings-pane URL opens, looked up by its bundle
 * id: an app that only takes its name is not it. A url open never names
 * another app, so another app's grant never covers it.
 */
const systemSettingsApp = (broker: Broker, threadId: string, application: string | undefined) =>
  Effect.gen(function* () {
    if (application !== undefined && !sameAppName(application, SYSTEM_SETTINGS)) {
      return yield* new ComputerUseToolError({
        reason: `A settings url opens in System Settings, not in "${application.trim()}", so nothing was opened. Pass the url alone, or the application alone.`,
      });
    }
    const result = yield* broker.invoke(
      { kind: "appInfo", application: SYSTEM_SETTINGS, bundleId: SYSTEM_SETTINGS_BUNDLE_ID },
      { threadId },
    );
    const reported = result.application?.bundleId;
    if (reported === undefined && !(yield* broker.bundleIdChecks)) {
      return yield* new ComputerUseToolError({ reason: ComputerUseBroker.BUNDLE_ID_CHECKS_REASON });
    }
    if (!AccessGate.sameBundleId(reported, SYSTEM_SETTINGS_BUNDLE_ID)) {
      return yield* new ComputerUseToolError({
        reason: `Could not find System Settings (${SYSTEM_SETTINGS_BUNDLE_ID}) on this Mac, so the settings pane was not opened.`,
      });
    }
    return { name: SYSTEM_SETTINGS, bundleId: SYSTEM_SETTINGS_BUNDLE_ID } satisfies AppIdentity;
  });

/** The app an explicit name acts on: the window input would reach, with the bundle id of its process. */
const explicitApp = (broker: Broker, threadId: string, name: string) =>
  Effect.gen(function* () {
    const result = yield* broker.invoke({ kind: "appWindow", application: name }, { threadId });
    const app = readApp(result.application?.name, result.application?.bundleId);
    if (app === undefined) {
      return yield* new ComputerUseToolError({
        reason: `No window of "${name}" is open, so nothing was sent. Open it with computer_open, take a computer_screenshot, then try again.`,
      });
    }
    return yield* withBundleId(broker, app);
  });

/**
 * The apps an action reaches, read just before it runs, each with the bundle
 * id the host read from its process: the app being opened; for a click, drag
 * or scroll, the app owning the topmost window under each point (the
 * frontmost app when the desktop app cannot say); for typing and keys, the
 * frontmost app (or the app whose background AX field was just clicked); for
 * an explicit app, the window that name acts on. Screenshots and pointer
 * moves change nothing, so they reach no app. Input whose app cannot be told
 * is refused, never run unchecked, and a name alone is never enough.
 * `capturedBundleId` is the captured window an explicit click, scroll or drag
 * names: another bundle under that name is refused here, before any card.
 */
const targetApps = (
  action: ComputerUseAction,
  broker: Broker,
  threadId: string,
  capturedBundleId?: string,
) =>
  Effect.gen(function* () {
    if (action.kind === "open") {
      // The host opens a url and ignores the application, so a url open is
      // gated on System Settings, where the pane opens.
      if (action.url !== undefined) {
        return [yield* systemSettingsApp(broker, threadId, action.application)];
      }
      // Opened by bundle id (`open -b`), a running app the thread already holds
      // needs no installed lookup.
      const access = yield* AccessRequests.AccessRequests;
      const held = (app: AppIdentity) =>
        access.isAllowed(
          threadId as Parameters<typeof access.isAllowed>[0],
          AccessGate.appBundleGrantKey(app.bundleId),
        );
      return [yield* AccessGate.resolveApp(action.application ?? SYSTEM_SETTINGS, { held })];
    }
    if (action.kind === "screenshot") {
      return action.application === undefined
        ? []
        : [yield* explicitApp(broker, threadId, action.application)];
    }
    if (!INPUT_ACTIONS.has(action.kind)) return [];
    if (
      (action.kind === "click" ||
        action.kind === "type" ||
        action.kind === "scroll" ||
        action.kind === "drag") &&
      action.application !== undefined
    ) {
      const app = yield* explicitApp(broker, threadId, action.application);
      if (
        capturedBundleId !== undefined &&
        !AccessGate.sameBundleId(app.bundleId, capturedBundleId)
      ) {
        return yield* new ComputerUseToolError({ reason: CAPTURE_MISMATCH_REFUSAL });
      }
      return [app];
    }
    if (action.kind === "click" || action.kind === "scroll" || action.kind === "drag") {
      const capturedApp = capturedApplicationByThread.get(threadId);
      if (capturedApp !== undefined) {
        return [capturedApp];
      }
      if (windowCaptureThreads.has(threadId)) {
        return yield* new ComputerUseToolError({
          reason:
            "The captured window context for this thread expired. Take a fresh computer_screenshot first.",
        });
      }
    }
    if (action.kind === "type") {
      const selectedApp = selectedInputApplicationByThread.get(threadId);
      if (selectedApp !== undefined) {
        return [selectedApp];
      }
      if (selectedInputFieldThreads.has(threadId)) {
        return yield* new ComputerUseToolError({
          reason:
            "The previously selected background field context for this thread expired. Click the target field again before typing.",
        });
      }
    }
    let frontmost: ReadApp | undefined | null = null;
    const readFrontmost = Effect.gen(function* () {
      if (frontmost === null) {
        const status = yield* broker.invoke({ kind: "status" }, { threadId });
        frontmost = readApp(status.frontmostApplication, status.frontmostBundleId);
      }
      return frontmost;
    });
    const at = (x: number, y: number) =>
      broker.invoke({ kind: "appAt", x, y }, { threadId }).pipe(
        Effect.map((result) => readApp(result.application?.name, result.application?.bundleId)),
        Effect.orElseSucceed(() => undefined),
        Effect.flatMap((app) => (app === undefined ? readFrontmost : Effect.succeed(app))),
      );
    const apps =
      action.kind === "click" || action.kind === "scroll"
        ? [yield* at(action.x, action.y)]
        : action.kind === "drag"
          ? [yield* at(action.fromX, action.fromY), yield* at(action.toX, action.toY)]
          : [yield* readFrontmost];
    const unique: Array<AppIdentity> = [];
    for (const read of apps) {
      if (read === undefined) {
        return yield* new ComputerUseToolError({ reason: UNKNOWN_TARGET_REFUSAL });
      }
      const app = yield* withBundleId(broker, read);
      if (!unique.some((other) => AccessGate.sameBundleId(other.bundleId, app.bundleId))) {
        unique.push(app);
      }
    }
    return unique;
  });

/**
 * Asks the user before an agent first opens or controls an app, with the
 * access request card. An Allow lasts for the thread or the machine. Input
 * never reaches Persi itself, where the cards are answered, and after
 * a card the target is read again: the user answered in Persi, so the
 * app in front may have changed. `capturedBundleId` is passed on to
 * `targetApps`, so a mismatch with the captured window refuses before a card.
 */
const requireAppAccess = (
  action: ComputerUseAction,
  scope: McpInvocationContext.McpThreadInvocationScope,
  broker: Broker,
  capturedBundleId?: string,
) =>
  Effect.gen(function* () {
    const threadId = scope.thread.threadId;
    const input = INPUT_ACTIONS.has(action.kind);
    const explicitApp =
      action.kind === "screenshot" ||
      action.kind === "click" ||
      action.kind === "type" ||
      action.kind === "scroll" ||
      action.kind === "drag"
        ? action.application
        : undefined;
    const apps = yield* targetApps(action, broker, threadId, capturedBundleId);
    if (
      (input || (action.kind === "screenshot" && explicitApp !== undefined)) &&
      apps.some(AccessGate.isSpecWithCodeApp)
    ) {
      return yield* new ComputerUseToolError({ reason: AccessGate.SELF_CONTROL_REFUSAL });
    }
    // Bringing Persi forward changes nothing in it; input there is refused above.
    // Only its own bundle id exempts it: an app that only takes its name is
    // refused below. A url open is never exempt: it opens System Settings.
    if (
      action.kind === "open" &&
      action.url === undefined &&
      apps.every((app) => isPersiBundleId(app.bundleId))
    ) {
      return apps;
    }
    // An app that takes Persi's name without its bundle id is never put on a card as "Persi".
    if (
      apps.some((app) => AccessGate.isSpecWithCodeApp(app.name) && !isPersiBundleId(app.bundleId))
    ) {
      return yield* new ComputerUseToolError({
        reason: `This app uses Persi's name but is not Persi, so it cannot be opened or granted. ${AccessGate.SELF_CONTROL_REFUSAL}`,
      });
    }
    const access = yield* AccessRequests.AccessRequests;
    const isAllowed = (app: AppIdentity) =>
      access.isAllowed(
        threadId as Parameters<typeof access.isAllowed>[0],
        AccessGate.appBundleGrantKey(app.bundleId),
      );
    // Already allowed by bundle id: no lookup and no card.
    const missing: Array<AppIdentity> = [];
    for (const app of apps) if (!(yield* isAllowed(app))) missing.push(app);
    if (missing.length === 0) return apps;

    const subjects: Array<AccessRequestSubject> = [];
    // The names computer_open takes, not the card's labels.
    const runningNames: Array<string> = [];
    for (const app of missing) {
      const target = yield* AccessGate.appTarget(app);
      // The card asks for the bundle the host reported; never ask for one app
      // and dispatch to another.
      if (target.subject.key !== AccessGate.appBundleGrantKey(app.bundleId)) {
        return yield* new ComputerUseToolError({
          reason:
            "The app on the card is not the app the action reaches. Take a fresh computer_screenshot and try again.",
        });
      }
      subjects.push(target.subject);
      runningNames.push(target.name);
    }
    const title = AccessGate.accessTitle(subjects);
    const labels = title.replace(/^Use /, "");
    const bringBack = `Bring ${AccessGate.joinNames(runningNames)} forward with computer_open, then try again.`;
    const verb =
      action.kind === "open" ? "open" : action.kind === "screenshot" ? "capture" : "work in";
    const result = yield* AccessGate.ensureAccess({
      scope,
      subjects,
      reason: `The agent wants to ${verb} ${labels} on this Mac.`,
      timeoutMs: AccessGate.IMPLICIT_ACCESS_TIMEOUT_MS,
    }).pipe(
      Effect.mapError(
        (error) =>
          new ComputerUseToolError({
            reason: `Could not ask the user for access to ${labels}: ${error.message}`,
          }),
      ),
    );
    if (result.status !== "allowed") {
      return yield* new ComputerUseToolError({
        reason: AccessGate.accessRefusal(result.status, title),
      });
    }
    if (!input || !result.asked || explicitApp !== undefined) return apps;

    // The user answered in Persi: never act on an app they did not allow.
    // Compared by bundle id, so an app that took the allowed app's name fails.
    const grantedKeys = new Set(subjects.map((subject) => subject.key));
    const now = yield* targetApps(action, broker, threadId);
    for (const app of now) {
      if (AccessGate.isSpecWithCodeApp(app)) {
        return yield* new ComputerUseToolError({
          reason: `The app in front changed while the user was answering: Persi is there now. ${AccessGate.SELF_CONTROL_REFUSAL} ${bringBack}`,
        });
      }
      if (grantedKeys.has(AccessGate.appBundleGrantKey(app.bundleId)) || (yield* isAllowed(app))) {
        continue;
      }
      return yield* new ComputerUseToolError({
        reason: `The app in front changed while the user was answering: ${app.name} (${app.bundleId}) is there now, not ${labels}, which the user allowed. ${bringBack}`,
      });
    }
    return now;
  });

const allowed = Effect.gen(function* () {
  // Team rules come first: with them off the capability is gone too, and the
  // project's switch is not what the user should go looking for.
  const refused = teamRulesToolRefusal(yield* currentTeamRules, "computerUse");
  if (refused !== null) return yield* new ComputerUseToolError({ reason: refused.message });
  return yield* requireComputerAccess;
});

const withSessionKey = (action: ComputerUseAction, sessionKey: string): ComputerUseAction => {
  switch (action.kind) {
    case "screenshot":
    case "click":
    case "move":
    case "drag":
    case "scroll":
    case "type":
    case "key":
    case "open":
      return { ...action, sessionKey };
    default:
      return action;
  }
};

/** A screenshot changes nothing in any app, so it needs no app access. */
const look = (action: ComputerUseAction) =>
  Effect.gen(function* () {
    const scope = yield* allowed;
    const broker = yield* ComputerUseBroker.ComputerUseBroker;
    const threadId = scope.thread.threadId;
    const invoke = broker.invoke(withSessionKey(action, threadId), {
      threadId,
    });
    const result = yield* action.kind === "screenshot"
      ? trackInFlightCaptureMutation(threadId, "screenshot", invoke)
      : invoke;
    if (action.kind === "screenshot") {
      capturedApplicationByThread.delete(threadId);
      windowCaptureThreads.delete(threadId);
      bumpCaptureContextVersion(threadId);
    }
    return result;
  });

const run = (action: ComputerUseAction) =>
  Effect.gen(function* () {
    const scope = yield* allowed;
    const broker = yield* ComputerUseBroker.ComputerUseBroker;
    const threadId = scope.thread.threadId;
    const initialCaptureVersion = captureContextVersionByThread.get(threadId) ?? 0;
    const capturedApp = capturedApplicationByThread.get(threadId);
    const hasWindowCapture = windowCaptureThreads.has(threadId);
    if (
      hasWindowCapture &&
      (action.kind === "click" ||
        action.kind === "move" ||
        action.kind === "scroll" ||
        action.kind === "drag") &&
      (capturedApp === undefined ||
        (action.application !== undefined && !sameAppName(action.application, capturedApp.name)))
    ) {
      return yield* new ComputerUseToolError({ reason: CAPTURE_MISMATCH_REFUSAL });
    }
    // The same name is not enough: the app it names now must be the captured
    // window's, checked before any card, so a same-named app is never asked about.
    const capturedBundleId =
      hasWindowCapture &&
      capturedApp !== undefined &&
      (action.kind === "click" || action.kind === "scroll" || action.kind === "drag") &&
      action.application !== undefined
        ? capturedApp.bundleId
        : undefined;
    const apps = yield* requireAppAccess(action, scope, broker, capturedBundleId);
    if (
      (action.kind === "click" ||
        action.kind === "move" ||
        action.kind === "drag" ||
        action.kind === "scroll") &&
      ((captureContextVersionByThread.get(threadId) ?? 0) !== initialCaptureVersion ||
        (inFlightCaptureMutationCountByThread.get(threadId) ?? 0) > 0 ||
        captureContextUncertainByThread.has(threadId))
    ) {
      return yield* new ComputerUseToolError({
        reason:
          "The screenshot context for this thread changed or was interrupted. Take a fresh computer_screenshot and retry.",
      });
    }
    const selectedInputApp = selectedInputApplicationByThread.get(threadId);
    const hasSelectedInputField = selectedInputFieldThreads.has(threadId);
    // Each input names the bundle id the host must find at the moment of input (1973 AC-05).
    const only = apps.length === 1 ? apps[0] : undefined;
    const withApp: ComputerUseAction = (() => {
      if (action.kind === "click" || action.kind === "scroll" || action.kind === "drag") {
        if (action.application === undefined && capturedApp !== undefined) {
          return {
            ...action,
            application: capturedApp.name,
            coordinateSpace: "window",
            expectedBundleId: capturedApp.bundleId,
          };
        }
        if (
          action.application !== undefined &&
          capturedApp !== undefined &&
          sameAppName(action.application, capturedApp.name)
        ) {
          return { ...action, coordinateSpace: "window", expectedBundleId: capturedApp.bundleId };
        }
        if (action.kind === "drag" && action.application === undefined && apps.length >= 1) {
          const fromApp = apps[0];
          const toApp = apps.length >= 2 ? apps[1] : apps[0];
          if (fromApp !== undefined && toApp !== undefined) {
            return {
              ...action,
              application: fromApp.name,
              toApplication: toApp.name,
              expectedBundleId: fromApp.bundleId,
              toBundleId: toApp.bundleId,
            };
          }
        }
        if (only === undefined) return action;
        return {
          ...action,
          application: action.application ?? only.name,
          expectedBundleId: only.bundleId,
        };
      }
      if (action.kind === "move") {
        if (action.application === undefined && capturedApp !== undefined) {
          return {
            ...action,
            application: capturedApp.name,
            coordinateSpace: "window",
            expectedBundleId: capturedApp.bundleId,
          };
        }
        if (
          action.application !== undefined &&
          capturedApp !== undefined &&
          sameAppName(action.application, capturedApp.name)
        ) {
          return { ...action, coordinateSpace: "window", expectedBundleId: capturedApp.bundleId };
        }
        return action;
      }
      if (action.kind === "type") {
        const requireBackgroundField =
          (selectedInputApp !== undefined &&
            only !== undefined &&
            AccessGate.sameBundleId(selectedInputApp.bundleId, only.bundleId)) ||
          (hasSelectedInputField && selectedInputApp === undefined);
        return {
          ...action,
          ...(only === undefined
            ? {}
            : { application: action.application ?? only.name, expectedBundleId: only.bundleId }),
          ...(requireBackgroundField ? { requireBackgroundField: true } : {}),
        };
      }
      if (action.kind === "key") {
        return only === undefined
          ? action
          : {
              ...action,
              application: action.application ?? only.name,
              expectedBundleId: only.bundleId,
            };
      }
      // A per-window screenshot captures only a window of the allowed bundle.
      if (action.kind === "screenshot" && action.application !== undefined) {
        return only === undefined ? action : { ...action, expectedBundleId: only.bundleId };
      }
      // A settings pane opens by its url alone, in System Settings.
      if (action.kind === "open" && action.url !== undefined) {
        return { kind: "open", url: action.url };
      }
      // computer_open launches exactly the bundle that was allowed (`open -b`).
      if (action.kind === "open" && only !== undefined) {
        return { ...action, bundleId: only.bundleId };
      }
      return action;
    })();
    if (
      (INPUT_ACTIONS.has(withApp.kind) ||
        (withApp.kind === "screenshot" && withApp.application !== undefined)) &&
      !("expectedBundleId" in withApp && withApp.expectedBundleId)
    ) {
      return yield* new ComputerUseToolError({ reason: UNKNOWN_TARGET_REFUSAL });
    }
    if (
      action.kind === "open" ||
      action.kind === "click" ||
      action.kind === "drag" ||
      action.kind === "scroll" ||
      action.kind === "move" ||
      action.kind === "key"
    ) {
      clearSelectedInputField(threadId);
    }
    const invoke = broker.invoke(withSessionKey(withApp, threadId), {
      threadId,
    });
    const result = yield* action.kind === "screenshot" || action.kind === "open"
      ? trackInFlightCaptureMutation(threadId, action.kind, invoke)
      : invoke;
    if (action.kind === "screenshot") {
      const captured = apps[0];
      if (action.application !== undefined && captured !== undefined) {
        // The window captured must belong to the app that was allowed; a
        // window that names no bundle id is refused, never bound by name.
        const reported = result.application?.bundleId;
        if (reported === undefined || !AccessGate.sameBundleId(reported, captured.bundleId)) {
          capturedApplicationByThread.delete(threadId);
          windowCaptureThreads.delete(threadId);
          bumpCaptureContextVersion(threadId);
          return yield* new ComputerUseToolError({
            reason: `The window captured belongs to ${reported ?? "an app that reports no bundle id"}, not ${captured.bundleId}, so it is not shown. Take a fresh computer_screenshot.`,
          });
        }
        setCapturedApplication(threadId, { name: action.application, bundleId: reported });
        windowCaptureThreads.add(threadId);
        bumpCaptureContextVersion(threadId);
      } else {
        capturedApplicationByThread.delete(threadId);
        windowCaptureThreads.delete(threadId);
        bumpCaptureContextVersion(threadId);
      }
    } else if (action.kind === "open") {
      capturedApplicationByThread.delete(threadId);
      windowCaptureThreads.delete(threadId);
      bumpCaptureContextVersion(threadId);
    } else if (action.kind === "click") {
      if (
        result.delivery === "background_ax" &&
        result.backgroundFieldSelected === true &&
        withApp.kind === "click" &&
        withApp.application !== undefined &&
        withApp.expectedBundleId !== undefined
      ) {
        setSelectedInputApplication(threadId, {
          name: withApp.application,
          bundleId: withApp.expectedBundleId,
        });
        selectedInputFieldThreads.add(threadId);
      } else {
        clearSelectedInputField(threadId);
      }
    }
    return result;
  });

/** Everything but the image: action tools report where things stand afterwards. */
const summary = (result: ComputerUseActionResult): ComputerToolActionResult => ({
  platform: result.platform,
  permissions: result.permissions,
  ...(result.display === undefined ? {} : { display: result.display }),
  ...(result.cursor === undefined ? {} : { cursor: result.cursor }),
  ...(result.frontmostApplication === undefined
    ? {}
    : { frontmostApplication: result.frontmostApplication }),
  ...(result.delivery === undefined ? {} : { delivery: result.delivery }),
});

const act = (action: ComputerUseAction) => run(action).pipe(Effect.map(summary));

const handlers = {
  computer_screenshot: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const result =
        input.application === undefined
          ? yield* look({ kind: "screenshot" })
          : yield* run({ kind: "screenshot", application: input.application });
      if (result.screenshot === undefined) {
        return yield* new ComputerUseToolError({
          reason: "The desktop app returned no screenshot.",
        });
      }
      return {
        platform: result.platform,
        ...(result.display === undefined ? {} : { display: result.display }),
        ...(result.cursor === undefined ? {} : { cursor: result.cursor }),
        ...(result.frontmostApplication === undefined
          ? {}
          : { frontmostApplication: result.frontmostApplication }),
        ...(result.windowId === undefined ? {} : { windowId: result.windowId }),
        ...(result.bounds === undefined ? {} : { bounds: result.bounds }),
        screenshot: result.screenshot,
      };
    }),
  ),
  computer_click: McpToolAccess.actsAsCaller((input) => act({ kind: "click", ...input })),
  computer_move: McpToolAccess.actsAsCaller((input) => act({ kind: "move", ...input })),
  computer_drag: McpToolAccess.actsAsCaller((input) => act({ kind: "drag", ...input })),
  computer_scroll: McpToolAccess.actsAsCaller((input) => act({ kind: "scroll", ...input })),
  computer_type: McpToolAccess.actsAsCaller((input) => act({ kind: "type", ...input })),
  computer_key: McpToolAccess.actsAsCaller((input) => act({ kind: "key", ...input })),
  computer_open: McpToolAccess.actsAsCaller((input) =>
    input.application === undefined && input.url === undefined
      ? Effect.fail(
          new ComputerUseToolError({ reason: "Pass an application name or a settings url." }),
        )
      : act({ kind: "open", ...input }),
  ),
} satisfies McpToolAccess.Handlers<typeof ComputerToolkit.tools>;

const { computer_screenshot, ...standardHandlers } = handlers;

export const layerStandard = McpToolAccess.toWorkerLayer(ComputerStandardToolkit, standardHandlers);

export const layerScreenshot = McpToolAccess.toWorkerLayer(ComputerScreenshotToolkit, {
  computer_screenshot,
});
