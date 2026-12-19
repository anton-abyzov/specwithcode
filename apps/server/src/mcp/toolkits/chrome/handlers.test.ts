import { vi } from "vite-plus/test";
import { BrowserRelayError } from "../../../browserExtension/relayHub.ts";
import * as TestClock from "effect/testing/TestClock";
// @effect-diagnostics globalDate:off -- drives the chrome_* handlers with a fake extension and a fake fleet.
import { TeamRules, teamRulesOf } from "../../../teamRules/TeamRules.ts";
import {
  type ChromePeerInput,
  type ChromeToolName,
  EnvironmentId,
  type ExecutionEnvironmentDescriptor,
  type OrchestratorMcpMachineRef,
  OrchestratorMcpFailure,
  PAYMENT_DECLINE,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "@effect/vitest";

import * as BrowserExtension from "../../../browserExtension/BrowserExtension.ts";
import { ChromeTools } from "../../../browserExtension/chromeTools.ts";
import { connectFake, setup } from "../../../browserExtension/fakeChrome.testkit.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { workerClientName } from "../../../fleet/workerGrantMint.ts";
import { prepareGuide } from "../../../orchestration-v2/jarvisHandoff.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import {
  ALLOW_LABEL,
  APPROVAL_TTL_MS,
  DECLINE_LABEL,
  DECLINED_MESSAGE,
  PENDING_MESSAGE,
  QUESTION_ID,
} from "./cloudDeleteApproval.ts";
import { runChromePeer, runChromeTool } from "./handlers.ts";

const HELD = {
  provider: "Google Cloud",
  host: "console.cloud.google.com",
  action: "Shut down project",
  key: "console.cloud.google.com|project",
  label: "Shut down",
};

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const B: OrchestratorMcpMachineRef = { id: "b", label: "Studio B", environmentId: ENV_B };

const threadScope = (threadId: string): McpInvocationContext.McpInvocationScope => ({
  environmentId: ENV_A,
  capabilities: new Set(["preview", "orchestration"]),
  issuedAt: 0,
  requestNamespace: `thread:${threadId}`,
  thread: {
    threadId: ThreadId.make(threadId),
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
});

const peerScope = (label: string, access: "auto" | "read-only" = "auto") =>
  ({
    environmentId: ENV_B,
    capabilities: new Set(["orchestration", "worktree", "pull-requests"]),
    issuedAt: 0,
    requestNamespace: "client:grant",
    thread: undefined,
    client: { sessionId: "grant", label, access },
  }) as McpInvocationContext.McpInvocationScope;

const environment = (environmentId: EnvironmentId, label: string) =>
  Layer.succeed(ServerEnvironment.ServerEnvironment, {
    getEnvironmentId: Effect.succeed(environmentId),
    getDescriptor: Effect.succeed({
      environmentId,
      label,
    } as unknown as ExecutionEnvironmentDescriptor),
  });

const threads = Layer.succeed(ThreadManagementService.ThreadManagementService, {
  getThreadShell: (threadId: ThreadId) =>
    Effect.succeed({ id: threadId, title: `Title of ${threadId}`, deletedAt: null }),
} as unknown as ThreadManagementService.ThreadManagementService["Service"]);

/**
 * Machine B: its own Chrome, reached only through chrome_peer as B's MCP
 * server runs it for A's worker grant.
 */
/** The owner of B allows A's grant (session "grant") in Settings › Machines › Chrome. */
const allowGrant = (extension: BrowserExtension.BrowserExtensionShape) => {
  extension.peerAccess({ id: "grant", machine: "Studio A", label: "x", environmentId: "env-a" });
  return extension.answerPeer("grant", true);
};

function machineB(allowed = true) {
  const { extension, token } = setup();
  const chrome = connectFake(extension, token, "Work");
  if (allowed) void allowGrant(extension);
  const layer = Layer.mergeAll(
    Layer.succeed(BrowserExtension.BrowserExtension, extension),
    Layer.succeed(McpInvocationContext.McpInvocationContext, peerScope(workerClientName(ENV_A))),
    environment(ENV_B, "Studio B"),
    threads,
  );
  const calls: Array<{ readonly tool: string; readonly arguments: Record<string, unknown> }> = [];
  const answer = (args: Record<string, unknown>) =>
    runChromePeer(args as ChromePeerInput).pipe(Effect.provide(layer));
  return { extension, chrome, calls, answer };
}

/** Machine A: no Chrome of its own, with B in its fleet. */
function machineA(
  b: ReturnType<typeof machineB> | null,
  ownChrome = false,
  threadService = threads,
) {
  const { extension, token } = setup();
  const chrome = ownChrome ? connectFake(extension, token, "Home") : null;
  const fleet = {
    enabled: true,
    resolveMachine: (target: string | undefined) =>
      target === undefined || target === "local"
        ? Effect.succeed({ kind: "local" as const })
        : target === "b"
          ? Effect.succeed({ kind: "remote" as const, machine: B })
          : Effect.fail(
              new OrchestratorMcpFailure({ code: "unknown_machine", message: `No ${target}` }),
            ),
    listMachines: () =>
      Effect.succeed({
        local: { id: "local", label: "Studio A", environmentId: ENV_A },
        machines: b === null ? [] : [{ ...B, status: "ready", access: "auto" }],
        projectWorkerMachine: null,
      }),
    proxy: (input: { tool: string; arguments: Record<string, unknown> }) =>
      Effect.suspend(() => {
        b!.calls.push(input);
        return b!.answer(input.arguments).pipe(
          Effect.map((answer) => ({ ...answer, machine: B })),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: `Studio B: ${error.reason}`,
              }),
          ),
        );
      }),
  } as unknown as RemoteWorkers.RemoteWorkersShape;
  const as = (threadId: string) =>
    Layer.mergeAll(
      Layer.succeed(BrowserExtension.BrowserExtension, extension),
      Layer.succeed(RemoteWorkers.RemoteWorkers, fleet),
      Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope(threadId)),
      environment(ENV_A, "Studio A"),
      threadService,
    );
  const call = <N extends ChromeToolName>(
    threadId: string,
    tool: N,
    input: Record<string, unknown> = {},
  ) => runChromeTool(tool, input).pipe(Effect.provide(as(threadId)));
  const exit = <N extends ChromeToolName>(
    threadId: string,
    tool: N,
    input: Record<string, unknown> = {},
  ) => Effect.exit(call(threadId, tool, input));
  return { extension, chrome, call, exit };
}

/** A thread service that keeps the cards a test's clicks raise, and lets the test answer them. */
function cardThreads() {
  type Card = {
    id: string;
    kind: "user_input";
    status: "pending" | "resolved" | "cancelled";
    createdAt: DateTime.Utc;
    resolvedAt: DateTime.Utc | null;
    answers?: Record<string, string>;
  };
  const cards: Array<Card> = [];
  const recorded: Array<{
    requestId: string;
    questions: ReadonlyArray<{
      header: string;
      question: string;
      options: ReadonlyArray<{ label: string; value?: string }>;
    }>;
  }> = [];
  let live = true;
  const layer = Layer.succeed(ThreadManagementService.ThreadManagementService, {
    getThreadShell: (threadId: ThreadId) =>
      Effect.succeed({ id: threadId, title: `Title of ${threadId}`, deletedAt: null }),
    getThreadRecords: () =>
      Effect.succeed({
        runs: live
          ? [
              {
                id: "run-1",
                status: "running",
                ordinal: 1,
                rootNodeId: "node-1",
                providerInstanceId: "codex",
              },
            ]
          : [],
        runtimeRequests: cards,
      }),
    dispatch: (command: { type: string } & (typeof recorded)[number]) =>
      Effect.sync(() => {
        recorded.push(command);
        cards.push({
          id: command.requestId,
          kind: "user_input",
          status: "pending",
          createdAt: DateTime.makeUnsafe(0),
          resolvedAt: null,
        });
      }),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"]);
  return {
    layer,
    recorded,
    /**
     * The person answers the waiting card, or dismisses it with no answer.
     * `it.effect` runs on the test clock, where now is 0.
     */
    answer: (label: string | null, at = 0) => {
      const card = cards.findLast((entry) => entry.status === "pending")!;
      card.status = label === null ? "cancelled" : "resolved";
      card.resolvedAt = DateTime.makeUnsafe(at);
      if (label !== null) card.answers = { [QUESTION_ID]: label };
    },
    endTurn: () => {
      live = false;
    },
  };
}

const SHUT_DOWN = {
  label: "Shut down",
  context: "",
  url: "https://console.cloud.google.com/iam-admin/settings?project=example",
};
/** A message as it reads inside a JSON-encoded exit. */
const quoted = (message: string) => JSON.stringify(message).slice(1, -1);
const clicksOf = (chrome: {
  readonly calls: ReadonlyArray<{ method: string; params: unknown[] }>;
}) =>
  chrome.calls.filter(
    (call) =>
      call.method === "chrome.debugger.sendCommand" &&
      call.params[1] === "Input.dispatchMouseEvent",
  ).length / 3;

describe("a click that deletes or shuts down a cloud project (1679)", () => {
  it.effect("is held for a card only once, runs after Allow and stops when the Allow ends", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const a = machineA(null, true, cards.layer);
      const chrome = a.chrome!;
      yield* a.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
      chrome.target = SHUT_DOWN;

      const first = yield* a.exit("t1", "chrome_click", { ref: "e1" });
      expect(Exit.isFailure(first)).toBe(true);
      expect(JSON.stringify(first)).toContain("needs_approval");
      expect(JSON.stringify(first)).toContain(quoted(PENDING_MESSAGE(HELD)));
      expect(clicksOf(chrome)).toBe(0);
      expect(cards.recorded).toHaveLength(1);
      expect(cards.recorded[0]!.requestId).toMatch(/^cloud-delete:v1:t1:[a-f0-9]{16}:1$/);
      expect(cards.recorded[0]!.questions[0]!.question).toContain("console.cloud.google.com");
      expect(cards.recorded[0]!.questions[0]!.question).toContain("your Chrome");

      // Asking again, or passing an approval as an argument, shows no second card and clicks nothing.
      yield* a.exit("t1", "chrome_click", { ref: "e1" });
      yield* a.exit("t1", "chrome_click", { ref: "e1", approvedCloudAction: HELD.key });
      expect(cards.recorded).toHaveLength(1);
      expect(clicksOf(chrome)).toBe(0);

      cards.answer(ALLOW_LABEL);
      yield* a.call("t1", "chrome_click", { ref: "e1" });
      // The console's own confirm dialog is the same action: no second card.
      chrome.target = { ...SHUT_DOWN, context: "Shut down project example? Cancel Shut down" };
      yield* a.call("t1", "chrome_click", { ref: "e1" });
      expect(clicksOf(chrome)).toBe(2);
      expect(cards.recorded).toHaveLength(1);

      // Another thread has no approval, and gets its own card.
      yield* a.call("t2", "chrome_open", { url: "https://console.cloud.google.com/" });
      const other = yield* a.exit("t2", "chrome_click", { ref: "e1" });
      expect(Exit.isFailure(other)).toBe(true);
      expect(clicksOf(chrome)).toBe(2);
    }),
  );

  it.effect("does not click or ask again after the person refused or dismissed the card", () =>
    Effect.gen(function* () {
      for (const answer of [DECLINE_LABEL, "not now", null]) {
        const cards = cardThreads();
        const a = machineA(null, true, cards.layer);
        yield* a.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
        a.chrome!.target = SHUT_DOWN;
        yield* a.exit("t1", "chrome_click", { ref: "e1" });
        cards.answer(answer);
        const refused = yield* a.exit("t1", "chrome_click", { ref: "e1" });
        expect(JSON.stringify(refused)).toContain(quoted(DECLINED_MESSAGE(HELD)));
        expect(cards.recorded).toHaveLength(1);
        expect(clicksOf(a.chrome!)).toBe(0);
      }
    }),
  );

  it.effect("asks again once an old Allow has run out, and refuses between turns", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const a = machineA(null, true, cards.layer);
      yield* a.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
      a.chrome!.target = SHUT_DOWN;
      yield* a.exit("t1", "chrome_click", { ref: "e1" });
      cards.answer(ALLOW_LABEL, -APPROVAL_TTL_MS - 1);
      yield* a.exit("t1", "chrome_click", { ref: "e1" });
      expect(cards.recorded.map((card) => card.requestId.at(-1))).toEqual(["1", "2"]);
      expect(clicksOf(a.chrome!)).toBe(0);

      const quiet = cardThreads();
      quiet.endTurn();
      const b = machineA(null, true, quiet.layer);
      yield* b.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
      b.chrome!.target = SHUT_DOWN;
      const refused = yield* b.exit("t1", "chrome_click", { ref: "e1" });
      expect(JSON.stringify(refused)).toContain("needs a live turn");
      expect(quiet.recorded).toHaveLength(0);
      expect(clicksOf(b.chrome!)).toBe(0);
    }),
  );

  it.effect("leaves every other click as it was: no card and one click", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const a = machineA(null, true, cards.layer);
      yield* a.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
      for (const target of [
        null,
        { ...SHUT_DOWN, label: "Create project" },
        { ...SHUT_DOWN, label: "Delete", context: "Delete service account sa@example?" },
        { ...SHUT_DOWN, url: "https://example.com/admin", label: "Delete project" },
      ]) {
        a.chrome!.target = target;
        yield* a.call("t1", "chrome_click", { ref: "e1" });
      }
      expect(clicksOf(a.chrome!)).toBe(4);
      expect(cards.recorded).toHaveLength(0);
    }),
  );

  it.effect("holds a lent Chrome on its own machine and shows the card where the thread is", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const b = machineB();
      const a = machineA(b, false, cards.layer);
      yield* a.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
      b.chrome.target = SHUT_DOWN;

      // B refuses a peer call that carries no approval, whatever its input says.
      const direct = yield* Effect.exit(
        b.answer({
          action: "chrome_click",
          input: { ref: "e1", approvedCloudAction: HELD.key },
          caller: { environmentId: "env-a", machine: "Studio A", threadId: "t1", title: "" },
        }),
      );
      expect(JSON.stringify(direct)).toContain("needs_approval");
      expect(clicksOf(b.chrome)).toBe(0);

      const first = yield* a.exit("t1", "chrome_click", { ref: "e1" });
      expect(JSON.stringify(first)).toContain(quoted(PENDING_MESSAGE(HELD)));
      expect(cards.recorded).toHaveLength(1);
      expect(cards.recorded[0]!.questions[0]!.question).toContain("Chrome on Studio B");
      expect(b.calls.at(-1)!.arguments).not.toHaveProperty("approvedCloudAction");
      expect(clicksOf(b.chrome)).toBe(0);

      cards.answer(ALLOW_LABEL);
      yield* a.call("t1", "chrome_click", { ref: "e1" });
      expect(b.calls.at(-1)!.arguments).toMatchObject({ approvedCloudAction: HELD.key });
      expect(clicksOf(b.chrome)).toBe(1);
    }),
  );

  it.effect(
    "holds chrome_press and chrome_evaluate with the same person-only card, locally and on another machine",
    () =>
      Effect.gen(function* () {
        const keysOf = (chrome: {
          readonly calls: ReadonlyArray<{ method: string; params: unknown[] }>;
        }) =>
          chrome.calls.filter(
            (call) =>
              call.method === "chrome.debugger.sendCommand" &&
              call.params[1] === "Input.dispatchKeyEvent",
          ).length;

        // Local Chrome: press and evaluate both raise the person-only card and run after Allow.
        const localCards = cardThreads();
        const local = machineA(null, true, localCards.layer);
        const localChrome = local.chrome!;
        yield* local.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
        localChrome.focused = {
          url: SHUT_DOWN.url,
          items: [{ label: SHUT_DOWN.label, context: SHUT_DOWN.context }],
        };
        const heldPress = yield* local.exit("t1", "chrome_press", { key: "Enter" });
        expect(JSON.stringify(heldPress)).toContain(
          quoted(PENDING_MESSAGE({ ...HELD, via: "key" })),
        );
        expect(localCards.recorded).toHaveLength(1);
        expect(keysOf(localChrome)).toBe(0);

        localChrome.scriptClick = SHUT_DOWN;
        const heldEval = yield* local.exit("t1", "chrome_evaluate", {
          expression: "document.querySelector('button').click()",
        });
        expect(JSON.stringify(heldEval)).toContain(
          quoted(PENDING_MESSAGE({ ...HELD, via: "script" })),
        );
        // Same card covers the same host and resource kind.
        expect(localCards.recorded).toHaveLength(1);

        localCards.answer(ALLOW_LABEL);
        yield* local.call("t1", "chrome_press", { key: "Enter" });
        expect(keysOf(localChrome)).toBeGreaterThan(0);
        yield* local.call("t1", "chrome_evaluate", {
          expression: "document.querySelector('button').click()",
        });

        // Remote Chrome: press and evaluate hold on B, show the card on A, and succeed after Allow.
        const remoteCards = cardThreads();
        const b = machineB();
        const a = machineA(b, false, remoteCards.layer);
        yield* a.call("t1", "chrome_open", { url: "https://console.cloud.google.com/" });
        b.chrome.focused = {
          url: SHUT_DOWN.url,
          items: [{ label: SHUT_DOWN.label, context: SHUT_DOWN.context }],
        };
        const remotePress = yield* a.exit("t1", "chrome_press", { key: "Enter" });
        expect(JSON.stringify(remotePress)).toContain(
          quoted(PENDING_MESSAGE({ ...HELD, via: "key" })),
        );
        expect(remoteCards.recorded).toHaveLength(1);
        expect(remoteCards.recorded[0]!.questions[0]!.question).toContain("Chrome on Studio B");
        expect(keysOf(b.chrome)).toBe(0);

        b.chrome.scriptClick = SHUT_DOWN;
        const remoteEval = yield* a.exit("t1", "chrome_evaluate", {
          expression: "document.querySelector('button').click()",
        });
        expect(JSON.stringify(remoteEval)).toContain(
          quoted(PENDING_MESSAGE({ ...HELD, via: "script" })),
        );

        // Multi-key approval loop: a script hitting two distinct guarded resources
        // settles a card for each and carries both approved keys on retry (locally and over chrome_peer).
        const CLOSE_BILLING = {
          url: "https://console.cloud.google.com/billing",
          label: "Close billing account",
          context: "Billing",
        };
        const multiCards = cardThreads();
        const multiHost = machineA(null, true, multiCards.layer);
        const multiChrome = multiHost.chrome!;
        yield* multiHost.call("t-multi", "chrome_open", {
          url: "https://console.cloud.google.com/",
        });
        multiChrome.scriptClicks = [SHUT_DOWN, CLOSE_BILLING];
        const firstHold = yield* multiHost.exit("t-multi", "chrome_evaluate", {
          expression: "a.click(); b.click()",
        });
        expect(Exit.isFailure(firstHold)).toBe(true);
        expect(multiCards.recorded).toHaveLength(1);
        multiCards.answer(ALLOW_LABEL);
        // After approving the first key, retrying hits the second key and raises its own card.
        const secondHold = yield* multiHost.exit("t-multi", "chrome_evaluate", {
          expression: "a.click(); b.click()",
        });
        expect(Exit.isFailure(secondHold)).toBe(true);
        expect(multiCards.recorded).toHaveLength(2);
        multiCards.answer(ALLOW_LABEL);
        // With both cards approved, the script runs cleanly.
        const multiDone = yield* multiHost.call("t-multi", "chrome_evaluate", {
          expression: "a.click(); b.click()",
        });
        expect(multiDone.tabId).toBeGreaterThan(0);

        // Same multi-key sequence over chrome_peer.
        const peerMultiCards = cardThreads();
        const bMulti = machineB();
        const aMulti = machineA(bMulti, false, peerMultiCards.layer);
        yield* aMulti.call("t-peer-multi", "chrome_open", {
          url: "https://console.cloud.google.com/",
        });
        bMulti.chrome.scriptClicks = [SHUT_DOWN, CLOSE_BILLING];
        const peerFirstHold = yield* aMulti.exit("t-peer-multi", "chrome_evaluate", {
          expression: "a.click(); b.click()",
        });
        expect(Exit.isFailure(peerFirstHold)).toBe(true);
        expect(peerMultiCards.recorded).toHaveLength(1);
        peerMultiCards.answer(ALLOW_LABEL);
        const peerSecondHold = yield* aMulti.exit("t-peer-multi", "chrome_evaluate", {
          expression: "a.click(); b.click()",
        });
        expect(Exit.isFailure(peerSecondHold)).toBe(true);
        expect(peerMultiCards.recorded).toHaveLength(2);
        peerMultiCards.answer(ALLOW_LABEL);
        const peerMultiDone = yield* aMulti.call("t-peer-multi", "chrome_evaluate", {
          expression: "a.click(); b.click()",
        });
        expect(peerMultiDone.tabId).toBeGreaterThan(0);

        remoteCards.answer(ALLOW_LABEL);
        yield* a.call("t1", "chrome_press", { key: "Enter" });
        expect(b.calls.at(-1)!.arguments).toMatchObject({ approvedCloudAction: HELD.key });
        expect(keysOf(b.chrome)).toBeGreaterThan(0);
        yield* a.call("t1", "chrome_evaluate", {
          expression: "document.querySelector('button').click()",
        });
        expect(b.calls.at(-1)!.arguments).toMatchObject({ approvedCloudAction: HELD.key });
      }),
  );
});

describe("Jarvis on another machine", () => {
  function session(threadId: string) {
    const request = {
      id: "request",
      role: "user",
      createdBy: "user",
      creationSource: "web",
      text: "Where exactly, and what to enter? Just show me.",
    };
    const active = {
      id: "current",
      threadId,
      status: "running",
      ordinal: 2,
      providerInstanceId: "codex",
      providerThreadId: "provider",
      userMessageId: request.id,
    };
    const runs = [{ id: "earlier", status: "completed", ordinal: 1 }, active];
    const read = (_: unknown, __: unknown, filter?: { messageRunIds?: string[] }) =>
      Effect.succeed({
        runs,
        providerThreads: [{ id: "provider", providerSessionId: "session" }],
        messages:
          filter?.messageRunIds?.[0] === "earlier"
            ? [
                {
                  role: "assistant",
                  text: "On the Work profile, enter Site name in the Chrome tab.",
                },
              ]
            : [request],
      });
    const layer = Layer.succeed(ThreadManagementService.ThreadManagementService, {
      getThreadShell: () => Effect.succeed({ id: threadId, title: "Guide", deletedAt: null }),
      getThreadRecords: read,
    } as unknown as ThreadManagementService.ThreadManagementService["Service"]);
    const start = () =>
      prepareGuide(
        ...([{ ...request, threadId }, active, runs, read] as unknown as Parameters<
          typeof prepareGuide
        >),
      );
    return { layer, request, active, start, runs };
  }

  it.effect(
    "requires a person's current step, pins the remote tab, and spends the step only once",
    () =>
      Effect.gen(function* () {
        const id = "guide-worker";
        const { layer, request, active, start } = session(id);
        const b = machineB();
        const a = machineA(b, true, layer);
        const { tabs } = yield* a.call(id, "chrome_tabs", { machine: "b", profile: "Work" });
        const input = {
          machine: "b",
          profile: "Work",
          tabId: 1,
          guideTarget: tabs[0]!.guideTarget,
          control: "Site name",
        };
        const show = () => a.exit(id, "chrome_jarvis_show", input);
        request.createdBy = "agent";
        expect(yield* start()).toBeNull();
        expect(Exit.isFailure(yield* show())).toBe(true);
        request.createdBy = "user";
        expect(yield* start()).toBe("first");
        expect(
          Exit.isFailure(yield* a.exit(id, "chrome_click", { machine: "b", tabId: 1, ref: "e1" })),
        ).toBe(true);
        expect(
          Exit.isFailure(yield* a.exit(id, "chrome_snapshot", { machine: "b", tabId: 1 })),
        ).toBe(true);
        active.status = "interrupted";
        expect(Exit.isFailure(yield* show())).toBe(true);
        active.status = "running";
        expect(b.calls).toHaveLength(1);
        const original = b.extension.hub.call.bind(b.extension.hub);
        const spy = vi
          .spyOn(b.extension.hub, "call")
          .mockImplementation((profile, method, params, ...rest) => {
            if (method === "chrome.debugger.sendCommand" && params[1] === "Runtime.evaluate") {
              const { expression, contextId, userGesture } = params[2] as {
                expression: string;
                contextId: number;
                userGesture: boolean;
              };
              expect(contextId).toBe(7);
              expect(userGesture).toBe(false);
              if (expression.endsWith(',"Outdated name")'))
                return Promise.resolve({ result: { value: null } });
              return Promise.resolve({
                result: {
                  value: expression.startsWith("globalThis.persiDraw(")
                    ? true
                    : { x: 10, y: 10, w: 160, h: 48, width: 900, height: 600, entry: true },
                },
              });
            }
            return original(profile, method, params, ...rest);
          });
        try {
          expect(
            Exit.isFailure(yield* a.exit(id, "chrome_jarvis_show", { ...input, profile: "Wrok" })),
          ).toBe(true);
          expect(
            Exit.isFailure(
              yield* a.exit(id, "chrome_jarvis_show", { ...input, control: "Outdated name" }),
            ),
          ).toBe(true);
          expect(b.chrome.calls.some((c) => c.params[1] === "Page.bringToFront")).toBe(false);
          expect(yield* a.call(id, "chrome_jarvis_show", input)).toEqual({
            profile: "Work",
            tabId: 1,
            shown: true,
          });
          expect(Exit.isFailure(yield* show())).toBe(true);
          expect(b.calls).toHaveLength(4);
          expect(b.chrome.calls.filter((c) => c.params[1] === "Page.bringToFront")).toHaveLength(1);
          expect(b.chrome.calls.filter((c) => c.method === "persi.guideFocus")).toHaveLength(1);
          expect(a.chrome!.calls).toHaveLength(0);
          expect(b.extension.hub.profiles()[0]!.tabOwners.size).toBe(0);
        } finally {
          spy.mockRestore();
        }
      }),
  );

  it.effect("a failed focus cannot replay until the person asks to show the same step again", () =>
    Effect.gen(function* () {
      const id = "guide-focus";
      const { layer, request, active, start, runs } = session(id);
      const b = machineB();
      const a = machineA(b, true, layer);
      const target = { machine: "b", profile: "Work" };
      const { tabs } = yield* a.call(id, "chrome_tabs", target);
      const input = {
        ...target,
        tabId: 1,
        guideTarget: tabs[0]!.guideTarget,
        control: "Site name",
      };
      const show = () => a.exit(id, "chrome_jarvis_show", input);
      expect(yield* start()).toBe("first");
      const original = b.extension.hub.call.bind(b.extension.hub);
      let inFront = false;
      let focusRequests = 0;
      const spy = vi
        .spyOn(b.extension.hub, "call")
        .mockImplementation((profile, method, params, ...rest) => {
          if (method === "persi.guideFocus") {
            focusRequests++;
            return Promise.resolve({ focused: inFront });
          }
          if (method === "chrome.debugger.sendCommand" && params[1] === "Runtime.evaluate") {
            const { expression } = params[2] as { expression: string };
            return Promise.resolve({
              result: {
                value: expression.startsWith("globalThis.persiDraw(")
                  ? true
                  : { x: 10, y: 10, w: 160, h: 48, width: 900, height: 600, entry: true },
              },
            });
          }
          return original(profile, method, params, ...rest);
        });
      try {
        const refused = yield* show();
        expect(Exit.isFailure(refused)).toBe(true);
        if (Exit.isFailure(refused)) expect(String(refused.cause)).toContain("in front");
        inFront = true;
        expect(Exit.isFailure(yield* show())).toBe(true);
        expect(focusRequests).toBe(1);
        runs.splice(1, 0, { ...active, status: "completed" });
        request.text = "Show me";
        request.id = "retry";
        Object.assign(active, { id: "retry-run", ordinal: 3, userMessageId: request.id });
        expect(yield* start()).toBe("first");
        expect(Exit.isSuccess(yield* show())).toBe(true);
        expect(focusRequests).toBe(2);
      } finally {
        spy.mockRestore();
      }
    }),
  );

  it.effect("never attaches to a changed, duplicate, private or other worker's tab", () =>
    Effect.gen(function* () {
      const b = machineB();
      const stale = session("stale");
      expect(yield* stale.start()).toBe("first");
      const a = machineA(b, true, stale.layer);
      const base = { machine: "b", profile: "Work", tabId: 1, control: "Site name" };
      const profile = b.extension.hub.profiles()[0]!;
      const apply = (id: string) =>
        Effect.gen(function* () {
          const state = session(id);
          expect(yield* state.start()).toBe("first");
          const worker = machineA(b, true, state.layer);
          const listed = yield* worker.call(id, "chrome_tabs", { machine: "b", profile: "Work" });
          const guideTarget = listed.tabs[0]!.guideTarget;
          if (id === "foreign") b.extension.hub.claimTab(profile, "other", 1);
          if (id === "private") b.extension.hub.holdForPerson(profile, 1, "owner");
          return yield* worker.exit(id, "chrome_jarvis_show", { ...base, guideTarget });
        });
      const { tabs } = yield* a.call("stale", "chrome_tabs", { machine: "b", profile: "Work" });
      const tab = b.chrome.tabs.get(1)!;
      tab.url = "https://different.example.test/";
      expect(
        Exit.isFailure(
          yield* a.exit("stale", "chrome_jarvis_show", {
            ...base,
            guideTarget: tabs[0]!.guideTarget,
          }),
        ),
      ).toBe(true);
      b.chrome.tabs.set(2, { ...tab, id: 2 });
      expect(Exit.isFailure(yield* apply("duplicate"))).toBe(true);
      b.chrome.tabs.delete(2);
      expect(Exit.isFailure(yield* apply("foreign"))).toBe(true);
      expect(b.extension.hub.tabOwner(profile, 1)).toBe("other");
      b.extension.hub.releaseTab(profile, 1);
      expect(Exit.isFailure(yield* apply("private"))).toBe(true);
      expect(
        b.chrome.calls.some(
          (c) => c.method === "persi.guideAttach" || c.method === "chrome.debugger.attach",
        ),
      ).toBe(false);
    }),
  );

  it.effect("does not replay an uncertain relay error, or keep a later run locked", () =>
    Effect.gen(function* () {
      const id = "guide-uncertain";
      const { layer, active, start } = session(id);
      const b = machineB();
      const a = machineA(b, true, layer);
      const base = { machine: "b", profile: "Work" };
      expect(yield* start()).toBe("first");
      const { tabs } = yield* a.call(id, "chrome_tabs", base);
      const show = () =>
        a.exit(id, "chrome_jarvis_show", {
          ...base,
          tabId: 1,
          guideTarget: tabs[0]!.guideTarget,
          control: "Site name",
        });
      b.chrome.failNext.set("Runtime.evaluate", "Relay timeout");
      expect(Exit.isFailure(yield* show())).toBe(true);
      expect(Exit.isFailure(yield* show())).toBe(true);
      expect(b.chrome.calls.filter((c) => c.method === "persi.guideAttach")).toHaveLength(1);
      expect(Exit.isFailure(yield* a.exit(id, "chrome_tabs", { machine: "b" }))).toBe(true);
      active.id = "distinct-continuation";
      expect(Exit.isSuccess(yield* a.exit(id, "chrome_tabs", { machine: "b" }))).toBe(true);
      expect(Exit.isFailure(yield* show())).toBe(true);
    }),
  );
});

describe("Chrome on another machine", () => {
  it.effect("uses the connected machine's Chrome when none is paired here", () =>
    Effect.gen(function* () {
      const b = machineB();
      const a = machineA(b);
      const listed = yield* a.call("t1", "chrome_profiles");
      expect(listed.profiles).toEqual([expect.objectContaining({ name: "Work", machine: "b" })]);
      expect(listed.hint).toContain("Studio B");

      const opened = yield* a.call("t1", "chrome_open", { url: "https://example.com/" });
      expect(opened.profile).toBe("Work");
      expect(opened.linkCheck).toBe("Requested link form checked. No threat list was consulted.");
      // The call carried the thread and its title, never the machine parameter.
      const sent = b.calls.at(-1)!.arguments as { input: object; caller: object };
      expect(sent.input).toEqual({ url: "https://example.com/" });
      expect(sent.caller).toEqual({
        environmentId: "env-a",
        machine: "Studio A",
        threadId: "t1",
        title: "Title of t1",
      });

      // B's Settings › Machines › Chrome shows the thread by title and machine.
      const [profile] = b.extension.status().profiles;
      expect(profile!.threads).toEqual([
        expect.objectContaining({ title: "Title of t1", machine: "Studio A", tabs: 1 }),
      ]);
      expect(b.extension.status().recentActions[0]).toMatchObject({
        tool: "chrome_open",
        title: "Title of t1",
        machine: "Studio A",
      });
      const navigated = yield* a.call("t1", "chrome_navigate", {
        tabId: opened.tabId,
        url: "http://example.com/",
      });
      expect(navigated.linkCheck).toContain("does not use HTTPS");
    }),
  );

  it.effect("keeps threads from another machine in their own tabs, apart from B's threads", () =>
    Effect.gen(function* () {
      const b = machineB();
      const a = machineA(b);
      const first = yield* a.call("t1", "chrome_open", { url: "https://a.example/" });
      yield* a.call("t2", "chrome_open", { url: "https://b.example/" });
      const stolen = yield* a.exit("t2", "chrome_snapshot", { tabId: first.tabId });
      expect(Exit.isFailure(stolen)).toBe(true);
      expect(JSON.stringify(stolen)).toContain("belongs to another Persi thread");
      // A thread on B with the same id is still another thread.
      const tabs = yield* a.call("t1", "chrome_tabs");
      expect(tabs.tabs.find((tab) => tab.tabId === first.tabId)?.thisThread).toBe(true);
      expect(b.extension.status().profiles[0]!.threads).toHaveLength(2);
      const local = new ChromeTools(b.extension.hub);
      const onB = yield* Effect.tryPromise(() => local.snapshot("t1", { tabId: first.tabId })).pipe(
        Effect.flip,
      );
      expect(String(onB.cause)).toMatch(/another/);
    }),
  );

  it.effect("prefers this machine's own Chrome, and goes to another only when named", () =>
    Effect.gen(function* () {
      const b = machineB();
      const a = machineA(b, true);
      const here = yield* a.call("t1", "chrome_open", { url: "https://example.com/" });
      expect(here.profile).toBe("Home");
      expect(b.calls).toHaveLength(0);
      const there = yield* a.call("t1", "chrome_open", {
        url: "https://example.com/",
        machine: "b",
      });
      expect(there.profile).toBe("Work");
      const listed = yield* a.call("t1", "chrome_profiles");
      expect(listed.profiles.map((profile) => [profile.name, profile.machine])).toEqual([
        ["Home", undefined],
        ["Work", "b"],
      ]);
    }),
  );

  it.effect("never forwards a single-hop worker's Chrome call to another machine", () =>
    Effect.gen(function* () {
      // The tool layer already refuses Chrome to a single-hop worker (McpToolAccess); this is
      // the handler's own second line, called here without that layer.
      const b = machineB();
      const a = machineA(b, true);
      // The thread is a worker another machine's assistant started here.
      const singleHop = Layer.succeed(WorkGrants.WorkGrants, {
        ...WorkGrants.WorkGrants.defaultValue(),
        enabled: true,
        originOf: () =>
          Effect.succeed({
            coordinatorEnvironmentId: EnvironmentId.make("env-origin"),
            path: [EnvironmentId.make("env-origin")],
            hops: 1,
            singleHop: true as const,
          }),
      });
      const here = yield* a
        .call("t1", "chrome_open", { url: "https://example.com/" })
        .pipe(Effect.provide(singleHop));
      expect(here.profile).toBe("Home");
      const there = yield* a
        .exit("t1", "chrome_open", { url: "https://example.com/", machine: "b" })
        .pipe(Effect.provide(singleHop));
      expect(String(there)).toContain("cannot use Chrome on");
      expect(b.calls).toHaveLength(0);
    }),
  );

  it.effect("refuses the Chrome tools when the rules turn Chrome off", () =>
    Effect.gen(function* () {
      const a = machineA(null);
      const off = Effect.provideService(
        TeamRules,
        teamRulesOf({
          status: "active",
          rules: { version: 1, owner: "Acme", tools: { chrome: false } },
          fingerprint: "3a9f",
          warnings: [],
        }),
      );
      const opened = yield* a.exit("t1", "chrome_open", { url: "https://example.com/" }).pipe(off);
      expect(JSON.stringify(opened)).toContain("Acme");
      const named = yield* a.exit("t1", "chrome_tabs", { machine: "b" }).pipe(off);
      expect(JSON.stringify(named)).toContain("Acme");
    }),
  );

  it.effect("keeps chrome_upload on this machine, from either side", () =>
    Effect.gen(function* () {
      const b = machineB();
      const a = machineA(b);
      const unnamed = yield* a.exit("t-upload", "chrome_upload", { paths: ["/tmp/a.jpg"] });
      expect(JSON.stringify(unnamed)).toContain("not_connected");
      const named = yield* a.exit("t-upload", "chrome_upload", {
        paths: ["/tmp/a.jpg"],
        machine: "b",
      });
      expect(JSON.stringify(named)).toContain("this machine's Chrome only");
      expect(b.calls).toHaveLength(0);

      const peered = yield* Effect.exit(
        b.answer({
          action: "chrome_upload",
          input: { paths: ["/etc/hosts"] },
          caller: { environmentId: "env-a", machine: "Studio A", threadId: "t", title: "t" },
        }),
      );
      expect(JSON.stringify(peered)).toContain("this machine's Chrome only");
    }),
  );

  it.effect("says it is not connected when no machine has Chrome", () =>
    Effect.gen(function* () {
      const a = machineA(null);
      const result = yield* a.exit("t1", "chrome_open", { url: "https://example.com/" });
      expect(JSON.stringify(result)).toContain("not_connected");
      const unknown = yield* a.exit("t1", "chrome_tabs", { machine: "nope" });
      expect(JSON.stringify(unknown)).toContain("invalid_request");
    }),
  );
});

describe("chrome_peer", () => {
  const call = (scope: McpInvocationContext.McpInvocationScope, environmentId = "env-a") => {
    const { extension, token } = setup();
    connectFake(extension, token, "Work");
    void allowGrant(extension);
    return Effect.exit(
      runChromePeer({
        action: "chrome_profiles",
        input: {},
        caller: { environmentId, machine: "Studio A", threadId: "t1", title: "T" },
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(BrowserExtension.BrowserExtension, extension),
            Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
          ),
        ),
      ),
    );
  };

  it.effect("answers the worker grant of the machine the caller names", () =>
    Effect.gen(function* () {
      expect(Exit.isSuccess(yield* call(peerScope(workerClientName(ENV_A))))).toBe(true);
    }),
  );

  it.effect("refuses agents, read-only clients and a grant naming another machine", () =>
    Effect.gen(function* () {
      for (const exit of [
        yield* call(threadScope("t1")),
        yield* call(peerScope(workerClientName(ENV_A), "read-only")),
        yield* call(peerScope("Claude Code")),
        yield* call(peerScope(workerClientName(ENV_A)), "env-c"),
      ]) {
        expect(Exit.isFailure(exit)).toBe(true);
        expect(JSON.stringify(exit)).toContain("chrome_peer is for other Persi machines");
      }
    }),
  );

  it.effect("waits for the owner here to allow a machine, and a decline lets go of its tabs", () =>
    Effect.gen(function* () {
      const b = machineB(false);
      const a = machineA(b);
      // A thread id no other test used, so no machine is remembered for it.
      const first = yield* a.exit("t-approval", "chrome_open", { url: "https://example.com/" });
      expect(JSON.stringify(first)).toContain("Waiting for approval");
      expect(JSON.stringify(first)).toContain("Settings › Machines › Chrome");
      expect(b.extension.status().peers).toEqual([
        expect.objectContaining({ id: "grant", machine: "Studio A", state: "pending" }),
      ]);
      // Nothing ran in B's Chrome.
      expect(b.chrome.calls.some((call) => call.method === "chrome.tabs.create")).toBe(false);

      yield* Effect.promise(() => b.extension.answerPeer("grant", true));
      const opened = yield* a.call("t-approval", "chrome_open", { url: "https://example.com/" });
      expect(opened.profile).toBe("Work");
      expect(b.extension.status().profiles[0]!.threads).toHaveLength(1);

      yield* Effect.promise(() => b.extension.answerPeer("grant", false));
      expect(b.extension.status().profiles[0]!.threads ?? []).toHaveLength(0);
      // Idle tabs and the remembered last tab are let go too.
      const profile = b.extension.hub.profiles()[0]!;
      expect([...profile.tabOwners.values()].map((owner) => owner.threadId)).toEqual([]);
      expect([...profile.lastTabByThread.keys()]).toEqual([]);
      const declined = yield* a.exit("t-approval", "chrome_tabs");
      expect(JSON.stringify(declined)).toContain("declined");
    }),
  );

  it.effect("does not replay a tab action on another machine after it failed", () =>
    Effect.gen(function* () {
      const b = machineB();
      const a = machineA(b);
      const opened = yield* a.call("t-replay", "chrome_open", { url: "https://example.com/" });
      const before = b.calls.length;
      const failed = yield* a.exit("t-replay", "chrome_snapshot", { tabId: opened.tabId + 999 });
      expect(Exit.isFailure(failed)).toBe(true);
      // One call, no fresh look for another machine.
      expect(b.calls.slice(before).map((call) => call.arguments.action)).toEqual([
        "chrome_snapshot",
      ]);
    }),
  );

  it.effect("lets go of an allowed machine's tabs when it is forgotten to make room", () =>
    Effect.gen(function* () {
      const b = machineB();
      const a = machineA(b);
      yield* a.call("t-evict", "chrome_open", { url: "https://example.com/" });
      for (let index = 0; index < 50; index += 1) {
        b.extension.peerAccess({
          id: `other-${index}`,
          machine: "M",
          label: "x",
          environmentId: `env-${index}`,
        });
        yield* Effect.promise(() => b.extension.answerPeer(`other-${index}`, true));
      }
      expect(b.extension.peerState("grant")).toBeUndefined();
      const profile = b.extension.hub.profiles()[0]!;
      expect([...profile.tabOwners.values()].map((owner) => owner.threadId)).toEqual([]);
    }),
  );
});

describe("payment actions", () => {
  it.effect("starts the retry window at the answer and preserves it across a cloud hold", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const a = machineA(null, true, cards.layer);
      yield* a.call("dual", "chrome_open", { url: "https://console.cloud.google.com/" });
      a.chrome!.target = SHUT_DOWN;
      a.chrome!.paymentProbe = {
        origin: "https://console.cloud.google.com",
        payment: true,
        amount: "$42",
        payee: "Merchant",
        documentId: 1,
      };
      const click = () => a.exit("dual", "chrome_click", { ref: "e1" });
      expect(Exit.isFailure(yield* click())).toBe(true);
      yield* TestClock.adjust("3 minutes");
      cards.answer("Allow once", 180000);
      expect(Exit.isFailure(yield* click())).toBe(true);
      expect(cards.recorded[1]!.requestId).toMatch(/^cloud-delete:/);
      expect(clicksOf(a.chrome!)).toBe(0);
      cards.answer(ALLOW_LABEL, 180000);
      expect(Exit.isSuccess(yield* click())).toBe(true);
      expect(cards.recorded).toHaveLength(2);
      expect(clicksOf(a.chrome!)).toBe(1);
      expect(Exit.isFailure(yield* click())).toBe(true);
      expect(clicksOf(a.chrome!)).toBe(1);
    }),
  );
  it.effect("surfaces a missing tab without asking for payment", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const a = machineA(null, true, cards.layer);
      const result = yield* a.exit("no-tab", "chrome_click", { ref: "e1" });
      expect(JSON.stringify(result)).toContain("tab_not_found");
      expect(cards.recorded).toHaveLength(0);
    }),
  );

  it.effect("binds one confirmation to the checkout and one retry", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const a = machineA(null, true, cards.layer);
      yield* a.call("payment", "chrome_open", { url: "https://shop.test/" });
      const page = {
        origin: "https://shop.test",
        payment: true,
        amount: "$42",
        payee: "Merchant",
        documentId: 1,
      };
      a.chrome!.paymentProbe = page;
      const click = () => a.exit("payment", "chrome_click", { ref: "e1" });
      expect(Exit.isFailure(yield* click())).toBe(true);
      expect(Exit.isFailure(yield* click())).toBe(true);
      expect(cards.recorded).toHaveLength(1);
      expect(cards.recorded[0]!.questions[0]!.question).toContain("$42");
      expect(cards.recorded[0]!.questions[0]!.options[0]!.label).toBe(PAYMENT_DECLINE);
      cards.answer("Allow once");
      a.chrome!.paymentProbe = { ...page, amount: "$43" };
      expect(Exit.isFailure(yield* click())).toBe(true);
      expect(clicksOf(a.chrome!)).toBe(0);
      cards.answer("Allow once");
      expect(Exit.isSuccess(yield* click())).toBe(true);
      expect(Exit.isFailure(yield* click())).toBe(true);
      expect(clicksOf(a.chrome!)).toBe(1);
    }),
  );
  it.effect("holds an unreadable remote checkout and never records the typed text", () =>
    Effect.gen(function* () {
      const cards = cardThreads();
      const b = machineB();
      const a = machineA(b, false, cards.layer);
      yield* a.call("payment2", "chrome_open", { url: "https://shop.test/" });
      b.chrome.paymentProbe = null;
      const result = yield* a.exit("payment2", "chrome_type", {
        ref: "e1",
        text: "sensitive-text",
      });
      expect(Exit.isFailure(result)).toBe(true);
      expect(cards.recorded).toHaveLength(1);
      expect(JSON.stringify(cards.recorded)).not.toMatch(/sensitive-text|Allow once/);
    }),
  );
});

it.effect(
  "holds remote page failures before fleet error mapping and preserves tab and access errors",
  () =>
    Effect.gen(function* () {
      for (const code of [
        "page_error",
        "timeout",
        "tab_not_found",
        "not_connected",
        "needs_approval",
      ] as const) {
        const cards = cardThreads();
        const b = machineB();
        const a = machineA(b, false, cards.layer);
        yield* a.call(code, "chrome_open", { url: "https://shop.test/" });
        const probe = vi
          .spyOn(ChromeTools.prototype, "evaluateExpression")
          .mockRejectedValueOnce(new BrowserRelayError(code, "fixture failure"));
        try {
          const result = yield* a.exit(code, "chrome_click", { ref: "e1" });
          expect(Exit.isFailure(result)).toBe(true);
          expect(probe).toHaveBeenCalledOnce();
          expect(clicksOf(b.chrome)).toBe(0);
          expect(b.calls.at(-1)!.arguments.action).toBe("chrome_evaluate");
          if (code === "page_error" || code === "timeout") {
            expect(cards.recorded).toHaveLength(1);
            expect(cards.recorded[0]!.requestId).toMatch(/^payment:/);
            const question = cards.recorded[0]!.questions[0]!;
            expect(question.header).toBe("Page unavailable");
            expect(question.options.map((option) => option.label)).toEqual([
              "Stop this action",
              "I'll take over",
            ]);
            expect(question.options[0]!.value).toBe(PAYMENT_DECLINE);
            const shown = [
              question.header,
              question.question,
              ...question.options.map((option) => option.label),
            ];
            expect(shown.join("\n")).not.toMatch(/payment|card details|Amount/i);
          } else {
            expect(cards.recorded).toHaveLength(0);
            expect(JSON.stringify(result)).toContain("fixture failure");
          }
        } finally {
          probe.mockRestore();
        }
      }
    }),
);
