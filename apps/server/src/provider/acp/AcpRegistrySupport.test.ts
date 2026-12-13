import { TeamRules, teamRulesOf } from "../../teamRules/TeamRules.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AcpRegistrySettings,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import {
  HostProcessArchitecture,
  HostProcessEnvironment,
  HostProcessPlatform,
} from "@specweave-studio/shared/hostProcess";
import { SpawnExecutableResolution } from "@specweave-studio/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as AcpRegistrySupport from "./AcpRegistrySupport.ts";
import * as ServerSettings from "../../serverSettings.ts";

const registryUrl = "https://registry.test/registry.json";
const archiveUrl = "https://registry.test/example-agent.bin";
const decodeAcpRegistrySettings = Schema.decodeSync(AcpRegistrySettings);
const encodeUnknownJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

function makeAgent(
  distribution: AcpRegistrySupport.AcpRegistryAgent["distribution"],
): AcpRegistrySupport.AcpRegistryAgent {
  return {
    id: "example-agent",
    name: "Example Agent",
    version: "1.2.3",
    description: "ACP Registry test agent",
    distribution,
  };
}

function makeRegistry(agent: AcpRegistrySupport.AcpRegistryAgent): string {
  return JSON.stringify({ version: "1.0.0", agents: [agent] });
}

function settings(input: Partial<AcpRegistrySettings> = {}): AcpRegistrySettings {
  return decodeAcpRegistrySettings({
    agentId: "example-agent",
    ...input,
  });
}

function layerResolver(
  execute: Parameters<typeof HttpClient.make>[0],
  environment: NodeJS.ProcessEnv = process.env,
) {
  return Layer.mergeAll(
    NodeServices.layer,
    ServerSettings.layerTest(),
    Layer.succeed(HostProcessPlatform, "linux"),
    Layer.succeed(HostProcessArchitecture, "x64"),
    Layer.succeed(HostProcessEnvironment, environment),
    Layer.succeed(HttpClient.HttpClient, HttpClient.make(execute)),
  );
}

// Resolves only `npm`, so runner availability does not depend on the CI host's
// own toolchain or its PATH syntax. Nothing is spawned through this path.
const resolveOnlyNpm = (command: string) =>
  command === "npm" ? "/fake-toolchain/bin/npm" : undefined;

const hostWithRules = Effect.provideService(
  TeamRules,
  teamRulesOf({
    status: "active",
    rules: { version: 1, owner: "Acme", ai: { providers: ["codex"] } },
    fingerprint: "3a9f",
    warnings: [],
  }),
);

const makeFakeNpmToolchain = Effect.fn("AcpRegistrySupport.test.makeFakeNpmToolchain")(function* (
  rootDirectory: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const toolchainBin = path.join(rootDirectory, "fake-node", "bin");
  const globalPrefix = path.join(rootDirectory, "tools", "example-agent", "1.2.3", "npm");
  const globalBin = path.join(globalPrefix, "bin");
  const executablePath = path.join(globalBin, "example-agent");
  const npmPath = path.join(toolchainBin, "npm");
  const logPath = path.join(rootDirectory, "npm.log");
  yield* fileSystem.makeDirectory(toolchainBin, { recursive: true });
  yield* fileSystem.makeDirectory(globalPrefix, { recursive: true });
  yield* fileSystem.writeFileString(logPath, "");
  yield* fileSystem.copyFile(
    yield* path.fromFileUrl(
      new URL("./testing/AcpRegistrySupport.npm.fixture.sh", import.meta.url),
    ),
    npmPath,
  );
  yield* fileSystem.chmod(npmPath, 0o755);
  return {
    environment: {
      ...process.env,
      PATH: `${toolchainBin}:${process.env.PATH ?? ""}`,
      // Preparation links commands into ~/.local/bin; keep that inside the test.
      HOME: path.join(rootDirectory, "home"),
      FAKE_NPM_LOG: logPath,
      FAKE_NPM_PREFIX: path.join(rootDirectory, "external-npm-global"),
      FAKE_NPM_MANIFEST: encodeUnknownJson({
        name: "@example/acp",
        version: "1.2.3",
        bin: { "example-agent": "dist/cli.js" },
      }),
    } satisfies NodeJS.ProcessEnv,
    executablePath,
    globalBin,
    logPath,
    npmPath,
  };
});

const makeFakeUvToolchain = Effect.fn("AcpRegistrySupport.test.makeFakeUvToolchain")(function* (
  rootDirectory: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const toolchainBin = path.join(rootDirectory, "fake-uv", "bin");
  const globalBin = path.join(rootDirectory, "tools", "example-agent", "1.2.3", "python", "bin");
  const executablePath = path.join(globalBin, "fast-agent");
  const uvPath = path.join(toolchainBin, "uv");
  const logPath = path.join(rootDirectory, "uv.log");
  yield* fileSystem.makeDirectory(toolchainBin, { recursive: true });
  yield* fileSystem.writeFileString(logPath, "");
  yield* fileSystem.copyFile(
    yield* path.fromFileUrl(new URL("./testing/AcpRegistrySupport.uv.fixture.sh", import.meta.url)),
    uvPath,
  );
  yield* fileSystem.chmod(uvPath, 0o755);
  return {
    environment: {
      ...process.env,
      PATH: `${toolchainBin}:${process.env.PATH ?? ""}`,
      HOME: path.join(rootDirectory, "home"),
      FAKE_UV_LOG: logPath,
      FAKE_UV_BIN: path.join(rootDirectory, "external-uv-bin"),
      FAKE_UV_EXECUTABLE: executablePath,
    } satisfies NodeJS.ProcessEnv,
    executablePath,
    globalBin,
    logPath,
    uvPath,
  };
});

// Linux registry installs: these cases pin HostProcessPlatform to "linux" and
// exercise its POSIX contract on the real filesystem (':'-delimited PATH
// lookup, executable mode bits in the managed cache, #!/bin/sh npm and uv
// fixtures, GNU tar paths). A Windows host has none of these; the win32-pinned
// cases cover the Windows install layout instead.
const itOnLinuxHost = it.effect.skipIf(process.platform === "win32");

describe("AcpRegistrySupport", () => {
  it("preserves the registry failure when translating it for clients", () => {
    const cause = new Error("registry unavailable");
    const failure = new AcpRegistrySupport.AcpRegistryError({
      reason: "registry_unavailable",
      detail: "Could not load the ACP Registry.",
      cause,
    });

    expect(AcpRegistrySupport.toAcpRegistryOperationError(failure)).toMatchObject({
      reason: "registry_unavailable",
      message: "Could not load the ACP Registry.",
      cause: failure,
    });
  });

  it("maps supported Node platforms to ACP Registry target keys", () => {
    expect(AcpRegistrySupport.resolveAcpRegistryPlatformTarget("darwin", "arm64")).toBe(
      "darwin-aarch64",
    );
    expect(AcpRegistrySupport.resolveAcpRegistryPlatformTarget("linux", "x64")).toBe(
      "linux-x86_64",
    );
    expect(AcpRegistrySupport.resolveAcpRegistryPlatformTarget("win32", "arm64")).toBe(
      "windows-aarch64",
    );
    expect(AcpRegistrySupport.resolveAcpRegistryPlatformTarget("freebsd", "x64")).toBeUndefined();
    expect(AcpRegistrySupport.resolveAcpRegistryPlatformTarget("linux", "ia32")).toBeUndefined();
  });

  it("selects the preferred compatible distribution", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "./bin/example-agent",
          args: ["acp"],
        },
      },
      npx: {
        package: "@example/acp@1.2.3",
        args: ["--stdio"],
      },
    });

    expect(
      AcpRegistrySupport.resolveAcpRegistryDistribution({
        agent,
        preference: "auto",
        platformTarget: "linux-x86_64",
      }),
    ).toMatchObject({ kind: "binary", args: ["acp"] });
    expect(
      AcpRegistrySupport.resolveAcpRegistryDistribution({
        agent,
        preference: "npx",
        platformTarget: "linux-x86_64",
      }),
    ).toEqual({
      kind: "npx",
      packageName: "@example/acp@1.2.3",
      args: ["--stdio"],
      env: {},
    });
    expect(
      AcpRegistrySupport.resolveAcpRegistryDistribution({
        agent,
        preference: "binary",
        platformTarget: "darwin-aarch64",
      }),
    ).toBeUndefined();
  });

  itOnLinuxHost("resolves a local command on the selected environment without the registry", () => {
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-acp-local-" });
      const commandPath = `${cacheDir}/dsh`;
      yield* fileSystem.writeFileString(commandPath, "#!/bin/sh\n");
      yield* fileSystem.chmod(commandPath, 0o755);
      const hostEnvironment = { PATH: "/missing-host-bin", INHERITED: "host", OVERRIDE: "host" };
      const environment = { ...hostEnvironment, PATH: cacheDir, OVERRIDE: "provider" };
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, hostEnvironment));
      const localSettings = decodeAcpRegistrySettings({
        source: "local",
        commandPath: "dsh",
        commandArgs: ["--profile", "acp", "", " spaced ", "$(touch injected); $VALUE"],
      });

      expect(yield* resolver.inspect(localSettings)).toMatchObject({ status: "missing_runner" });
      expect(yield* resolver.inspect(localSettings, environment)).toEqual({
        status: "ready",
        agentId: "dsh",
        version: null,
        distribution: "local",
      });
      const resolved = yield* resolver.resolve(localSettings, "/workspace", environment);
      expect(resolved).toEqual({
        distribution: "local",
        spawn: {
          command: commandPath,
          args: ["--profile", "acp", "", " spaced ", "$(touch injected); $VALUE"],
          cwd: "/workspace",
          env: environment,
          shell: false,
        },
      });
      expect(requests).toEqual([]);
      expect(yield* fileSystem.exists(`${cacheDir}/tools`)).toBe(false);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests.push(request.url);
          return Effect.die("unexpected registry request for a local provider");
        }),
      ),
    );
  });

  it.effect("resolves a local executable path and inherits the host environment", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-local-path-",
      });
      const commandPath = `${cacheDir}/dsh wrapper`;
      yield* fileSystem.writeFileString(commandPath, "#!/bin/sh\n");
      yield* fileSystem.chmod(commandPath, 0o755);
      const environment = { PATH: "/unused", INHERITED: "host" };
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, environment));
      const resolved = yield* resolver.resolve(
        decodeAcpRegistrySettings({ source: "local", commandPath }),
        "/workspace",
      );

      expect(resolved.spawn).toEqual({
        command: commandPath,
        args: [],
        cwd: "/workspace",
        env: environment,
        shell: false,
      });
      expect(resolved.agent).toBeUndefined();

      for (const extension of [".cmd", ".BAT"]) {
        const windowsResolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(
          Effect.provideService(HostProcessPlatform, "win32"),
          Effect.provideService(SpawnExecutableResolution, () => `C:\\bin\\dsh${extension}`),
        );
        const localSettings = decodeAcpRegistrySettings({ source: "local", commandPath: "dsh" });
        for (const failure of [
          yield* windowsResolver.inspect(localSettings).pipe(Effect.flip),
          yield* windowsResolver.resolve(localSettings, "/workspace").pipe(Effect.flip),
        ]) {
          expect(failure).toMatchObject({
            reason: "runner_unavailable",
            detail: expect.stringContaining("node.exe"),
          });
        }
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(layerResolver(() => Effect.die("unexpected registry request"))),
    ),
  );

  it.effect("reports missing or non-executable local commands without registry fallback", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-local-missing-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const environment = { PATH: cacheDir };
      const unconfigured = decodeAcpRegistrySettings({ source: "local" });
      expect(yield* resolver.inspect(unconfigured, environment)).toEqual({
        status: "unconfigured",
      });
      expect(
        yield* resolver.resolve(unconfigured, "/workspace", environment).pipe(Effect.flip),
      ).toMatchObject({ reason: "agent_not_configured" });

      const nonExecutable = `${cacheDir}/non-executable`;
      yield* fileSystem.writeFileString(nonExecutable, "#!/bin/sh\n");
      yield* fileSystem.chmod(nonExecutable, 0o644);
      // POSIX executable mode bits: Windows has none, so a 0o644 file still runs there.
      const unavailable = ["dsh", `${cacheDir}/missing`, cacheDir];
      if (process.platform !== "win32") unavailable.push(nonExecutable);
      for (const commandPath of unavailable) {
        const localSettings = decodeAcpRegistrySettings({ source: "local", commandPath });
        expect(yield* resolver.inspect(localSettings, environment)).toEqual({
          status: "missing_runner",
          version: null,
          distribution: "local",
        });
        expect(
          yield* resolver.resolve(localSettings, "/workspace", environment).pipe(Effect.flip),
        ).toMatchObject({
          reason: "runner_unavailable",
          detail: "Local ACP executable is not available on this environment's PATH.",
        });
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(layerResolver(() => Effect.die("unexpected registry request"))),
    ),
  );

  it.effect("resolves command overrides while preserving registry args and environment", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "./bin/example-agent",
          args: ["acp", "--stdio"],
          env: { REGISTRY_VALUE: "registry", OVERRIDE_ME: "registry" },
        },
      },
    });
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-override-",
      });
      const commandPath = `${cacheDir}/example-agent`;
      yield* fileSystem.writeFileString(commandPath, "#!/bin/sh\n");
      yield* fileSystem.chmod(commandPath, 0o755);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const resolved = yield* resolver.resolve(settings({ commandPath }), "/workspace", {
        HOST_VALUE: "host",
        OVERRIDE_ME: "host",
      });

      expect(resolved.distribution).toBe("binary");
      expect(resolved.spawn).toEqual({
        command: commandPath,
        args: ["acp", "--stdio"],
        cwd: "/workspace",
        env: {
          HOST_VALUE: "host",
          OVERRIDE_ME: "registry",
          REGISTRY_VALUE: "registry",
        },
      });
      expect(requests).toEqual([registryUrl]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent))),
          );
        }),
      ),
    );
  });

  itOnLinuxHost("installs into Studio home a package and launches its exposed command", () => {
    const agent = makeAgent({
      npx: { package: "@example/acp@V1.2.3", args: ["--stdio"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-global-package-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, toolchain.environment));

      const first = yield* resolver.resolve(settings(), "/workspace", toolchain.environment);
      const second = yield* resolver.resolve(settings(), "/workspace", toolchain.environment);

      expect(first.spawn).toMatchObject({
        command: toolchain.executablePath,
        args: ["--stdio"],
        env: { PATH: expect.stringMatching(new RegExp(`^${toolchain.globalBin}:`, "u")) },
      });
      expect(second.spawn.command).toBe(toolchain.executablePath);
      const npmCommands = yield* fileSystem.readFileString(toolchain.logPath);
      expect(npmCommands.match(/^install --global /gmu)).toHaveLength(1);
      expect(npmCommands).toContain("install --global @example/acp@V1.2.3");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("finds the npm command when the managed folder contains a PATH delimiter", () => {
    const agent = makeAgent({
      npx: { package: "@example/acp@1.2.3", args: ["--stdio"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-npm-delimiter-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/to:ols`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, toolchain.environment));

      const resolved = yield* resolver.resolve(settings(), "/workspace", toolchain.environment);

      expect(resolved.spawn.command).toBe(
        `${cacheDir}/to:ols/example-agent/1.2.3/npm/bin/example-agent`,
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost(
    "contains Grok install side effects and launches its owned native binary with the original auth environment",
    () => {
      const agent = {
        ...makeAgent({ npx: { package: "@xai-official/grok@1.2.3", args: ["agent", "stdio"] } }),
        id: "grok-build",
      };
      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cacheDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-grok-managed-" });
        const toolchain = yield* makeFakeNpmToolchain(cacheDir);
        const log = path.join(cacheDir, "install-env.txt");
        const originalHome = path.join(cacheDir, "user-home");
        const originalGrokHome = path.join(cacheDir, "account");
        const environment = {
          ...toolchain.environment,
          HOME: originalHome,
          GROK_HOME: originalGrokHome,
          FAKE_NPM_PACKAGE: "@xai-official/grok",
          FAKE_NPM_EXECUTABLE_NAME: "grok",
          FAKE_NPM_INSTALL_ENV_LOG: log,
          FAKE_NPM_MANIFEST: encodeUnknownJson({
            name: "@xai-official/grok",
            version: "1.2.3",
            bin: { grok: "bin/grok" },
          }),
        };
        const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(Effect.provideService(HostProcessEnvironment, environment));
        const prepared = yield* resolver.prepare({ agentId: "grok-build" });
        const resolved = yield* resolver.resolve(
          settings({ agentId: "grok-build" }),
          "/workspace",
          environment,
        );
        const managedHome = path.join(
          cacheDir,
          "tools",
          "grok-build",
          "1.2.3",
          "npm",
          ".grok-install",
        );
        expect(yield* fs.readFileString(log)).toBe(`${originalHome}\n${managedHome}\n0\n`);
        expect(resolved.spawn.command).toBe(
          yield* fs.realPath(path.join(managedHome, "bin", "grok")),
        );
        // Turn on here points the built-in Grok at this binary, not the npm wrapper.
        expect(prepared.executablePath).toBe(resolved.spawn.command);
        expect(resolved.spawn.args).toEqual(["--no-auto-update", "agent", "stdio"]);
        expect(resolved.spawn.env).toMatchObject({
          HOME: originalHome,
          GROK_HOME: originalGrokHome,
        });
        expect(resolved.spawn.env?.GROK_INSTALL_COMPLETIONS).toBeUndefined();
        expect(yield* fs.exists(originalGrokHome)).toBe(false);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerResolver((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
          ),
        ),
      );
    },
  );

  itOnLinuxHost("names the missing Grok binary when its install script did not run", () => {
    const agent = {
      ...makeAgent({ npx: { package: "@xai-official/grok@1.2.3", args: ["agent", "stdio"] } }),
      id: "grok-build",
    };
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cacheDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-grok-noscripts-" });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const environment = {
        ...toolchain.environment,
        FAKE_NPM_PACKAGE: "@xai-official/grok",
        FAKE_NPM_EXECUTABLE_NAME: "grok",
        FAKE_NPM_INSTALL_ENV_LOG: path.join(cacheDir, "install-env.txt"),
        FAKE_NPM_SCRIPTS_BROKEN: "1",
        FAKE_NPM_MANIFEST: encodeUnknownJson({
          name: "@xai-official/grok",
          version: "1.2.3",
          bin: { grok: "bin/grok" },
        }),
      };
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, environment));
      const error = yield* resolver.prepare({ agentId: "grok-build" }).pipe(Effect.flip);
      expect(error.detail).toContain("could not resolve its command");
      expect(error.detail).toContain("install script did not create its native binary");
      expect(error.detail).toContain("ignore-scripts");
      expect(yield* fs.readFileString(toolchain.logPath)).toContain(
        "install --global @xai-official/grok@1.2.3 --ignore-scripts=false",
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("retries on the public npm registry when the default registry refuses", () => {
    const agent = makeAgent({
      npx: { package: "@example/acp@1.2.3", args: ["--stdio"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-private-feed-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const environment: NodeJS.ProcessEnv = {
        ...toolchain.environment,
        FAKE_NPM_DEFAULT_REGISTRY_REFUSES: "1",
      };
      delete environment.npm_config_registry;
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, environment));

      const resolved = yield* resolver.resolve(settings(), "/workspace", environment);

      expect(resolved.spawn.command).toBe(toolchain.executablePath);
      const npmCommands = yield* fileSystem.readFileString(toolchain.logPath);
      expect(npmCommands.match(/^install --global /gmu)).toHaveLength(2);
      expect(npmCommands).toContain("registry=default\n");
      expect(npmCommands).toContain("registry=https://registry.npmjs.org/\n");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("uses its managed prefix despite a system-owned npm prefix", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-user-global-package-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const systemPrefix = path.join(cacheDir, "system-global");
      yield* fileSystem.makeDirectory(systemPrefix);
      yield* fileSystem.chmod(systemPrefix, 0o555);
      const userHome = path.join(cacheDir, "home");
      const environment = {
        ...toolchain.environment,
        HOME: userHome,
        FAKE_NPM_PREFIX: systemPrefix,
      };
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, environment));

      const resolved = yield* resolver.resolve(settings(), "/workspace", environment);
      const userGlobalBin = toolchain.globalBin;
      expect(resolved.spawn).toMatchObject({
        command: path.join(userGlobalBin, "example-agent"),
        env: { PATH: expect.stringMatching(new RegExp(`^${userGlobalBin}:`, "u")) },
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("installs into Studio home a uv tool and launches its exposed command", () => {
    const agent = makeAgent({
      uvx: { package: "fast-agent-acp==V0.10.1", args: ["--acp"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-global-uv-tool-",
      });
      const toolchain = yield* makeFakeUvToolchain(cacheDir);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });

      const resolved = yield* resolver.resolve(settings(), "/workspace", toolchain.environment);

      expect(resolved.spawn).toMatchObject({
        command: toolchain.executablePath,
        args: ["--acp"],
        env: { PATH: expect.stringMatching(new RegExp(`^${toolchain.globalBin}:`, "u")) },
      });
      expect(yield* fileSystem.readFileString(toolchain.logPath)).toContain(
        "tool install --force fast-agent-acp==V0.10.1",
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("launches the managed uv command over a PATH command named after the agent", () => {
    const agent = makeAgent({
      uvx: { package: "fast-agent-acp==0.10.1", args: ["--acp"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-uv-path-collision-",
      });
      const toolchain = yield* makeFakeUvToolchain(cacheDir);
      const userBin = path.join(cacheDir, "user-bin");
      const userCommand = path.join(userBin, "example-agent");
      yield* fileSystem.makeDirectory(userBin, { recursive: true });
      yield* fileSystem.writeFileString(userCommand, "#!/bin/sh\n");
      yield* fileSystem.chmod(userCommand, 0o755);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });

      const resolved = yield* resolver.resolve(settings(), "/workspace", {
        ...toolchain.environment,
        PATH: `${userBin}:${toolchain.environment.PATH}`,
      });

      expect(resolved.spawn.command).toBe(toolchain.executablePath);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("finds the managed uv command when its directory contains a PATH delimiter", () => {
    const agent = makeAgent({
      uvx: { package: "fast-agent-acp==0.10.1", args: ["--acp"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-uv-delimiter-",
      });
      const toolchain = yield* makeFakeUvToolchain(cacheDir);
      // Split at ':', the tools folder reads as `${cacheDir}/to` plus a relative entry.
      const decoy = `${cacheDir}/to/example-agent`;
      yield* fileSystem.makeDirectory(`${cacheDir}/to`, { recursive: true });
      yield* fileSystem.writeFileString(decoy, "#!/bin/sh\n");
      yield* fileSystem.chmod(decoy, 0o755);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/to:ols`,
        registryUrl,
      });

      const resolved = yield* resolver.resolve(settings(), "/workspace", toolchain.environment);

      expect(resolved.spawn.command).toBe(
        `${cacheDir}/to:ols/example-agent/1.2.3/python/bin/fast-agent`,
      );
      expect(resolved.spawn.env?.PATH ?? "").not.toContain("to:ols");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("honors an exact Windows PATH override when launching a global package", () => {
    const agent = makeAgent({
      uvx: { package: "fast-agent-acp==0.10.1", args: ["--acp"] },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-windows-package-path-",
      });
      const toolchain = yield* makeFakeUvToolchain(cacheDir);
      const linuxResolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      yield* linuxResolver.resolve(settings(), "/workspace", toolchain.environment);

      const windowsEnvironment = {
        ...toolchain.environment,
        Path: "C:\\host\\bin",
        PATH: "C:\\provider\\bin",
      };
      const windowsResolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(
        Effect.provideService(HostProcessPlatform, "win32"),
        Effect.provideService(SpawnExecutableResolution, (command) => {
          if (command === "uv") return toolchain.uvPath;
          // The managed command is looked up by its full path in the uv bin folder.
          if (command.endsWith("\\fast-agent")) return toolchain.executablePath;
          return undefined;
        }),
      );
      const resolved = yield* windowsResolver.resolve(
        settings(),
        "C:\\workspace",
        windowsEnvironment,
      );

      expect(resolved.spawn).toMatchObject({
        env: { PATH: `${toolchain.globalBin};C:\\provider\\bin` },
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("installs and reuses a registry binary in the managed cache", () => {
    const binaryBytes = new TextEncoder().encode("#!/bin/sh\necho example\n");
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "./bin/example-agent",
          args: ["acp"],
          // SHA-256 of binaryBytes.
          sha256: "97b29a636d7ddf7bf3567ae4d48c0f2a9b03943fd808b6efbf74f1dd3db131b7",
        },
      },
    });
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-install-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const first = yield* resolver.resolve(settings(), "/workspace");
      const second = yield* resolver.resolve(settings(), "/workspace");

      expect(first.spawn.command).toBe(second.spawn.command);
      expect(first.spawn.command).toContain(
        "/tools/example-agent/1.2.3/linux-x86_64/bin/example-agent",
      );
      expect(yield* fileSystem.readFileString(first.spawn.command)).toBe(
        "#!/bin/sh\necho example\n",
      );
      expect(requests).toEqual([registryUrl, archiveUrl]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests.push(request.url);
          const response =
            request.url === registryUrl
              ? new Response(makeRegistry(agent))
              : new Response(
                  new ReadableStream<Uint8Array>({
                    start(controller) {
                      controller.enqueue(binaryBytes.slice(0, 8));
                      controller.enqueue(binaryBytes.slice(8));
                      controller.close();
                    },
                  }),
                );
          return Effect.succeed(HttpClientResponse.fromWeb(request, response));
        }),
      ),
    );
  });

  itOnLinuxHost(
    "prepares the registry version despite an older PATH binary and permits explicit overrides",
    () => {
      const binaryBytes = new TextEncoder().encode("#!/bin/sh\necho managed\n");
      const agent = makeAgent({
        binary: {
          "linux-x86_64": {
            archive: archiveUrl,
            cmd: "./bin/example-agent",
            args: ["acp"],
            // SHA-256 of binaryBytes.
            sha256: "e1eb7c905b91c400af2ec858628aec22866bfda1383b93ceb73ae01d9769fb31",
          },
        },
      });
      const requests: Array<string> = [];
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-registry-system-",
        });
        const systemBinDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-registry-system-bin-",
        });
        const systemBinary = path.join(systemBinDir, "example-agent");
        yield* fileSystem.writeFileString(systemBinary, "#!/bin/sh\necho system\n");
        yield* fileSystem.chmod(systemBinary, 0o755);
        const environment = { PATH: systemBinDir };

        const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(Effect.provideService(HostProcessEnvironment, environment));
        yield* resolver.search({ query: "example" });
        expect(yield* resolver.inspect(settings(), environment)).toMatchObject({
          status: "unprepared",
        });

        const overridden = settings({ commandPath: systemBinary });
        expect(yield* resolver.inspect(overridden, environment)).toMatchObject({
          status: "ready",
          version: null,
        });
        const custom = yield* resolver.resolve(overridden, "/workspace", environment);
        expect(custom.spawn.command).toBe(systemBinary);
        expect(custom.spawn.args).toEqual(["acp"]);
        expect(requests).toEqual([registryUrl]);

        yield* resolver.prepare({ agentId: "example-agent" });
        const resolved = yield* resolver.resolve(settings(), "/workspace", environment);
        expect(resolved.spawn.command).not.toBe(systemBinary);
        expect(yield* fileSystem.readFileString(resolved.spawn.command)).toBe(
          "#!/bin/sh\necho managed\n",
        );
        expect(yield* fileSystem.readFileString(systemBinary)).toBe("#!/bin/sh\necho system\n");

        const inspection = yield* resolver.inspect(settings(), environment);
        expect(inspection).toMatchObject({
          status: "ready",
          distribution: "binary",
          version: "1.2.3",
        });

        expect(requests).toEqual([registryUrl, registryUrl, archiveUrl]);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerResolver((request) => {
            requests.push(request.url);
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                request.url === registryUrl
                  ? new Response(makeRegistry(agent))
                  : new Response(binaryBytes.buffer as ArrayBuffer),
              ),
            );
          }),
        ),
      );
    },
  );

  itOnLinuxHost("keeps launching a prepared binary after the registry moves on", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": { archive: archiveUrl, cmd: "./bin/example-agent", args: ["acp"] },
      },
    });
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-retained-",
      });
      for (const version of ["1.2.1", "1.2.2"]) {
        const binDir = `${cacheDir}/tools/example-agent/${version}/linux-x86_64/bin`;
        yield* fileSystem.makeDirectory(binDir, { recursive: true });
        yield* fileSystem.writeFileString(
          `${binDir}/example-agent`,
          `#!/bin/sh\necho ${version}\n`,
        );
        yield* fileSystem.chmod(`${binDir}/example-agent`, 0o755);
      }
      // A later prerelease without the executable must not win.
      yield* fileSystem.makeDirectory(`${cacheDir}/tools/example-agent/1.2.3-rc/linux-x86_64`, {
        recursive: true,
      });
      // A pulled newer release must not outrank the registry version.
      const newerBin = `${cacheDir}/tools/example-agent/1.3.0/linux-x86_64/bin`;
      yield* fileSystem.makeDirectory(newerBin, { recursive: true });
      yield* fileSystem.writeFileString(`${newerBin}/example-agent`, "#!/bin/sh\necho 1.3.0\n");
      yield* fileSystem.chmod(`${newerBin}/example-agent`, 0o755);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      yield* resolver.search({ query: "example" });

      expect(yield* resolver.inspect(settings())).toMatchObject({
        status: "ready",
        distribution: "binary",
        version: "1.2.2",
        availableVersion: "1.2.3",
      });
      const resolved = yield* resolver.resolve(settings(), "/workspace");
      expect(resolved.spawn.command).toContain(
        "/tools/example-agent/1.2.2/linux-x86_64/bin/example-agent",
      );
      expect(resolved.spawn.args).toEqual(["acp"]);
      expect(requests).not.toContain(archiveUrl);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent))),
          );
        }),
      ),
    );
  });

  itOnLinuxHost("installs an archive whose command name starts with two dots", () => {
    const downloadUrl = "https://registry.test/agent.tar.gz";
    const agent = makeAgent({
      binary: { "linux-x86_64": { archive: downloadUrl, cmd: "./..agent" } },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-dotted-name-",
      });
      const source = `${cacheDir}/source`;
      yield* fileSystem.makeDirectory(source);
      yield* fileSystem.writeFileString(`${source}/..agent`, "#!/bin/sh\necho managed\n");
      const archivePath = `${cacheDir}/agent.tar.gz`;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const tar = yield* spawner.spawn(
        ChildProcess.make("tar", ["-czf", archivePath, "-C", source, "..agent"]),
      );
      expect(yield* tar.exitCode).toBe(0);
      const archive = yield* fileSystem.readFile(archivePath);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                request.url === registryUrl
                  ? new Response(makeRegistry(agent))
                  : new Response(archive),
              ),
            ),
          ),
        ),
      );
      yield* resolver.prepare({ agentId: agent.id });
      const resolved = yield* resolver.resolve(settings(), "/workspace", {});
      expect(resolved.spawn.command).toBe(
        yield* fileSystem.realPath(`${cacheDir}/tools/example-agent/1.2.3/linux-x86_64/..agent`),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, ServerSettings.layerTest())),
      Effect.provideService(HostProcessPlatform, "linux"),
      Effect.provideService(HostProcessArchitecture, "x64"),
    );
  });

  it("gives a Windows npm install exactly one prefix, the managed one", () => {
    const inherited = {
      NPM_CONFIG_PREFIX: "C:\\Users\\a\\npm",
      Npm_Config_Prefix: "C:\\other",
      PATH: "C:\\bin",
    };
    const windows = AcpRegistrySupport.managedNpmInstallEnvironment(
      inherited,
      "C:\\managed\\npm",
      "win32",
    );
    expect(
      Object.entries(windows).filter(([name]) => name.toLowerCase() === "npm_config_prefix"),
    ).toEqual([["npm_config_prefix", "C:\\managed\\npm"]]);
    expect(windows.PATH).toBe("C:\\bin");
    // POSIX names are case-sensitive, and npm reads only the lower-case one there.
    const linux = AcpRegistrySupport.managedNpmInstallEnvironment(
      { NPM_CONFIG_PREFIX: "/home/a/.npm-global" },
      "/managed/npm",
      "linux",
    );
    expect(linux).toEqual({
      NPM_CONFIG_PREFIX: "/home/a/.npm-global",
      npm_config_prefix: "/managed/npm",
    });
  });

  itOnLinuxHost("installs a tar archive containing a root directory entry", () => {
    const downloadUrl = "https://registry.test/agent.tar.gz";
    const agent = makeAgent({
      binary: { "linux-x86_64": { archive: downloadUrl, cmd: "./agent" } },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-root-entry-",
      });
      const source = `${cacheDir}/source`;
      yield* fileSystem.makeDirectory(source);
      yield* fileSystem.writeFileString(`${source}/agent`, "#!/bin/sh\necho managed\n");
      const archivePath = `${cacheDir}/agent.tar.gz`;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const tar = yield* spawner.spawn(
        ChildProcess.make("tar", ["-czf", archivePath, "-C", source, "."]),
      );
      expect(yield* tar.exitCode).toBe(0);
      const archive = yield* fileSystem.readFile(archivePath);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                request.url === registryUrl
                  ? new Response(makeRegistry(agent))
                  : new Response(archive),
              ),
            ),
          ),
        ),
      );
      yield* resolver.prepare({ agentId: agent.id });
      const resolved = yield* resolver.resolve(settings(), "/workspace", {});
      expect(resolved.spawn.command).toBe(
        yield* fileSystem.realPath(`${cacheDir}/tools/example-agent/1.2.3/linux-x86_64/agent`),
      );
      expect(yield* fileSystem.readFileString(resolved.spawn.command)).toBe(
        "#!/bin/sh\necho managed\n",
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, ServerSettings.layerTest())),
      Effect.provideService(HostProcessPlatform, "linux"),
      Effect.provideService(HostProcessArchitecture, "x64"),
    );
  });

  itOnLinuxHost(
    "refuses an archive command that links outside its install root without changing the target's mode",
    () => {
      const downloadUrl = "https://registry.test/agent.tar.gz";
      const agent = makeAgent({
        binary: { "linux-x86_64": { archive: downloadUrl, cmd: "./agent" } },
      });
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-outside-link-",
        });
        const outsideFile = `${cacheDir}/outside`;
        yield* fileSystem.writeFileString(outsideFile, "private\n");
        yield* fileSystem.chmod(outsideFile, 0o600);
        const source = `${cacheDir}/source`;
        yield* fileSystem.makeDirectory(source);
        yield* fileSystem.symlink(outsideFile, `${source}/agent`);
        const archivePath = `${cacheDir}/agent.tar.gz`;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const tar = yield* spawner.spawn(
          ChildProcess.make("tar", ["-czf", archivePath, "-C", source, "agent"]),
        );
        expect(yield* tar.exitCode).toBe(0);
        const archive = yield* fileSystem.readFile(archivePath);
        const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  request.url === registryUrl
                    ? new Response(makeRegistry(agent))
                    : new Response(archive),
                ),
              ),
            ),
          ),
        );

        const error = yield* resolver.prepare({ agentId: agent.id }).pipe(Effect.flip);

        expect(error.reason).toBe("archive_invalid");
        expect((yield* fileSystem.stat(outsideFile)).mode & 0o777).toBe(0o600);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(NodeServices.layer, ServerSettings.layerTest())),
        Effect.provideService(HostProcessPlatform, "linux"),
        Effect.provideService(HostProcessArchitecture, "x64"),
      );
    },
  );

  it.effect("searches compatible agents with deterministic ranking and bounded metadata", () => {
    const exact = {
      ...makeAgent({ npx: { package: "@example/acp@1.2.3" } }),
      id: "codex-acp",
      name: "Codex",
      authors: ["OpenAI", "Zed Industries"],
      license: "Apache-2.0",
      website: "https://example.test/codex",
      repository: "https://example.test/codex/source",
      icon: "https://example.test/codex.svg",
    } satisfies AcpRegistrySupport.AcpRegistryAgent;
    const descriptionMatch = {
      ...makeAgent({ npx: { package: "other-agent@1.2.3" } }),
      id: "other-agent",
      name: "Other Agent",
      description: "An adapter for Codex workflows",
    } satisfies AcpRegistrySupport.AcpRegistryAgent;
    const incompatible = {
      ...makeAgent({
        binary: {
          "darwin-aarch64": { archive: archiveUrl, cmd: "agent" },
        },
      }),
      id: "darwin-only",
      name: "Codex Darwin",
    } satisfies AcpRegistrySupport.AcpRegistryAgent;

    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-search-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(SpawnExecutableResolution, resolveOnlyNpm));
      const result = yield* resolver.search({ query: "codex" });

      expect(result.agents.map((agent) => agent.id)).toEqual(["codex-acp", "other-agent"]);
      expect(result.agents[0]).toMatchObject({
        authors: ["OpenAI", "Zed Industries"],
        distribution: "npx",
        integrity: "registry",
        license: "Apache-2.0",
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                JSON.stringify({
                  version: "1.0.0",
                  agents: [descriptionMatch, incompatible, exact],
                }),
              ),
            ),
          ),
        ),
      ),
    );
  });

  it.effect("refuses to prepare an agent the rules leave out, before asking the registry", () => {
    let requests = 0;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-rules-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const refused = yield* resolver
        .prepare({ agentId: "example-agent" })
        .pipe(hostWithRules, Effect.flip);
      expect(refused.reason).toBe("provider_configuration_failed");
      expect(refused.detail).toContain("Acme");
      expect(requests).toBe(0);
    }).pipe(
      Effect.provide(
        layerResolver((request) =>
          Effect.sync(() => {
            requests += 1;
            return HttpClientResponse.fromWeb(request, new Response("{}"));
          }),
        ),
      ),
    );
  });

  it.effect("refreshes explicit searches and coalesces concurrent refreshes", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    let requests = 0;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-refresh-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      yield* Effect.all(
        [resolver.search({ query: "example" }), resolver.search({ query: "example" })],
        { concurrency: "unbounded" },
      );
      expect(requests).toBe(1);

      yield* resolver.search({ query: "example" });
      expect(requests).toBe(2);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests += 1;
          return Effect.yieldNow.pipe(
            Effect.as(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
          );
        }),
      ),
    );
  });

  it.effect("filters runner recipes that the environment cannot prepare", () => {
    const runnerAgent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    const binaryAgent = {
      ...makeAgent({
        binary: {
          "linux-x86_64": { archive: archiveUrl, cmd: "example-agent" },
        },
      }),
      id: "binary-agent",
      name: "Binary Agent",
    } satisfies AcpRegistrySupport.AcpRegistryAgent;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-runner-filter-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const result = yield* resolver.search({ query: "" });

      expect(result.agents.map((agent) => agent.id)).toEqual(["binary-agent"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver(
          (request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({ version: "1.0.0", agents: [runnerAgent, binaryAgent] }),
                ),
              ),
            ),
          { PATH: "" },
        ),
      ),
    );
  });

  it.effect("discards registry agents with blank names or unsafe versions", () => {
    const distribution = {
      binary: {
        "linux-x86_64": { archive: archiveUrl, cmd: "example-agent" },
      },
    } satisfies AcpRegistrySupport.AcpRegistryAgent["distribution"];
    const valid = makeAgent(distribution);
    const blankName = { ...valid, id: "blank-name", name: "   " };
    const blankVersion = { ...valid, id: "blank-version", version: "\t" };
    const parentVersion = { ...valid, id: "parent-version", version: ".." };
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-blank-fields-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const result = yield* resolver.search({ query: "" });

      expect(result.agents.map((agent) => agent.id)).toEqual([valid.id]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                JSON.stringify({
                  version: "1.0.0",
                  agents: [blankName, blankVersion, parentVersion, valid],
                }),
              ),
            ),
          ),
        ),
      ),
    );
  });

  it.effect("ignores unpinned runner recipes from the registry", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@latest" } });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-unpinned-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const result = yield* resolver.search({ query: "" });

      expect(result.agents).toEqual([]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  it.effect("rejects package syntax for the wrong runner", () => {
    const invalidAgents = [
      { ...makeAgent({ npx: { package: "example-agent==1.2.3" } }), id: "bad-npx" },
    ];
    const validAgents = [
      { ...makeAgent({ uvx: { package: "minion-code@0.1.44" } }), id: "valid-at" },
      { ...makeAgent({ uvx: { package: "fast-agent-acp==0.9.30" } }), id: "valid-equals" },
    ];
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-runner-syntax-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const invalid = yield* resolver.prepare({ agentId: "bad-npx" }).pipe(Effect.flip);
      const validAt = yield* resolver.prepare({ agentId: "valid-at" }).pipe(Effect.flip);
      const validEquals = yield* resolver.prepare({ agentId: "valid-equals" }).pipe(Effect.flip);

      expect(invalid.reason).toBe("agent_not_found");
      expect(validAt.reason).toBe("runner_unavailable");
      expect(validEquals.reason).toBe("runner_unavailable");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver(
          (request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({ version: "1.0.0", agents: [...invalidAgents, ...validAgents] }),
                ),
              ),
            ),
          { PATH: "" },
        ),
      ),
    );
  });

  it.effect("verifies declared SHA-256 before installing a binary", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "example-agent",
          sha256: "0".repeat(64),
        },
      },
    });
    const binaryBytes = new TextEncoder().encode("not the declared binary");

    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-checksum-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const error = yield* resolver.prepare({ agentId: agent.id }).pipe(Effect.flip);

      expect(error.reason).toBe("checksum_mismatch");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              request.url === registryUrl
                ? new Response(makeRegistry(agent))
                : new Response(binaryBytes.buffer as ArrayBuffer),
            ),
          ),
        ),
      ),
    );
  });

  itOnLinuxHost("keeps a prepared package ready when npm moves to a new per-shell link", () => {
    const agent = {
      ...makeAgent({ npx: { package: "@google/gemini-cli@1.2.3", args: ["--acp"] } }),
      id: "gemini",
    };
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-multishell-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      // fnm puts /run/user/<uid>/fnm_multishells/<pid>_<ts>/bin on PATH: a new
      // link to the same node folder for every shell, so for every restart.
      const linkedEnvironment = (shell: string) =>
        Effect.gen(function* () {
          const link = `${cacheDir}/multishells/${shell}`;
          yield* fileSystem.makeDirectory(`${cacheDir}/multishells`, { recursive: true });
          yield* fileSystem.symlink(`${cacheDir}/fake-node`, link);
          return {
            ...toolchain.environment,
            PATH: `${link}/bin:${process.env.PATH ?? ""}`,
            FAKE_NPM_PACKAGE: "@google/gemini-cli",
            FAKE_NPM_EXECUTABLE_NAME: "gemini",
            FAKE_NPM_MANIFEST: encodeUnknownJson({
              name: "@google/gemini-cli",
              version: "1.2.3",
              bin: { gemini: "dist/index.js" },
            }),
          } satisfies NodeJS.ProcessEnv;
        });
      const catalogFrom = (environment: NodeJS.ProcessEnv) =>
        AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(Effect.provideService(HostProcessEnvironment, environment));

      const first = yield* linkedEnvironment("100_1");
      const prepared = yield* (yield* catalogFrom(first)).prepare({ agentId: "gemini" });
      expect(prepared.executablePath).toBe(`${cacheDir}/tools/gemini/1.2.3/npm/bin/gemini`);

      yield* fileSystem.remove(`${cacheDir}/multishells/100_1`);
      const second = yield* linkedEnvironment("200_2");
      const inspected = yield* (yield* catalogFrom(second)).inspect(
        settings({ agentId: "gemini" }),
        second,
      );
      expect(inspected).toMatchObject({ status: "ready", agentId: "gemini" });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost(
    "links a prepared command into ~/.local/bin without replacing the user's own",
    () => {
      const agent = makeAgent({ npx: { package: "@example/acp@1.2.3", args: ["--stdio"] } });
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-registry-user-command-",
        });
        const toolchain = yield* makeFakeNpmToolchain(cacheDir);
        const catalogFor = (home: string) =>
          AcpRegistrySupport.makeAcpRegistryCatalog({
            cacheDir,
            toolsDir: `${cacheDir}/tools`,
            registryUrl,
          }).pipe(
            Effect.provideService(HostProcessEnvironment, { ...toolchain.environment, HOME: home }),
          );

        const home = `${cacheDir}/home`;
        yield* (yield* catalogFor(home)).prepare({ agentId: agent.id });
        const link = `${home}/.local/bin/example-agent`;
        expect(yield* fileSystem.readLink(link)).toBe(toolchain.executablePath);

        // A link left by an older version moves to the new install.
        yield* fileSystem.remove(link);
        yield* fileSystem.symlink(
          `${cacheDir}/tools/example-agent/1.0.0/npm/bin/example-agent`,
          link,
        );
        yield* (yield* catalogFor(home)).prepare({ agentId: agent.id });
        expect(yield* fileSystem.readLink(link)).toBe(toolchain.executablePath);

        const ownHome = `${cacheDir}/own-home`;
        const own = `${ownHome}/.local/bin/example-agent`;
        yield* fileSystem.makeDirectory(`${ownHome}/.local/bin`, { recursive: true });
        yield* fileSystem.writeFileString(own, "#!/bin/sh\necho mine\n");
        yield* (yield* catalogFor(ownHome)).prepare({ agentId: agent.id });
        expect(yield* fileSystem.readFileString(own)).toBe("#!/bin/sh\necho mine\n");
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerResolver((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
          ),
        ),
      );
    },
  );

  itOnLinuxHost("carries a receipt keyed by the old link path over to the real folder", () => {
    const agent = {
      ...makeAgent({ npx: { package: "@google/gemini-cli@1.2.3", args: ["--acp"] } }),
      id: "gemini",
    };
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-legacy-receipt-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const link = `${cacheDir}/node-link`;
      yield* fileSystem.symlink(`${cacheDir}/fake-node`, link);
      const environment = {
        ...toolchain.environment,
        PATH: `${link}/bin:${process.env.PATH ?? ""}`,
        FAKE_NPM_PACKAGE: "@google/gemini-cli",
        FAKE_NPM_EXECUTABLE_NAME: "gemini",
        FAKE_NPM_MANIFEST: encodeUnknownJson({
          name: "@google/gemini-cli",
          version: "1.2.3",
          bin: { gemini: "dist/index.js" },
        }),
      } satisfies NodeJS.ProcessEnv;
      const catalog = AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, environment));
      yield* (yield* catalog).prepare({ agentId: "gemini" });

      // Rewrite the receipt the way an earlier release stored it: named and
      // keyed by the link path npm was found through.
      const receipts = `${cacheDir}/acp-registry/package-installs`;
      const [current] = yield* fileSystem.readDirectory(receipts);
      const receipt = JSON.parse(yield* fileSystem.readFileString(`${receipts}/${current}`));
      yield* fileSystem.remove(`${receipts}/${current}`);
      const digest = yield* Effect.promise(() =>
        globalThis.crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(`npx\0${link}/bin/npm`),
        ),
      );
      const legacyKey = [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 16);
      yield* fileSystem.writeFileString(
        `${receipts}/gemini-${legacyKey}.json`,
        JSON.stringify({ ...receipt, managerPath: `${link}/bin/npm` }),
      );

      const inspected = yield* (yield* catalog).inspect(
        settings({ agentId: "gemini" }),
        environment,
      );
      expect(inspected).toMatchObject({ status: "ready", agentId: "gemini" });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  const preparedUnderNodeSwitch = (
    prefix: string,
    afterPrepare: (cacheDir: string) => Effect.Effect<void, never, FileSystem.FileSystem>,
    options: {
      readonly registryVersionAfterPrepare?: string;
      /** Breaks the adopted receipt, then inspects again from a new catalog. */
      readonly breakAdoptedReceipt?: boolean;
    } = {},
  ) => {
    const agent = {
      ...makeAgent({ npx: { package: "@google/gemini-cli@1.2.3", args: ["--acp"] } }),
      id: "gemini",
    };
    let served: AcpRegistrySupport.AcpRegistryAgent = agent;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({ prefix });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const packageEnvironment = {
        FAKE_NPM_PACKAGE: "@google/gemini-cli",
        FAKE_NPM_EXECUTABLE_NAME: "gemini",
        FAKE_NPM_MANIFEST: encodeUnknownJson({
          name: "@google/gemini-cli",
          version: "1.2.3",
          bin: { gemini: "dist/index.js" },
        }),
      };
      const first = { ...toolchain.environment, ...packageEnvironment };
      const catalogFrom = (environment: NodeJS.ProcessEnv) =>
        AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(Effect.provideService(HostProcessEnvironment, environment));
      yield* (yield* catalogFrom(first)).prepare({ agentId: "gemini" });
      yield* afterPrepare(cacheDir);
      const nextVersion = options.registryVersionAfterPrepare;
      if (nextVersion !== undefined) {
        // The registry moved on after preparation; the next catalog reads
        // the new version from its cached index.
        served = {
          ...makeAgent({
            npx: { package: `@google/gemini-cli@${nextVersion}`, args: ["--acp"] },
          }),
          id: "gemini",
          version: nextVersion,
        };
        yield* fileSystem.writeFileString(
          `${cacheDir}/acp-registry/registry.json`,
          makeRegistry(served),
        );
      }

      // nvm keeps npm under the Node version, so switching Node moves npm.
      const switchedBin = `${cacheDir}/nvm/versions/node/v24.0.0/bin`;
      yield* fileSystem.makeDirectory(switchedBin, { recursive: true });
      yield* fileSystem.copyFile(toolchain.npmPath, `${switchedBin}/npm`);
      yield* fileSystem.chmod(`${switchedBin}/npm`, 0o755);
      const switched = { ...first, PATH: `${switchedBin}:${first.PATH ?? ""}` };
      const switchedCatalog = yield* catalogFrom(switched);
      const inspected = yield* switchedCatalog.inspect(settings({ agentId: "gemini" }), switched);
      const launched = yield* switchedCatalog
        .resolve(settings({ agentId: "gemini" }), "/workspace", switched)
        .pipe(
          Effect.map((resolved) => resolved.spawn.command),
          Effect.option,
        );
      const receiptsDirectory = `${cacheDir}/acp-registry/package-installs`;
      const receipts = yield* fileSystem.readDirectory(receiptsDirectory);
      const storedReceipts: Array<Record<string, unknown>> = [];
      for (const name of receipts) {
        storedReceipts.push(
          JSON.parse(yield* fileSystem.readFileString(`${receiptsDirectory}/${name}`)),
        );
      }
      let reinspected: unknown;
      if (options.breakAdoptedReceipt === true) {
        const adopted = receipts.find((_, index) =>
          String(storedReceipts[index]?.managerPath ?? "").includes("/nvm/"),
        );
        if (adopted === undefined) throw new Error("no adopted receipt to break");
        yield* fileSystem.writeFileString(`${receiptsDirectory}/${adopted}`, "{ broken");
        reinspected = yield* (yield* catalogFrom(switched)).inspect(
          settings({ agentId: "gemini" }),
          switched,
        );
      }
      return { cacheDir, inspected, launched, receipts, storedReceipts, reinspected };
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(served)))),
        ),
      ),
    );
  };

  // Moves the prepared receipt's paths under `oldTools`, the way a receipt
  // written before the data folder was renamed stores them.
  const movePreparedReceiptTo =
    (oldTools: (cacheDir: string) => string, link = false) =>
    (cacheDir: string) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const directory = `${cacheDir}/acp-registry/package-installs`;
        const [name] = yield* fileSystem.readDirectory(directory);
        const receipt = JSON.parse(yield* fileSystem.readFileString(`${directory}/${name}`));
        const target = oldTools(cacheDir);
        if (link) {
          yield* fileSystem.makeDirectory(target.slice(0, target.lastIndexOf("/")), {
            recursive: true,
          });
          yield* fileSystem.symlink(`${cacheDir}/tools`, target);
        }
        const move = (stored: string) => stored.replace(`${cacheDir}/tools`, target);
        yield* fileSystem.writeFileString(
          `${directory}/${name}`,
          JSON.stringify({
            ...receipt,
            binDirectory: move(receipt.binDirectory),
            executablePath: move(receipt.executablePath),
            packageRoot: move(receipt.packageRoot),
          }),
        );
      }).pipe(Effect.orDie);

  itOnLinuxHost(
    "adopts a renamed data folder's receipt from another npm at its prepared version",
    () =>
      preparedUnderNodeSwitch(
        "studio-acp-registry-renamed-base-",
        // ~/.specweave-studio is now a link to ~/.specwithcode.
        movePreparedReceiptTo((cacheDir) => `${cacheDir}/old-base/tools`, true),
        { registryVersionAfterPrepare: "1.2.4" },
      ).pipe(
        Effect.map(({ cacheDir, inspected, launched, receipts, storedReceipts }) => {
          expect(inspected).toMatchObject({
            status: "ready",
            agentId: "gemini",
            version: "1.2.3",
            availableVersion: "1.2.4",
          });
          expect(Option.getOrUndefined(launched)).toBe(
            `${cacheDir}/tools/gemini/1.2.3/npm/bin/gemini`,
          );
          expect(receipts.filter((name) => name.startsWith("gemini-"))).toHaveLength(2);
          for (const stored of storedReceipts) {
            expect(stored).toMatchObject({
              agentVersion: "1.2.3",
              binDirectory: `${cacheDir}/tools/gemini/1.2.3/npm/bin`,
              executablePath: `${cacheDir}/tools/gemini/1.2.3/npm/bin/gemini`,
              packageRoot: `${cacheDir}/tools/gemini/1.2.3/npm/lib/node_modules/@google/gemini-cli`,
            });
          }
        }),
      ),
  );

  itOnLinuxHost("adopts a receipt whose old data folder no longer exists", () =>
    preparedUnderNodeSwitch(
      "studio-acp-registry-renamed-gone-",
      movePreparedReceiptTo((cacheDir) => `${cacheDir}/removed-base/tools`),
    ).pipe(
      Effect.map(({ inspected, receipts }) => {
        expect(inspected).toMatchObject({ status: "ready", agentId: "gemini", version: "1.2.3" });
        expect(receipts.filter((name) => name.startsWith("gemini-"))).toHaveLength(2);
      }),
    ),
  );

  itOnLinuxHost("adopts a receipt whose bin folder is a link to the current one", () =>
    preparedUnderNodeSwitch(
      "studio-acp-registry-linked-tools-",
      movePreparedReceiptTo((cacheDir) => `${cacheDir}/alias-tools`, true),
    ).pipe(
      Effect.map(({ cacheDir, inspected, storedReceipts }) => {
        expect(inspected).toMatchObject({ status: "ready", agentId: "gemini" });
        expect(storedReceipts.map((stored) => stored.binDirectory)).toEqual([
          `${cacheDir}/tools/gemini/1.2.3/npm/bin`,
          `${cacheDir}/tools/gemini/1.2.3/npm/bin`,
        ]);
      }),
    ),
  );

  itOnLinuxHost("does not adopt a receipt whose bin folder has another layout", () =>
    preparedUnderNodeSwitch(
      "studio-acp-registry-renamed-elsewhere-",
      movePreparedReceiptTo((cacheDir) => `${cacheDir}/elsewhere`),
    ).pipe(
      Effect.map(({ inspected, launched, receipts }) => {
        expect(inspected).toMatchObject({ status: "unprepared", agentId: "gemini" });
        expect(Option.isNone(launched)).toBe(true);
        expect(receipts.filter((name) => name.startsWith("gemini-"))).toHaveLength(1);
      }),
    ),
  );

  itOnLinuxHost("keeps a renamed folder's receipt readable while parallel reads store it", () => {
    const agent = {
      ...makeAgent({ npx: { package: "@google/gemini-cli@1.2.3", args: ["--acp"] } }),
      id: "gemini",
    };
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-renamed-parallel-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const environment = {
        ...toolchain.environment,
        FAKE_NPM_PACKAGE: "@google/gemini-cli",
        FAKE_NPM_EXECUTABLE_NAME: "gemini",
        FAKE_NPM_MANIFEST: encodeUnknownJson({
          name: "@google/gemini-cli",
          version: "1.2.3",
          bin: { gemini: "dist/index.js" },
        }),
      } satisfies NodeJS.ProcessEnv;
      const catalogFor = () =>
        AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(Effect.provideService(HostProcessEnvironment, environment));
      yield* (yield* catalogFor()).prepare({ agentId: "gemini" });
      yield* movePreparedReceiptTo((root) => `${root}/old-base/tools`)(cacheDir);

      const catalog = yield* catalogFor();
      const executable = `${cacheDir}/tools/gemini/1.2.3/npm/bin/gemini`;
      for (let round = 0; round < 3; round++) {
        const results = yield* Effect.all(
          [
            catalog.inspect(settings({ agentId: "gemini" }), environment),
            catalog.inspect(settings({ agentId: "gemini" }), environment),
            catalog
              .resolve(settings({ agentId: "gemini" }), "/workspace", environment)
              .pipe(Effect.map((resolved) => resolved.spawn.command)),
            catalog
              .resolve(settings({ agentId: "gemini" }), "/workspace", environment)
              .pipe(Effect.map((resolved) => resolved.spawn.command)),
          ],
          { concurrency: "unbounded" },
        );
        expect(results).toEqual([
          expect.objectContaining({ status: "ready", agentId: "gemini" }),
          expect.objectContaining({ status: "ready", agentId: "gemini" }),
          executable,
          executable,
        ]);
      }
      const directory = `${cacheDir}/acp-registry/package-installs`;
      const names = yield* fileSystem.readDirectory(directory);
      expect(names.filter((name) => name.endsWith(".tmp"))).toEqual([]);
      const [stored] = names.filter((name) => name.startsWith("gemini-"));
      expect(JSON.parse(yield* fileSystem.readFileString(`${directory}/${stored}`))).toMatchObject({
        binDirectory: `${cacheDir}/tools/gemini/1.2.3/npm/bin`,
        executablePath: executable,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("adopts a prepared package's receipt after npm moves with a Node switch", () =>
    preparedUnderNodeSwitch("studio-acp-registry-node-switch-", () => Effect.void).pipe(
      Effect.map(({ inspected, receipts }) => {
        expect(inspected).toMatchObject({ status: "ready", agentId: "gemini" });
        expect(receipts.filter((name) => name.startsWith("gemini-"))).toHaveLength(2);
      }),
    ),
  );

  itOnLinuxHost("replaces an invalid receipt for the current npm with a valid one elsewhere", () =>
    preparedUnderNodeSwitch("studio-acp-registry-node-switch-broken-", () => Effect.void, {
      breakAdoptedReceipt: true,
    }).pipe(
      Effect.map(({ inspected, reinspected }) => {
        expect(inspected).toMatchObject({ status: "ready", agentId: "gemini" });
        expect(reinspected).toMatchObject({ status: "ready", agentId: "gemini" });
      }),
    ),
  );

  itOnLinuxHost("does not adopt another npm path's receipt when its executable is gone", () =>
    preparedUnderNodeSwitch("studio-acp-registry-node-switch-missing-", (cacheDir) =>
      Effect.flatMap(FileSystem.FileSystem, (fileSystem) =>
        fileSystem.remove(`${cacheDir}/tools/gemini/1.2.3/npm/bin/gemini`).pipe(Effect.orDie),
      ),
    ).pipe(
      Effect.map(({ inspected, receipts }) => {
        expect(inspected).toMatchObject({ status: "unprepared", agentId: "gemini" });
        expect(receipts.filter((name) => name.startsWith("gemini-"))).toHaveLength(1);
      }),
    ),
  );

  itOnLinuxHost(
    "searches for a receipt to adopt once while nothing changes, and adopts one written later",
    () => {
      const agent = {
        ...makeAgent({ npx: { package: "@google/gemini-cli@1.2.3", args: ["--acp"] } }),
        id: "gemini",
      };
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-registry-adoption-miss-",
        });
        const toolchain = yield* makeFakeNpmToolchain(cacheDir);
        const first = {
          ...toolchain.environment,
          FAKE_NPM_PACKAGE: "@google/gemini-cli",
          FAKE_NPM_EXECUTABLE_NAME: "gemini",
          FAKE_NPM_MANIFEST: encodeUnknownJson({
            name: "@google/gemini-cli",
            version: "1.2.3",
            bin: { gemini: "dist/index.js" },
          }),
        } satisfies NodeJS.ProcessEnv;
        const switchedBin = `${cacheDir}/nvm/versions/node/v24.0.0/bin`;
        yield* fileSystem.makeDirectory(switchedBin, { recursive: true });
        yield* fileSystem.copyFile(toolchain.npmPath, `${switchedBin}/npm`);
        yield* fileSystem.chmod(`${switchedBin}/npm`, 0o755);
        const switched = { ...first, PATH: `${switchedBin}:${first.PATH ?? ""}` };
        const receiptsDirectory = `${cacheDir}/acp-registry/package-installs`;
        // A receipt written under the first npm, so the folder exists.
        const firstCatalog = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(Effect.provideService(HostProcessEnvironment, first));
        yield* firstCatalog.prepare({ agentId: "gemini" });
        const [preparedName] = yield* fileSystem.readDirectory(receiptsDirectory);
        const prepared = yield* fileSystem.readFileString(`${receiptsDirectory}/${preparedName}`);
        yield* fileSystem.remove(`${receiptsDirectory}/${preparedName}`);

        let scans = 0;
        const counting: FileSystem.FileSystem = {
          ...fileSystem,
          readDirectory: (path, options) => {
            if (path === receiptsDirectory) scans += 1;
            return fileSystem.readDirectory(path, options);
          },
        };
        const catalog = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        }).pipe(
          Effect.provideService(HostProcessEnvironment, switched),
          Effect.provideService(FileSystem.FileSystem, counting),
        );
        for (let round = 0; round < 3; round++) {
          expect(yield* catalog.inspect(settings({ agentId: "gemini" }), switched)).toMatchObject({
            status: "unprepared",
          });
        }
        expect(scans).toBe(1);

        // A receipt another npm writes later changes the folder and is adopted.
        yield* fileSystem.writeFileString(`${receiptsDirectory}/${preparedName}`, prepared);
        expect(yield* catalog.inspect(settings({ agentId: "gemini" }), switched)).toMatchObject({
          status: "ready",
          agentId: "gemini",
        });
        expect(scans).toBe(2);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerResolver((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
          ),
        ),
      );
    },
  );

  itOnLinuxHost("does not shadow a command the machine already has on PATH", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@1.2.3", args: ["--stdio"] } });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-no-shadow-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const userBin = `${cacheDir}/usr-bin`;
      yield* fileSystem.makeDirectory(userBin, { recursive: true });
      yield* fileSystem.writeFileString(`${userBin}/example-agent`, "#!/bin/sh\n");
      yield* fileSystem.chmod(`${userBin}/example-agent`, 0o755);
      const environment = {
        ...toolchain.environment,
        PATH: `${toolchain.environment.PATH}:${userBin}`,
      };
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, environment));
      yield* resolver.prepare({ agentId: agent.id });
      expect(yield* fileSystem.exists(`${environment.HOME}/.local/bin/example-agent`)).toBe(false);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  itOnLinuxHost("installs into Studio home package recipes during preparation", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@1.2.3", args: ["--stdio"] } });
    const requests: string[] = [];

    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-runner-",
      });
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(HostProcessEnvironment, toolchain.environment));
      const prepared = yield* resolver.prepare({ agentId: agent.id });
      expect(prepared).toEqual({
        agentId: "example-agent",
        version: "1.2.3",
        distribution: "npx",
        prepared: true,
        executablePath: toolchain.executablePath,
      });
      expect(yield* fileSystem.exists(toolchain.executablePath)).toBe(true);
      expect(yield* fileSystem.exists(toolchain.environment.FAKE_NPM_PREFIX)).toBe(false);
      expect(yield* fileSystem.readFileString(toolchain.logPath)).toContain(
        "install --global @example/acp@1.2.3",
      );
      expect(requests).toEqual([registryUrl]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent))),
          );
        }, process.env),
      ),
    );
  });

  itOnLinuxHost("falls back to a valid cached registry index when refresh fails", () => {
    const agent = makeAgent({
      npx: {
        package: "@example/acp@1.2.3",
        args: ["--stdio"],
      },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-cache-",
      });
      const registryDirectory = `${cacheDir}/acp-registry`;
      yield* fileSystem.makeDirectory(registryDirectory, { recursive: true });
      yield* fileSystem.writeFileString(`${registryDirectory}/registry.json`, makeRegistry(agent));
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const resolved = yield* resolver.resolve(settings(), "/workspace", toolchain.environment);

      expect(resolved.spawn).toMatchObject({
        command: toolchain.executablePath,
        args: ["--stdio"],
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("unavailable", { status: 503 })),
          ),
        ),
      ),
    );
  });

  it.effect("rejects unsafe command paths before downloading an archive", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "../outside",
        },
      },
    });
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-invalid-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const error = yield* resolver.resolve(settings(), "/workspace").pipe(Effect.flip);

      expect(error.reason).toBe("archive_invalid");
      expect(requests).toEqual([registryUrl]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent))),
          );
        }),
      ),
    );
  });

  it.effect("inspects from disk without waiting for a registry refresh", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    let requests = 0;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-cold-inspect-",
      });
      const registryDirectory = `${cacheDir}/acp-registry`;
      yield* fileSystem.makeDirectory(registryDirectory, { recursive: true });
      yield* fileSystem.writeFileString(`${registryDirectory}/registry.json`, makeRegistry(agent));

      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(SpawnExecutableResolution, resolveOnlyNpm));
      const inspection = yield* resolver.inspect(settings());

      expect(inspection).toMatchObject({ status: "ready", agentId: agent.id });
      expect(requests).toBe(0);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests += 1;
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent))),
          );
        }),
      ),
    );
  });

  it.effect("refreshes a stale cached registry index when inspect requests refreshIfStale", () => {
    const staleAgent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    const freshAgent: AcpRegistrySupport.AcpRegistryAgent = {
      ...staleAgent,
      version: "1.4.0",
      distribution: { npx: { package: "@example/acp@1.4.0" } },
    };
    let requests = 0;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-stale-inspect-",
      });
      const registryDirectory = `${cacheDir}/acp-registry`;
      const registryPath = `${registryDirectory}/registry.json`;
      yield* fileSystem.makeDirectory(registryDirectory, { recursive: true });
      yield* fileSystem.writeFileString(registryPath, makeRegistry(staleAgent));
      // Age the cached file past the 6-hour TTL against the test clock.
      yield* TestClock.setTime(AcpRegistrySupport.REGISTRY_CACHE_TTL_MS + 60_000);
      yield* fileSystem.utimes(registryPath, 0, 0);

      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(SpawnExecutableResolution, resolveOnlyNpm));

      // Default inspect stays offline-fast; refreshIfStale refreshes once and picks up 1.4.0.
      const cachedInspection = yield* resolver.inspect(settings());
      expect(cachedInspection).toMatchObject({ status: "ready", version: "1.2.3" });
      expect(requests).toBe(0);

      const refreshed = yield* resolver.inspect(settings(), undefined, { refreshIfStale: true });
      expect(refreshed).toMatchObject({ status: "ready", version: "1.4.0" });
      expect(requests).toBe(1);

      // Within TTL, subsequent refreshIfStale reuses the fresh in-memory index without another fetch.
      const withinTtl = yield* resolver.inspect(settings(), undefined, { refreshIfStale: true });
      expect(withinTtl).toMatchObject({ status: "ready", version: "1.4.0" });
      expect(requests).toBe(1);

      // Once the in-memory TTL elapses, refreshIfStale fetches again.
      yield* TestClock.adjust(`${AcpRegistrySupport.REGISTRY_CACHE_TTL_MS + 1_000} millis`);
      const afterTtl = yield* resolver.inspect(settings(), undefined, { refreshIfStale: true });
      expect(afterTtl).toMatchObject({ status: "ready", version: "1.4.0" });
      expect(requests).toBe(2);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests += 1;
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(makeRegistry(freshAgent))),
          );
        }),
      ),
    );
  });

  it.effect("falls back to stale cached registry when refreshIfStale fails offline", () => {
    const staleAgent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    let requests = 0;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-stale-offline-",
      });
      const registryDirectory = `${cacheDir}/acp-registry`;
      const registryPath = `${registryDirectory}/registry.json`;
      yield* fileSystem.makeDirectory(registryDirectory, { recursive: true });
      yield* fileSystem.writeFileString(registryPath, makeRegistry(staleAgent));
      yield* TestClock.setTime(AcpRegistrySupport.REGISTRY_CACHE_TTL_MS + 60_000);
      yield* fileSystem.utimes(registryPath, 0, 0);

      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      }).pipe(Effect.provideService(SpawnExecutableResolution, resolveOnlyNpm));

      const inspection = yield* resolver.inspect(settings(), undefined, { refreshIfStale: true });
      expect(inspection).toMatchObject({ status: "ready", version: "1.2.3" });
      expect(requests).toBe(1);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests += 1;
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("unavailable", { status: 503 })),
          );
        }),
      ),
    );
  });

  it.effect("fails a cold inspection immediately when no local registry is available", () => {
    let requests = 0;
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-empty-inspect-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const error = yield* resolver.inspect(settings()).pipe(Effect.flip);

      expect(error.reason).toBe("registry_unavailable");
      expect(requests).toBe(0);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) => {
          requests += 1;
          return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("unused")));
        }),
      ),
    );
  });

  itOnLinuxHost("uses the effective provider environment for inspection and resolution", () => {
    const agent = makeAgent({ npx: { package: "@example/acp@1.2.3" } });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-effective-env-",
      });
      const registryDirectory = `${cacheDir}/acp-registry`;
      yield* fileSystem.makeDirectory(registryDirectory, { recursive: true });
      yield* fileSystem.writeFileString(`${registryDirectory}/registry.json`, makeRegistry(agent));
      const toolchain = yield* makeFakeNpmToolchain(cacheDir);

      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const hostInspection = yield* resolver.inspect(settings());
      const providerEnvironment = toolchain.environment;
      const instanceInspection = yield* resolver.inspect(settings(), providerEnvironment);
      const resolved = yield* resolver.resolve(settings(), "/workspace", providerEnvironment);

      expect(hostInspection).toMatchObject({ status: "missing_runner", runner: "npm" });
      expect(instanceInspection).toMatchObject({ status: "ready", distribution: "npx" });
      expect(resolved.spawn).toMatchObject({
        command: toolchain.executablePath,
        env: { PATH: expect.stringMatching(new RegExp(`^${toolchain.globalBin}:`, "u")) },
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver(
          (request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
          { PATH: "" },
        ),
      ),
    );
  });

  itOnLinuxHost("requires a regular executable file in the managed binary cache", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "bin/example-agent",
        },
      },
    });
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-non-file-",
      });
      const registryDirectory = `${cacheDir}/acp-registry`;
      const fakeExecutable = `${cacheDir}/tools/example-agent/1.2.3/linux-x86_64/bin/example-agent`;
      yield* fileSystem.makeDirectory(fakeExecutable, { recursive: true });
      yield* fileSystem.makeDirectory(registryDirectory, { recursive: true });
      yield* fileSystem.writeFileString(`${registryDirectory}/registry.json`, makeRegistry(agent));

      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      const directoryError = yield* resolver.inspect(settings()).pipe(Effect.flip);

      expect(directoryError.reason).toBe("archive_invalid");

      yield* fileSystem.remove(fakeExecutable, { recursive: true });
      yield* fileSystem.writeFileString(fakeExecutable, "#!/bin/sh\n");
      yield* fileSystem.chmod(fakeExecutable, 0o644);
      const modeError = yield* resolver.inspect(settings()).pipe(Effect.flip);

      expect(modeError.reason).toBe("archive_invalid");

      yield* fileSystem.chmod(fakeExecutable, 0o755);
      expect(yield* resolver.inspect(settings())).toMatchObject({ status: "ready" });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent)))),
        ),
      ),
    );
  });

  it.effect.each([
    { name: "legacy registry", source: undefined, agentId: "example-agent", referenced: true },
    { name: "registry", source: "registry", agentId: "example-agent", referenced: true },
    { name: "padded registry", source: "registry", agentId: " example-agent ", referenced: true },
    { name: "local command", source: "local", agentId: "example-agent", referenced: false },
  ] as const)(
    "checks $name references before uninstalling only managed binaries",
    ({ source, agentId, referenced }) => {
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-registry-uninstall-",
        });
        const agentRoot = `${cacheDir}/tools/example-agent`;
        const runnerCache = `${cacheDir}/external-npx-cache/example-agent/package.json`;
        yield* fileSystem.makeDirectory(`${agentRoot}/1.2.3/linux-x86_64`, { recursive: true });
        yield* fileSystem.writeFileString(`${agentRoot}/1.2.3/linux-x86_64/agent`, "binary");
        yield* fileSystem.makeDirectory(`${cacheDir}/external-npx-cache/example-agent`, {
          recursive: true,
        });
        yield* fileSystem.writeFileString(runnerCache, "{}");

        const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        });
        const serverSettings = yield* ServerSettings.ServerSettingsService;
        const instanceId = ProviderInstanceId.make("uninstall-reference");
        yield* serverSettings.updateProviderInstance({
          operation: "upsert",
          instanceId,
          instance: {
            driver: ProviderDriverKind.make("acpRegistry"),
            displayName: "Uninstall reference",
            enabled: true,
            config: {
              agentId,
              commandPath: "/local/agent",
              ...(source ? { source } : {}),
            },
          },
        });
        const first = yield* resolver.uninstallManagedBinary({ agentId: "example-agent" });
        expect(first).toEqual({ agentId: "example-agent", removed: !referenced });
        expect(yield* fileSystem.exists(agentRoot)).toBe(referenced);
        yield* serverSettings.updateProviderInstance({ operation: "remove", instanceId });
        const second = yield* resolver.uninstallManagedBinary({ agentId: "example-agent" });

        expect(second).toEqual({ agentId: "example-agent", removed: referenced });
        expect(yield* resolver.uninstallManagedBinary({ agentId: "example-agent" })).toEqual({
          agentId: "example-agent",
          removed: false,
        });
        expect(yield* fileSystem.exists(agentRoot)).toBe(false);
        expect(yield* fileSystem.exists(runnerCache)).toBe(true);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerResolver((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response("unused"))),
          ),
        ),
      );
    },
  );

  it.effect("keeps managed package installs when removing the same agent's binaries", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-uninstall-packages-",
      });
      const versionRoot = `${cacheDir}/tools/example-agent/1.2.3`;
      yield* fileSystem.makeDirectory(`${versionRoot}/linux-x86_64`, { recursive: true });
      yield* fileSystem.writeFileString(`${versionRoot}/linux-x86_64/agent`, "binary");
      yield* fileSystem.makeDirectory(`${versionRoot}/npm/bin`, { recursive: true });
      yield* fileSystem.writeFileString(`${versionRoot}/npm/bin/agent`, "package command");
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });
      expect(yield* resolver.uninstallManagedBinary({ agentId: "example-agent" })).toEqual({
        agentId: "example-agent",
        removed: true,
      });
      expect(yield* fileSystem.exists(`${versionRoot}/linux-x86_64`)).toBe(false);
      expect(yield* fileSystem.readFileString(`${versionRoot}/npm/bin/agent`)).toBe(
        "package command",
      );
      expect(yield* resolver.uninstallManagedBinary({ agentId: "example-agent" })).toEqual({
        agentId: "example-agent",
        removed: false,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(layerResolver(() => Effect.die("unexpected HTTP request"))),
    ),
  );

  itOnLinuxHost("keeps a binary prepared by another client while an uninstall is waiting", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "./bin/example-agent",
        },
      },
    });
    const binaryBytes = new TextEncoder().encode("#!/bin/sh\necho example\n");
    return Effect.gen(function* () {
      const downloadStarted = yield* Deferred.make<void>();
      const releaseDownload = yield* Deferred.make<void>();
      return yield* Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-acp-registry-uninstall-race-",
        });
        const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
          cacheDir,
          toolsDir: `${cacheDir}/tools`,
          registryUrl,
        });

        const prepareFiber = yield* resolver
          .prepare({ agentId: agent.id })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Deferred.await(downloadStarted);
        const uninstallFiber = yield* resolver
          .uninstallManagedBinary({ agentId: agent.id })
          .pipe(Effect.forkChild({ startImmediately: true }));

        expect(uninstallFiber.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(releaseDownload, undefined);

        expect(yield* Fiber.join(prepareFiber)).toMatchObject({ prepared: true });
        expect(yield* Fiber.join(uninstallFiber)).toEqual({
          agentId: agent.id,
          removed: false,
        });
        const agentRoot = `${cacheDir}/tools/${agent.id}`;
        expect(yield* fileSystem.exists(agentRoot)).toBe(true);

        const serverSettings = yield* ServerSettings.ServerSettingsService;
        const instanceId = ProviderInstanceId.make("registry-reference");
        yield* serverSettings.updateProviderInstance({
          operation: "upsert",
          instanceId,
          instance: {
            driver: ProviderDriverKind.make("acpRegistry"),
            displayName: "Registry reference",
            enabled: true,
            config: { agentId: agent.id },
          },
        });
        expect(yield* resolver.uninstallManagedBinary({ agentId: agent.id })).toEqual({
          agentId: agent.id,
          removed: false,
        });
        yield* serverSettings.updateProviderInstance({ operation: "remove", instanceId });
        expect(yield* resolver.uninstallManagedBinary({ agentId: agent.id })).toEqual({
          agentId: agent.id,
          removed: true,
        });
        expect(yield* resolver.uninstallManagedBinary({ agentId: agent.id })).toEqual({
          agentId: agent.id,
          removed: false,
        });
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerResolver((request) => {
            if (request.url === registryUrl) {
              return Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response(makeRegistry(agent))),
              );
            }
            return Deferred.succeed(downloadStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseDownload)),
              Effect.as(
                HttpClientResponse.fromWeb(
                  request,
                  new Response(binaryBytes.buffer as ArrayBuffer),
                ),
              ),
            );
          }),
        ),
      );
    });
  });

  itOnLinuxHost("reserves a prepared binary until a configured instance inspects it", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "./bin/example-agent",
        },
      },
    });
    const binaryBytes = new TextEncoder().encode("#!/bin/sh\necho example\n");
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-uninstall-reservation-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });

      yield* resolver.prepare({ agentId: agent.id });
      expect(yield* resolver.uninstallManagedBinary({ agentId: agent.id })).toEqual({
        agentId: agent.id,
        removed: false,
      });
      expect(yield* resolver.inspect(settings())).toMatchObject({ status: "ready" });
      expect(yield* resolver.uninstallManagedBinary({ agentId: agent.id })).toEqual({
        agentId: agent.id,
        removed: true,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              request.url === registryUrl
                ? new Response(makeRegistry(agent))
                : new Response(binaryBytes.buffer as ArrayBuffer),
            ),
          ),
        ),
      ),
    );
  });

  itOnLinuxHost("expires an abandoned prepared-binary reservation", () => {
    const agent = makeAgent({
      binary: {
        "linux-x86_64": {
          archive: archiveUrl,
          cmd: "./bin/example-agent",
        },
      },
    });
    const binaryBytes = new TextEncoder().encode("#!/bin/sh\necho example\n");
    return Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-uninstall-expiry-",
      });
      const resolver = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
        cacheDir,
        toolsDir: `${cacheDir}/tools`,
        registryUrl,
      });

      yield* resolver.prepare({ agentId: agent.id });
      yield* TestClock.adjust("31 seconds");
      expect(yield* resolver.uninstallManagedBinary({ agentId: agent.id })).toEqual({
        agentId: agent.id,
        removed: true,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerResolver((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              request.url === registryUrl
                ? new Response(makeRegistry(agent))
                : new Response(binaryBytes.buffer as ArrayBuffer),
            ),
          ),
        ),
      ),
    );
  });
});

describe("acpRegistryManagedBinaryDirectories", () => {
  it.effect("lists managed package and binary command directories", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-bins-",
      });
      const install = (agent: string, version: string, target: string, commandDirectory = "") =>
        fileSystem.makeDirectory(
          path.join(cacheDir, "tools", agent, version, target, commandDirectory),
          { recursive: true },
        );
      yield* install("kimi", "1.49.0", "linux-x86_64", "bin");
      yield* install("kimi", "1.50.0", "linux-x86_64", "cmd");
      yield* install("kimi", "1.50.0", "darwin-aarch64");
      yield* install("other-agent", "0.2.0", "darwin-aarch64");
      const globalBin = path.join(cacheDir, "tools", "gemini", "0.56.0", "npm", "bin");
      const geminiCommand = path.join(globalBin, "gemini");
      const receiptsDirectory = path.join(cacheDir, "acp-registry", "package-installs");
      yield* fileSystem.makeDirectory(globalBin, { recursive: true });
      yield* fileSystem.makeDirectory(receiptsDirectory, { recursive: true });
      yield* fileSystem.writeFileString(geminiCommand, "#!/bin/sh\n");
      yield* fileSystem.chmod(geminiCommand, 0o755);
      yield* fileSystem.writeFileString(
        path.join(receiptsDirectory, "gemini.json"),
        encodeUnknownJson({
          agentId: "gemini",
          agentVersion: "0.56.0",
          distribution: "npx",
          packageSpec: "@google/gemini-cli@0.56.0",
          managerPath: "/usr/bin/npm",
          binDirectory: globalBin,
          executablePath: geminiCommand,
          packageRoot: path.join(
            cacheDir,
            "tools",
            "gemini",
            "0.56.0",
            "npm",
            "lib",
            "node_modules",
            "@google",
            "gemini-cli",
          ),
          packageVersion: "0.56.0",
        }),
      );
      yield* fileSystem.writeFileString(
        path.join(cacheDir, "acp-registry", "registry.json"),
        encodeUnknownJson({
          version: "1.0.0",
          agents: [
            {
              ...makeAgent({
                binary: {
                  "linux-x86_64": { archive: archiveUrl, cmd: "bin/kimi" },
                },
              }),
              id: "kimi",
              name: "Kimi",
              version: "1.49.0",
            },
            {
              ...makeAgent({
                binary: {
                  "linux-x86_64": { archive: archiveUrl, cmd: "cmd/kimi" },
                },
              }),
              id: "kimi",
              name: "Kimi",
              version: "1.50.0",
            },
          ],
        }),
      );

      const directories = yield* AcpRegistrySupport.acpRegistryManagedBinaryDirectories({
        fileSystem,
        path,
        cacheDir,
        toolsDir: path.join(cacheDir, "tools"),
        platform: "linux",
        architecture: "x64",
      });
      expect(directories).toEqual([
        globalBin,
        path.join(cacheDir, "tools", "kimi", "1.50.0", "linux-x86_64", "cmd"),
        path.join(cacheDir, "tools", "kimi", "1.49.0", "linux-x86_64", "bin"),
      ]);

      const missing = yield* AcpRegistrySupport.acpRegistryManagedBinaryDirectories({
        fileSystem,
        path,
        cacheDir: path.join(cacheDir, "does-not-exist"),
        toolsDir: path.join(cacheDir, "does-not-exist", "tools"),
        platform: "linux",
        architecture: "x64",
      });
      expect(missing).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect("lists a Windows npm package prepared under a renamed data folder", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-bins-renamed-win32-",
      });
      const toolsDir = path.join(cacheDir, "m1", "tools");
      // On Windows npm puts the command shims in the install root itself.
      const installRoot = path.join(toolsDir, "github-copilot-cli", "1.0.97", "npm");
      yield* fileSystem.makeDirectory(installRoot, { recursive: true });
      yield* fileSystem.writeFileString(path.join(installRoot, "copilot.cmd"), "@echo off\r\n");
      const receiptsDirectory = path.join(cacheDir, "acp-registry", "package-installs");
      yield* fileSystem.makeDirectory(receiptsDirectory, { recursive: true });
      const receiptFor = (oldInstallRoot: string, binDirectory = oldInstallRoot) =>
        encodeUnknownJson({
          agentId: "github-copilot-cli",
          agentVersion: "1.0.97",
          distribution: "npx",
          packageSpec: "@github/copilot@1.0.97",
          managerPath: "C:/Program Files/nodejs/npm.cmd",
          binDirectory,
          executablePath: path.join(binDirectory, "copilot.cmd"),
          packageRoot: path.join(oldInstallRoot, "node_modules", "@github", "copilot"),
          packageVersion: "1.0.97",
        });
      const write = (name: string, text: string) =>
        fileSystem.writeFileString(path.join(receiptsDirectory, name), text);
      const listed = AcpRegistrySupport.acpRegistryManagedBinaryDirectories({
        fileSystem,
        path,
        cacheDir,
        toolsDir,
        platform: "win32",
        architecture: "x64",
      });

      yield* write(
        "github-copilot-cli-renamed.json",
        receiptFor(
          path.join(cacheDir, "old-base", "m1", "tools", "github-copilot-cli", "1.0.97", "npm"),
        ),
      );
      expect(yield* listed).toEqual([installRoot]);

      yield* fileSystem.remove(path.join(receiptsDirectory, "github-copilot-cli-renamed.json"));
      // Same agent and version, but not the managed tools layout.
      yield* write(
        "github-copilot-cli-elsewhere.json",
        receiptFor(path.join(cacheDir, "elsewhere", "github-copilot-cli", "1.0.97", "npm")),
      );
      // The Linux layout, with a bin folder under the install root.
      const oldRoot = path.join(cacheDir, "old-base", "m1", "tools", "github-copilot-cli");
      yield* write(
        "github-copilot-cli-bin.json",
        receiptFor(path.join(oldRoot, "1.0.97", "npm"), path.join(oldRoot, "1.0.97", "npm", "bin")),
      );
      expect(yield* listed).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect("lists a package prepared under a renamed data folder at its current path", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cacheDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-acp-registry-bins-renamed-",
      });
      const toolsDir = path.join(cacheDir, "m1", "tools");
      const installRoot = path.join(toolsDir, "github-copilot-cli", "1.0.97", "npm");
      const globalBin = path.join(installRoot, "bin");
      yield* fileSystem.makeDirectory(globalBin, { recursive: true });
      yield* fileSystem.writeFileString(path.join(globalBin, "copilot"), "#!/bin/sh\n");
      yield* fileSystem.chmod(path.join(globalBin, "copilot"), 0o755);
      const receiptsDirectory = path.join(cacheDir, "acp-registry", "package-installs");
      yield* fileSystem.makeDirectory(receiptsDirectory, { recursive: true });
      const receiptFor = (oldInstallRoot: string) =>
        encodeUnknownJson({
          agentId: "github-copilot-cli",
          agentVersion: "1.0.97",
          distribution: "npx",
          packageSpec: "@github/copilot@1.0.97",
          managerPath: "/opt/homebrew/bin/npm",
          binDirectory: path.join(oldInstallRoot, "bin"),
          executablePath: path.join(oldInstallRoot, "bin", "copilot"),
          packageRoot: path.join(oldInstallRoot, "lib", "node_modules", "@github", "copilot"),
          packageVersion: "1.0.97",
        });
      yield* fileSystem.writeFileString(
        path.join(receiptsDirectory, "github-copilot-cli-renamed.json"),
        receiptFor(
          path.join(cacheDir, "old-base", "m1", "tools", "github-copilot-cli", "1.0.97", "npm"),
        ),
      );
      // Same agent and version, but not the managed tools layout.
      yield* fileSystem.writeFileString(
        path.join(receiptsDirectory, "github-copilot-cli-elsewhere.json"),
        receiptFor(path.join(cacheDir, "elsewhere", "github-copilot-cli", "1.0.97", "npm")),
      );

      const directories = yield* AcpRegistrySupport.acpRegistryManagedBinaryDirectories({
        fileSystem,
        path,
        cacheDir,
        toolsDir,
        platform: "linux",
        architecture: "x64",
      });
      expect(directories).toEqual([globalBin]);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );
});
