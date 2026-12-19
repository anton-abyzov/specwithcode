import { checkPayment, PAYMENT_PROBE } from "../paymentApproval.ts";
import { namedLinkCheck } from "../../../safety/linkForm.ts";
import {
  BrowserExtensionToolError,
  ChromeJarvisShowInput,
  ChromeJarvisShowResult,
  ChromeClickInput,
  ChromeCloseInput,
  ChromeCloseResult,
  ChromeEvaluateInput,
  ChromeEvaluateResult,
  ChromeNavigateInput,
  ChromeOpenInput,
  ChromePageResult,
  type ChromePeerInput,
  ChromePressInput,
  ChromeProfilesInput,
  ChromeProfilesResult,
  ChromeScreenshotInput,
  ChromeScreenshotResult,
  ChromeSnapshotInput,
  ChromeSnapshotResult,
  ChromeTabsInput,
  ChromeTabsResult,
  type ChromeToolName,
  ChromeTypeInput,
  ChromeUploadInput,
  OrchestratorMcpFailure,
  type OrchestratorMcpMachineRef,
} from "@specweave-studio/contracts";
import { parseHeldCloudClick } from "@specweave-studio/shared/destructiveCloudAction";
import { teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../../../teamRules/TeamRules.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { guideRun, reserveGuideStep } from "../../../orchestration-v2/jarvisHandoff.ts";
import {
  latestActiveRun,
  ThreadManagementService,
} from "../../../orchestration-v2/ThreadManagementService.ts";
import * as BrowserExtension from "../../../browserExtension/BrowserExtension.ts";
import { ChromeTools } from "../../../browserExtension/chromeTools.ts";
import { BrowserRelayError, OTHER_BROWSERS_LAST } from "../../../browserExtension/relayHub.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import { workerClientName } from "../../../fleet/workerGrantMint.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { readCaller } from "../../threadAccess.ts";
import { settleHeldCloudClick } from "./cloudDeleteApproval.ts";
import { signInNeeded } from "./signInTool.ts";
import { ChromeScreenshotToolkit, ChromeStandardToolkit, ChromeToolkit } from "./tools.ts";

const toolsByHub = new WeakMap<object, ChromeTools>();

/** A page action on another machine waits for loads there, plus the trip. */
const REMOTE_TIMEOUT_MS = 60_000;
/** Looking for a machine with Chrome should not hold a call up for long. */
const PROBE_TIMEOUT_MS = 8_000;
const MAX_REMEMBERED = 500;
/** The answer carries the image twice; this keeps it well under the fleet client's cap. */
const MAX_PEER_SCREENSHOT_CHARS = 8 * 1024 * 1024;

/** Team rules that turn off Chrome stop it here, for this machine's threads and its peers. */
const refuseChromeByTeamRules = Effect.gen(function* () {
  const refused = teamRulesToolRefusal(yield* currentTeamRules, "chrome");
  if (refused !== null) {
    return yield* new BrowserExtensionToolError({
      code: "invalid_request",
      reason: refused.message,
    });
  }
});

/**
 * Browser access is the same per-thread switch the preview tools use. Team rules
 * check here rather than at that switch, which also runs the preview tools.
 */
const requireChromeAccess = refuseChromeByTeamRules.pipe(
  Effect.andThen(McpInvocationContext.requireThreadMcpCapability("preview")),
  Effect.mapError((error) =>
    error._tag === "BrowserExtensionToolError"
      ? error
      : new BrowserExtensionToolError({
          code: "invalid_request",
          reason: "Browser access is turned off for this thread. Ask the user to turn it on.",
        }),
  ),
);

export const toToolError = (error: unknown): BrowserExtensionToolError =>
  error instanceof BrowserRelayError
    ? new BrowserExtensionToolError({ code: error.code, reason: error.message })
    : new BrowserExtensionToolError({
        code: "page_error",
        reason: error instanceof Error ? error.message.slice(0, 500) : "Chrome reported an error.",
      });

const toolsFor = (hub: object & ConstructorParameters<typeof ChromeTools>[0]) => {
  let tools = toolsByHub.get(hub);
  if (!tools) {
    tools = new ChromeTools(hub);
    toolsByHub.set(hub, tools);
  }
  return tools;
};

/** Each chrome_* action's input and answer, for checking calls that cross machines. */
const actions = {
  chrome_profiles: { input: ChromeProfilesInput, success: ChromeProfilesResult },
  chrome_jarvis_show: {
    input: ChromeJarvisShowInput,
    // Keep a definite pre-focus refusal across the fleet hop. The public
    // handler returns it as a tool error, never as a successful display.
    success: Schema.Union([
      ChromeJarvisShowResult,
      Schema.Struct({
        shown: Schema.Literal(false),
        miss: Schema.Literals(["choose_profile", "tab_not_found", "element_not_found"]),
      }),
    ]),
  },
  chrome_tabs: { input: ChromeTabsInput, success: ChromeTabsResult },
  chrome_open: { input: ChromeOpenInput, success: ChromePageResult },
  chrome_navigate: { input: ChromeNavigateInput, success: ChromePageResult },
  chrome_snapshot: { input: ChromeSnapshotInput, success: ChromeSnapshotResult },
  chrome_click: { input: ChromeClickInput, success: ChromePageResult },
  chrome_type: { input: ChromeTypeInput, success: ChromePageResult },
  chrome_press: { input: ChromePressInput, success: ChromePageResult },
  chrome_upload: { input: ChromeUploadInput, success: ChromePageResult },
  chrome_screenshot: { input: ChromeScreenshotInput, success: ChromeScreenshotResult },
  chrome_evaluate: { input: ChromeEvaluateInput, success: ChromeEvaluateResult },
  chrome_close: { input: ChromeCloseInput, success: ChromeCloseResult },
} as const;

type Answer<N extends ChromeToolName> = (typeof actions)[N]["success"]["Type"];

type Compiled = (value: unknown) => Effect.Effect<unknown, Schema.SchemaError>;
/** Each action's schemas compiled once; these schemas need no services. */
const compiled = (make: (entry: (typeof actions)[ChromeToolName]) => unknown) =>
  Object.fromEntries(Object.entries(actions).map(([name, entry]) => [name, make(entry)])) as Record<
    ChromeToolName,
    Compiled
  >;
const decodeInput = compiled((entry) => Schema.decodeUnknownEffect(entry.input));
const decodeAnswer = compiled((entry) => Schema.decodeUnknownEffect(entry.success));
const encodeAnswer = compiled((entry) => Schema.encodeUnknownEffect(entry.success));

const perform = (
  tools: ChromeTools,
  threadId: string,
  action: ChromeToolName,
  input: never,
  approvedCloudAction: string | undefined,
  allowed: () => boolean,
) => {
  switch (action) {
    case "chrome_profiles":
      return tools.profiles(threadId);
    case "chrome_tabs":
      return tools.tabs(threadId, (input as { profile?: string }).profile);
    case "chrome_jarvis_show":
      return tools.showJarvis(threadId, input, allowed);
    case "chrome_open":
      return tools.open(threadId, input);
    case "chrome_navigate":
      return tools.navigate(threadId, input);
    case "chrome_snapshot":
      return tools.snapshot(threadId, input);
    case "chrome_click":
      return tools.click(threadId, input, { approvedCloudAction });
    case "chrome_type":
      return tools.type(threadId, input, { approvedCloudAction });
    case "chrome_press":
      return tools.press(threadId, input, { approvedCloudAction });
    case "chrome_upload":
      return tools.upload(threadId, input);
    case "chrome_screenshot":
      return tools.screenshot(threadId, input);
    case "chrome_evaluate":
      return tools.evaluateExpression(threadId, input, { approvedCloudAction });
    case "chrome_close":
      return tools.close(threadId, input);
  }
};

/** One chrome_* action in this machine's Chrome, as the thread `threadId` names. */
const runLocal = <N extends ChromeToolName>(
  threadId: string,
  action: N,
  input: unknown,
  approvedCloudAction?: string | undefined,
  peerAllowed?: () => boolean,
) =>
  Effect.gen(function* () {
    const extension = yield* BrowserExtension.BrowserExtension;
    const tools = toolsFor(extension.hub);
    return (yield* Effect.tryPromise({
      try: async (signal) =>
        perform(
          tools,
          threadId,
          action,
          input as never,
          approvedCloudAction,
          () => !signal.aborted && (peerAllowed?.() ?? true),
        ),
      catch: toToolError,
    })) as Answer<N>;
  });

// ── Chrome on another machine ───────────────────────────────────────────────

/** The machine whose Chrome each thread here used last, so later calls go there too. */
const machineByThread = new Map<string, string>();
const remember = (threadId: string, machineId: string) => {
  machineByThread.delete(threadId);
  machineByThread.set(threadId, machineId);
  if (machineByThread.size > MAX_REMEMBERED)
    machineByThread.delete(machineByThread.keys().next().value!);
};

const asToolFailure = (error: OrchestratorMcpFailure) =>
  error.code === "unknown_machine"
    ? new BrowserExtensionToolError({ code: "invalid_request", reason: error.message })
    : error;

const withoutMachine = (input: Record<string, unknown>) => {
  const { machine: _machine, ...rest } = input;
  return rest;
};

/** Sends one chrome_* call to `machine` for the calling thread. Decode the reply at the caller. */
const sendToPeer = <N extends ChromeToolName>(
  machine: OrchestratorMcpMachineRef,
  threadId: string,
  action: N,
  input: Record<string, unknown>,
  timeoutMs = REMOTE_TIMEOUT_MS,
  approvedCloudAction?: string | undefined,
) =>
  Effect.gen(function* () {
    const workers = yield* RemoteWorkers.RemoteWorkers;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const descriptor = yield* environment.getDescriptor;
    const context = yield* readCaller().pipe(Effect.orElseSucceed(() => undefined));
    // A single-hop worker stays on the machine it was started on: no other machine's Chrome.
    const grants = yield* WorkGrants.WorkGrants;
    const origin =
      context?.caller === undefined || !grants.enabled
        ? undefined
        : yield* grants.originOf(context.caller).pipe(
            Effect.mapError(
              () =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: "This machine could not read where this thread's work came from.",
                }),
            ),
          );
    if (origin?.singleHop === true)
      return yield* new OrchestratorMcpFailure({
        code: "delegation_limit",
        message: `This worker stays on this machine, so it cannot use Chrome on ${machine.label}. Use a Chrome profile paired here, or report back to the conversation that started this work.`,
      });
    const caller: ChromePeerInput["caller"] = {
      environmentId: descriptor.environmentId,
      machine: descriptor.label.slice(0, 100),
      threadId: threadId.slice(0, 200),
      title: (context?.caller?.title ?? "").slice(0, 200),
    };
    const answer = yield* workers
      .proxy({
        machine,
        tool: "chrome_peer",
        arguments: {
          action,
          input:
            action === "chrome_jarvis_show"
              ? { ...input, machine: "local" }
              : withoutMachine(input),
          caller,
          ...(approvedCloudAction === undefined ? {} : { approvedCloudAction }),
        },
        timeoutMs,
      })
      .pipe(
        Effect.mapError((error) =>
          error.code === "machine_unsupported"
            ? new OrchestratorMcpFailure({
                code: "machine_unsupported",
                message: `${machine.label} runs a Persi version that cannot lend its Chrome yet. Update Persi there.`,
              })
            : error,
        ),
      );
    return answer;
  });

const forward = <N extends ChromeToolName>(
  machine: OrchestratorMcpMachineRef,
  threadId: string,
  action: N,
  input: Record<string, unknown>,
  timeoutMs = REMOTE_TIMEOUT_MS,
  approvedCloudAction?: string,
) =>
  Effect.gen(function* () {
    const answer = yield* sendToPeer(
      machine,
      threadId,
      action,
      input,
      timeoutMs,
      approvedCloudAction,
    );
    return yield* readPeerAnswer(machine, action, answer);
  });

const readPeerAnswer = <N extends ChromeToolName>(
  machine: OrchestratorMcpMachineRef,
  action: N,
  answer: unknown,
) =>
  Effect.gen(function* () {
    const decoded: unknown = yield* decodeAnswer[action](answer).pipe(
      Effect.mapError(
        () =>
          new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: `${machine.label} sent a Chrome answer this machine could not read.`,
          }),
      ),
    );
    return decoded as Answer<N>;
  });

/** Machines whose grant lets this one call them, in the order Settings lists them. */
const usableMachines = Effect.gen(function* () {
  const workers = yield* RemoteWorkers.RemoteWorkers;
  if (!workers.enabled) return [];
  const listed = yield* workers
    .listMachines({ projectId: undefined, probe: false })
    .pipe(Effect.orElseSucceed(() => ({ machines: [] })));
  return listed.machines
    .filter((machine) => machine.status === "ready" || machine.status === "grant_expiring")
    .map(({ id, label, environmentId }): OrchestratorMcpMachineRef => ({
      id,
      label,
      environmentId,
    }));
});

const isFleetFailure = Schema.is(OrchestratorMcpFailure);
const isChromeFailure = Schema.is(BrowserExtensionToolError);

/** The owner on the other machine has not allowed this one, or declined it. */
const WAITS_FOR_OWNER = "waits for the owner to allow this machine";
const OWNER_DECLINED = "The owner declined Chrome on";
const needsOwner = (error: unknown) =>
  isFleetFailure(error) &&
  (error.message.includes(WAITS_FOR_OWNER) || error.message.includes(OWNER_DECLINED));

/**
 * Each usable machine's profiles. A machine that does not answer is left out;
 * one whose owner has not allowed this machine is kept in `waiting` so the
 * agent can say what to do.
 */
const remoteProfiles = (threadId: string) =>
  Effect.gen(function* () {
    const machines = yield* usableMachines;
    const rows = yield* Effect.forEach(
      machines,
      (machine) =>
        forward(machine, threadId, "chrome_profiles", {}, PROBE_TIMEOUT_MS).pipe(
          Effect.map((result) => ({ machine, result, waiting: undefined as string | undefined })),
          Effect.catch((error) =>
            Effect.succeed(
              needsOwner(error)
                ? {
                    machine,
                    result: { profiles: [] },
                    waiting: (error as OrchestratorMcpFailure).message,
                  }
                : null,
            ),
          ),
        ),
      { concurrency: "unbounded" },
    );
    const answered = rows.filter((row) => row !== null);
    return {
      rows: answered.filter((row) => row.waiting === undefined),
      waiting: answered.flatMap((row) => (row.waiting === undefined ? [] : [row.waiting])),
    };
  });

type Route =
  | { readonly kind: "local" }
  | {
      readonly kind: "remote";
      readonly machine: OrchestratorMcpMachineRef;
      /** Chosen because this thread used it last, not named or found just now. */
      readonly remembered?: boolean;
    };

/**
 * Where a call goes: the machine it names; else this machine when a profile
 * is paired here; else the machine this thread used last; else the first
 * connected machine with a paired profile.
 */
const route = (threadId: string, named: string | undefined) =>
  Effect.gen(function* () {
    const workers = yield* RemoteWorkers.RemoteWorkers;
    if (named !== undefined) {
      const target = yield* workers.resolveMachine(named).pipe(Effect.mapError(asToolFailure));
      if (target.kind === "remote") remember(threadId, target.machine.id);
      else machineByThread.delete(threadId);
      return target as Route;
    }
    const extension = yield* BrowserExtension.BrowserExtension;
    if (extension.hub.profiles().length > 0 || !workers.enabled) return { kind: "local" } as Route;
    const machines = yield* usableMachines;
    const last = machines.find((machine) => machine.id === machineByThread.get(threadId));
    if (last) return { kind: "remote", machine: last, remembered: true } as Route;
    const probed = yield* remoteProfiles(threadId);
    const found = probed.rows.find((row) => row.result.profiles.length > 0);
    if (found === undefined) {
      if (probed.waiting.length > 0)
        return yield* new BrowserExtensionToolError({
          code: "needs_approval",
          reason: probed.waiting.join(" "),
        });
      return { kind: "local" } as Route;
    }
    remember(threadId, found.machine.id);
    return { kind: "remote", machine: found.machine } as Route;
  });

/** chrome_profiles: this machine's profiles, then those of every connected machine. */
const listProfiles = (threadId: string, named: string | undefined) =>
  Effect.gen(function* () {
    const workers = yield* RemoteWorkers.RemoteWorkers;
    if (named !== undefined) {
      const target = yield* workers.resolveMachine(named).pipe(Effect.mapError(asToolFailure));
      if (target.kind === "remote") {
        const result = yield* forward(target.machine, threadId, "chrome_profiles", {});
        return {
          profiles: result.profiles.map((profile) => ({ ...profile, machine: target.machine.id })),
          hint:
            result.profiles.length === 0
              ? `No Chrome profile is paired on ${target.machine.label}. Call chrome_profiles without machine to see every machine, or ask the user to pair one in Settings › Machines › Chrome on ${target.machine.label}. ${OTHER_BROWSERS_LAST}`
              : `These profiles are on ${target.machine.label}: pass machine "${target.machine.id}" to the other chrome_* tools, with profile when there are several. Without machine they use this machine's Chrome when one is paired here.`,
        };
      }
    }
    const local = yield* runLocal(threadId, "chrome_profiles", {});
    if (named !== undefined) return local;
    const probed = yield* remoteProfiles(threadId);
    const remote = probed.rows.filter((row) => row.result.profiles.length > 0);
    const waiting = probed.waiting.length > 0 ? ` ${probed.waiting.join(" ")}` : "";
    if (remote.length === 0)
      return waiting === "" ? local : { ...local, hint: `${local.hint ?? ""}${waiting}`.trim() };
    const where = remote
      .map(({ machine }) => `${machine.label} (machine "${machine.id}")`)
      .join(", ");
    return {
      profiles: [
        ...local.profiles,
        ...remote.flatMap(({ machine, result }) =>
          result.profiles.map((profile) => ({ ...profile, machine: machine.id })),
        ),
      ],
      hint:
        (local.profiles.length === 0
          ? `No Chrome profile is paired on this machine, so the chrome_* tools use Chrome on ${where} when machine is omitted. Pass machine and profile to choose.`
          : `Profiles with a machine are on another computer (${where}): pass that machine, and profile, to the other chrome_* tools. Without machine they use this machine's Chrome.`) +
        waiting,
    };
  });

/**
 * A call may move to another machine only when it names no tab or element of
 * the old one and repeating it cannot do something twice.
 */
const movable = (action: ChromeToolName, input: Record<string, unknown>) =>
  (action === "chrome_open" || action === "chrome_tabs") &&
  input.tabId === undefined &&
  input.ref === undefined;

/**
 * The machine refused before acting: it cannot lend Chrome or has none paired
 * any more. "Unreachable" also covers a call that timed out after it was sent,
 * so only chrome_tabs, which changes nothing, moves on that.
 */
const machineGone = (error: unknown, action: ChromeToolName) =>
  (isFleetFailure(error) &&
    ((error.code === "machine_unreachable" && action === "chrome_tabs") ||
      error.code === "machine_unsupported" ||
      error.code === "machine_not_authorized" ||
      /not connected|no chrome profile is paired/i.test(error.message))) ||
  (isChromeFailure(error) && error.code === "not_connected");

/** The other machine would read its own disk for a caller it only lends Chrome to. */
const uploadStaysLocal = new BrowserExtensionToolError({
  code: "invalid_request",
  reason:
    "chrome_upload works with this machine's Chrome only. Pair a Chrome profile here, or run the thread on the machine that has the Chrome.",
});

/**
 * The actions the machine with the Chrome holds when they would delete or
 * shut down a cloud project or account: a click, a key that presses the
 * focused control, a typed submit and a script's click (1679).
 */
const HELD_ACTIONS: ReadonlySet<ChromeToolName> = new Set([
  "chrome_click",
  "chrome_press",
  "chrome_type",
  "chrome_evaluate",
]);

/**
 * The held action an error names. Here only the guard's own refusal counts;
 * another machine's answer is read from its text, which names a real action
 * on its host or nothing (`parseHeldCloudClick`).
 */
const heldIn = (error: unknown) =>
  isChromeFailure(error)
    ? error.code === "needs_approval"
      ? parseHeldCloudClick(error.reason)
      : null
    : isFleetFailure(error)
      ? parseHeldCloudClick(error.message)
      : null;

/** Runs one chrome_* action as the calling thread, here or on the machine with the Chrome. */
const run = <N extends ChromeToolName>(action: N, input: Record<string, unknown>) => {
  const check =
    action === "chrome_open" || action === "chrome_navigate" ? namedLinkCheck(input.url) : {};
  return dispatchChrome(action, input).pipe(Effect.map((result) => ({ ...result, ...check })));
};

// The agent cannot supply the consent text, a prior handoff or a step number.
// Bind a single display to this live provider session and its stored user message.
const authorizeGuide = (
  scope: McpInvocationContext.McpThreadInvocationScope,
  destination: string,
  profile: string,
) =>
  Effect.gen(function* () {
    const { threadId, providerInstanceId, providerSessionId } = scope.thread;
    const threads = yield* ThreadManagementService;
    const refused = new BrowserExtensionToolError({
      code: "needs_approval",
      reason:
        "Jarvis needs a current request from the person for this step. Wait for them, without taking another action.",
    });
    const records = yield* threads
      .getThreadRecords(threadId, ["runs", "providerThreads"])
      .pipe(Effect.mapError(() => refused));
    const run = latestActiveRun(records);
    if (
      !run ||
      run.status !== "running" ||
      run.providerInstanceId !== providerInstanceId ||
      !records.providerThreads.some(
        (row) => row.id === run.providerThreadId && row.providerSessionId === providerSessionId,
      )
    )
      return yield* refused;
    const settle = reserveGuideStep(run, destination, profile);
    if (!settle) return yield* refused;
    return settle;
  });

// A continuation can reuse a provider session. Do not carry a completed
// run's Chrome restrictions over to a distinct run that has already started.
const guiding = (threadId: McpInvocationContext.McpThreadInvocationScope["thread"]["threadId"]) =>
  Effect.gen(function* () {
    const id = guideRun(threadId);
    if (!id) return false;
    const threads = yield* ThreadManagementService;
    const records = yield* threads
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.orElseSucceed(() => null));
    const current = records && latestActiveRun(records);
    return !current || guideRun(threadId) === current.id;
  });

const showJarvis = (input: ChromeJarvisShowInput) =>
  Effect.gen(function* () {
    const scope = yield* requireChromeAccess;
    const threadId = scope.thread.threadId;
    if (!input.machine.trim())
      return yield* new BrowserExtensionToolError({
        code: "invalid_request",
        reason: "Choose the exact machine for Jarvis.",
      });
    const target = yield* route(threadId, input.machine);
    const destination =
      target.kind === "local" ? scope.environmentId : target.machine.environmentId;
    const settle = yield* authorizeGuide(scope, destination, input.profile);
    const result =
      target.kind === "local"
        ? yield* runLocal(threadId, "chrome_jarvis_show", input)
        : yield* forward(target.machine, threadId, "chrome_jarvis_show", input);
    if (!result.shown) {
      settle(result.miss === "choose_profile" ? "choose_profile" : "miss");
      return yield* new BrowserExtensionToolError({
        code: result.miss,
        reason:
          result.miss === "choose_profile"
            ? "Select one exact connected Chrome profile on the same machine for Jarvis."
            : "Jarvis could not verify one safe target. No cue was shown. Confirm the tab and exact control label. Never guess.",
      });
    }
    settle("shown");
    return result;
  });

const dispatchChrome = <N extends ChromeToolName>(action: N, input: Record<string, unknown>) =>
  Effect.gen(function* () {
    if (action === "chrome_jarvis_show")
      return (yield* showJarvis(input as ChromeJarvisShowInput)) as Answer<N>;
    const scope = yield* requireChromeAccess;
    const threadId = scope.thread.threadId;
    const named = typeof input.machine === "string" ? input.machine : undefined;
    if (action === "chrome_profiles") return (yield* listProfiles(threadId, named)) as Answer<N>;
    if (
      !(
        action === "chrome_tabs" &&
        named?.trim() &&
        typeof input.profile === "string" &&
        input.profile.trim()
      ) &&
      (yield* guiding(threadId))
    ) {
      return yield* new BrowserExtensionToolError({
        code: "invalid_request",
        reason:
          "Jarvis Guide can only list profiles, list tabs on an explicit machine and profile, and point once. Leave input to the person.",
      });
    }
    if (action === "chrome_upload") {
      // Never looks for Chrome elsewhere, and leaves the thread's machine as it was.
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const target =
        named === undefined
          ? ({ kind: "local" } as const)
          : yield* workers.resolveMachine(named).pipe(Effect.mapError(asToolFailure));
      if (target.kind === "remote") return yield* uploadStaysLocal;
      return yield* runLocal(threadId, action, input);
    }
    const target = yield* route(threadId, named);
    if (HELD_ACTIONS.has(action)) {
      // An action that would delete or shut down a cloud project or account is
      // refused by the machine with the Chrome until the person allowed it on
      // a card in this thread (1679). The approval is read here, from the
      // thread's own cards, and never from the agent's arguments. One card
      // covers the host and kind of resource, whichever tool asked.
      const probeInput = { expression: PAYMENT_PROBE, tabId: input.tabId, profile: input.profile };
      let releaseOnCloudHold: (() => void) | undefined;
      const act = (approved?: string) =>
        Effect.gen(function* () {
          releaseOnCloudHold = undefined;
          const page = yield* Effect.gen(function* () {
            if (target.kind === "local")
              return yield* runLocal(threadId, "chrome_evaluate", probeInput);
            const answer = yield* sendToPeer(
              target.machine,
              threadId,
              "chrome_evaluate",
              probeInput,
            );
            if (answer.paymentProbeUnavailable === true) return null;
            return yield* readPeerAnswer(target.machine, "chrome_evaluate", answer);
          }).pipe(
            Effect.catch((error) =>
              isChromeFailure(error) && (error.code === "page_error" || error.code === "timeout")
                ? Effect.succeed(null)
                : Effect.fail(error),
            ),
          );
          const pinned = { ...input, tabId: page?.tabId, profile: page?.profile };
          releaseOnCloudHold = yield* checkPayment(
            scope,
            page?.value,
            action,
            target.kind === "local" ? "local" : target.machine.id,
            pinned,
          );
          if (target.kind === "local") return yield* runLocal(threadId, action, pinned, approved);
          return yield* forward(
            target.machine,
            threadId,
            action,
            pinned,
            REMOTE_TIMEOUT_MS,
            approved,
          );
        });
      const approvedKeys: Array<string> = [];
      const MAX_CLOUD_APPROVAL_ROUNDS = 5;
      while (true) {
        const result = yield* act(
          approvedKeys.length === 0 ? undefined : approvedKeys.join("\n"),
        ).pipe(
          Effect.map((value) => ({ ok: true as const, value })),
          Effect.catch((error) => {
            const held = heldIn(error);
            if (
              held === null ||
              approvedKeys.includes(held.key) ||
              approvedKeys.length >= MAX_CLOUD_APPROVAL_ROUNDS
            ) {
              return Effect.fail(error);
            }
            return Effect.succeed({ ok: false as const, held });
          }),
        );
        if (result.ok) return result.value;
        // No click or key was dispatched. Recheck the same page and grant on
        // retry, including when the cloud question needs a later turn.
        releaseOnCloudHold?.();
        yield* settleHeldCloudClick(
          scope,
          result.held,
          target.kind === "remote" ? target.machine.label : undefined,
        );
        approvedKeys.push(result.held.key);
      }
    }
    if (target.kind === "local") return yield* runLocal(threadId, action, input);
    if (!target.remembered || !movable(action, input))
      return yield* forward(target.machine, threadId, action, input);
    // The machine this thread used last may be gone or have lost its Chrome:
    // look again once. Only for calls that mean the same thing anywhere.
    return yield* forward(target.machine, threadId, action, input).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          if (!machineGone(error, action)) return yield* error;
          machineByThread.delete(threadId);
          const next = yield* route(threadId, undefined);
          if (next.kind === "remote" && next.machine.id !== target.machine.id)
            return yield* forward(next.machine, threadId, action, input);
          return yield* error;
        }),
      ),
    );
  });

// ── chrome_peer: the receiving side ─────────────────────────────────────────

const notForAgents = new BrowserExtensionToolError({
  code: "invalid_request",
  reason:
    "chrome_peer is for other Persi machines in the owner's fleet. Agents use the chrome_* tools.",
});

/**
 * Only another machine's worker grant may call chrome_peer: an MCP client
 * signed in under that machine's worker name, with more than read access,
 * and allowed by the owner in Settings › Machines › Chrome here. The name is the
 * client's own choice, so the owner's answer for that one grant is what
 * lets it in.
 */
const requirePeer = (caller: ChromePeerInput["caller"]) =>
  Effect.gen(function* () {
    yield* refuseChromeByTeamRules;
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const client = scope.client;
    if (
      client === undefined ||
      scope.thread !== undefined ||
      client.access === "read-only" ||
      client.label !== workerClientName(caller.environmentId)
    )
      return yield* notForAgents;
    const extension = yield* BrowserExtension.BrowserExtension;
    const state = extension.peerAccess({
      id: client.sessionId,
      machine: caller.machine || "Another machine",
      label: client.label,
      environmentId: caller.environmentId,
    });
    if (state === "allowed") return client;
    const here = extension.hub.machineName();
    const where = `Settings \u203a Machines \u203a Chrome on ${here}`;
    return yield* new BrowserExtensionToolError({
      code: "needs_approval",
      reason:
        state === "declined"
          ? `The owner declined Chrome on ${here} for this machine. It is not allowed yet; ask the owner to Allow it in ${where}, then retry.`
          : `Waiting for approval: Chrome on ${here} ${WAITS_FOR_OWNER}. Choose Allow in the popup or in ${where}, then retry.`,
    });
  });

/** How a thread on another machine is known in this machine's tab ownership. */
export const peerThreadKey = (caller: ChromePeerInput["caller"]) =>
  `peer:${caller.environmentId}:${caller.threadId}`;

const peer = (payload: ChromePeerInput) =>
  Effect.gen(function* () {
    const client = yield* requirePeer(payload.caller);
    if (payload.action === "chrome_upload") return yield* uploadStaysLocal;
    const input: unknown = yield* decodeInput[payload.action](payload.input).pipe(
      Effect.mapError(
        () =>
          new BrowserExtensionToolError({
            code: "invalid_request",
            reason: `The ${payload.action} request was not valid.`,
          }),
      ),
    );
    const extension = yield* BrowserExtension.BrowserExtension;
    const key = peerThreadKey(payload.caller);
    extension.hub.nameThread(key, {
      title: payload.caller.title || "Untitled thread",
      machine: payload.caller.machine,
    });
    // Access taken back while this call ran: let go of what it just took.
    const stillAllowed = Effect.suspend(() =>
      Effect.promise(async () => {
        if (extension.peerState(client.sessionId) !== "allowed")
          await extension.hub.stopThreadsWithPrefix(`peer:${payload.caller.environmentId}:`);
      }),
    );
    // Preserve only the fixed probe's unreadable-page result before the
    // fleet transport collapses Chrome error codes. Never classify by text.
    const result = yield* runLocal(
      key,
      payload.action,
      input,
      payload.approvedCloudAction,
      () => extension.peerState(client.sessionId) === "allowed",
    ).pipe(
      Effect.ensuring(stillAllowed),
      Effect.catch((error) =>
        payload.action === "chrome_evaluate" &&
        payload.input.expression === PAYMENT_PROBE &&
        (error.code === "page_error" || error.code === "timeout")
          ? Effect.succeed(null)
          : Effect.fail(error),
      ),
    );
    if (result === null) return { paymentProbeUnavailable: true };
    if (
      payload.action === "chrome_screenshot" &&
      (result as Answer<"chrome_screenshot">).screenshot.data.length > MAX_PEER_SCREENSHOT_CHARS
    )
      return yield* new BrowserExtensionToolError({
        code: "invalid_request",
        reason:
          "That screenshot is too large to send to another machine. Take it without fullPage, or scroll and take several.",
      });
    const encoded: unknown = yield* encodeAnswer[payload.action](result).pipe(Effect.orDie);
    return encoded as Record<string, unknown>;
  });

const handlers = {
  chrome_profiles: McpToolAccess.readsAsCaller((input) => run("chrome_profiles", input)),
  chrome_jarvis_show: McpToolAccess.actsAsCaller(showJarvis),
  chrome_tabs: McpToolAccess.readsAsCaller((input) => run("chrome_tabs", input)),
  chrome_open: McpToolAccess.actsAsCaller((input) => run("chrome_open", input)),
  chrome_navigate: McpToolAccess.actsAsCaller((input) => run("chrome_navigate", input)),
  chrome_snapshot: McpToolAccess.readsAsCaller((input) => run("chrome_snapshot", input)),
  chrome_click: McpToolAccess.actsAsCaller((input) => run("chrome_click", input)),
  chrome_type: McpToolAccess.actsAsCaller((input) => run("chrome_type", input)),
  chrome_press: McpToolAccess.actsAsCaller((input) => run("chrome_press", input)),
  chrome_upload: McpToolAccess.actsAsCaller((input) => run("chrome_upload", input)),
  chrome_screenshot: McpToolAccess.readsAsCaller((input) => run("chrome_screenshot", input)),
  chrome_evaluate: McpToolAccess.actsAsCaller((input) => run("chrome_evaluate", input)),
  chrome_close: McpToolAccess.actsAsCaller((input) => run("chrome_close", input)),
  // This machine's Chrome only: the card and the view are for the machine with the tab.
  chrome_sign_in_needed: McpToolAccess.actsAsCaller((input) =>
    requireChromeAccess.pipe(
      Effect.flatMap((scope) =>
        Effect.gen(function* () {
          if (yield* guiding(scope.thread.threadId))
            return yield* new BrowserExtensionToolError({
              code: "invalid_request",
              reason: "Leave sign-in to the person during Jarvis Guide.",
            });
          return yield* signInNeeded(scope, input);
        }),
      ),
    ),
  ),
  // Checks its own caller: another machine, never an agent.
  chrome_peer: McpToolAccess.reads(peer),
} satisfies McpToolAccess.Handlers<typeof ChromeToolkit.tools>;

const { chrome_screenshot, ...standardHandlers } = handlers;

export const layerStandard = McpToolAccess.toWorkerLayer(ChromeStandardToolkit, standardHandlers);

export const layerScreenshot = McpToolAccess.toWorkerLayer(ChromeScreenshotToolkit, {
  chrome_screenshot,
});

/** For tests: one chrome_* call as a thread here, and chrome_peer as another machine sends it. */
export { peer as runChromePeer, run as runChromeTool };
