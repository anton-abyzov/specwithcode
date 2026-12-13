import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AcpRegistrySettings,
  ProviderInstanceId,
  ProviderSetupError,
  type ProviderAuthState,
} from "@specweave-studio/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Sink from "effect/Sink";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as AcpSchema from "@specweave-studio/effect-acp/compat";
import { AcpProcessExitedError, AcpRequestError } from "@specweave-studio/effect-acp/errors";

import * as AcpRegistryRuntimeCoordinator from "./AcpRegistryRuntimeCoordinator.ts";
import * as PtyAdapter from "../../terminal/PtyAdapter.ts";
import { parseTeamRulesText, type TeamRulesState } from "@specweave-studio/shared/teamRules";
import { TeamRules, teamRulesOf } from "../../teamRules/TeamRules.ts";
import {
  COPILOT_SIGN_IN_TIMEOUT_MS,
  makeAcpRegistryAuth,
  sanitizeAcpAgentReason,
  acpAgentSignInFailureMessage,
  acpAgentSignInReason,
  type AcpRegistryCredential,
} from "./AcpRegistryAuth.ts";
import * as AcpRegistrySupport from "./AcpRegistrySupport.ts";
import {
  NO_COPILOT_EXISTING_SIGN_INS,
  type CopilotExistingSignIns,
} from "./copilotExistingSignIns.ts";
import type { AcpSessionRuntime } from "./AcpSessionRuntime.ts";
import {
  GEMINI_GATEWAY_FRESH_MESSAGE,
  GEMINI_VERTEX_FRESH_MESSAGE,
  type GeminiAuthScope,
} from "./GeminiCredentialReset.ts";

const decodeSettings = Schema.decodeSync(AcpRegistrySettings);
const instanceId = ProviderInstanceId.make("acp-auth-test");
const browserMethod = { id: "browser", name: "Browser", type: "agent" as const };
const terminalMethod = {
  id: "terminal",
  name: "Terminal",
  type: "terminal" as const,
  args: ["login"],
  env: { LOGIN: "yes", OVERRIDE: "method" },
};
const resolved: AcpRegistrySupport.ResolvedAcpRegistryAgent = {
  agent: {
    id: "test-agent",
    name: "Test",
    version: "1.0.0",
    description: "Test",
    distribution: {},
  },
  distribution: "binary",
  spawn: {
    command: "/managed/agent",
    args: ["--acp"],
    env: { OVERRIDE: "spawn", AGENT_HOME: "/custom/home" },
  },
};
const catalog: AcpRegistrySupport.AcpRegistryCatalog["Service"] = {
  inspect: () =>
    Effect.succeed({
      status: "ready",
      agentId: "test-agent",
      version: "1.0.0",
      distribution: "binary",
    }),
  resolve: () => Effect.succeed(resolved),
  search: () => Effect.die("unused"),
  prepare: () => Effect.die("unused"),
  uninstallManagedBinary: () => Effect.die("unused"),
};

const makeHarness = (
  method: AcpSchema.AuthMethod,
  failVerification = false,
  settings = decodeSettings({ agentId: "test-agent" }),
  providerInstanceId = instanceId,
  preflight: {
    help?: string;
    version?: string;
    hang?: boolean;
    noopExit?: number;
    spawnError?: "PermissionDenied" | "NotFound" | "MissingCwd";
  } = {},
  credentials = false,
  extra: {
    environment?: NodeJS.ProcessEnv;
    canSave?: Effect.Effect<boolean>;
    existing?: CopilotExistingSignIns;
    /** The agent's own `authenticate` fails with this. */
    authenticateError?: AcpRequestError | AcpProcessExitedError;
    /** Gemini CLI's login cache and instance disconnect. */
    gemini?: GeminiAuthScope;
    /** The agent advertises no ACP logout. */
    noLogout?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const verify = yield* Deferred.make<void>();
    const changed: boolean[] = [];
    const closed: number[] = [];
    const authenticated: string[] = [];
    const authenticatedMeta: unknown[] = [];
    const saved: AcpRegistryCredential[] = [];
    const started: number[] = [];
    let runtimes = 0;
    let version = "1.0.0";
    let terminalSpawn: PtyAdapter.PtySpawnInput | undefined;
    let data: ((data: string) => void) | undefined;
    let exit: ((event: PtyAdapter.PtyExitEvent) => void) | undefined;
    let killed = false;
    let closedBeforeTerminal = false;
    const written: string[] = [];
    const sizes: number[][] = [];
    const preflightStarted = yield* Deferred.make<void>();
    const preflightCommands: ReadonlyArray<string>[] = [];
    let preflightCleanups = 0;
    const copilot = settings.source !== "local" && settings.agentId === "github-copilot-cli";
    const preflightSpawner = ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        assert.isTrue(ChildProcess.isStandardCommand(command));
        if (!ChildProcess.isStandardCommand(command))
          return yield* Effect.die("invalid fixture command");
        assert.strictEqual(command.options.forceKillAfter, "1 second");
        if (preflight.spawnError)
          return yield* PlatformError.systemError({
            _tag: preflight.spawnError === "MissingCwd" ? "NotFound" : preflight.spawnError,
            module: preflight.spawnError === "MissingCwd" ? "FileSystem" : "ChildProcess",
            method: preflight.spawnError === "MissingCwd" ? "access" : "spawn",
          });
        preflightCommands.push(command.args);
        yield* Deferred.succeed(preflightStarted, undefined);
        const help = command.args.includes("--help");
        const version = command.args.includes("--version");
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(999_001),
          exitCode: preflight.hang
            ? Effect.never
            : Effect.succeed(
                ChildProcessSpawner.ExitCode(help || version ? 0 : (preflight.noopExit ?? 0)),
              ),
          isRunning: Effect.succeed(preflight.hang === true),
          kill: (options) =>
            Effect.sync(() => {
              assert.strictEqual(options?.forceKillAfter, "1 second");
              preflightCleanups++;
            }),
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.make(
            new TextEncoder().encode(
              help
                ? (preflight.help ?? "  --device-code  Use device authorization\n")
                : version
                  ? (preflight.version ?? "1.0.95")
                  : "",
            ),
          ),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const controller = yield* makeAcpRegistryAuth({
      instanceId: providerInstanceId,
      settings,
      cwd: "/workspace",
      // A home with no `.gemini`, so no test reads this machine's Gemini CLI settings.
      environment: {
        PATH: "/tools",
        OVERRIDE: "base",
        ...(extra.gemini ? { HOME: "/nonexistent-test-home" } : {}),
        ...extra.environment,
      },
      ...(extra.canSave === undefined ? {} : { canSaveCredential: extra.canSave }),
      ...(extra.gemini === undefined ? {} : { gemini: extra.gemini }),
      findCopilotExistingSignIns: Effect.succeed(extra.existing ?? NO_COPILOT_EXISTING_SIGN_INS),
      onChanged: (value) =>
        Effect.sync(() => {
          changed.push(value);
        }),
      ...(credentials
        ? {
            saveCredential: (credential: AcpRegistryCredential) =>
              Effect.sync(() => {
                saved.push(credential);
              }),
          }
        : {}),
      makeRuntime: () =>
        Effect.gen(function* () {
          const id = ++runtimes;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              closed.push(id);
            }),
          );
          const initialized: AcpSchema.InitializeResponse = {
            protocolVersion: 2,
            agentCapabilities: {},
            authMethods: [{ ...method, name: `${method.name} ${version}` }],
          };
          let elicitation:
            | Parameters<AcpSessionRuntime["Service"]["handleElicitation"]>[0]
            | undefined;
          return {
            initialize: () => Effect.succeed(initialized),
            handleElicitation: (handler) =>
              Effect.sync(() => {
                elicitation = handler;
              }),
            authenticate: (methodId, meta) =>
              Effect.gen(function* () {
                authenticated.push(methodId);
                authenticatedMeta.push(meta);
                if (extra.authenticateError) return yield* extra.authenticateError;
                // An API-key method reads its key from the environment, not a browser.
                if (elicitation && !meta && methodId !== "gemini-api-key")
                  yield* elicitation(
                    {
                      mode: "url",
                      url: "https://example.com/login",
                      elicitationId: "consent",
                      requestId: "login",
                      message: "Sign in",
                    },
                    { requestId: "login", method: "elicitation/create" },
                  );
              }),
            start: () =>
              Effect.gen(function* () {
                started.push(id);
                yield* Deferred.await(verify);
                if (failVerification)
                  return yield* new AcpRequestError({
                    method: "session/new",
                    code: -32000,
                    errorMessage: "Authentication required",
                  });
                return {
                  sessionId: "verified",
                  initializeResult: initialized,
                  sessionSetupResult: { sessionId: "verified" },
                  modelConfigId: undefined,
                };
              }),
            logout: extra.noLogout
              ? Effect.fail(
                  new AcpRequestError({
                    method: "logout",
                    code: -32601,
                    errorMessage: "Method not found",
                  }),
                )
              : Effect.succeed({}),
          };
        }),
    }).pipe(
      Effect.provideService(AcpRegistrySupport.AcpRegistryCatalog, {
        ...catalog,
        resolve: () =>
          Effect.succeed(
            copilot
              ? {
                  ...resolved,
                  agent: {
                    id: "github-copilot-cli",
                    name: "GitHub Copilot",
                    description: "Fixture",
                    distribution: {},
                    version: "1.0.95",
                  },
                  spawn: { ...resolved.spawn, args: ["--no-auto-update", "--acp"] },
                }
              : resolved,
          ),
        inspect: () =>
          Effect.sync(() => ({
            status: "ready" as const,
            agentId: "test-agent",
            version,
            distribution: "binary" as const,
          })),
      }),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, preflightSpawner),
      Effect.provideService(PtyAdapter.PtyAdapter, {
        spawn: (input) =>
          Effect.sync(() => {
            terminalSpawn = input;
            closedBeforeTerminal = closed.includes(runtimes);
            return {
              pid: 123,
              write: (input) => {
                written.push(input);
              },
              resize: (cols, rows) => {
                sizes.push([cols, rows]);
              },
              kill: () => {
                killed = true;
              },
              onData: (callback) => {
                data = callback;
                return () => {
                  data = undefined;
                };
              },
              onExit: (callback) => {
                exit = callback;
                return () => {
                  exit = undefined;
                };
              },
            };
          }),
      }),
    );
    const state = (predicate: (state: ProviderAuthState) => boolean) =>
      controller
        .subscribe("owner")
        .pipe(Stream.filter(predicate), Stream.runHead, Effect.map(Option.getOrThrow));
    const phase = (phase: ProviderAuthState["phase"]) => state((value) => value.phase === phase);
    yield* state((value) => (value.methods?.length ?? 0) > 0);
    return {
      controller,
      verify,
      changed,
      closed,
      authenticated,
      authenticatedMeta,
      saved,
      started,
      phase,
      state,
      terminalSpawn: () => terminalSpawn,
      closedBeforeTerminal: () => closedBeforeTerminal,
      data: (value: string) => data?.(value),
      exit: (exitCode: number) => exit?.({ exitCode, signal: null }),
      killed: () => killed,
      written,
      sizes,
      preflightCommands,
      preflightStarted,
      preflightCleanups: () => preflightCleanups,
      runtimes: () => runtimes,
      setVersion: (value: string) => {
        version = value;
      },
    };
  }).pipe(Effect.provideService(AcpRegistrySupport.AcpRegistryCatalog, catalog));

it.effect(
  "runs Copilot legacy login only after explicit start and verifies the fresh session",
  () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        id: "copilot-login",
        name: "Log in with Copilot CLI",
        _meta: { "terminal-auth": { command: "/managed/copilot-native", args: ["login"] } },
      });
      assert.isUndefined(h.terminalSpawn());
      assert.deepEqual(h.authenticated, []);
      yield* h.controller.start("owner", Effect.void, "copilot-login");
      yield* h.phase("waiting");
      assert.isTrue(h.closedBeforeTerminal());
      assert.deepEqual(h.terminalSpawn()?.args, ["login"]);
      assert.strictEqual(h.terminalSpawn()?.shell, "/managed/copilot-native");
      assert.deepEqual(h.terminalSpawn()?.env, {
        PATH: "/tools",
        OVERRIDE: "spawn",
        AGENT_HOME: "/custom/home",
      });
      h.exit(0);
      yield* h.phase("verifying");
      assert.deepEqual(h.changed, []);
      yield* Deferred.succeed(h.verify, undefined);
      yield* h.phase("succeeded");
      assert.deepEqual(h.authenticated, []);
      assert.deepEqual(h.started, [3]);
      assert.deepEqual(h.changed, [true]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps local credentials separate from a matching registry agent ID", () =>
  Effect.gen(function* () {
    const registry = yield* makeHarness(browserMethod);
    const local = yield* makeHarness(
      browserMethod,
      false,
      decodeSettings({ source: "local", commandPath: "/different/agent" }),
      ProviderInstanceId.make("test-agent"),
    );
    assert.deepEqual(registry.controller.credentialBinding, {
      owner: "provider",
      key: "acp:test-agent",
    });
    assert.deepEqual(local.controller.credentialBinding, {
      owner: "provider",
      key: "acp:local:test-agent",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("gives each Copilot COPILOT_HOME its own credential binding", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const copilot = decodeSettings({ agentId: "github-copilot-cli" });
    const binding = (environment: NodeJS.ProcessEnv) =>
      makeHarness(browserMethod, false, copilot, instanceId, {}, false, { environment }).pipe(
        Effect.map((h) => h.controller.credentialBinding),
      );
    const defaultStore = yield* binding({ HOME: "/home/dev" });
    const explicitDefault = yield* binding({
      HOME: "/home/dev",
      COPILOT_HOME: "/home/dev/.copilot/",
    });
    const work = yield* binding({ HOME: "/home/dev", COPILOT_HOME: "/home/dev/.copilot-work" });
    const tilde = yield* binding({ HOME: "/home/dev", COPILOT_HOME: "~/.copilot-work" });
    assert.deepEqual(defaultStore, { owner: "provider", key: "acp:github-copilot-cli" });
    assert.deepEqual(explicitDefault, defaultStore);
    assert.deepEqual(work, {
      owner: "provider",
      key: `acp:github-copilot-cli:${path.resolve("/home/dev/.copilot-work")}`,
    });
    assert.deepEqual(tilde, work);
    // Other agents keep one shared store whatever COPILOT_HOME says.
    const other = yield* makeHarness(
      browserMethod,
      false,
      decodeSettings({ agentId: "test-agent" }),
      instanceId,
      {},
      false,
      {
        environment: { HOME: "/home/dev", COPILOT_HOME: "/home/dev/.copilot-work" },
      },
    );
    assert.deepEqual(other.controller.credentialBinding, {
      owner: "provider",
      key: "acp:test-agent",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "discovers methods without signing in, then waits for browser consent and session verification",
  () =>
    Effect.gen(function* () {
      const h = yield* makeHarness(browserMethod);
      assert.deepEqual(h.authenticated, []);
      assert.deepEqual(h.started, []);
      assert.deepEqual(h.closed, [1]);
      const flow = yield* h.controller.start("owner", Effect.void, "browser");
      const waiting = yield* h.phase("waiting");
      assert.deepEqual(waiting.interaction, {
        type: "browser",
        id: "consent",
        url: "https://example.com/login",
        requiresConsent: true,
      });
      yield* h.controller.respond!("owner", {
        instanceId,
        flowId: flow.flowId!,
        interactionId: "consent",
        response: { type: "browser", action: "accept" },
      });
      yield* h.phase("verifying");
      assert.deepEqual(h.changed, []);
      yield* Deferred.succeed(h.verify, undefined);
      yield* h.phase("succeeded");
      assert.deepEqual(h.authenticated, ["browser"]);
      assert.deepEqual(h.changed, [true]);
      assert.deepEqual(h.closed, [1, 2]);
      yield* h.controller.logout(Effect.void);
      assert.deepEqual(h.changed, [true, false]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "runs terminal auth directly with the resolved environment and reconnects to verify",
  () =>
    Effect.gen(function* () {
      const h = yield* makeHarness(terminalMethod);
      const flow = yield* h.controller.start("owner", Effect.void, "terminal");
      yield* h.phase("waiting");
      assert.isTrue(h.closedBeforeTerminal());
      assert.deepEqual(h.terminalSpawn(), {
        shell: "/managed/agent",
        args: ["--acp", "login"],
        cwd: "/workspace",
        cols: 80,
        rows: 24,
        env: { PATH: "/tools", OVERRIDE: "method", AGENT_HOME: "/custom/home", LOGIN: "yes" },
      });
      h.data("Enter code: ");
      const output = yield* h.state(
        (value) =>
          value.interaction?.type === "terminal" && value.interaction.output === "Enter code: ",
      );
      assert.strictEqual(
        output.interaction?.type === "terminal" && output.interaction.outputOffset,
        12,
      );
      yield* h.controller.respond!("owner", {
        instanceId,
        flowId: flow.flowId!,
        interactionId: "terminal",
        response: { type: "terminal", data: "123\r", size: { cols: 100, rows: 30 } },
      });
      assert.deepEqual(h.written, ["123\r"]);
      assert.deepEqual(h.sizes, [[100, 30]]);
      h.exit(0);
      yield* h.phase("verifying");
      assert.isTrue(h.killed());
      assert.deepEqual(h.authenticated, []);
      yield* Deferred.succeed(h.verify, undefined);
      yield* h.phase("succeeded");
      assert.deepEqual(h.started, [3]);
      assert.deepEqual(h.changed, [true]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("cancels the login PTY and rejects further terminal input", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(terminalMethod);
    const flow = yield* h.controller.start("owner");
    yield* h.phase("waiting");
    yield* h.controller.cancel("owner", flow.flowId!);
    assert.isTrue(h.killed());
    assert.deepEqual(h.started, []);
    assert.deepEqual(h.changed, []);
    assert.strictEqual(
      (yield* h.controller.respond!("owner", {
        instanceId,
        flowId: flow.flowId!,
        interactionId: "terminal",
        response: { type: "terminal", data: "late\r" },
      }).pipe(Effect.result))._tag,
      "Failure",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("does not report authentication when post-login verification fails", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(terminalMethod, true);
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    h.exit(0);
    yield* h.phase("verifying");
    yield* Deferred.succeed(h.verify, undefined);
    yield* h.phase("failed");
    assert.deepEqual(h.changed, []);
    assert.isTrue(h.killed());
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("refreshes advertised methods after a registry version change without logging in", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(browserMethod);
    const count = h.runtimes();
    yield* h.controller.refreshMethods!;
    assert.strictEqual(h.runtimes(), count);
    h.setVersion("2.0.0");
    yield* h.controller.refreshMethods!;
    const state = yield* h.state((value) => value.methods?.[0]?.name === "Browser 2.0.0");
    assert.strictEqual(state.phase, "idle");
    assert.strictEqual(h.runtimes(), count + 1);
    assert.deepEqual(h.authenticated, []);
    assert.deepEqual(h.started, []);
    assert.deepEqual(h.closed, [1, 2]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("starts no ACP agent during a hold or when the list omits it", () =>
  Effect.gen(function* () {
    const offList = parseTeamRulesText(
      JSON.stringify({ version: 1, owner: "Acme", ai: { providers: ["codex"] } }),
    );
    if (!offList.ok) throw new Error(offList.issues.join());
    const states: ReadonlyArray<TeamRulesState> = [
      { status: "hold", issues: ["version: expected 1"] },
      { status: "active", rules: offList.rules, fingerprint: "3a9f", warnings: [] },
    ];
    for (const state of states) {
      const h = yield* makeHarness(browserMethod);
      const count = h.runtimes();
      h.setVersion(`refused-${state.status}`);
      const refused = yield* Effect.gen(function* () {
        yield* h.controller.refreshMethods!;
        return yield* Effect.exit(h.controller.logout(Effect.void));
      }).pipe(Effect.provideService(TeamRules, teamRulesOf(state)));
      assert.isTrue(Exit.isFailure(refused));
      assert.strictEqual(h.runtimes(), count);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const copilotMethod: AcpSchema.AuthMethod = {
  id: "copilot-login",
  name: "Log in with Copilot CLI",
  _meta: { "terminal-auth": { command: "/managed/copilot-native", args: ["login"] } },
};
const copilotSettings = decodeSettings({ agentId: "github-copilot-cli" });
const devicePrompt = (code: string) =>
  `To authenticate, visit https://github.com/login/device and enter code ${code}\nWaiting for authorization...\n`;

it.effect(
  "runs remote Copilot device login with a scoped browser override and keeps native consent prompts",
  () =>
    Effect.gen(function* () {
      const h = yield* makeHarness(copilotMethod, false, copilotSettings);
      assert.deepEqual(h.preflightCommands, []);
      const start = yield* h.controller.start("owner");
      yield* h.phase("waiting");
      assert.deepEqual(h.preflightCommands[0], ["--no-auto-update", "login", "--help"]);
      assert.deepEqual(h.terminalSpawn()?.args, ["--no-auto-update", "login", "--device-code"]);
      assert.strictEqual(h.terminalSpawn()?.env?.AGENT_HOME, "/custom/home");
      const override = JSON.parse(h.terminalSpawn()?.env?.COPILOT_DEBUG_BROWSER ?? "null");
      assert.deepEqual(override.slice(1), ["--eval", "process.exit(0)", "--"]);
      assert.strictEqual(h.terminalSpawn()?.env?.ELECTRON_RUN_AS_NODE, "1");
      h.data(devicePrompt("AAAA-1111").slice(0, 31));
      h.data(devicePrompt("AAAA-1111").slice(31));
      const codeState = yield* h.state(
        (s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode,
      );
      assert.strictEqual(codeState.authorizationUrl, null);
      assert.strictEqual(codeState.interaction?.type, "terminal");
      if (codeState.interaction?.type !== "terminal") return;
      assert.deepEqual(codeState.interaction.deviceCode, {
        url: "https://github.com/login/device",
        userCode: "AAAA-1111",
      });
      h.data("System keychain unavailable. Store token in plaintext config file? (y/N) ");
      yield* h.state(
        (s) =>
          s.interaction?.type === "terminal" &&
          s.interaction.output.includes("keychain unavailable"),
      );
      assert.deepEqual(h.written, []); // Never consent to storing credentials automatically.
      yield* h.controller.respond!("owner", {
        instanceId,
        flowId: start.flowId!,
        interactionId: "terminal",
        response: { type: "terminal", data: "n\r" },
      });
      assert.deepEqual(h.written, ["n\r"]);
      h.exit(0);
      yield* h.phase("verifying");
      assert.deepEqual(h.changed, []);
      yield* Deferred.succeed(h.verify, undefined);
      yield* h.phase("succeeded");
      assert.deepEqual(h.changed, [true]);
      assert.isTrue(h.killed());
      assert.strictEqual(h.preflightCleanups(), 3);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "keeps concurrent environment codes private and resumes the owning flow after resubscription",
  () =>
    Effect.gen(function* () {
      const m1 = yield* makeHarness(
        copilotMethod,
        false,
        copilotSettings,
        ProviderInstanceId.make("m1-copilot"),
      );
      const m3 = yield* makeHarness(
        copilotMethod,
        false,
        copilotSettings,
        ProviderInstanceId.make("m3-copilot"),
      );
      const a = yield* m1.controller.start("owner");
      const b = yield* m3.controller.start("owner");
      yield* m1.phase("waiting");
      yield* m3.phase("waiting");
      m1.data(devicePrompt("AAAA-1111"));
      m3.data(devicePrompt("BBBB-2222"));
      yield* m1.state((s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode);
      yield* m3.state((s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode);
      const resumed = yield* m1.controller.start("owner");
      assert.strictEqual(resumed.flowId, a.flowId);
      assert.strictEqual(
        resumed.interaction?.type === "terminal" ? resumed.interaction.deviceCode?.userCode : null,
        "AAAA-1111",
      );
      const replay = yield* m3.controller
        .subscribe("owner")
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.strictEqual(
        replay.interaction?.type === "terminal" ? replay.interaction.deviceCode?.userCode : null,
        "BBBB-2222",
      );
      const other = yield* m1.controller
        .subscribe("different-client")
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.isNull(other.flowId);
      assert.isNull(other.interaction);
      assert.strictEqual(
        (yield* m1.controller.start("different-client").pipe(Effect.result))._tag,
        "Failure",
      );
      yield* m1.controller.cancel("owner", a.flowId!);
      assert.isTrue(m1.killed());
      assert.isFalse(m3.killed());
      assert.strictEqual((yield* m3.controller.start("owner")).flowId, b.flowId);
      const retry = yield* m1.controller.start("owner");
      yield* m1.phase("waiting");
      assert.notStrictEqual(retry.flowId, a.flowId);
      const retried = yield* m1.phase("waiting");
      assert.isUndefined(
        retried.interaction?.type === "terminal" ? retried.interaction.deviceCode : undefined,
      );
      assert.deepEqual(m1.changed, []);
      assert.deepEqual(m3.changed, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("lets a status check run while Copilot waits for the person to approve", () =>
  Effect.gen(function* () {
    const coordinator = yield* AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator;
    const h = yield* makeHarness(copilotMethod, false, copilotSettings);
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    h.data(devicePrompt("AAAA-1111"));
    yield* h.state((s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode);
    const probe = yield* coordinator.runBackgroundProbe(
      copilotSettings.agentId,
      Effect.succeed("checked"),
    );
    assert.deepEqual(probe, Option.some("checked"));
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator.layer,
      ),
    ),
  ),
);

it.effect("expires the owned Copilot PTY and clears the code without authenticating", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(copilotMethod, false, copilotSettings);
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    h.data(devicePrompt("AAAA-1111"));
    yield* h.state((s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode);
    yield* TestClock.adjust(COPILOT_SIGN_IN_TIMEOUT_MS);
    const expired = yield* h.phase("failed");
    assert.include(expired.message ?? "", "expired");
    assert.isNull(expired.interaction);
    assert.isTrue(h.killed());
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.each([
  { unsupported: { version: "1.0.94" }, expected: "Copilot CLI 1.0.94 is too old" },
  {
    unsupported: { version: "2.0.0" },
    expected: "Copilot CLI 2.0.0 is newer than this Persi supports",
  },
  {
    unsupported: { help: " --web-flow  Web login" },
    expected: "does not offer device-code sign-in",
  },
  { unsupported: { noopExit: 1 }, expected: "Node.js exited with code 1" },
])(
  "fails closed before login when device authorization cannot be safely prepared $unsupported",
  ({ unsupported, expected }) =>
    Effect.gen(function* () {
      const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, unsupported);
      yield* h.controller.start("owner");
      const failed = yield* h.phase("failed");
      assert.include(failed.message ?? "", expected);
      assert.notInclude(failed.message ?? "", "compatible Copilot CLI 1.x");
      assert.isUndefined(h.terminalSpawn());
      assert.deepEqual(h.changed, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("times out and cleans up a stuck capability check without starting login", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, { hang: true });
    yield* h.controller.start("owner");
    yield* Deferred.await(h.preflightStarted);
    yield* TestClock.adjust("10 seconds");
    const failed = yield* h.phase("failed");
    assert.include(failed.message ?? "", "did not answer within 10 seconds");
    assert.strictEqual(h.preflightCleanups(), 1);
    assert.isUndefined(h.terminalSpawn());
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps unrecognized device output in the terminal and never infers authentication", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(copilotMethod, false, copilotSettings);
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    h.data("Device login changed. Follow the native CLI instructions.\r\n");
    const state = yield* h.state(
      (s) => s.interaction?.type === "terminal" && s.interaction.output.includes("login changed"),
    );
    assert.isUndefined(
      state.interaction?.type === "terminal" ? state.interaction.deviceCode : undefined,
    );
    assert.strictEqual(state.phase, "waiting");
    assert.deepEqual(h.changed, []);
    h.exit(1);
    const failed = yield* h.phase("failed");
    assert.isNull(failed.interaction);
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("disposes only the owned Copilot PTY on service restart and starts a fresh flow", () =>
  Effect.gen(function* () {
    const serviceScope = yield* Scope.make();
    const before = yield* makeHarness(copilotMethod, false, copilotSettings).pipe(
      Effect.provideService(Scope.Scope, serviceScope),
    );
    const old = yield* before.controller.start("owner");
    yield* before.phase("waiting");
    before.data(devicePrompt("AAAA-1111"));
    yield* before.state((s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode);
    yield* Scope.close(serviceScope, Exit.void);
    assert.isTrue(before.killed());
    assert.deepEqual(before.changed, []);
    const after = yield* makeHarness(copilotMethod, false, copilotSettings);
    const fresh = yield* after.controller.start("owner");
    const waiting = yield* after.phase("waiting");
    assert.notStrictEqual(fresh.flowId, old.flowId);
    assert.isUndefined(
      waiting.interaction?.type === "terminal" ? waiting.interaction.deviceCode : undefined,
    );
    assert.deepEqual(after.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("shows existing sign-ins and signs in against the one enterprise gh host", () =>
  Effect.gen(function* () {
    const existing = {
      vscodeCopilot: true,
      ghAccounts: [{ host: "aaby.ghe.com", account: "anton_aaby" }],
    };
    const h = yield* makeHarness(
      copilotMethod,
      false,
      copilotSettings,
      instanceId,
      {
        help: "  --host <host>  GitHub host\n  --device-code  Use device authorization\n",
      },
      false,
      { existing },
    );
    const found = yield* h.state((s) => s.copilotExistingSignIns !== undefined);
    assert.deepEqual(found.copilotExistingSignIns, existing);
    yield* h.controller.start("owner");
    const waiting = yield* h.phase("waiting");
    assert.deepEqual(waiting.copilotExistingSignIns, existing);
    assert.deepEqual(h.terminalSpawn()?.args, [
      "--no-auto-update",
      "login",
      "--host",
      "aaby.ghe.com",
      "--device-code",
    ]);
    h.data(devicePrompt("AAAA-1111").replace("github.com", "aaby.ghe.com"));
    const code = yield* h.state(
      (s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode,
    );
    assert.strictEqual(
      code.interaction?.type === "terminal" ? code.interaction.deviceCode?.url : null,
      "https://aaby.ghe.com/login/device",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const hostHelp = "  --host <host>  GitHub host\n  --device-code  Use device authorization\n";
// Exact `copilot --version` output of @github/copilot 1.0.104 (November 18, 2026).
const copilot104 = "GitHub Copilot CLI 1.0.104.\nRun 'copilot update' to check for updates.\n";

it.effect("signs in with Copilot CLI 1.0.104, whose version line ends with a period", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, {
      version: copilot104,
    });
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    assert.deepEqual(h.terminalSpawn()?.args, ["--no-auto-update", "login", "--device-code"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("signs in to the host picked in the sign-in step over gh's hosts", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      copilotMethod,
      false,
      copilotSettings,
      instanceId,
      { help: hostHelp, version: copilot104 },
      false,
      {
        existing: {
          vscodeCopilot: false,
          ghAccounts: [
            { host: "github.com", account: "anton-abyzov" },
            { host: "aaby.ghe.com", account: "anton_aaby" },
          ],
        },
      },
    );
    yield* h.controller.start(
      "owner",
      Effect.void,
      undefined,
      undefined,
      undefined,
      "acme.ghe.com",
    );
    yield* h.phase("waiting");
    assert.deepEqual(h.terminalSpawn()?.args, [
      "--no-auto-update",
      "login",
      "--host",
      "acme.ghe.com",
      "--device-code",
    ]);
    h.data(devicePrompt("BBBB-2222").replace("github.com", "acme.ghe.com"));
    const code = yield* h.state(
      (s) => s.interaction?.type === "terminal" && !!s.interaction.deviceCode,
    );
    assert.strictEqual(
      code.interaction?.type === "terminal" ? code.interaction.deviceCode?.url : null,
      "https://acme.ghe.com/login/device",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps github.com on the CLI default when picked, even with one gh enterprise host", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      copilotMethod,
      false,
      copilotSettings,
      instanceId,
      { help: hostHelp },
      false,
      { existing: { vscodeCopilot: false, ghAccounts: [{ host: "aaby.ghe.com", account: "a" }] } },
    );
    yield* h.controller.start("owner", Effect.void, undefined, undefined, undefined, "github.com");
    yield* h.phase("waiting");
    assert.deepEqual(h.terminalSpawn()?.args, ["--no-auto-update", "login", "--device-code"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("uses COPILOT_GH_HOST from the instance before gh's one enterprise host", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      copilotMethod,
      false,
      copilotSettings,
      instanceId,
      { help: hostHelp },
      false,
      {
        environment: { COPILOT_GH_HOST: "https://env.ghe.com" },
        existing: { vscodeCopilot: false, ghAccounts: [{ host: "aaby.ghe.com", account: "a" }] },
      },
    );
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    assert.deepEqual(h.terminalSpawn()?.args, [
      "--no-auto-update",
      "login",
      "--host",
      "env.ghe.com",
      "--device-code",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("refuses an invalid picked host before opening a terminal", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, {
      help: hostHelp,
    });
    yield* h.controller.start("owner", Effect.void, undefined, undefined, undefined, "bad host");
    const failed = yield* h.phase("failed");
    assert.include(failed.message ?? "", "That GitHub host is not valid");
    assert.isUndefined(h.terminalSpawn());
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps login args when Copilot's help has no --host option", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, {}, false, {
      existing: { vscodeCopilot: false, ghAccounts: [{ host: "aaby.ghe.com", account: "a" }] },
    });
    yield* h.controller.start("owner");
    yield* h.phase("waiting");
    assert.deepEqual(h.terminalSpawn()?.args, ["--no-auto-update", "login", "--device-code"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("rechecks changed CLI capabilities after cancellation and allows a supported retry", () =>
  Effect.gen(function* () {
    const capabilities = { version: "1.0.97", help: " --device-code Device authorization" };
    const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, capabilities);
    const original = yield* h.controller.start("owner");
    yield* h.phase("waiting");
    yield* h.controller.cancel("owner", original.flowId!);
    capabilities.help = " --web-flow Web authorization";
    yield* h.controller.start("owner");
    const unsupported = yield* h.phase("failed");
    assert.include(unsupported.message ?? "", "does not offer device-code sign-in");
    assert.isNull(unsupported.interaction);
    capabilities.help = " --device-code Device authorization";
    capabilities.version = "1.0.98";
    const retry = yield* h.controller.start("owner");
    yield* h.phase("waiting");
    assert.notStrictEqual(retry.flowId, original.flowId);
    assert.strictEqual(h.preflightCommands.filter((args) => args.includes("--help")).length, 3);
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const geminiApiKeyMethod = {
  id: "gemini-api-key",
  name: "Gemini API key",
  _meta: { "api-key": { provider: "google" } },
};

it.effect(
  "asks for a Gemini API key, verifies it with the agent and saves it on this machine",
  () =>
    Effect.gen(function* () {
      const key = "AIza-test-not-a-real-key";
      const h = yield* makeHarness(
        geminiApiKeyMethod,
        false,
        decodeSettings({ agentId: "gemini" }),
        instanceId,
        {},
        true,
      );
      const methods = yield* h.state((value) => (value.methods?.length ?? 0) > 0);
      assert.strictEqual(methods.methods?.[0]?.type, "credentials");
      const flow = yield* h.controller.start("owner", Effect.void, "gemini-api-key");
      const waiting = yield* h.phase("waiting");
      assert.deepEqual(waiting.interaction, {
        type: "credentials",
        id: "api-key",
        fields: [{ name: "api_key", label: "Gemini API key", secret: true }],
      });
      yield* h.controller.respond!("owner", {
        instanceId,
        flowId: flow.flowId!,
        interactionId: "api-key",
        response: { type: "credentials", values: { api_key: `  ${key}  ` } },
      });
      const verifying = yield* h.phase("verifying");
      assert.notInclude(JSON.stringify(verifying), key);
      assert.deepEqual(h.saved, []);
      yield* Deferred.succeed(h.verify, undefined);
      const succeeded = yield* h.phase("succeeded");
      assert.notInclude(JSON.stringify(succeeded), key);
      assert.deepEqual(h.authenticated, ["gemini-api-key"]);
      assert.deepEqual(h.authenticatedMeta, [{ "api-key": key }]);
      assert.deepEqual(h.saved, [
        { envName: "GEMINI_API_KEY", value: key, authMethodId: "gemini-api-key" },
      ]);
      // The save rebuilds the instance; the rebuilt one owns the sign-in record.
      assert.deepEqual(h.changed, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("does not save a Gemini API key the agent rejects", () =>
  Effect.gen(function* () {
    const key = "AIza-rejected-test-key";
    const h = yield* makeHarness(
      geminiApiKeyMethod,
      true,
      decodeSettings({ agentId: "gemini" }),
      instanceId,
      {},
      true,
    );
    const flow = yield* h.controller.start("owner", Effect.void, "gemini-api-key");
    yield* h.phase("waiting");
    yield* h.controller.respond!("owner", {
      instanceId,
      flowId: flow.flowId!,
      interactionId: "api-key",
      response: { type: "credentials", values: { api_key: key } },
    });
    yield* Deferred.succeed(h.verify, undefined);
    const failed = yield* h.phase("failed");
    assert.notInclude(JSON.stringify(failed), key);
    assert.deepEqual(h.saved, []);
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps an API-key method on the agent's own sign-in without a credential store", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(geminiApiKeyMethod, false, decodeSettings({ agentId: "gemini" }));
    const methods = yield* h.state((value) => (value.methods?.length ?? 0) > 0);
    assert.strictEqual(methods.methods?.[0]?.type, "agent");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("uses a GEMINI_API_KEY already set on this machine without asking for one", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      geminiApiKeyMethod,
      false,
      decodeSettings({ agentId: "gemini" }),
      instanceId,
      {},
      true,
      { environment: { GEMINI_API_KEY: "AIza-existing-test-key" } },
    );
    yield* h.controller.start("owner", Effect.void, "gemini-api-key");
    yield* h.phase("verifying");
    yield* Deferred.succeed(h.verify, undefined);
    yield* h.phase("succeeded");
    assert.deepEqual(h.authenticated, ["gemini-api-key"]);
    assert.deepEqual(h.authenticatedMeta, [undefined]);
    // Only the method is saved, so later sessions sign in with the key too.
    assert.deepEqual(h.saved, [
      {
        envName: "GEMINI_API_KEY",
        value: "AIza-existing-test-key",
        authMethodId: "gemini-api-key",
        keepEnvironment: true,
      },
    ]);
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("saves nothing when a set key's method is already the saved one", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      geminiApiKeyMethod,
      false,
      decodeSettings({ agentId: "gemini", authMethodId: "gemini-api-key" }),
      instanceId,
      {},
      true,
      { environment: { GEMINI_API_KEY: "AIza-existing-test-key" } },
    );
    yield* h.controller.start("owner", Effect.void, "gemini-api-key");
    yield* h.phase("verifying");
    yield* Deferred.succeed(h.verify, undefined);
    yield* h.phase("succeeded");
    assert.deepEqual(h.saved, []);
    assert.deepEqual(h.changed, [true]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("sends no API key when the instance was removed while the prompt was open", () =>
  Effect.gen(function* () {
    let checks = 0;
    const h = yield* makeHarness(
      geminiApiKeyMethod,
      false,
      decodeSettings({ agentId: "gemini" }),
      instanceId,
      {},
      true,
      { canSave: Effect.sync(() => ++checks === 1) },
    );
    const flow = yield* h.controller.start("owner", Effect.void, "gemini-api-key");
    yield* h.phase("waiting");
    // Failing the flow ends the reply's own fiber, so the reply runs detached.
    yield* Effect.forkChild(
      h.controller.respond!("owner", {
        instanceId,
        flowId: flow.flowId!,
        interactionId: "api-key",
        response: { type: "credentials", values: { api_key: "AIza-late-test-key" } },
      }),
    );
    const failed = yield* h.phase("failed");
    assert.include(failed.message ?? "", "no longer set up");
    assert.notInclude(JSON.stringify(failed), "AIza-late-test-key");
    assert.deepEqual(h.authenticated, []);
    assert.deepEqual(h.saved, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("sends no API key to the agent when it could not be saved afterwards", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      geminiApiKeyMethod,
      false,
      decodeSettings({ agentId: "gemini" }),
      instanceId,
      {},
      true,
      { canSave: Effect.succeed(false) },
    );
    yield* h.controller.start("owner", Effect.void, "gemini-api-key");
    const failed = yield* h.phase("failed");
    assert.include(failed.message ?? "", "no longer set up");
    assert.deepEqual(h.authenticated, []);
    assert.deepEqual(h.saved, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const geminiLogin = { id: "oauth-personal", name: "Log in with Google" };

it.effect("shows and bounds the agent's own reason when it rejects sign-in", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(geminiLogin, false, undefined, undefined, {}, false, {
      authenticateError: new AcpRequestError({
        method: "authenticate",
        code: -32000,
        errorMessage:
          "This account (sam@example.com) requires setting the GOOGLE_CLOUD_PROJECT env var.\r\n" +
          "\u001B[31mSee https://geminicli.com/docs/auth?code=4/0Abc#set-gcp\u001B[0m key " +
          // Built here so no key-shaped literal sits in the repository.
          "k9".repeat(20),
      }),
    });
    yield* h.controller.start("owner", Effect.void, "oauth-personal");
    const failed = yield* h.phase("failed");
    assert.strictEqual(
      failed.message,
      "Test did not accept the sign-in: This account ([email]) requires setting the GOOGLE_CLOUD_PROJECT env var. See https://geminicli.com/docs/auth key [hidden]",
    );
    assert.isUndefined(failed.retryable);
    assert.deepEqual(h.authenticated, ["oauth-personal"]);
    assert.deepEqual(h.authenticatedMeta, [undefined]);
    assert.deepEqual(h.started, []);
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("names Google's refusal of a personal account and offers no retry", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(geminiLogin, false, undefined, undefined, {}, false, {
      authenticateError: new AcpRequestError({
        method: "authenticate",
        code: -32000,
        errorMessage:
          "This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite of products: https://antigravity.google",
      }),
    });
    yield* h.controller.start("owner", Effect.void, "oauth-personal");
    const failed = yield* h.phase("failed");
    assert.strictEqual(
      failed.message,
      "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.",
    );
    assert.strictEqual(failed.retryable, false);
    assert.strictEqual(failed.refusal, "personal_account_unsupported");
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("classifies structured refusals using the configured Gemini agent", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(
      geminiLogin,
      false,
      decodeSettings({ agentId: "gemini" }),
      undefined,
      {},
      false,
      {
        authenticateError: new AcpRequestError({
          method: "authenticate",
          code: -32000,
          errorMessage: "Access refused",
          data: { reason: "UNSUPPORTED_CLIENT" },
        }),
      },
    );
    yield* h.controller.start("owner", Effect.void, "oauth-personal");
    const failed = yield* h.phase("failed");
    assert.strictEqual(failed.refusal, "personal_account_unsupported");
    assert.strictEqual(failed.retryable, false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("never shows process output when the agent stops during sign-in", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(geminiLogin, false, undefined, undefined, {}, false, {
      authenticateError: new AcpProcessExitedError({
        code: 1,
        stderr: "Open https://accounts.google.com/o/oauth2/v2/auth?state=secret-state",
      }),
    });
    yield* h.controller.start("owner", Effect.void, "oauth-personal");
    const failed = yield* h.phase("failed");
    assert.include(failed.message ?? "", "Test stopped before sign-in finished.");
    assert.notInclude(failed.message ?? "", "accounts.google.com");
    assert.deepEqual(h.changed, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("keeps an agent reason to one bounded line", () => {
  assert.isUndefined(sanitizeAcpAgentReason(" \n\u0007 "));
  assert.strictEqual(
    sanitizeAcpAgentReason(
      `Open vscode://auth/callback?code=abc123 with Bearer abc.def-123 or ${["eyJhbGci", "eyJzdWIi", "sig"].join(".")} \u202Enow`,
    ),
    "Open vscode://auth/callback with Bearer [hidden] or [hidden] now",
  );
  assert.strictEqual(
    sanitizeAcpAgentReason("Try 李@例子.测试 or mailto:élève@example.com?subject=private"),
    "Try [email] or mailto:[email]",
  );
  const long = sanitizeAcpAgentReason(`${"word ".repeat(100)}end`)!;
  assert.strictEqual(long.length <= 300, true);
  assert.strictEqual(long.endsWith("…"), true);
  const rejected = { _tag: "AcpRequestError", errorMessage: "word ".repeat(100) };
  const message = acpAgentSignInFailureMessage("Test", rejected);
  assert.isAtMost(message.length, 300);
  assert.isAtMost(acpAgentSignInFailureMessage("", rejected).length, 300);
  assert.strictEqual(
    sanitizeAcpAgentReason('Account "alice smith"@example.com is blocked'),
    "Account [email] is blocked",
  );
  assert.strictEqual(
    message,
    "Test did not accept the sign-in: " + acpAgentSignInReason(rejected, "Test"),
  );
});

it.effect("marks a failure only an update can fix as not worth retrying", () =>
  Effect.gen(function* () {
    for (const spawnError of ["PermissionDenied", "NotFound", "MissingCwd"] as const) {
      const h = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, {
        spawnError,
      });
      yield* h.controller.start("owner");
      const failed = yield* h.phase("failed");
      assert.strictEqual(failed.retryable, spawnError === "NotFound" ? false : undefined);
      if (spawnError === "PermissionDenied")
        assert.include(failed.message ?? "", "Could not start Copilot CLI");
    }
    const old = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, {
      version: "1.0.94",
    });
    yield* old.controller.start("owner");
    assert.strictEqual((yield* old.phase("failed")).retryable, false);
    const flaky = yield* makeHarness(copilotMethod, false, copilotSettings, instanceId, {
      noopExit: 1,
    });
    yield* flaky.controller.start("owner");
    assert.isUndefined((yield* flaky.phase("failed")).retryable);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// ── Gemini CLI: fresh sign-in and sign-out (1717) ──────────────────────────
// Every test uses a new private folder; the real ~/.gemini is never touched.
const geminiSettings = decodeSettings({ agentId: "gemini" });
const googleMethod = { id: "oauth-personal", name: "Log in with Google", type: "agent" as const };

const geminiFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "gemini-reset-" });
  const directory = path.join(root, "home", ".gemini");
  yield* fs.makeDirectory(directory, { recursive: true });
  yield* fs.writeFileString(path.join(directory, "oauth_creds.json"), '{"refresh_token":"old"}');
  yield* fs.writeFileString(path.join(directory, "settings.json"), '{"selectedType":"x"}');
  const disconnected: number[] = [];
  const scope = (shared: boolean): GeminiAuthScope => ({
    directory,
    shared,
    backupRoot: path.join(root, "state", "credential-backups"),
    disconnect: Effect.sync(() => {
      disconnected.push(1);
    }),
  });
  const has = (name: string) => fs.exists(path.join(directory, name));
  return { root, directory, scope, has, disconnected };
});

it.effect("never fakes a fresh Vertex AI or gateway sign-in with the current credential", () =>
  Effect.gen(function* () {
    const folder = yield* geminiFolder;
    for (const [method, message] of [
      [{ id: "vertex-ai", name: "Vertex AI", type: "agent" as const }, GEMINI_VERTEX_FRESH_MESSAGE],
      [
        { id: "gateway", name: "AI API Gateway", type: "agent" as const },
        GEMINI_GATEWAY_FRESH_MESSAGE,
      ],
    ] as const) {
      const h = yield* makeHarness(method, false, geminiSettings, instanceId, {}, false, {
        gemini: folder.scope(true),
      });
      yield* h.controller.start(
        "owner",
        Effect.void,
        method.id,
        undefined,
        undefined,
        undefined,
        true,
      );
      const failed = yield* h.phase("failed");
      assert.strictEqual(failed.message, message);
      assert.deepEqual(h.authenticated, []);
      assert.deepEqual(h.changed, []);
    }
    // Without the fresh intent, Vertex AI signs in as before.
    const plain = yield* makeHarness(
      { id: "vertex-ai", name: "Vertex AI", type: "agent" as const },
      false,
      geminiSettings,
      instanceId,
      {},
      false,
      { gemini: folder.scope(true) },
    );
    yield* plain.controller.start("owner", Effect.void, "vertex-ai");
    yield* plain.phase("waiting");
    assert.deepEqual(plain.authenticated, ["vertex-ai"]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "starts a fresh Google sign-in without the cached login, and puts it back on failure",
  () =>
    Effect.gen(function* () {
      const folder = yield* geminiFolder;
      const h = yield* makeHarness(googleMethod, false, geminiSettings, instanceId, {}, false, {
        gemini: folder.scope(true),
        authenticateError: new AcpRequestError({
          method: "authenticate",
          code: -32000,
          errorMessage: "Browser sign-in was closed",
        }),
      });
      yield* h.controller.start(
        "owner",
        Effect.void,
        "oauth-personal",
        undefined,
        undefined,
        undefined,
        true,
      );
      const failed = yield* h.phase("failed");
      assert.deepEqual(h.authenticated, ["oauth-personal"]);
      assert.include(failed.message ?? "", "The earlier Google sign-in was put back.");
      assert.isTrue(yield* folder.has("oauth_creds.json"));
      assert.isTrue(yield* folder.has("settings.json"));
      assert.deepEqual(h.changed, []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps the new Google sign-in, with the old one backed up owner-only", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* geminiFolder;
    const h = yield* makeHarness(googleMethod, false, geminiSettings, instanceId, {}, false, {
      gemini: folder.scope(true),
    });
    yield* h.controller.start(
      "owner",
      Effect.void,
      "oauth-personal",
      undefined,
      undefined,
      undefined,
      true,
    );
    const waiting = yield* h.phase("waiting");
    // The cached login is gone before the agent asks for a browser sign-in.
    assert.isFalse(yield* folder.has("oauth_creds.json"));
    yield* h.controller.respond!("owner", {
      instanceId,
      flowId: waiting.flowId!,
      interactionId: "consent",
      response: { type: "browser", action: "accept" },
    });
    yield* h.phase("verifying");
    yield* Deferred.succeed(h.verify, undefined);
    yield* h.phase("succeeded");
    assert.deepEqual(h.changed, [true]);
    assert.isFalse(yield* folder.has("oauth_creds.json"));
    const backups = path.join(folder.root, "state", "credential-backups", instanceId);
    const [stamp] = yield* fs.readDirectory(backups);
    const backupFile = path.join(backups, stamp!, "oauth_creds.json");
    assert.strictEqual(yield* fs.readFileString(backupFile), '{"refresh_token":"old"}');
    assert.strictEqual(((yield* fs.stat(backupFile)).mode & 0o777).toString(8), "600");
    assert.strictEqual(
      ((yield* fs.stat(path.join(backups, stamp!))).mode & 0o777).toString(8),
      "700",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("asks for a new API key on Change account instead of reusing the one set", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness(geminiApiKeyMethod, false, geminiSettings, instanceId, {}, true, {
      environment: { GEMINI_API_KEY: "old-key" },
    });
    yield* h.controller.start(
      "owner",
      Effect.void,
      "gemini-api-key",
      undefined,
      undefined,
      undefined,
      true,
    );
    const waiting = yield* h.phase("waiting");
    assert.strictEqual(waiting.interaction?.type, "credentials");
    assert.deepEqual(h.authenticated, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a Gemini sign-out that removes nothing does not leave the instance signed out", () =>
  Effect.gen(function* () {
    const folder = yield* geminiFolder;
    const failed = new ProviderSetupError({
      instanceId,
      operation: "logout",
      detail: "The sign-in saved on this provider could not be backed up, so nothing was removed.",
    });
    const h = yield* makeHarness(googleMethod, false, geminiSettings, instanceId, {}, false, {
      gemini: { ...folder.scope(true), disconnect: Effect.fail(failed) },
      noLogout: true,
    });
    const result = yield* h.controller.logout(Effect.void).pipe(Effect.exit);
    assert.isTrue(Exit.isFailure(result));
    // Recorded as signed out first (the rebuild must see it), then put back.
    assert.deepEqual(h.changed, [false, true]);
    assert.isTrue(yield* folder.has("oauth_creds.json"));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("signs a Gemini instance out without an ACP logout, leaving a shared login alone", () =>
  Effect.gen(function* () {
    const folder = yield* geminiFolder;
    const shared = yield* makeHarness(googleMethod, false, geminiSettings, instanceId, {}, false, {
      gemini: folder.scope(true),
      noLogout: true,
    });
    const kept = yield* shared.controller.logout(Effect.void);
    assert.strictEqual(kept.phase, "idle");
    assert.include(kept.message ?? "", "The shared Google login in .gemini was left in place");
    assert.deepEqual(folder.disconnected, [1]);
    assert.deepEqual(shared.changed, [false]);
    assert.isTrue(yield* folder.has("oauth_creds.json"));
    // With the person's consent the shared login is cleared, after a backup.
    const cleared = yield* shared.controller.logout(Effect.void, { clearShared: true });
    assert.include(cleared.message ?? "", "moved to a backup");
    assert.isFalse(yield* folder.has("oauth_creds.json"));
    assert.isTrue(yield* folder.has("settings.json"));
    // An instance with its own GEMINI_CLI_HOME clears its own login without asking.
    const own = yield* geminiFolder;
    const instance = yield* makeHarness(
      googleMethod,
      false,
      geminiSettings,
      instanceId,
      {},
      false,
      {
        gemini: own.scope(false),
        noLogout: true,
      },
    );
    yield* instance.controller.logout(Effect.void);
    assert.isFalse(yield* own.has("oauth_creds.json"));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
