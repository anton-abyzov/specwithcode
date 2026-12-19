import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import * as NetService from "@specweave-studio/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Terminal from "effect/Terminal";
import { Command } from "effect/cli";
import { afterEach, vi } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { INSTANCE_SETTINGS_FILE } from "../serverRuntimeState.ts";
import {
  formatInstanceStatus,
  formatServiceStatus,
  offerServiceDuringOnboarding,
  reconcileService,
  recoverServiceOnboardingOffer,
  serviceCommand,
} from "./service.ts";

afterEach(() => vi.restoreAllMocks());

const status = {
  supported: true,
  installed: true,
  current: true,
  unitPath: "/home/me/.config/systemd/user/studio.service",
  logPath: "/home/me/.specweave-studio/userdata/logs/boot-service.log",
} as const;

it("explains an incomplete nightly installation and keeps repair on its installed version", () => {
  const output = formatServiceStatus(
    {
      ...status,
      current: false,
      installedVersion: "0.0.32-nightly.1",
      problems: ["linger-disabled", "service-stopped"],
    },
    "0.0.32-nightly.1",
  );

  expect(output).toContain("[linger-disabled]");
  expect(output).toContain("last login session ends");
  expect(output).toContain('sudo loginctl enable-linger "$(id -un)"');
  expect(output).toContain("[service-stopped]");
  expect(output).toContain("Run `specweave-studio service install` to repair it.");
  expect(output).not.toContain("npx");
});

it("reports a newer installed service and tells the CLI to catch up to it", () => {
  const output = formatServiceStatus(
    { ...status, current: false, installedVersion: "0.0.32-nightly.1" },
    "0.0.31",
  );

  assert.include(
    output,
    "specweave-studio@0.0.32-nightly.1 (newer than this specweave-studio@0.0.31 CLI)",
  );
  assert.include(output, "Run `specweave-studio update 0.0.32-nightly.1` to match it");
  assert.notInclude(output, "npx");
});

const instance = {
  settings: { name: "Second desk", port: 4123 },
  effectiveName: "Second desk",
  runningPort: 4123,
  linger: "on",
  ownEnvironmentId: "env-own",
  defaultPort: 3773,
  defaultPortProbe: { _tag: "unreachable" },
} as const;
const otherDescriptor = (label: string) =>
  ({
    _tag: "descriptor",
    descriptor: { environmentId: "env-other", label },
  }) as unknown as Parameters<typeof formatInstanceStatus>[0]["defaultPortProbe"];

it("reports this OS user's name, port and linger, with the administrator command when off", () => {
  const output = formatInstanceStatus(instance);
  expect(output).toContain("Name: Second desk (stored)");
  expect(output).toContain("Port: 4123 (stored)");
  expect(output).toContain("Running on: 127.0.0.1:4123");
  expect(output).toContain("Linger: on");
  expect(output).not.toContain("Warning");

  const unset = formatInstanceStatus({
    ...instance,
    settings: {},
    effectiveName: "buildbox",
    runningPort: undefined,
    linger: "off",
  });
  expect(unset).toContain("Name: buildbox (this computer's name");
  expect(unset).toContain("Port: 3773 (default");
  expect(unset).toContain("no running server recorded");
  expect(unset).toContain("sudo loginctl enable-linger");
});

it("warns when another instance answers on the default port, and when it has the same name", () => {
  const own = formatInstanceStatus({
    ...instance,
    defaultPortProbe: {
      _tag: "descriptor",
      descriptor: { environmentId: "env-own", label: "Second desk" },
    } as unknown as Parameters<typeof formatInstanceStatus>[0]["defaultPortProbe"],
  });
  expect(own).not.toContain("Warning");

  const other = formatInstanceStatus({ ...instance, defaultPortProbe: otherDescriptor("Desk") });
  expect(other).toContain(
    "another Persi instance (environment env-other) answers on 127.0.0.1:3773",
  );
  expect(other).not.toContain("same name");

  const sameName = formatInstanceStatus({
    ...instance,
    defaultPortProbe: otherDescriptor("Second desk"),
  });
  expect(sameName).toContain('that instance has the same name, "Second desk"');
});

it("names the uid holding the stored port and a Serve mapping it could not turn off", () => {
  const output = formatInstanceStatus({
    ...instance,
    portOwnership: {
      storedPortTaken: { port: 4123, heldBy: [1002], temporaryPort: 41001 },
      serveMappings: [{ servePort: 443, targetPort: 4123, heldBy: [1002], turnedOff: false }],
    },
  });
  expect(output).toContain("the stored port 4123 is held by uid 1002");
  expect(output).toContain("temporary port 41001");
  expect(output).toContain("sudo tailscale serve --https=443 off");
  expect(formatInstanceStatus({ ...instance, portOwnership: {} })).not.toContain("Warning");
});

const newerServiceStatus = { ...status, current: false, installedVersion: "999.0.0" };

function makeTestService(serviceStatus: BootService.BootServiceStatus) {
  const installOptions: Array<Parameters<BootService.BootService["Service"]["install"]>[0]> = [];
  const restarts: Array<true> = [];
  const service = BootService.BootService.of({
    status: Effect.succeed(serviceStatus),
    restart: Effect.sync(() => {
      restarts.push(true);
      return serviceStatus.installed;
    }),
    install: (options) =>
      Effect.sync(() => {
        installOptions.push(options);
        return {
          program: ["/test/studio/runtime/versions/1.0.0/specweave-studio", "__service-launcher"],
          baseDir: "/test/specweave-studio",
          unitPath: serviceStatus.unitPath,
          logPath: serviceStatus.logPath,
        };
      }),
    uninstall: Effect.succeed(false),
  });
  return { service, installOptions, restarts };
}

it.layer(Layer.mergeAll(NodeServices.layer, NetService.layer))("service commands", (it) => {
  it.effect.each(["install", "update"] as const)(
    "%s refuses a downgrade before changing the service",
    (command) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-service-cli-test-" });
        const { service, installOptions } = makeTestService(newerServiceStatus);
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(BootService.BootService, service),
        );

        const error = yield* Command.runWith(serviceCommand, { version: packageJson.version })([
          command,
          "--base-dir",
          baseDir,
        ]).pipe(
          Effect.provideService(HostProcessEnvironment, {}),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
          Effect.flip,
        );

        expect(error).toMatchObject({
          _tag: "BootServiceDowngradeRefusedError",
          installedVersion: "999.0.0",
          targetVersion: packageJson.version,
        });
        expect(installOptions).toEqual([]);
      }),
  );

  it.effect("install stores a name and port before it compares the installed service", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-service-cli-test-" });
      const settingsPath = `${baseDir}/${INSTANCE_SETTINGS_FILE}`;
      const { service, installOptions } = makeTestService({ ...status, current: false });
      const seenAtCompare: string[] = [];
      vi.spyOn(BootService, "layer").mockReturnValue(
        Layer.succeed(BootService.BootService, {
          ...service,
          status: fs.readFileString(settingsPath).pipe(
            Effect.orElseSucceed(() => "missing"),
            Effect.tap((text) => Effect.sync(() => seenAtCompare.push(text))),
            Effect.andThen(service.status),
          ),
        }),
      );
      const run = (args: ReadonlyArray<string>) =>
        Command.runWith(serviceCommand, { version: packageJson.version })([
          "install",
          "--base-dir",
          baseDir,
          ...args,
        ]).pipe(
          Effect.provideService(HostProcessEnvironment, {}),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        );

      yield* run(["--name", "  Second desk ", "--port", "4123"]);
      expect(JSON.parse(seenAtCompare[0] ?? "")).toEqual({ name: "Second desk", port: 4123 });
      // A later port keeps the stored name.
      yield* run(["--port", "4124"]);
      expect(JSON.parse(yield* fs.readFileString(settingsPath))).toEqual({
        name: "Second desk",
        port: 4124,
      });
      expect(installOptions).toHaveLength(2);

      const error = yield* run(["--name", "two\nlines"]).pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "ServiceInstanceNameError" });
      expect(installOptions).toHaveLength(2);
    }),
  );

  it.effect("a name given to a current service restarts it, and the same name does not", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-service-cli-test-" });
      const { service, installOptions, restarts } = makeTestService(status);
      vi.spyOn(BootService, "layer").mockReturnValue(
        Layer.succeed(BootService.BootService, service),
      );
      const run = (args: ReadonlyArray<string>) =>
        Command.runWith(serviceCommand, { version: packageJson.version })([
          "install",
          "--base-dir",
          baseDir,
          ...args,
        ]).pipe(
          Effect.provideService(HostProcessEnvironment, {}),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        );

      yield* run(["--name", "Second desk"]);
      // The unit is current, so nothing reinstalls; the restart picks up the name.
      expect(installOptions).toHaveLength(0);
      expect(restarts).toHaveLength(1);
      yield* run(["--name", "Second desk"]);
      yield* run([]);
      expect(restarts).toHaveLength(1);
    }),
  );

  it.effect.each(["install", "update"] as const)("%s allows an explicit downgrade", (command) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-service-cli-test-" });
      const { service, installOptions } = makeTestService(newerServiceStatus);
      vi.spyOn(BootService, "layer").mockReturnValue(
        Layer.succeed(BootService.BootService, service),
      );

      yield* Command.runWith(serviceCommand, { version: packageJson.version })([
        command,
        "--base-dir",
        baseDir,
        "--allow-downgrade",
      ]).pipe(
        Effect.provideService(HostProcessEnvironment, {}),
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
      );

      expect(installOptions).toEqual([{ allowDowngrade: true }]);
    }),
  );
});

it.effect.each([
  { name: "a new service", state: { ...status, installed: false, current: false } },
  { name: "an older service", state: { ...status, current: false, installedVersion: "0.0.0" } },
  {
    name: "the same version",
    state: { ...status, current: false, installedVersion: packageJson.version },
  },
  {
    name: "an incomplete install of the same version",
    state: {
      ...status,
      current: false,
      installedVersion: packageJson.version,
      problems: ["linger-disabled"] as const,
    },
  },
  { name: "an unknown version", state: { ...status, current: false } },
])("installs or repairs $name without an override", ({ state }) =>
  Effect.gen(function* () {
    const { service, installOptions } = makeTestService(state);

    const result = yield* reconcileService().pipe(
      Effect.provideService(BootService.BootService, service),
    );

    expect(result.changed).toBe(true);
    expect(installOptions).toEqual([undefined]);
  }),
);

it.effect("leaves a newer service unchanged during onboarding without prompting", () =>
  Effect.gen(function* () {
    const { service, installOptions } = makeTestService(newerServiceStatus);
    const terminal = Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      readInput: Effect.die("Onboarding must not prompt to replace a newer service."),
      readLine: Effect.die("Onboarding must not prompt to replace a newer service."),
      display: () => Effect.die("Onboarding must not prompt to replace a newer service."),
    });

    const ready = yield* offerServiceDuringOnboarding.pipe(
      Effect.provideService(BootService.BootService, service),
      Effect.provideService(Terminal.Terminal, terminal),
      Effect.provide(NodeServices.layer),
    );

    expect(ready).toBe(false);
    expect(installOptions).toEqual([]);
  }),
);

it.effect("keeps onboarding successful when a newer version appears before install", () =>
  Effect.gen(function* () {
    const ready = yield* recoverServiceOnboardingOffer(
      Effect.fail(
        new BootService.BootServiceDowngradeRefusedError({
          installedVersion: "999.0.0",
          targetVersion: packageJson.version,
        }),
      ),
    );

    expect(ready).toBe(false);
  }),
);
