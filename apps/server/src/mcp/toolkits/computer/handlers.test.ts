import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type ComputerUseAction,
  type ComputerUseActionResult,
  ComputerUseToolError,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import { TEAM_RULES_NONE } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as AccessGate from "../../../access/accessGate.ts";
import * as ComputerHandlers from "./handlers.ts";
import * as AccessRequests from "../../../access/AccessRequests.ts";
import * as ComputerUseBroker from "../../../computerUse/ComputerUseBroker.ts";
import * as ServerConfig from "../../../config.ts";
import { TeamRules, teamRulesOf } from "../../../teamRules/TeamRules.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import type { AccessRequestCardInput } from "../../OrchestratorMcpService.ts";

const threadId = ThreadId.make("thread-computer-test");
const invocation = {
  environmentId: EnvironmentId.make("environment-computer-test"),
  requestNamespace: "provider-session-computer-test",
  thread: {
    threadId,
    providerSessionId: "provider-session-computer-test",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set<McpInvocationContext.McpCapability>(["computer"]),
  issuedAt: 1,
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

/** Each app's bundle id in these tests; Persi under any of its names has its own. */
const bundleOf = (name: string) =>
  AccessGate.isSpecWithCodeApp(name)
    ? "com.specweave.studio"
    : `com.test.${name.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
/** The grant key of an app in these tests. */
const key = (name: string) => `app-bundle:${bundleOf(name)}`;

const base: ComputerUseActionResult = {
  platform: "darwin",
  permissions: { screenRecording: true, accessibility: true },
  frontmostApplication: "Notes",
};

/**
 * The computer toolkit against a desktop app whose frontmost app is Notes,
 * with `allowed` grant keys and the user answering any card with `answer`.
 * `frontmost` lists what each status read reports in turn (the last one
 * repeats); `appAt` names the app under a point, defaulting to the frontmost
 * app, and "fail" makes the lookup fail. Every app reports `bundleOf(name)`,
 * and every app named has a window.
 */
const harness = (input: {
  readonly allowed: ReadonlyArray<string>;
  readonly answer: "allowed" | "denied";
  readonly frontmost?: ReadonlyArray<string>;
  readonly resolvedName?: string;
  readonly resolvedDisplayName?: string;
  readonly appAt?: (x: number, y: number, frontmost: string) => string | undefined | "fail";
  readonly onAppAt?: () => Effect.Effect<void>;
  readonly onScreenshot?: () => Effect.Effect<void>;
  readonly delivery?: ComputerUseActionResult["delivery"];
  readonly backgroundFieldSelected?: boolean;
}) => {
  AccessGate.clearAppSubjectCache();
  ComputerHandlers.clearComputerHandlerState();
  const actions: Array<ComputerUseAction> = [];
  const asked: Array<AccessRequestCardInput> = [];
  const frontmostQueue = [...(input.frontmost ?? ["Notes"])];
  let answeredCards = 0;
  // After a card, the next reads see the next frontmost app.
  const frontmost = () => frontmostQueue[Math.min(answeredCards, frontmostQueue.length - 1)]!;
  const layer = McpHttpServer.layerComputerToolkit.pipe(
    Layer.provideMerge(McpServer.McpServer.layer),
    Layer.provideMerge(McpToolAccessTestkit.liveThreadsLayer),
    Layer.provideMerge(McpToolAccessTestkit.noProjectsLayer),
    Layer.provideMerge(
      Layer.mock(ComputerUseBroker.ComputerUseBroker)({
        invoke: (action) =>
          Effect.suspend(() => {
            actions.push(action);
            const front = {
              ...base,
              frontmostApplication: frontmost(),
              ...(frontmost() === "" ? {} : { frontmostBundleId: bundleOf(frontmost()) }),
              ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
              ...(input.backgroundFieldSelected === undefined
                ? {}
                : { backgroundFieldSelected: input.backgroundFieldSelected }),
            };
            if (action.kind === "appInfo") {
              return Effect.succeed({
                ...front,
                application: {
                  name: input.resolvedName ?? action.application,
                  bundleId: action.bundleId ?? bundleOf(input.resolvedName ?? action.application),
                  ...(input.resolvedDisplayName === undefined
                    ? {}
                    : { displayName: input.resolvedDisplayName }),
                },
              });
            }
            if (action.kind === "appWindow") {
              return Effect.succeed({
                ...front,
                application: { name: action.application, bundleId: bundleOf(action.application) },
              });
            }
            if (action.kind === "appAt") {
              return Effect.gen(function* () {
                if (input.onAppAt !== undefined) {
                  yield* input.onAppAt();
                }
                const name = (input.appAt ?? ((_x, _y, app) => app))(
                  action.x,
                  action.y,
                  frontmost(),
                );
                if (name === "fail") {
                  return yield* new ComputerUseToolError({ reason: "No desktop app." });
                }
                return name === undefined
                  ? front
                  : { ...front, application: { name, bundleId: bundleOf(name) } };
              });
            }
            if (action.kind === "screenshot") {
              return Effect.gen(function* () {
                if (input.onScreenshot !== undefined) {
                  yield* input.onScreenshot();
                }
                return {
                  ...front,
                  ...(action.application === undefined
                    ? {}
                    : {
                        application: {
                          name: action.application,
                          bundleId: bundleOf(action.application),
                        },
                      }),
                  screenshot: {
                    mimeType: "image/png" as const,
                    data: "AAAA",
                    width: 10,
                    height: 10,
                  },
                };
              });
            }
            return Effect.succeed(front);
          }),
        bundleIdChecks: Effect.succeed(true),
      }),
    ),
    Layer.provideMerge(
      Layer.mock(AccessRequests.AccessRequests)({
        isAllowed: (_threadId, key) => Effect.succeed(input.allowed.includes(key)),
      }),
    ),
    Layer.provideMerge(
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        requestAccess: (_scope, card) =>
          Effect.sync(() => {
            asked.push(card);
            answeredCards += 1;
            return input.answer === "allowed"
              ? { status: "allowed" as const, scope: "thread" as const }
              : { status: "denied" as const };
          }),
      }),
    ),
    Layer.provideMerge(Layer.succeed(TeamRules, teamRulesOf(TEAM_RULES_NONE))),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-mcp-computer-test-" })),
    Layer.provide(NodeServices.layer),
  );
  const call = (name: string, args: Record<string, unknown>) =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      return yield* server
        .callTool({ name, arguments: args })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
    });
  return { layer, call, actions, asked };
};

const text = (result: McpSchema.CallToolResult) =>
  result.content.map((part) => ("text" in part ? part.text : "")).join("\n");

it.effect("asks before typing into an app the thread may not use, and refuses on Deny", () => {
  const { layer, call, actions, asked } = harness({ allowed: [], answer: "denied" });
  return Effect.gen(function* () {
    const result = yield* call("computer_type", { text: "milk" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("The user did not allow this (Use Notes)");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      accessTitle: "Use Notes",
      reason: "The agent wants to work in Notes on this Mac.",
      subjects: [{ kind: "app", key: key("notes"), label: "Notes" }],
    });
    // The frontmost app was read, but nothing was typed.
    expect(actions.map((action) => action.kind)).toEqual(["status", "appInfo"]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("types once the user allows the frontmost app", () => {
  const { layer, call, actions, asked } = harness({ allowed: [], answer: "allowed" });
  return Effect.gen(function* () {
    const result = yield* call("computer_click", { x: 5, y: 5 });
    expect(result.isError).toBe(false);
    expect(asked).toHaveLength(1);
    // The app under the point is read again after the card, before the click.
    expect(actions.map((action) => action.kind)).toEqual(["appAt", "appInfo", "appAt", "click"]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("works in an app already allowed without a card", () => {
  const { layer, call, actions, asked } = harness({ allowed: [key("notes")], answer: "denied" });
  return Effect.gen(function* () {
    const result = yield* call("computer_key", { keys: "cmd+n" });
    expect(result.isError).toBe(false);
    expect(asked).toHaveLength(0);
    // Allowed by bundle id: no app lookup at all.
    expect(actions.map((action) => action.kind)).toEqual(["status", "key"]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("asks for the app being opened, by its own name", () => {
  const { layer, call, actions, asked } = harness({ allowed: [], answer: "allowed" });
  return Effect.gen(function* () {
    const result = yield* call("computer_open", { application: "Calendar" });
    expect(result.isError).toBe(false);
    expect(asked[0]).toMatchObject({
      accessTitle: "Use Calendar",
      reason: "The agent wants to open Calendar on this Mac.",
    });
    // Opening does not ask which app is frontmost; it finds the app the name means.
    expect(actions.map((action) => action.kind)).toEqual(["appWindow", "appInfo", "open"]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("takes screenshots and moves the pointer without a card", () => {
  const { layer, call, actions, asked } = harness({ allowed: [], answer: "denied" });
  return Effect.gen(function* () {
    const shot = yield* call("computer_screenshot", {});
    expect(shot.isError).toBe(false);
    const moved = yield* call("computer_move", { x: 1, y: 1 });
    expect(moved.isError).toBe(false);
    expect(asked).toHaveLength(0);
    expect(actions.map((action) => action.kind)).toEqual(["screenshot", "move"]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("refuses when the app in front changed while the user answered", () => {
  const { layer, call, actions, asked } = harness({
    allowed: [],
    answer: "allowed",
    frontmost: ["Notes", "Mail"],
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_type", { text: "milk" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("The app in front changed");
    expect(text(result)).toContain("Mail (com.test.mail) is there now, not Notes");
    expect(text(result)).toContain("computer_open");
    expect(asked).toHaveLength(1);
    expect(actions.some((action) => action.kind === "type")).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("refuses when Persi is in front after the user answered there", () => {
  const { layer, call, actions } = harness({
    allowed: [],
    answer: "allowed",
    frontmost: ["Notes", "Persi"],
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_key", { keys: "return" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Persi is there now");
    expect(text(result)).toContain("Bring Notes forward with computer_open");
    expect(actions.some((action) => action.kind === "key")).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("tells the agent to bring the app back by its running name, not the card label", () =>
  Effect.forEach(
    [
      ["Notes", "Mail"],
      ["Notes", "Persi"],
    ],
    (frontmost) => {
      const { layer, call, asked } = harness({
        allowed: [],
        answer: "allowed",
        frontmost,
        resolvedDisplayName: "Notes Studio",
      });
      return Effect.gen(function* () {
        const result = yield* call("computer_key", { keys: "return" });
        expect(result.isError).toBe(true);
        expect(text(result)).toContain("Bring Notes forward with computer_open");
        expect(asked[0]?.accessTitle).toBe("Use Notes (Notes Studio)");
      }).pipe(Effect.scoped, Effect.provide(layer));
    },
    { discard: true },
  ),
);

it.effect("goes ahead when the app in front changed to another allowed app", () => {
  const { layer, call, actions } = harness({
    allowed: [key("mail")],
    answer: "allowed",
    frontmost: ["Notes", "Mail"],
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_type", { text: "milk" });
    expect(result.isError).toBe(false);
    expect(actions.at(-1)?.kind).toBe("type");
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("never clicks or types in Persi, and shows no card", () => {
  const { layer, call, actions, asked } = harness({
    allowed: [key("specwithcode"), key("specwithcode (dev)")],
    answer: "allowed",
    frontmost: ["Persi (Dev)"],
  });
  return Effect.gen(function* () {
    for (const [name, args] of [
      ["computer_click", { x: 1, y: 1 }],
      ["computer_drag", { fromX: 1, fromY: 1, toX: 2, toY: 2 }],
      ["computer_scroll", { x: 1, y: 1, direction: "down" }],
      ["computer_type", { text: "allow" }],
      ["computer_key", { keys: "return" }],
    ] as const) {
      const result = yield* call(name, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(AccessGate.SELF_CONTROL_REFUSAL);
    }
    expect(asked).toHaveLength(0);
    expect(actions.map((action) => action.kind)).not.toContain("appInfo");
    expect(
      actions.filter((action) => !["status", "appAt"].includes(action.kind)).map((a) => a.kind),
    ).toEqual([]);
    // Bringing Persi forward and looking at it stay allowed.
    const opened = yield* call("computer_open", { application: "Persi" });
    expect(opened.isError).toBe(false);
    const shot = yield* call("computer_screenshot", {});
    expect(shot.isError).toBe(false);
    expect(asked).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("gates a click on the app under the point, not the frontmost app", () => {
  const { layer, call, actions, asked } = harness({
    allowed: [key("notes")],
    answer: "denied",
    appAt: (x) => (x > 100 ? "Terminal" : "Notes"),
  });
  return Effect.gen(function* () {
    const inNotes = yield* call("computer_click", { x: 10, y: 10 });
    expect(inNotes.isError).toBe(false);
    expect(asked).toHaveLength(0);
    const inTerminal = yield* call("computer_click", { x: 500, y: 10 });
    expect(inTerminal.isError).toBe(true);
    expect(asked[0]).toMatchObject({ accessTitle: "Use Terminal" });
    expect(actions.filter((action) => action.kind === "click")).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("gates a drag on the apps under both ends, in one card", () => {
  const { layer, call, asked } = harness({
    allowed: [],
    answer: "denied",
    appAt: (x) => (x > 100 ? "Finder" : "Notes"),
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_drag", { fromX: 10, fromY: 10, toX: 500, toY: 10 });
    expect(result.isError).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      accessTitle: "Use Notes and Finder",
      reason: "The agent wants to work in Notes and Finder on this Mac.",
    });
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("falls back to the frontmost app when the app under the point is unknown", () => {
  const { layer, call, actions, asked } = harness({
    allowed: [],
    answer: "denied",
    appAt: () => "fail",
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_click", { x: 10, y: 10 });
    expect(result.isError).toBe(true);
    expect(asked[0]).toMatchObject({ accessTitle: "Use Notes" });
    expect(actions.map((action) => action.kind)).toEqual(["appAt", "status", "appInfo"]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("refuses input when neither the point nor the frontmost app can be told", () => {
  const { layer, call, actions, asked } = harness({
    allowed: [],
    answer: "allowed",
    frontmost: [""],
    appAt: () => undefined,
  });
  return Effect.gen(function* () {
    for (const [name, args] of [
      ["computer_click", { x: 10, y: 10 }],
      ["computer_drag", { fromX: 10, fromY: 10, toX: 20, toY: 20 }],
      ["computer_scroll", { x: 10, y: 10, direction: "down" }],
      ["computer_type", { text: "hello" }],
      ["computer_key", { keys: "cmd+a" }],
    ] as const) {
      const result = yield* call(name, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(
        "Could not tell which app is in front, so the action did not run.",
      );
    }
    expect(asked).toHaveLength(0);
    expect(actions.filter((action) => !["status", "appAt"].includes(action.kind))).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect(
  "gates targeted background screenshot, click, and type on the named app and refuses Persi",
  () => {
    const { layer, call, actions, asked } = harness({
      allowed: [key("notes")],
      answer: "denied",
      frontmost: ["Persi"],
      appAt: () => "Persi",
    });
    return Effect.gen(function* () {
      // Persi is always refused even when explicitly named.
      for (const [name, args] of [
        ["computer_screenshot", { application: "Persi" }],
        ["computer_click", { x: 10, y: 10, application: "Persi" }],
        ["computer_scroll", { x: 10, y: 10, direction: "down", application: "Persi" }],
        ["computer_type", { text: "nope", application: "Persi" }],
      ] as const) {
        const refused = yield* call(name, args);
        expect(refused.isError).toBe(true);
        expect(text(refused)).toContain(AccessGate.SELF_CONTROL_REFUSAL);
      }

      // Approved background app succeeds even while Persi is frontmost.
      const shot = yield* call("computer_screenshot", { application: "Notes" });
      expect(shot.isError).toBe(false);
      const click = yield* call("computer_click", { x: 20, y: 30, application: "Notes" });
      expect(click.isError).toBe(false);
      const scroll = yield* call("computer_scroll", {
        x: 20,
        y: 30,
        direction: "down",
        application: "Notes",
      });
      expect(scroll.isError).toBe(false);
      const typed = yield* call("computer_type", { text: "hello", application: "Notes" });
      expect(typed.isError).toBe(false);
      expect(asked).toHaveLength(0);
      // Each named app is read from its window first (appWindow), then acted on.
      expect(actions.filter((action) => action.kind !== "appWindow")).toEqual([
        {
          kind: "screenshot",
          application: "Notes",
          expectedBundleId: bundleOf("Notes"),
          sessionKey: "thread-computer-test",
        },
        {
          kind: "click",
          x: 20,
          y: 30,
          application: "Notes",
          coordinateSpace: "window",
          expectedBundleId: "com.test.notes",
          sessionKey: "thread-computer-test",
        },
        {
          kind: "scroll",
          x: 20,
          y: 30,
          direction: "down",
          application: "Notes",
          coordinateSpace: "window",
          expectedBundleId: "com.test.notes",
          sessionKey: "thread-computer-test",
        },
        {
          kind: "type",
          text: "hello",
          application: "Notes",
          expectedBundleId: "com.test.notes",
          sessionKey: "thread-computer-test",
        },
      ]);

      // Unapproved background app triggers an access card and does not run when denied.
      const unapproved = yield* call("computer_screenshot", { application: "Terminal" });
      expect(unapproved.isError).toBe(true);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ accessTitle: "Use Terminal" });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "allows targeted background click right after the user approves the card in Persi",
  () => {
    const { layer, call, actions, asked } = harness({
      allowed: [],
      answer: "allowed",
      frontmost: ["Persi"],
    });
    return Effect.gen(function* () {
      const click = yield* call("computer_click", { x: 25, y: 35, application: "Notes" });
      expect(click.isError).toBe(false);
      expect(asked).toHaveLength(1);
      expect(actions.at(-1)).toEqual({
        kind: "click",
        x: 25,
        y: 35,
        application: "Notes",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "forwards sessionKey on computer_open and resolved application on computer_scroll",
  () => {
    const { layer, call, actions } = harness({
      allowed: [key("notes")],
      answer: "allowed",
      frontmost: ["Persi"],
      appAt: () => "Notes",
    });
    return Effect.gen(function* () {
      const opened = yield* call("computer_open", { application: "Notes" });
      expect(opened.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "open",
        application: "Notes",
        bundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });

      const scrolled = yield* call("computer_scroll", { x: 40, y: 50, direction: "down" });
      expect(scrolled.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "scroll",
        x: 40,
        y: 50,
        direction: "down",
        application: "Notes",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "binds omitted application on click/scroll to the active window-local capture until reset",
  () => {
    const { layer, call, actions } = harness({
      allowed: [key("notes"), key("terminal")],
      answer: "allowed",
      frontmost: ["Persi"],
      appAt: () => "Terminal",
    });
    return Effect.gen(function* () {
      const shot = yield* call("computer_screenshot", { application: "Notes" });
      expect(shot.isError).toBe(false);

      // Omitting application after a window-local screenshot of Notes must bind
      // to Notes with coordinateSpace: "window", not primary-display appAt ("Terminal").
      const scrolled = yield* call("computer_scroll", { x: 40, y: 50, direction: "down" });
      expect(scrolled.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "scroll",
        x: 40,
        y: 50,
        direction: "down",
        application: "Notes",
        coordinateSpace: "window",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });

      const dragged = yield* call("computer_drag", { fromX: 10, fromY: 15, toX: 80, toY: 90 });
      expect(dragged.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "drag",
        fromX: 10,
        fromY: 15,
        toX: 80,
        toY: 90,
        application: "Notes",
        coordinateSpace: "window",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });

      const moved = yield* call("computer_move", { x: 30, y: 40 });
      expect(moved.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "move",
        x: 30,
        y: 40,
        application: "Notes",
        coordinateSpace: "window",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });

      const clicked = yield* call("computer_click", { x: 20, y: 30 });
      expect(clicked.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "click",
        x: 20,
        y: 30,
        application: "Notes",
        coordinateSpace: "window",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });

      // Full-display screenshot resets window-local capture binding so appAt ("Terminal") applies again.
      const fullShot = yield* call("computer_screenshot", {});
      expect(fullShot.isError).toBe(false);

      const scrolledAfterFull = yield* call("computer_scroll", {
        x: 40,
        y: 50,
        direction: "down",
      });
      expect(scrolledAfterFull.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "scroll",
        x: 40,
        y: 50,
        direction: "down",
        application: "Terminal",
        expectedBundleId: "com.test.terminal",
        sessionKey: "thread-computer-test",
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "routes omitted application on computer_type to the app clicked via background_ax across screenshots",
  () => {
    const { layer, call, actions } = harness({
      allowed: [key("notes")],
      answer: "allowed",
      frontmost: ["Persi"],
      appAt: () => "Persi",
      delivery: "background_ax",
      backgroundFieldSelected: true,
    });
    return Effect.gen(function* () {
      const shot = yield* call("computer_screenshot", { application: "Notes" });
      expect(shot.isError).toBe(false);
      const click = yield* call("computer_click", { x: 20, y: 30, application: "Notes" });
      expect(click.isError).toBe(false);
      // A read-only screenshot does not clear the selected AX input app.
      const shotAgain = yield* call("computer_screenshot", { application: "Notes" });
      expect(shotAgain.isError).toBe(false);
      const typed = yield* call("computer_type", { text: "background text" });
      expect(typed.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "type",
        text: "background text",
        application: "Notes",
        expectedBundleId: "com.test.notes",
        requireBackgroundField: true,
        sessionKey: "thread-computer-test",
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "does not record a selected background field when an AX click presses a non-editable button",
  () => {
    const { layer, call, actions } = harness({
      allowed: [key("notes"), key("terminal")],
      answer: "allowed",
      frontmost: ["Terminal"],
      appAt: () => "Terminal",
      delivery: "background_ax",
      backgroundFieldSelected: false,
    });
    return Effect.gen(function* () {
      const click = yield* call("computer_click", { x: 20, y: 30, application: "Notes" });
      expect(click.isError).toBe(false);
      const typed = yield* call("computer_type", { text: "ls" });
      expect(typed.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "type",
        text: "ls",
        application: "Terminal",
        expectedBundleId: "com.test.terminal",
        sessionKey: "thread-computer-test",
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "forwards both approved endpoint applications on a two-app display drag and frontmost app on key",
  () => {
    const { layer, call, actions } = harness({
      allowed: [key("finder"), key("notes")],
      answer: "allowed",
      frontmost: ["Notes"],
      appAt: (x) => (x < 50 ? "Finder" : "Notes"),
    });
    return Effect.gen(function* () {
      const dragged = yield* call("computer_drag", {
        fromX: 10,
        fromY: 20,
        toX: 80,
        toY: 90,
      });
      expect(dragged.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "drag",
        fromX: 10,
        fromY: 20,
        toX: 80,
        toY: 90,
        application: "Finder",
        toApplication: "Notes",
        expectedBundleId: "com.test.finder",
        toBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });

      const pressed = yield* call("computer_key", { keys: "cmd+s" });
      expect(pressed.isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "key",
        keys: "cmd+s",
        application: "Notes",
        expectedBundleId: "com.test.notes",
        sessionKey: "thread-computer-test",
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect(
  "rejects an implicit display click if a concurrent named screenshot changes the thread's capture context mid-lookup",
  () =>
    Effect.gen(function* () {
      let markAppAtStarted!: () => void;
      const appAtStarted = new Promise<void>((resolve) => {
        markAppAtStarted = resolve;
      });
      let releaseAppAt!: () => void;
      const appAtGate = new Promise<void>((resolve) => {
        releaseAppAt = resolve;
      });
      const { layer, call, actions } = harness({
        allowed: [key("fixturea"), key("fixtureb")],
        answer: "allowed",
        frontmost: ["FixtureA"],
        appAt: () => "FixtureA",
        onAppAt: () =>
          Effect.gen(function* () {
            markAppAtStarted();
            yield* Effect.promise(() => appAtGate);
          }),
      });
      return yield* Effect.gen(function* () {
        const [click, shot] = yield* Effect.all(
          [
            call("computer_click", { x: 40, y: 50 }),
            Effect.gen(function* () {
              yield* Effect.promise(() => appAtStarted);
              const s = yield* call("computer_screenshot", { application: "FixtureB" });
              releaseAppAt();
              return s;
            }),
          ],
          { concurrency: 2 },
        );
        expect(shot.isError).toBe(false);
        expect(click.isError).toBe(true);
        expect(JSON.stringify(click)).toContain("screenshot context");
        expect(actions.filter((a) => a.kind === "click")).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
);

it.effect(
  "rejects a click if a screenshot for the same thread is already in flight in the broker queue",
  () =>
    Effect.gen(function* () {
      let markShotStarted!: () => void;
      const shotStarted = new Promise<void>((resolve) => {
        markShotStarted = resolve;
      });
      let releaseShot!: () => void;
      const shotGate = new Promise<void>((resolve) => {
        releaseShot = resolve;
      });
      const { layer, call, actions } = harness({
        allowed: [key("fixturea"), key("fixtureb")],
        answer: "allowed",
        frontmost: ["FixtureA"],
        appAt: () => "FixtureA",
        onScreenshot: () =>
          Effect.gen(function* () {
            markShotStarted();
            yield* Effect.promise(() => shotGate);
          }),
      });
      return yield* Effect.gen(function* () {
        const [shot, click] = yield* Effect.all(
          [
            call("computer_screenshot", { application: "FixtureB" }),
            Effect.gen(function* () {
              yield* Effect.promise(() => shotStarted);
              const c = yield* call("computer_click", {
                application: "FixtureA",
                x: 40,
                y: 50,
              });
              releaseShot();
              return c;
            }),
          ],
          { concurrency: 2 },
        );
        expect(shot.isError).toBe(false);
        expect(click.isError).toBe(true);
        expect(JSON.stringify(click)).toContain("screenshot context");
        expect(actions.filter((a) => a.kind === "click")).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
);

it.effect(
  "rejects coordinate clicks after a cancelled screenshot until a fresh screenshot succeeds",
  () =>
    Effect.gen(function* () {
      let shotCalls = 0;
      let markSecondShotStarted!: () => void;
      const secondShotStarted = new Promise<void>((resolve) => {
        markSecondShotStarted = resolve;
      });
      const { layer, call, actions } = harness({
        allowed: [key("fixturea")],
        answer: "allowed",
        frontmost: ["FixtureA"],
        appAt: () => "FixtureA",
        onScreenshot: () =>
          Effect.gen(function* () {
            shotCalls += 1;
            if (shotCalls === 2) {
              markSecondShotStarted();
              return yield* Effect.never;
            }
          }),
      });
      return yield* Effect.gen(function* () {
        const first = yield* call("computer_screenshot", { application: "FixtureA" });
        expect(first.isError).toBe(false);

        const secondFiber = yield* Effect.forkChild(
          call("computer_screenshot", { application: "FixtureA" }),
        );
        yield* Effect.promise(() => secondShotStarted);
        yield* Fiber.interrupt(secondFiber);

        const staleClick = yield* call("computer_click", {
          application: "FixtureA",
          x: 40,
          y: 50,
        });
        expect(staleClick.isError).toBe(true);
        expect(JSON.stringify(staleClick)).toContain("screenshot context");
        expect(actions.filter((a) => a.kind === "click")).toEqual([]);

        const fresh = yield* call("computer_screenshot", { application: "FixtureA" });
        expect(fresh.isError).toBe(false);

        const okClick = yield* call("computer_click", {
          application: "FixtureA",
          x: 40,
          y: 50,
        });
        expect(okClick.isError).toBe(false);
        expect(actions.filter((a) => a.kind === "click")).toHaveLength(1);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
);

it.effect("keys the card by the window owner's bundle id, not a name lookup's", () => {
  const { layer, call, actions, asked } = harness({
    allowed: [],
    answer: "denied",
    resolvedName: "Other Editor",
  });
  return Effect.gen(function* () {
    for (const [tool, args] of [
      ["computer_screenshot", { application: "Editor" }],
      ["computer_click", { application: "Editor", x: 2, y: 3 }],
    ] as const) {
      const result = yield* call(tool, args);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("The user did not allow this (Use Editor)");
    }
    expect(asked.map((card) => card.subjects.map((subject) => subject.key))).toEqual([
      [key("Editor")],
      [key("Editor")],
    ]);
    expect(actions.some((action) => action.kind === "click" || action.kind === "screenshot")).toBe(
      false,
    );
  }).pipe(Effect.scoped, Effect.provide(layer));
});
it.effect("requires a fresh screenshot before switching app coordinate systems", () => {
  const { layer, call, actions } = harness({
    allowed: [key("notes"), key("safari")],
    answer: "allowed",
  });
  return Effect.gen(function* () {
    yield* call("computer_screenshot", { application: "Notes" });
    const result = yield* call("computer_click", { application: "Safari", x: 2, y: 3 });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("fresh computer_screenshot");
    expect(actions.some((a) => a.kind === "click")).toBe(false);
    yield* call("computer_screenshot", { application: "Safari" });
    expect((yield* call("computer_click", { application: "Safari", x: 2, y: 3 })).isError).toBe(
      false,
    );
  }).pipe(Effect.scoped, Effect.provide(layer));
});
