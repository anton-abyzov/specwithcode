import { assert, beforeEach, describe, it } from "@effect/vitest";
import {
  type AccessRequestSubject,
  accessGrantKey,
  ComputerUseActionResult,
  ComputerUseToolError,
  type DeviceSummary,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ComputerUseBroker from "../computerUse/ComputerUseBroker.ts";
import type { McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import type { AccessRequestCardInput } from "../mcp/OrchestratorMcpService.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AccessGate from "./accessGate.ts";
import * as AccessRequests from "./AccessRequests.ts";

const app = (label: string): AccessRequestSubject => ({
  kind: "app",
  key: accessGrantKey("app", label),
  label,
  detail: AccessGate.APP_ACCESS_DETAIL,
});
const device = (label: string): AccessRequestSubject => ({
  kind: "device",
  key: accessGrantKey("device", `local/${label}`),
  label,
  detail: AccessGate.DEVICE_ACCESS_DETAIL,
  platform: "ios",
});

const scope: McpThreadInvocationScope = {
  environmentId: EnvironmentId.make("environment-access-gate"),
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
  requestNamespace: "thread:thread-access-gate",
  thread: {
    threadId: ThreadId.make("thread-access-gate"),
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
};

describe("ensureAccess", () => {
  const run = (input: {
    readonly allowed: ReadonlyArray<string>;
    readonly subjects: ReadonlyArray<AccessRequestSubject>;
    readonly answer?: {
      readonly status: "allowed" | "denied";
      readonly scope?: "thread" | "machine";
    };
  }) => {
    const asked: Array<AccessRequestCardInput> = [];
    const layer = Layer.mergeAll(
      Layer.mock(AccessRequests.AccessRequests)({
        isAllowed: (_threadId, key) => Effect.succeed(input.allowed.includes(key)),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        requestAccess: (_scope, card) =>
          Effect.sync(() => {
            asked.push(card);
            return input.answer ?? { status: "allowed", scope: "thread" };
          }),
      }),
    );
    return AccessGate.ensureAccess({
      scope,
      subjects: input.subjects,
      reason: "To check the shopping list.",
      timeoutMs: 5_000,
    }).pipe(
      Effect.map((result) => ({ result, asked })),
      Effect.provide(layer),
    );
  };

  it.effect("returns allowed without a card when everything is already allowed", () =>
    Effect.gen(function* () {
      const { result, asked } = yield* run({
        allowed: [app("Notes").key, device("iPhone").key],
        subjects: [app("Notes"), device("iPhone")],
      });
      assert.deepEqual(result, { status: "allowed", asked: false });
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("asks once for only what is missing, each subject once", () =>
    Effect.gen(function* () {
      const { result, asked } = yield* run({
        allowed: [app("Notes").key],
        subjects: [app("Notes"), app("Finder"), app("Finder"), device("iPhone")],
        answer: { status: "allowed", scope: "machine" },
      });
      assert.deepEqual(result, { status: "allowed", asked: true, scope: "machine" });
      assert.equal(asked.length, 1);
      assert.deepEqual(
        asked[0]!.subjects.map((subject) => subject.key),
        [app("Finder").key, device("iPhone").key],
      );
      assert.equal(asked[0]!.accessTitle, "Use Finder and control iPhone");
      assert.equal(asked[0]!.reason, "To check the shopping list.");
      assert.equal(asked[0]!.timeoutMs, 5_000);
    }),
  );

  it.effect("passes a refusal through as asked", () =>
    Effect.gen(function* () {
      const { result } = yield* run({
        allowed: [],
        subjects: [app("Notes")],
        answer: { status: "denied" },
      });
      assert.deepEqual(result, { status: "denied", asked: true });
    }),
  );
});

describe("appTarget", () => {
  beforeEach(() => AccessGate.clearAppSubjectCache());
  const withBroker = (invoke: ComputerUseBroker.ComputerUseBroker["Service"]["invoke"]) =>
    Effect.provide(Layer.mock(ComputerUseBroker.ComputerUseBroker)({ invoke }));
  const BUNDLE = "com.example.app";
  /** The subject of an app the host read as `name` with bundle id `bundleId`. */
  const subjectOf = (name: string, bundleId = BUNDLE) =>
    AccessGate.appTarget({ name, bundleId }).pipe(Effect.map((target) => target.subject));

  it.effect("uses the name and icon the desktop app reports for that bundle", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Activity Monitor", "com.apple.ActivityMonitor").pipe(
        withBroker(() =>
          Effect.succeed({
            platform: "darwin",
            permissions: { screenRecording: true, accessibility: true },
            application: {
              name: "Activity Monitor",
              bundleId: "com.apple.ActivityMonitor",
              icon: { mimeType: "image/png", data: "iVBORw0KGgo=" },
            },
          }),
        ),
      );
      assert.deepEqual(subject, {
        kind: "app",
        key: "app-bundle:com.apple.activitymonitor",
        label: "Activity Monitor",
        detail: AccessGate.appAccessDetail("com.apple.ActivityMonitor"),
        icon: { mimeType: "image/png", data: "iVBORw0KGgo=" },
      });
    }),
  );

  const appNamed = (application: { name: string; displayName?: string }) =>
    withBroker(() =>
      Effect.succeed({
        platform: "darwin",
        permissions: { screenRecording: true, accessibility: true },
        application: { ...application, bundleId: BUNDLE },
      }),
    );

  it.effect("labels a running app by its running name, then its full name", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Code").pipe(
        appNamed({ name: "Code", displayName: "Visual Studio Code" }),
      );
      assert.strictEqual(subject.key, AccessGate.appBundleGrantKey(BUNDLE));
      assert.strictEqual(subject.label, "Code (Visual Studio Code)");
      assert.strictEqual(AccessGate.accessTitle([subject]), "Use Code (Visual Studio Code)");
    }),
  );

  it.effect("labels the app once when its full name is its running name", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Notes").pipe(
        appNamed({ name: "Notes", displayName: " notes " }),
      );
      assert.strictEqual(subject.label, "Notes");
      assert.strictEqual(AccessGate.accessTitle([subject]), "Use Notes");
    }),
  );

  it.effect("names the running app a crafted full name would hide", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Terminal").pipe(
        appNamed({ name: "Terminal", displayName: "Notes Terminal Helper" }),
      );
      assert.isTrue(subject.label.startsWith("Terminal"));
      assert.strictEqual(subject.label, "Terminal (Notes Terminal Helper)");
    }),
  );

  it.effect("drops a full name that could hide, reverse or push out the running name", () =>
    Effect.gen(function* () {
      for (const displayName of [
        "Notes (Terminal)\u202E", // right-to-left override
        "Notes Terminal\u202E",
        "Terminal \u2066Notes\u2069", // directional isolate
        "Terminal\u200B", // zero-width space
        "Terminal\uFEFF Tools",
        "Terminal\u0007 Tools", // control character
        "Terminal\tTools",
        "Terminal \uE000 Tools", // private use
        "Terminal \u0378 Tools", // unassigned
        "Terminal\u3164 Tools", // a letter that renders blank
        "Terminal Tools (Beta)",
        "Notes\uFF09 Terminal \uFF08Notes", // fullwidth parentheses
        "Terminal \u2768Tools\u2769", // ornamental parentheses
        "Terminal [Tools]",
        "Terminal \u17B4 Tools", // an invisible vowel sign
        "Terminal x\u0301\u0301\u0301", // stacked combining marks
        `Terminal ${"x".repeat(40)}`, // 49 characters
      ]) {
        AccessGate.clearAppSubjectCache();
        const subject = yield* subjectOf("Terminal").pipe(
          appNamed({ name: "Terminal", displayName }),
        );
        assert.strictEqual(subject.label, "Terminal", JSON.stringify(displayName));
        assert.strictEqual(subject.key, AccessGate.appBundleGrantKey(BUNDLE));
      }
    }),
  );

  it.effect("compares names in one Unicode form, spaces collapsed, as whole words", () =>
    Effect.gen(function* () {
      const label = (name: string, displayName: string) => {
        AccessGate.clearAppSubjectCache();
        return subjectOf(name).pipe(
          appNamed({ name, displayName }),
          Effect.map((subject) => subject.label),
        );
      };
      assert.strictEqual(
        yield* label("Code", "Visual\u00A0Studio   Code"),
        "Code (Visual Studio Code)",
      );
      assert.strictEqual(yield* label("Caf\u00E9", "Cafe\u0301"), "Caf\u00E9");
      assert.strictEqual(yield* label("Caf\u00E9", "Cafe\u0301 Pro"), "Caf\u00E9 (Caf\u00E9 Pro)");
      assert.strictEqual(yield* label("Arc", "Search"), "Arc");
      assert.strictEqual(yield* label("Arc", "Archive Utility"), "Arc");
      assert.strictEqual(yield* label("Arc", "The Arc Browser"), "Arc (The Arc Browser)");
      const longest = `Terminal ${"x".repeat(39)}`;
      assert.strictEqual(yield* label("Terminal", longest), `Terminal (${longest})`);
    }),
  );

  it("caps the full name the desktop app may send", () => {
    const decode = Schema.decodeUnknownSync(ComputerUseActionResult);
    const result = (displayName: string) => ({
      platform: "darwin",
      permissions: { screenRecording: true, accessibility: true },
      application: { name: "Code", displayName },
    });
    assert.strictEqual(decode(result("x".repeat(80))).application?.displayName, "x".repeat(80));
    assert.throws(() => decode(result("x".repeat(81))));
  });

  const counted = (answers: ReadonlyArray<ComputerUseActionResult["application"]>) => {
    let lookups = 0;
    const lookUp = withBroker(() =>
      Effect.sync(() => ({
        platform: "darwin",
        permissions: { screenRecording: true, accessibility: true },
        application: answers[Math.min(lookups++, answers.length - 1)],
      })),
    );
    return { lookUp, lookups: () => lookups };
  };

  it.effect("asks again after a lookup that found no bundle to describe", () =>
    Effect.gen(function* () {
      const { lookUp, lookups } = counted([
        { name: "Code" },
        { name: "Code", displayName: "Visual Studio Code", bundleId: BUNDLE },
      ]);
      const first = yield* subjectOf("Code").pipe(lookUp);
      assert.strictEqual(first.label, "Code");
      const again = yield* subjectOf("Code").pipe(lookUp);
      assert.strictEqual(lookups(), 2);
      assert.strictEqual(again.label, "Code (Visual Studio Code)");
      assert.strictEqual(again.key, first.key);
    }),
  );

  it.effect("labels the app by its running name when the desktop app sends no full name", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Code").pipe(appNamed({ name: "Code" }));
      assert.strictEqual(subject.label, "Code");
      assert.strictEqual(AccessGate.accessTitle([subject]), "Use Code");
    }),
  );

  it.effect("keeps the app's own running name as the label, so it is still refused", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Persi").pipe(
        appNamed({ name: "Persi", displayName: "Persi Helper Tools" }),
      );
      assert.strictEqual(subject.label, "Persi");
      assert.isTrue(AccessGate.isSpecWithCodeApp(subject.label));
    }),
  );

  it.effect("keys by the bundle id even when the desktop app cannot say more", () =>
    Effect.gen(function* () {
      const subject = yield* subjectOf("Notes", "com.apple.Notes").pipe(
        withBroker(() =>
          Effect.fail(new ComputerUseToolError({ reason: "The desktop app is not open." })),
        ),
      );
      assert.deepEqual(subject, {
        kind: "app",
        key: "app-bundle:com.apple.notes",
        label: "Notes",
        detail: AccessGate.appAccessDetail("com.apple.Notes"),
      });
    }),
  );
});

describe("appTarget machine", () => {
  beforeEach(() => AccessGate.clearAppSubjectCache());
  const broker = Layer.mock(ComputerUseBroker.ComputerUseBroker)({
    invoke: () => Effect.fail(new ComputerUseToolError({ reason: "No desktop app." })),
  });
  const machine = (nicknames: Record<string, { name: string }>) =>
    Layer.mergeAll(
      broker,
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({
          environmentId: "env-m5",
          label: "studio-host",
        } as never),
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed({ machineNicknames: nicknames } as never),
      }),
    );
  const notes = AccessGate.appTarget({ name: "Notes", bundleId: "com.apple.Notes" });

  it.effect("names the machine the app is on by its nickname", () =>
    Effect.gen(function* () {
      const { subject } = yield* notes.pipe(Effect.provide(machine({ "env-m5": { name: "M5" } })));
      assert.strictEqual(subject.hostLabel, "M5");
    }),
  );

  it.effect("falls back to the host label without a nickname", () =>
    Effect.gen(function* () {
      const { subject } = yield* notes.pipe(Effect.provide(machine({})));
      assert.strictEqual(subject.hostLabel, "studio-host");
    }),
  );
});

describe("isSpecWithCodeApp", () => {
  it("matches the app under each of its names and builds and nothing else", () => {
    for (const name of [
      "Persi",
      " specwithcode ",
      "Persi (Dev)",
      "Persi (Nightly)",
      "Persi Dev",
      "Persi Preview",
      "SpecWeave Studio (Dev)",
      "SpecWeave Studio (Alpha)",
      "SpecWithCode.app",
      "Persi",
      " persi ",
      "Persi (Nightly)",
      "Persi (Dev)",
      "Persi.app",
    ]) {
      assert.isTrue(AccessGate.isSpecWithCodeApp(name), name);
    }
    for (const name of [
      "Notes",
      "SpecWithCodeHelper",
      "Code",
      "Visual Studio Code",
      "Spec",
      "Persist",
      "Persimmon",
      "Persi Helper",
      "PersiHelper",
    ]) {
      assert.isFalse(AccessGate.isSpecWithCodeApp(name), name);
    }
  });
});

describe("deviceSubject", () => {
  it("keys a device by host and id, and names a remote host", () => {
    const base = {
      id: "UDID-1",
      platform: "ios" as const,
      name: "iPhone 17 Pro",
      version: "iOS 27.0",
      booted: true,
      physical: false,
    };
    assert.deepEqual(AccessGate.deviceSubject({ ...base, hostId: "local" } as DeviceSummary), {
      kind: "device",
      key: "device:local/udid-1",
      label: "iPhone 17 Pro",
      detail: AccessGate.DEVICE_ACCESS_DETAIL,
      platform: "ios",
    });
    assert.include(AccessGate.deviceSubject({ ...base, hostId: "m1" } as DeviceSummary), {
      key: "device:m1/udid-1",
      hostLabel: "m1",
    });
  });
});

describe("app grants by bundle id (1973)", () => {
  beforeEach(() => AccessGate.clearAppSubjectCache());
  const Gate = AccessGate;
  const reply = (application?: ComputerUseActionResult["application"]) =>
    Effect.succeed({
      platform: "darwin",
      permissions: { screenRecording: true, accessibility: true },
      ...(application === undefined ? {} : { application }),
    } as ComputerUseActionResult);
  /** A desktop app whose running windows and installed bundles are given. */
  const desktop = (input: {
    readonly window?: ComputerUseActionResult["application"] | "fail";
    readonly installed?: ComputerUseActionResult["application"];
  }) => {
    const kinds: Array<string> = [];
    const provide = Effect.provide(
      Layer.mock(ComputerUseBroker.ComputerUseBroker)({
        invoke: (action) =>
          Effect.suspend(() => {
            kinds.push(action.kind);
            if (action.kind === "appWindow") {
              return input.window === "fail"
                ? Effect.fail(new ComputerUseToolError({ reason: "Update Persi on this Mac." }))
                : reply(input.window);
            }
            if (action.kind === "appInfo") return reply(input.installed);
            return reply();
          }),
      }),
    );
    return { provide, kinds };
  };

  it("keys an app grant by its bundle id, apart from the old name keys", () => {
    assert.strictEqual(Gate.appBundleGrantKey(" com.Apple.Notes "), "app-bundle:com.apple.notes");
    assert.notStrictEqual(Gate.appBundleGrantKey("com.apple.notes"), "app:bundle:com.apple.notes");
    assert.notStrictEqual(Gate.appBundleGrantKey("notes"), accessGrantKey("app", "notes"));
    assert.isUndefined((AccessGate as unknown as Record<string, unknown>)["appGrantKey"]);
    assert.isUndefined((AccessGate as unknown as Record<string, unknown>)["appSubject"]);
  });

  it.effect("mints the subject from the bundle id it is given, never another bundle's", () =>
    Effect.gen(function* () {
      const { provide } = desktop({
        installed: {
          name: "Code",
          displayName: "Visual Studio Code",
          bundleId: "com.example.other",
        },
      });
      const target = yield* Gate.appTarget({ name: "Code", bundleId: "com.microsoft.VSCode" }).pipe(
        provide,
      );
      assert.strictEqual(target.subject.key, "app-bundle:com.microsoft.vscode");
      // The lookup described another bundle, so its full name is not shown.
      assert.strictEqual(target.subject.label, "Code");
      assert.include(target.subject.detail, "com.microsoft.VSCode");
      assert.strictEqual(target.name, "Code");
      assert.strictEqual(target.bundleId, "com.microsoft.VSCode");
    }),
  );

  it.effect("keeps the bundle key when the desktop app cannot describe the app", () =>
    Effect.gen(function* () {
      const target = yield* Gate.appTarget({ name: "Notes", bundleId: "com.apple.Notes" }).pipe(
        withBrokerFailing,
      );
      assert.strictEqual(target.subject.key, "app-bundle:com.apple.notes");
      assert.strictEqual(target.subject.label, "Notes");
    }),
  );

  it.effect("looks a bundle up once and answers the next ask from memory", () =>
    Effect.gen(function* () {
      const { provide, kinds } = desktop({
        installed: {
          name: "Code",
          displayName: "Visual Studio Code",
          bundleId: "com.microsoft.VSCode",
        },
      });
      yield* Gate.appTarget({ name: "Code", bundleId: "com.microsoft.VSCode" }).pipe(provide);
      yield* Gate.appTarget({ name: "Code", bundleId: "COM.microsoft.vscode" }).pipe(provide);
      assert.deepEqual(kinds, ["appInfo"]);
    }),
  );

  it.effect("resolves a closed app by its installed bundle id", () =>
    Effect.gen(function* () {
      const { provide } = desktop({
        installed: {
          name: "Code",
          displayName: "Visual Studio Code",
          bundleId: "com.microsoft.VSCode",
        },
      });
      const app = yield* Gate.resolveApp("Visual Studio Code").pipe(provide);
      assert.deepEqual(app, { name: "Code", bundleId: "com.microsoft.VSCode" });
    }),
  );

  it.effect("resolves a running app by the bundle id read from its window's process", () =>
    Effect.gen(function* () {
      const { provide } = desktop({
        window: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 7 },
      });
      const app = yield* Gate.resolveApp("Code").pipe(provide);
      assert.deepEqual(app, { name: "Code", bundleId: "com.microsoft.VSCode" });
    }),
  );

  it.effect("refuses a name that a running app and an installed app both go by", () =>
    Effect.gen(function* () {
      const { provide } = desktop({
        window: { name: "Notes", bundleId: "com.example.renamed", pid: 7 },
        installed: { name: "Notes", bundleId: "com.apple.Notes" },
      });
      const error = yield* Gate.resolveApp("Notes").pipe(provide, Effect.flip);
      assert.include(error.reason, "Two apps go by");
      assert.include(error.reason, "com.example.renamed");
      assert.include(error.reason, "com.apple.Notes");
    }),
  );

  it.effect("skips the installed lookup for a running app whose bundle id is already held", () =>
    Effect.gen(function* () {
      const { provide, kinds } = desktop({
        window: { name: "Notes", bundleId: "com.apple.Notes", pid: 7 },
        installed: { name: "Notes", bundleId: "com.example.other" },
      });
      const held: Array<string> = [];
      const app = yield* Gate.resolveApp("Notes", {
        held: (found) => Effect.sync(() => (held.push(found.bundleId), true)),
      }).pipe(provide);
      assert.deepEqual(app, { name: "Notes", bundleId: "com.apple.Notes" });
      assert.deepEqual(held, ["com.apple.Notes"]);
      assert.deepEqual(kinds, ["appWindow"]);
      // One not held still gets the installed lookup and its ambiguity check.
      const notHeld = desktop({
        window: { name: "Notes", bundleId: "com.apple.Notes", pid: 7 },
        installed: { name: "Notes", bundleId: "com.example.other" },
      });
      const error = yield* Gate.resolveApp("Notes", { held: () => Effect.succeed(false) }).pipe(
        notHeld.provide,
        Effect.flip,
      );
      assert.include(error.reason, "Two apps go by");
      assert.deepEqual(notHeld.kinds, ["appWindow", "appInfo"]);
    }),
  );

  it.effect("refuses an app it cannot find a bundle id for, with no name fallback", () =>
    Effect.gen(function* () {
      const { provide } = desktop({ installed: { name: "Nowhere" } });
      const error = yield* Gate.resolveApp("Nowhere").pipe(provide, Effect.flip);
      assert.include(error.reason, "Nowhere");
      const running = desktop({ window: { name: "Tool", pid: 9 } });
      const unbundled = yield* Gate.resolveApp("Tool").pipe(running.provide, Effect.flip);
      assert.include(unbundled.reason, "no bundle id");
    }),
  );

  it.effect("passes an older host's refusal through", () =>
    Effect.gen(function* () {
      const { provide } = desktop({ window: "fail" });
      const error = yield* Gate.resolveApp("Notes").pipe(provide, Effect.flip);
      assert.include(error.reason, "Update Persi on this Mac");
    }),
  );

  it("knows Persi by its bundle id under any name, and by its name as a fallback", () => {
    const isSelf = AccessGate.isSpecWithCodeApp;
    assert.isTrue(isSelf({ name: "Helper", bundleId: "com.specweave.studio" }));
    assert.isTrue(isSelf({ name: "Notes", bundleId: "com.specweave.studio.dev.main.hands" }));
    assert.isTrue(isSelf({ name: "Persi (Nightly)", bundleId: "com.example.persi" }));
    assert.isFalse(isSelf({ name: "Notes", bundleId: "com.apple.Notes" }));
    assert.isFalse(isSelf({ name: "System Settings", bundleId: "com.apple.systempreferences" }));
    assert.isTrue(isSelf("Persi"));
  });
});

const withBrokerFailing = Effect.provide(
  Layer.mock(ComputerUseBroker.ComputerUseBroker)({
    invoke: () => Effect.fail(new ComputerUseToolError({ reason: "No desktop app." })),
  }),
);
