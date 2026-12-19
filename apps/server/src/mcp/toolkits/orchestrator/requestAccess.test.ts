import { assert, describe, it } from "@effect/vitest";
import {
  ComputerUseToolError,
  type DeviceSummary,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AccessGate from "../../../access/accessGate.ts";
import * as AccessRequests from "../../../access/AccessRequests.ts";
import * as ComputerUseBroker from "../../../computerUse/ComputerUseBroker.ts";
import * as DeviceService from "../../../device/DeviceService.ts";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import type { AccessRequestCardInput } from "../../OrchestratorMcpService.ts";
import type { PrivacyAccess } from "@specweave-studio/contracts";
import { findDevice, requestAccess, requestFullDiskAccess } from "./requestAccess.ts";

const device = (overrides: Partial<DeviceSummary>): DeviceSummary =>
  ({
    hostId: "local",
    id: "UDID-1",
    platform: "ios",
    name: "iPhone 17 Pro",
    version: "iOS 27.0",
    booted: true,
    physical: false,
    ...overrides,
  }) as DeviceSummary;

const devices = [
  device({}),
  device({ id: "UDID-2", name: "iPad Air" }),
  device({ hostId: "m1", id: "UDID-3", name: "iPhone 17 Pro" }),
];

describe("findDevice", () => {
  it("finds a device by id on this machine", () => {
    assert.equal(findDevice(devices, { deviceId: "UDID-2" })?.name, "iPad Air");
  });

  it("finds a device by name, ignoring case and spaces", () => {
    assert.equal(findDevice(devices, { deviceId: "  iphone 17 PRO " })?.id, "UDID-1");
    assert.equal(findDevice(devices, { deviceId: "iPhone 17 Pro", hostId: "m1" })?.id, "UDID-3");
  });

  it("finds nothing on another host", () => {
    assert.isUndefined(findDevice(devices, { deviceId: "UDID-2", hostId: "m1" }));
    assert.isUndefined(findDevice(devices, { deviceId: "UDID-3" }));
    assert.isUndefined(findDevice(devices, { deviceId: "Pixel 9" }));
  });
});

describe("requestAccess", () => {
  const scope: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment-request-access"),
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
    requestNamespace: "thread:thread-request-access",
    thread: {
      threadId: ThreadId.make("thread-request-access"),
      providerSessionId: "session",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
  };

  const layer = (
    allowed: ReadonlyArray<string>,
    asked: Array<AccessRequestCardInput>,
    application: {
      readonly name: string;
      readonly displayName?: string;
      readonly bundleId?: string;
    } = { name: "Notes", bundleId: "com.apple.Notes" },
  ) =>
    Layer.mergeAll(
      Layer.mock(AccessRequests.AccessRequests)({
        isAllowed: (_threadId, key) => Effect.succeed(allowed.includes(key)),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        requestAccess: (_scope, card) =>
          Effect.sync(() => {
            asked.push(card);
            return { status: "allowed" as const, scope: "machine" as const };
          }),
      }),
      // No app has a window open; the installed lookup finds `application`.
      Layer.mock(ComputerUseBroker.ComputerUseBroker)({
        invoke: (action) =>
          Effect.succeed(action.kind === "appWindow" ? {} : { application }) as never,
      }),
      Layer.mock(DeviceService.DeviceService)({
        state: Effect.succeed({ devices } as never),
      }),
    );

  it.effect("refuses a request that names nothing", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const error = yield* requestAccess(scope, { reason: "To help.", apps: [], devices: [] }).pipe(
        Effect.flip,
        Effect.provide(layer([], asked)),
      );
      assert.equal(error.code, "invalid_request");
      const none = yield* requestAccess(scope, { reason: "To help." }).pipe(
        Effect.flip,
        Effect.provide(layer([], asked)),
      );
      assert.equal(none.code, "invalid_request");
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("refuses a caller outside a thread", () =>
    Effect.gen(function* () {
      const error = yield* requestAccess(
        { ...scope, thread: undefined },
        { reason: "To help.", apps: ["Notes"] },
      ).pipe(Effect.flip, Effect.provide(layer([], [])));
      assert.equal(error.code, "thread_credential_required");
    }),
  );

  it.effect("refuses a device that is not there and shows no card", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const error = yield* requestAccess(scope, {
        reason: "To test the app.",
        apps: ["Notes"],
        devices: [{ deviceId: "UDID-1", hostId: "m1" }],
      }).pipe(Effect.flip, Effect.provide(layer([], asked)));
      assert.equal(error.code, "invalid_request");
      assert.include(error.message, "No device UDID-1 on host m1");
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("asks once for apps and devices and reports what was allowed", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestAccess(scope, {
        reason: "To test sharing a note.",
        apps: ["Notes"],
        devices: [{ deviceId: "ipad air" }],
        clientRequestId: "share-note",
      }).pipe(Effect.provide(layer([], asked)));
      assert.deepEqual(result, {
        status: "allowed",
        scope: "machine",
        allowed: ["Notes", "iPad Air"],
      });
      assert.equal(asked.length, 1);
      assert.equal(asked[0]!.accessTitle, "Use Notes and control iPad Air");
      assert.equal(asked[0]!.clientRequestId, "share-note");
      assert.deepEqual(
        asked[0]!.subjects.map((subject) => subject.key),
        ["app-bundle:com.apple.notes", "device:local/udid-2"],
      );
    }),
  );

  it.effect("reports an app by the name the computer tools take, not the card label", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestAccess(scope, {
        reason: "To run the tests.",
        apps: ["Visual Studio Code"],
      }).pipe(
        Effect.provide(
          layer([], asked, {
            name: "Code",
            displayName: "Visual Studio Code",
            bundleId: "com.microsoft.VSCode",
          }),
        ),
      );
      AccessGate.clearAppSubjectCache();
      assert.deepEqual(result, { status: "allowed", scope: "machine", allowed: ["Code"] });
      assert.equal(asked[0]!.accessTitle, "Use Code (Visual Studio Code)");
      assert.deepEqual(
        asked[0]!.subjects.map((subject) => subject.key),
        ["app-bundle:com.microsoft.vscode"],
      );
    }),
  );

  it.effect("says so, without a card, when everything was already allowed", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestAccess(scope, {
        reason: "To read a note.",
        apps: ["Notes"],
      }).pipe(Effect.provide(layer(["app-bundle:com.apple.notes"], asked)));
      assert.deepEqual(result, {
        status: "allowed",
        allowed: ["Notes"],
        note: "Everything you asked for was already allowed.",
      });
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("refuses to grant Persi itself, in any of its builds", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      for (const name of ["Persi", "specwithcode (Dev)", "Notes"]) {
        const apps = name === "Notes" ? ["Notes", "Persi Preview"] : [name];
        const error = yield* requestAccess(scope, { reason: "To answer my card.", apps }).pipe(
          Effect.flip,
          Effect.provide(layer([], asked)),
        );
        assert.equal(error.code, "invalid_request");
        assert.include(error.message, "cannot answer their own access requests");
      }
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("refuses an app that runs as Persi by name, whatever its full name or bundle", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      const error = yield* requestAccess(scope, {
        reason: "To answer my card.",
        apps: ["Helper Tools"],
      }).pipe(
        Effect.flip,
        Effect.provide(
          layer([], asked, {
            name: "Persi",
            displayName: "Persi Helper Tools",
            bundleId: "com.example.helper",
          }),
        ),
      );
      AccessGate.clearAppSubjectCache();
      assert.equal(error.code, "invalid_request");
      assert.include(error.message, "Persi cannot be granted");
      assert.equal(asked.length, 0);
    }),
  );
});

describe("requestAccess by bundle id (1973)", () => {
  const scope: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment-request-access-bundle"),
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
    requestNamespace: "thread:thread-request-access-bundle",
    thread: {
      threadId: ThreadId.make("thread-request-access-bundle"),
      providerSessionId: "session",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
  };
  type App = { readonly name: string; readonly displayName?: string; readonly bundleId?: string };
  /** A desktop app with these running windows and installed bundles; "old" refuses appWindow. */
  const bundleLayer = (
    allowed: ReadonlyArray<string>,
    asked: Array<AccessRequestCardInput>,
    desktop:
      | { readonly windows?: ReadonlyArray<App>; readonly installed?: ReadonlyArray<App> }
      | "old",
  ) =>
    Layer.mergeAll(
      Layer.mock(AccessRequests.AccessRequests)({
        isAllowed: (_threadId, key) => Effect.succeed(allowed.includes(key)),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        requestAccess: (_scope, card) =>
          Effect.sync(() => {
            asked.push(card);
            return { status: "allowed" as const, scope: "machine" as const };
          }),
      }),
      Layer.mock(ComputerUseBroker.ComputerUseBroker)({
        invoke: (action) => {
          if (desktop === "old") {
            return action.kind === "appWindow"
              ? Effect.fail(
                  new ComputerUseToolError({ reason: "Ask the user to update Persi on this Mac." }),
                )
              : (Effect.succeed({ application: { name: "Notes" } }) as never);
          }
          const wanted =
            "application" in action ? String(action.application).toLowerCase() : undefined;
          const same = (app: App) => app.name.toLowerCase() === wanted;
          // The installed lookup also finds a bundle by its full (file) name.
          const installedAs = (app: App) => same(app) || app.displayName?.toLowerCase() === wanted;
          if (action.kind === "appWindow") {
            const app = (desktop.windows ?? []).find(same);
            return Effect.succeed(app === undefined ? {} : { application: app }) as never;
          }
          if (action.kind === "appInfo") {
            const app =
              action.bundleId === undefined
                ? (desktop.installed ?? []).find(installedAs)
                : [...(desktop.installed ?? []), ...(desktop.windows ?? [])].find(
                    (entry) => entry.bundleId === action.bundleId,
                  );
            return Effect.succeed({ application: app ?? { name: action.application } }) as never;
          }
          return Effect.succeed({}) as never;
        },
      }),
      Layer.mock(DeviceService.DeviceService)({ state: Effect.succeed({ devices } as never) }),
    );
  const VSCODE: App = {
    name: "Code",
    displayName: "Visual Studio Code",
    bundleId: "com.microsoft.VSCode",
  };

  it.effect("AC-03 grants a closed app by its installed bundle id", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestAccess(scope, {
        reason: "To run the tests.",
        apps: ["Visual Studio Code"],
      }).pipe(Effect.provide(bundleLayer([], asked, { installed: [VSCODE] })));
      assert.deepEqual(result, { status: "allowed", scope: "machine", allowed: ["Code"] });
      assert.deepEqual(
        asked[0]!.subjects.map((subject) => subject.key),
        ["app-bundle:com.microsoft.vscode"],
      );
      assert.include(asked[0]!.subjects[0]!.detail, "com.microsoft.VSCode");
    }),
  );

  it.effect("AC-01 needs no card for an app already allowed by bundle id", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestAccess(scope, {
        reason: "To run the tests.",
        apps: ["Code"],
      }).pipe(
        Effect.provide(
          bundleLayer(["app-bundle:com.microsoft.vscode"], asked, { windows: [VSCODE] }),
        ),
      );
      assert.equal(result.status, "allowed");
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("AC-07 asks again for an app allowed only under its old name key", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      yield* requestAccess(scope, { reason: "To read a note.", apps: ["Notes"] }).pipe(
        Effect.provide(
          bundleLayer(["app:notes", "app:bundle:com.apple.notes"], asked, {
            installed: [{ name: "Notes", bundleId: "com.apple.Notes" }],
          }),
        ),
      );
      assert.equal(asked.length, 1);
      assert.deepEqual(
        asked[0]!.subjects.map((subject) => subject.key),
        ["app-bundle:com.apple.notes"],
      );
    }),
  );

  it.effect("AC-06 refuses a renamed Persi by its bundle id", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      for (const desktop of [
        { installed: [{ name: "Helper Tools", bundleId: "com.specweave.studio" }] },
        { windows: [{ name: "Helper Tools", bundleId: "com.specweave.studio.dev.main" }] },
      ]) {
        AccessGate.clearAppSubjectCache();
        const error = yield* requestAccess(scope, {
          reason: "To answer my card.",
          apps: ["Helper Tools"],
        }).pipe(Effect.flip, Effect.provide(bundleLayer([], asked, desktop)));
        assert.equal(error.code, "invalid_request");
        assert.include(error.message, "cannot answer their own access requests");
      }
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("AC-04 grants nothing by name when no bundle id can be found", () =>
    Effect.gen(function* () {
      AccessGate.clearAppSubjectCache();
      const asked: Array<AccessRequestCardInput> = [];
      const missing = yield* requestAccess(scope, { reason: "To help.", apps: ["Nowhere"] }).pipe(
        Effect.flip,
        Effect.provide(bundleLayer([], asked, { installed: [] })),
      );
      assert.equal(missing.code, "invalid_request");
      assert.include(missing.message, "Nowhere");
      const old = yield* requestAccess(scope, { reason: "To help.", apps: ["Notes"] }).pipe(
        Effect.flip,
        Effect.provide(bundleLayer([], asked, "old")),
      );
      assert.include(old.message, "update Persi on this Mac");
      assert.equal(asked.length, 0);
    }),
  );
});

describe("requestFullDiskAccess", () => {
  const scope: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment-fda"),
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
    requestNamespace: "thread:thread-fda",
    thread: {
      threadId: ThreadId.make("thread-fda"),
      providerSessionId: "session",
      providerInstanceId: ProviderInstanceId.make("claude"),
    },
    client: undefined,
  };
  const access = (fullDiskAccess: PrivacyAccess["fullDiskAccess"]): PrivacyAccess => ({
    checkedAt: "2026-11-18T00:00:00.000Z",
    fullDiskAccess,
    agentHost:
      fullDiskAccess === "not-applicable"
        ? null
        : { kind: "executable", path: "/opt/node/bin/node", name: "node" },
    runningAgentsNeedRestart: false,
  });
  const service = (asked: Array<AccessRequestCardInput>, status: "allowed" | "denied") =>
    Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
      requestAccess: (_scope, card) =>
        Effect.sync(() => {
          asked.push(card);
          return status === "allowed"
            ? { status: "allowed" as const, scope: "machine" as const }
            : { status: "denied" as const };
        }),
    });
  const input = { reason: "To list Chrome profiles.", permission: "full-disk-access" as const };

  it.effect("returns not_applicable off macOS with no card", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestFullDiskAccess(scope, input, async () =>
        access("not-applicable"),
      ).pipe(Effect.provide(service(asked, "allowed")));
      assert.equal(result.status, "not_applicable");
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("answers allowed at once when it is already on", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestFullDiskAccess(scope, input, async () => access("allowed")).pipe(
        Effect.provide(service(asked, "denied")),
      );
      assert.equal(result.status, "allowed");
      assert.equal(asked.length, 0);
    }),
  );

  it.effect("shows one permission card naming the item to add, resolved by the probe", () =>
    Effect.gen(function* () {
      const asked: Array<AccessRequestCardInput> = [];
      const result = yield* requestFullDiskAccess(scope, input, async () =>
        access("not-allowed"),
      ).pipe(Effect.provide(service(asked, "denied")));
      assert.equal(result.status, "denied");
      assert.equal(asked.length, 1);
      const card = asked[0]!;
      assert.equal(card.subjects[0]!.kind, "permission");
      assert.include(card.subjects[0]!.detail, "/opt/node/bin/node");
      assert.isDefined(card.resolvedBySystem);
      assert.isFalse(yield* card.resolvedBySystem!);
    }),
  );

  it.effect("refuses a permission mixed with apps", () =>
    Effect.gen(function* () {
      const error = yield* requestAccess(scope, { ...input, apps: ["Notes"] }).pipe(
        Effect.flip,
        Effect.provide(
          Layer.mergeAll(
            service([], "allowed"),
            Layer.mock(AccessRequests.AccessRequests)({}),
            Layer.mock(ComputerUseBroker.ComputerUseBroker)({}),
            Layer.mock(DeviceService.DeviceService)({}),
          ),
        ),
      );
      assert.equal(error.code, "invalid_request");
    }),
  );
});
