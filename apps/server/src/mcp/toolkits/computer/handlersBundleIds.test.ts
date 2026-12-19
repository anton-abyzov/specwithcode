/**
 * The computer tools against a desktop app that reports bundle ids (1973):
 * app grants are keyed by bundle id, read from the target process, never by
 * a name.
 */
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
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as AccessGate from "../../../access/accessGate.ts";
import * as AccessRequests from "../../../access/AccessRequests.ts";
import * as ComputerUseBroker from "../../../computerUse/ComputerUseBroker.ts";
import * as ServerConfig from "../../../config.ts";
import { TeamRules, teamRulesOf } from "../../../teamRules/TeamRules.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import type { AccessRequestCardInput } from "../../OrchestratorMcpService.ts";
import * as ComputerHandlers from "./handlers.ts";

const threadId = ThreadId.make("thread-computer-bundle-test");
const invocation = {
  environmentId: EnvironmentId.make("environment-computer-bundle-test"),
  requestNamespace: "provider-session-computer-bundle-test",
  thread: {
    threadId,
    providerSessionId: "provider-session-computer-bundle-test",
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
const sessionKey = threadId as string;

interface App {
  readonly name: string;
  readonly bundleId?: string;
}

const NOTES: App = { name: "Notes", bundleId: "com.apple.Notes" };
const RENAMED_NOTES: App = { name: "Notes", bundleId: "com.example.renamed" };
const FINDER: App = { name: "Finder", bundleId: "com.apple.finder" };
const CODE: App = { name: "Code", bundleId: "com.microsoft.VSCode" };
const RENAMED_PERSI: App = { name: "Helper", bundleId: "com.specweave.studio" };

/** The reason the broker refuses an older host with. */
const outdatedReason = () => ComputerUseBroker.BUNDLE_ID_CHECKS_REASON;

/** What the broker refuses to send to a host that never declared `bundleIdChecks`. */
const carriesBundleId = ComputerUseBroker.carriesBundleId;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The computer toolkit against a desktop app. `frontmost` lists what each
 * status read reports in turn, advancing after each answered card; `appAt`
 * gives the app under a point (the frontmost app by default); `windows` are
 * the running apps `appWindow` finds by name; `installed` are the bundles
 * `appInfo` finds; `captured` overrides the window a per-window screenshot
 * reports. An `oldHost` reports names only and refuses anything that
 * carries a bundle id, as the broker does for a host that never declared
 * `bundleIdChecks`.
 */
const harness = (input: {
  readonly allowed: ReadonlyArray<string>;
  readonly answer: "allowed" | "denied";
  readonly frontmost?: ReadonlyArray<App>;
  readonly appAt?: (x: number, y: number, frontmost: App) => App | undefined;
  readonly windows?: ReadonlyArray<App>;
  readonly installed?: ReadonlyArray<App>;
  readonly captured?: App;
  readonly oldHost?: boolean;
  readonly delivery?: ComputerUseActionResult["delivery"];
  readonly backgroundFieldSelected?: boolean;
}) => {
  AccessGate.clearAppSubjectCache();
  ComputerHandlers.clearComputerHandlerState();
  const actions: Array<ComputerUseAction> = [];
  const asked: Array<AccessRequestCardInput> = [];
  const frontmostQueue = [...(input.frontmost ?? [NOTES])];
  let answeredCards = 0;
  const frontmost = () => frontmostQueue[Math.min(answeredCards, frontmostQueue.length - 1)]!;
  const identity = (app: App) =>
    input.oldHost === true || app.bundleId === undefined
      ? { name: app.name }
      : { name: app.name, bundleId: app.bundleId };
  const invoke = (
    action: ComputerUseAction,
  ): Effect.Effect<ComputerUseActionResult, ComputerUseToolError> =>
    Effect.suspend((): Effect.Effect<ComputerUseActionResult, ComputerUseToolError> => {
      actions.push(action);
      if (input.oldHost === true && carriesBundleId(action)) {
        return Effect.fail(new ComputerUseToolError({ reason: outdatedReason() }));
      }
      const front = frontmost();
      const result: ComputerUseActionResult = {
        platform: "darwin",
        permissions: { screenRecording: true, accessibility: true },
        frontmostApplication: front.name,
        ...(input.oldHost === true || front.bundleId === undefined
          ? {}
          : { frontmostBundleId: front.bundleId }),
        ...(action.kind === "status" && input.oldHost !== true ? { bundleIdChecks: true } : {}),
        ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
        ...(input.backgroundFieldSelected === undefined
          ? {}
          : { backgroundFieldSelected: input.backgroundFieldSelected }),
      };
      switch (action.kind) {
        case "appAt": {
          const app = (input.appAt ?? ((_x, _y, app) => app))(action.x, action.y, front);
          return Effect.succeed(
            app === undefined ? result : { ...result, application: identity(app) },
          );
        }
        case "appWindow": {
          const app = (input.windows ?? []).find((window) =>
            sameName(window.name, action.application),
          );
          return Effect.succeed(
            app === undefined ? result : { ...result, application: { ...identity(app), pid: 42 } },
          );
        }
        case "appInfo": {
          const known = [...(input.installed ?? []), ...(input.windows ?? [])];
          const app =
            action.bundleId === undefined
              ? (input.installed ?? []).find((entry) => sameName(entry.name, action.application))
              : known.find((entry) => entry.bundleId === action.bundleId);
          return Effect.succeed({
            ...result,
            application: app === undefined ? { name: action.application } : identity(app),
          });
        }
        case "screenshot": {
          const app =
            action.application === undefined
              ? undefined
              : (input.captured ??
                (input.windows ?? []).find((window) => sameName(window.name, action.application!)));
          return Effect.succeed({
            ...result,
            screenshot: { mimeType: "image/png" as const, data: "AAAA", width: 10, height: 10 },
            ...(app === undefined ? {} : { application: identity(app) }),
          });
        }
        default:
          return Effect.succeed(result);
      }
    });
  const layer = McpHttpServer.layerComputerToolkit.pipe(
    Layer.provideMerge(McpServer.McpServer.layer),
    Layer.provideMerge(McpToolAccessTestkit.liveThreadsLayer),
    Layer.provideMerge(McpToolAccessTestkit.noProjectsLayer),
    Layer.provideMerge(
      Layer.mock(ComputerUseBroker.ComputerUseBroker)({
        invoke,
        bundleIdChecks: Effect.succeed(input.oldHost !== true),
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
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-mcp-bundle-test-" })),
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

const INPUT_KINDS = new Set(["click", "drag", "scroll", "type", "key", "open", "screenshot"]);
const dispatched = (actions: ReadonlyArray<ComputerUseAction>) =>
  actions.filter((action) => INPUT_KINDS.has(action.kind));

it.effect(
  "AC-01 works in an app allowed by bundle id, and sends that bundle id with the input",
  () => {
    const { layer, call, actions, asked } = harness({
      allowed: ["app-bundle:com.apple.notes"],
      answer: "denied",
    });
    return Effect.gen(function* () {
      expect((yield* call("computer_key", { keys: "cmd+n" })).isError).toBe(false);
      expect((yield* call("computer_click", { x: 5, y: 5 })).isError).toBe(false);
      expect(asked).toHaveLength(0);
      expect(actions).toEqual([
        { kind: "status" },
        {
          kind: "key",
          keys: "cmd+n",
          application: "Notes",
          expectedBundleId: "com.apple.Notes",
          sessionKey,
        },
        { kind: "appAt", x: 5, y: 5 },
        {
          kind: "click",
          x: 5,
          y: 5,
          application: "Notes",
          expectedBundleId: "com.apple.Notes",
          sessionKey,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect("AC-02 asks again for an app that takes an allowed app's name", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.apple.notes", "app:notes"],
    answer: "denied",
    frontmost: [RENAMED_NOTES],
    windows: [RENAMED_NOTES],
    installed: [NOTES],
  });
  return Effect.gen(function* () {
    for (const [tool, args] of [
      ["computer_click", { x: 5, y: 5 }],
      ["computer_type", { text: "milk" }],
      ["computer_click", { x: 5, y: 5, application: "Notes" }],
    ] as const) {
      const result = yield* call(tool, args);
      expect(result.isError, tool).toBe(true);
      expect(text(result)).toContain("The user did not allow this");
    }
    expect(asked).toHaveLength(3);
    for (const card of asked) {
      expect(card.subjects.map((subject) => subject.key)).toEqual([
        "app-bundle:com.example.renamed",
      ]);
    }
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("AC-03 a grant made for the closed Visual Studio Code covers the running Code", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.microsoft.vscode"],
    answer: "denied",
    frontmost: [CODE],
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_click", { x: 5, y: 5 })).isError).toBe(false);
    expect(asked).toHaveLength(0);
    expect(actions.at(-1)).toMatchObject({
      kind: "click",
      application: "Code",
      expectedBundleId: "com.microsoft.VSCode",
    });
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect(
  "AC-04 refuses input on a host that does not check bundle ids, and says to update",
  () => {
    const { layer, call, actions, asked } = harness({
      allowed: ["app:notes", "app-bundle:com.apple.notes"],
      answer: "allowed",
      oldHost: true,
      windows: [NOTES],
    });
    return Effect.gen(function* () {
      for (const [tool, args] of [
        ["computer_click", { x: 1, y: 1 }],
        ["computer_drag", { fromX: 1, fromY: 1, toX: 2, toY: 2 }],
        ["computer_scroll", { x: 1, y: 1, direction: "down" }],
        ["computer_type", { text: "milk" }],
        ["computer_key", { keys: "return" }],
        ["computer_click", { x: 1, y: 1, application: "Notes" }],
        ["computer_screenshot", { application: "Notes" }],
        ["computer_open", { application: "Notes" }],
        [
          "computer_open",
          { url: "x-apple.systempreferences:com.apple.Trackpad-Settings.extension" },
        ],
      ] as const) {
        const result = yield* call(tool, args);
        expect(result.isError, tool).toBe(true);
        expect(text(result), tool).toMatch(/update Persi on this Mac/i);
      }
      expect(asked).toHaveLength(0);
      expect(dispatched(actions)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect("AC-04 refuses input to an app that reports no bundle id, with no name fallback", () => {
  const tool: App = { name: "Tool" };
  const { layer, call, actions, asked } = harness({
    allowed: ["app:tool"],
    answer: "allowed",
    frontmost: [tool],
  });
  return Effect.gen(function* () {
    for (const [name, args] of [
      ["computer_click", { x: 1, y: 1 }],
      ["computer_key", { keys: "return" }],
    ] as const) {
      const result = yield* call(name, args);
      expect(result.isError, name).toBe(true);
      expect(text(result), name).toContain("no bundle id");
    }
    expect(asked).toHaveLength(0);
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("AC-06 refuses Persi by its bundle id under another name, and shows no card", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.specweave.studio", "app:helper"],
    answer: "allowed",
    frontmost: [RENAMED_PERSI],
    windows: [{ name: "Notes Helper", bundleId: "com.specweave.studio.dev.main" }],
  });
  return Effect.gen(function* () {
    for (const [name, args] of [
      ["computer_click", { x: 1, y: 1 }],
      ["computer_type", { text: "allow" }],
      ["computer_key", { keys: "return" }],
      ["computer_click", { x: 1, y: 1, application: "Notes Helper" }],
      ["computer_screenshot", { application: "Notes Helper" }],
    ] as const) {
      const result = yield* call(name, args);
      expect(result.isError, name).toBe(true);
      expect(text(result), name).toContain(AccessGate.SELF_CONTROL_REFUSAL);
    }
    expect(asked).toHaveLength(0);
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("opens Persi without a card only when its bundle id is Persi's", () => {
  const real = harness({
    allowed: [],
    answer: "denied",
    installed: [{ name: "Persi", bundleId: "com.specweave.studio" }],
  });
  const fake = harness({
    allowed: [],
    answer: "denied",
    installed: [{ name: "Persi", bundleId: "com.example.persi" }],
  });
  return Effect.gen(function* () {
    const opened = yield* real.call("computer_open", { application: "Persi" });
    expect(opened.isError).toBe(false);
    expect(real.asked).toHaveLength(0);
    expect(real.actions.at(-1)).toEqual({
      kind: "open",
      application: "Persi",
      bundleId: "com.specweave.studio",
      sessionKey,
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(real.layer),
    Effect.andThen(
      Effect.gen(function* () {
        const refused = yield* fake.call("computer_open", { application: "Persi" });
        expect(refused.isError).toBe(true);
        expect(text(refused)).toContain("uses Persi's name but is not Persi");
        expect(fake.asked).toHaveLength(0);
        expect(dispatched(fake.actions)).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(fake.layer)),
    ),
  );
});

it.effect(
  "refuses after a card when the app in front has another bundle id under the same name",
  () => {
    const { layer, call, actions, asked } = harness({
      allowed: [],
      answer: "allowed",
      frontmost: [NOTES, RENAMED_NOTES],
    });
    return Effect.gen(function* () {
      const result = yield* call("computer_type", { text: "milk" });
      expect(result.isError).toBe(true);
      expect(text(result)).toContain("The app in front changed while the user was answering");
      expect(asked).toHaveLength(1);
      expect(asked[0]!.subjects.map((subject) => subject.key)).toEqual([
        "app-bundle:com.apple.notes",
      ]);
      expect(dispatched(actions)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect("refuses after a card when Persi came to the front under another name", () => {
  const { layer, call, actions } = harness({
    allowed: [],
    answer: "allowed",
    frontmost: [NOTES, { name: "Notes", bundleId: "com.specweave.studio" }],
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_key", { keys: "return" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Persi is there now");
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("mints the card subject from the bundle id the host read from the process", () => {
  const { layer, call, asked } = harness({
    allowed: [],
    answer: "denied",
    frontmost: [CODE],
    installed: [{ name: "Visual Studio Code", bundleId: "com.microsoft.VSCode" }],
  });
  return Effect.gen(function* () {
    yield* call("computer_key", { keys: "return" });
    expect(asked[0]!.subjects[0]).toMatchObject({
      kind: "app",
      key: "app-bundle:com.microsoft.vscode",
    });
    expect(asked[0]!.subjects[0]!.detail).toContain("com.microsoft.VSCode");
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("sends the bundle id expected at each end of a drag", () => {
  const { layer, call, actions } = harness({
    allowed: ["app-bundle:com.apple.finder", "app-bundle:com.apple.notes"],
    answer: "denied",
    appAt: (x) => (x < 50 ? FINDER : NOTES),
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_drag", { fromX: 10, fromY: 20, toX: 80, toY: 90 });
    expect(result.isError).toBe(false);
    expect(actions.at(-1)).toEqual({
      kind: "drag",
      fromX: 10,
      fromY: 20,
      toX: 80,
      toY: 90,
      application: "Finder",
      toApplication: "Notes",
      expectedBundleId: "com.apple.finder",
      toBundleId: "com.apple.Notes",
      sessionKey,
    });
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("binds a captured window by the bundle id the host reported for it", () => {
  const { layer, call, actions } = harness({
    allowed: ["app-bundle:com.apple.notes", "app-bundle:com.example.renamed"],
    answer: "denied",
    frontmost: [{ name: "Terminal", bundleId: "com.apple.Terminal" }],
    windows: [NOTES],
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_screenshot", { application: "Notes" })).isError).toBe(false);
    expect(actions.slice(0, 2)).toEqual([
      { kind: "appWindow", application: "Notes" },
      {
        kind: "screenshot",
        application: "Notes",
        expectedBundleId: "com.apple.Notes",
        sessionKey,
      },
    ]);
    expect((yield* call("computer_click", { x: 20, y: 30 })).isError).toBe(false);
    expect(actions.at(-1)).toEqual({
      kind: "click",
      x: 20,
      y: 30,
      application: "Notes",
      coordinateSpace: "window",
      expectedBundleId: "com.apple.Notes",
      sessionKey,
    });
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("refuses an explicit app whose bundle id differs from the captured window's", () => {
  const windows: Array<App> = [NOTES];
  const { layer, call, actions } = harness({
    allowed: ["app-bundle:com.apple.notes", "app-bundle:com.example.renamed"],
    answer: "denied",
    windows,
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_screenshot", { application: "Notes" })).isError).toBe(false);
    windows[0] = RENAMED_NOTES;
    const result = yield* call("computer_click", { x: 20, y: 30, application: "Notes" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("captured window");
    expect(actions.some((action) => action.kind === "click")).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("types into a selected background field of the app the host checked", () => {
  const { layer, call, actions } = harness({
    allowed: ["app-bundle:com.apple.notes"],
    answer: "denied",
    frontmost: [RENAMED_PERSI],
    windows: [NOTES],
    delivery: "background_ax",
    backgroundFieldSelected: true,
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_click", { x: 2, y: 3, application: "Notes" })).isError).toBe(
      false,
    );
    expect((yield* call("computer_type", { text: "hello" })).isError).toBe(false);
    expect(actions.at(-1)).toEqual({
      kind: "type",
      text: "hello",
      application: "Notes",
      expectedBundleId: "com.apple.Notes",
      requireBackgroundField: true,
      sessionKey,
    });
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("opens exactly the bundle it was allowed for", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.apple.ical"],
    answer: "denied",
    installed: [{ name: "Calendar", bundleId: "com.apple.iCal" }],
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_open", { application: "Calendar" })).isError).toBe(false);
    expect(asked).toHaveLength(0);
    expect(actions.at(-1)).toEqual({
      kind: "open",
      application: "Calendar",
      bundleId: "com.apple.iCal",
      sessionKey,
    });
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("refuses to open a name a running app and an installed app both go by", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.apple.notes"],
    answer: "allowed",
    windows: [RENAMED_NOTES],
    installed: [NOTES],
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_open", { application: "Notes" });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Two apps go by");
    expect(text(result)).toContain("com.example.renamed");
    expect(asked).toHaveLength(0);
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("opens a running app the thread already holds with no installed lookup", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.example.renamed"],
    answer: "denied",
    windows: [RENAMED_NOTES],
    installed: [NOTES],
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_open", { application: "Notes" })).isError).toBe(false);
    expect(asked).toHaveLength(0);
    expect(actions).toEqual([
      { kind: "appWindow", application: "Notes" },
      { kind: "open", application: "Notes", bundleId: "com.example.renamed", sessionKey },
    ]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

const SETTINGS_URL = "x-apple.systempreferences:com.apple.LoginItems-Settings.extension";
const SYSTEM_SETTINGS: App = { name: "System Settings", bundleId: "com.apple.systempreferences" };

it.effect("gates a settings-pane open on System Settings by its bundle id, not by name", () => {
  const fake: App = { name: "System Settings", bundleId: "com.example.settings" };
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.example.settings"],
    answer: "denied",
    windows: [fake],
    installed: [SYSTEM_SETTINGS],
  });
  return Effect.gen(function* () {
    const result = yield* call("computer_open", { url: SETTINGS_URL });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("The user did not allow this");
    expect(asked).toHaveLength(1);
    expect(asked[0]!.subjects.map((subject) => subject.key)).toEqual([
      "app-bundle:com.apple.systempreferences",
    ]);
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("opens a settings pane by url alone once System Settings is allowed", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.apple.systempreferences"],
    answer: "denied",
    installed: [SYSTEM_SETTINGS],
  });
  return Effect.gen(function* () {
    for (const args of [
      { url: SETTINGS_URL },
      { application: "System Settings", url: SETTINGS_URL },
    ]) {
      expect((yield* call("computer_open", args)).isError).toBe(false);
    }
    expect(asked).toHaveLength(0);
    expect(dispatched(actions)).toEqual([
      { kind: "open", url: SETTINGS_URL, sessionKey },
      { kind: "open", url: SETTINGS_URL, sessionKey },
    ]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("refuses a settings url sent with another app's name, Persi included", () => {
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.apple.notes"],
    answer: "allowed",
    windows: [NOTES],
    installed: [SYSTEM_SETTINGS, { name: "Persi", bundleId: "com.specweave.studio" }],
  });
  return Effect.gen(function* () {
    for (const application of ["Persi", "Notes"]) {
      const result = yield* call("computer_open", { application, url: SETTINGS_URL });
      expect(result.isError, application).toBe(true);
      expect(text(result), application).toContain("opens in System Settings");
    }
    expect(asked).toHaveLength(0);
    expect(dispatched(actions)).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect(
  "refuses a per-window screenshot whose window reports no bundle id, and binds nothing",
  () => {
    const { layer, call, actions } = harness({
      allowed: ["app-bundle:com.apple.notes"],
      answer: "denied",
      windows: [NOTES],
      captured: { name: "Notes" },
    });
    return Effect.gen(function* () {
      const shot = yield* call("computer_screenshot", { application: "Notes" });
      expect(shot.isError).toBe(true);
      expect(text(shot)).toContain("is not shown");
      expect(JSON.stringify(shot.content)).not.toContain("AAAA");
      // Nothing was bound: the next click is gated on the app under the point, in display space.
      expect((yield* call("computer_click", { x: 20, y: 30 })).isError).toBe(false);
      expect(actions.at(-1)).toEqual({
        kind: "click",
        x: 20,
        y: 30,
        application: "Notes",
        expectedBundleId: "com.apple.Notes",
        sessionKey,
      });
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect("refuses a click on a same-named window of another bundle before any card", () => {
  const windows: Array<App> = [NOTES];
  const { layer, call, actions, asked } = harness({
    allowed: ["app-bundle:com.apple.notes"],
    answer: "allowed",
    windows,
  });
  return Effect.gen(function* () {
    expect((yield* call("computer_screenshot", { application: "Notes" })).isError).toBe(false);
    windows[0] = RENAMED_NOTES;
    for (const [tool, args] of [
      ["computer_click", { x: 20, y: 30, application: "Notes" }],
      ["computer_scroll", { x: 20, y: 30, direction: "down", application: "Notes" }],
    ] as const) {
      const result = yield* call(tool, args);
      expect(result.isError, tool).toBe(true);
      expect(text(result), tool).toContain("captured window");
    }
    expect(asked).toHaveLength(0);
    expect(actions.some((action) => action.kind === "click" || action.kind === "scroll")).toBe(
      false,
    );
  }).pipe(Effect.scoped, Effect.provide(layer));
});
