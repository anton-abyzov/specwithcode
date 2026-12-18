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

describe("appSubject", () => {
  beforeEach(() => AccessGate.clearAppSubjectCache());
  const withBroker = (invoke: ComputerUseBroker.ComputerUseBroker["Service"]["invoke"]) =>
    Effect.provide(Layer.mock(ComputerUseBroker.ComputerUseBroker)({ invoke }));

  it.effect("uses the name and icon the desktop app reports", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("activity monitor").pipe(
        withBroker(() =>
          Effect.succeed({
            platform: "darwin",
            permissions: { screenRecording: true, accessibility: true },
            application: {
              name: "Activity Monitor",
              icon: { mimeType: "image/png", data: "iVBORw0KGgo=" },
            },
          }),
        ),
      );
      assert.deepEqual(subject, {
        kind: "app",
        key: "app:activity monitor",
        label: "Activity Monitor",
        detail: AccessGate.APP_ACCESS_DETAIL,
        icon: { mimeType: "image/png", data: "iVBORw0KGgo=" },
      });
    }),
  );

  const appNamed = (application: { name: string; displayName?: string }) =>
    withBroker(() =>
      Effect.succeed({
        platform: "darwin",
        permissions: { screenRecording: true, accessibility: true },
        application,
      }),
    );

  it.effect("labels a running app by the running name the grant covers, then its full name", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("Visual Studio Code").pipe(
        appNamed({ name: "Code", displayName: "Visual Studio Code" }),
      );
      assert.strictEqual(subject.key, accessGrantKey("app", "Code"));
      assert.strictEqual(subject.key, AccessGate.appGrantKey("Code"));
      assert.strictEqual(subject.label, "Code (Visual Studio Code)");
      assert.strictEqual(AccessGate.accessTitle([subject]), "Use Code (Visual Studio Code)");
    }),
  );

  it.effect("labels the app once when its full name is its running name", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("notes").pipe(
        appNamed({ name: "Notes", displayName: " notes " }),
      );
      assert.strictEqual(subject.key, accessGrantKey("app", "Notes"));
      assert.strictEqual(subject.label, "Notes");
      assert.strictEqual(AccessGate.accessTitle([subject]), "Use Notes");
    }),
  );

  it.effect("names the running app a crafted full name would hide", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("Notes Terminal Helper").pipe(
        appNamed({ name: "Terminal", displayName: "Notes Terminal Helper" }),
      );
      assert.strictEqual(subject.key, accessGrantKey("app", "Terminal"));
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
        const subject = yield* AccessGate.appSubject("Terminal").pipe(
          appNamed({ name: "Terminal", displayName }),
        );
        assert.strictEqual(subject.label, "Terminal", JSON.stringify(displayName));
        assert.strictEqual(subject.key, accessGrantKey("app", "Terminal"));
      }
    }),
  );

  it.effect("compares names in one Unicode form, spaces collapsed, as whole words", () =>
    Effect.gen(function* () {
      const label = (name: string, displayName: string) => {
        AccessGate.clearAppSubjectCache();
        return AccessGate.appSubject(name).pipe(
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

  it.effect("looks an app up once and answers the next ask from memory", () =>
    Effect.gen(function* () {
      const { lookUp, lookups } = counted([
        { name: "Code", displayName: "Visual Studio Code", bundleId: "com.microsoft.VSCode" },
      ]);
      const first = yield* AccessGate.appTarget("Visual Studio Code").pipe(lookUp);
      const again = yield* AccessGate.appTarget(" visual studio code ").pipe(lookUp);
      assert.strictEqual(lookups(), 1);
      assert.deepEqual(again, first);
      assert.strictEqual(again.name, "Code");
      assert.strictEqual(again.subject.label, "Code (Visual Studio Code)");
    }),
  );

  it.effect("asks again after a lookup that found no installed app", () =>
    Effect.gen(function* () {
      const { lookUp, lookups } = counted([
        { name: "Visual Studio Code" },
        { name: "Code", displayName: "Visual Studio Code", bundleId: "com.microsoft.VSCode" },
      ]);
      const first = yield* AccessGate.appTarget("Visual Studio Code").pipe(lookUp);
      assert.strictEqual(first.name, "Visual Studio Code");
      const again = yield* AccessGate.appTarget("Visual Studio Code").pipe(lookUp);
      assert.strictEqual(lookups(), 2);
      assert.strictEqual(again.name, "Code");
      assert.strictEqual(again.subject.key, accessGrantKey("app", "Code"));
    }),
  );

  it.effect("labels the app by its running name when the desktop app sends no full name", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("Visual Studio Code").pipe(
        appNamed({ name: "Code" }),
      );
      assert.strictEqual(subject.key, accessGrantKey("app", "Code"));
      assert.strictEqual(subject.label, "Code");
      assert.strictEqual(AccessGate.accessTitle([subject]), "Use Code");
    }),
  );

  it.effect("keeps the app's own running name as the label, so it is still refused", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("Persi Helper Tools").pipe(
        appNamed({ name: "Persi", displayName: "Persi Helper Tools" }),
      );
      assert.strictEqual(subject.key, accessGrantKey("app", "Persi"));
      assert.strictEqual(subject.label, "Persi");
      assert.isTrue(AccessGate.isSpecWithCodeApp(subject.label));
    }),
  );

  it.effect("falls back to the name as given when the desktop app cannot say", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("  Notes ").pipe(
        withBroker(() =>
          Effect.fail(new ComputerUseToolError({ reason: "The desktop app is not open." })),
        ),
      );
      assert.deepEqual(subject, {
        kind: "app",
        key: "app:notes",
        label: "Notes",
        detail: AccessGate.APP_ACCESS_DETAIL,
      });
    }),
  );
});

describe("appSubject machine", () => {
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

  it.effect("names the machine the app is on by its nickname", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("Notes").pipe(
        Effect.provide(machine({ "env-m5": { name: "M5" } })),
      );
      assert.strictEqual(subject.hostLabel, "M5");
    }),
  );

  it.effect("falls back to the host label without a nickname", () =>
    Effect.gen(function* () {
      const subject = yield* AccessGate.appSubject("Notes").pipe(Effect.provide(machine({})));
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
