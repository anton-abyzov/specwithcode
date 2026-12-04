// Calls to the running app answer with foreign data, read as unknown and checked where it is used.
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off - reads the manifest, its secrets and the state file from disk.
/**
 * `specweave-studio plan`, `apply` and `export`: this machine's setup as a
 * checked-in file.
 *
 * `.specwithcode/workspace.yaml` describes projects, model tracks, routines,
 * connections and skills in SpecWithCode's own terms. `plan` shows how the
 * running app differs from it, `apply` makes the app match, and `export`
 * writes the file from a machine set up by hand.
 *
 * The commands talk to the app running from this home and to no other
 * machine: each machine applies its own file, and the file names the machine
 * it is for. They add nothing to the app. Every change goes through a route,
 * tool or call the app already has, so its own checks and refusals apply.
 *
 * @module workspace
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { TEAM_RULES_REPOSITORY_PATH, WS_METHODS, WsRpcGroup } from "@specweave-studio/contracts";
import { HostProcessWorkingDirectory } from "@specweave-studio/shared/hostProcess";
import {
  parseTeamRulesRepositoryText,
  teamRulesConnectionRefusal,
  teamRulesSelectionRefusal,
} from "@specweave-studio/shared/teamRules";
import * as Console from "effect/Console";
import * as Crypto from "effect/Crypto";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { Command, Flag, GlobalFlag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { RpcClient } from "effect/rpc";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

import {
  type CommandEnv,
  type CommandResult,
  runApply,
  runExport,
  runPlan,
  checkManifest,
  type ManifestInput,
} from "../configAsCode/commands.ts";
import {
  type LiveTransports,
  LiveWorkspaceError,
  makeLiveWorkspace,
} from "../configAsCode/live.ts";
import { MANIFEST_PATH } from "../configAsCode/manifest.ts";
import { splitModel } from "../configAsCode/model.ts";
import { machineTeamRulesPath, readTeamRulesFile } from "../teamRules/TeamRules.ts";
import { readTeamRulesFolderState } from "../teamRules/TeamRulesScope.ts";
import { baseDirFlag, resolveCliAuthConfig } from "./config.ts";
import {
  bearerHeaders,
  liveServiceAccess,
  liveServiceClient,
  liveWebSocketTicket,
} from "./liveService.ts";
import { serviceWebSocketUrl } from "./servicePrepareUpdate.ts";
import { withStudioMcp } from "./studioMcpClient.ts";
import { jsonFlag, setExitCode } from "./toolCommand.ts";

const CALL_TIMEOUT = Duration.seconds(120);
const SOCKET_OPEN_TIMEOUT = Duration.seconds(10);
const STATE_FOLDER = "config-as-code";

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (cause: unknown): string => {
  if (isRecord(cause)) {
    if (typeof cause.teamRulesMessage === "string") return cause.teamRulesMessage;
    if (typeof cause.message === "string" && cause.message.trim().length > 0) return cause.message;
    if (typeof cause._tag === "string") return cause._tag;
  }
  return String(cause);
};

const failed = (what: string) => (cause: unknown) =>
  new LiveWorkspaceError({ reason: `The app did not ${what}: ${messageOf(cause)}` });

/** The repository root for a manifest: the folder that holds its `.specwithcode` folder. */
export const rootOfManifest = (file: string): string => {
  const folder = NodePath.dirname(file);
  return NodePath.basename(folder) === ".specwithcode" ? NodePath.dirname(folder) : folder;
};

/**
 * A folder with its symlinks resolved when it exists, as the app stores project
 * folders (`/tmp/shop` is `/private/tmp/shop` on macOS).
 */
const real = (path: string): string => {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return path;
  }
};

/** The nearest folder at or above `from` that holds `marker`, or null. */
const nearest = (from: string, marker: string): string | null => {
  let folder = from;
  for (;;) {
    if (NodeFS.existsSync(NodePath.join(folder, marker))) return folder;
    const parent = NodePath.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
};

/** The manifest a command reads: `--file`, else the one in or above the working directory. */
export const locateManifest = (cwd: string, file: string | undefined) => {
  if (file !== undefined) {
    const resolved = NodePath.resolve(cwd, file);
    return { file: resolved, root: rootOfManifest(resolved) };
  }
  const root = nearest(cwd, MANIFEST_PATH) ?? nearest(cwd, ".git") ?? cwd;
  return { file: NodePath.join(root, MANIFEST_PATH), root };
};

const isInside = (root: string, folder: string) => {
  const relative = NodePath.relative(root, folder);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
};

/** A path as a message shows it: relative to the working directory when inside it. */
const shown = (cwd: string, path: string) =>
  isInside(cwd, path) ? NodePath.relative(cwd, path) || "." : path;

const workspaceFlags = {
  baseDir: baseDirFlag,
  file: Flag.String("file").pipe(
    Flag.withAlias("f"),
    Flag.withDescription(
      `The manifest to read. Default: ${MANIFEST_PATH} in this repository, found from the current directory.`,
    ),
    Flag.optional,
  ),
  state: Flag.String("state").pipe(
    Flag.withDescription(
      "Where the record of earlier applies is kept. Default: a file per machine in this command's own data folder. It holds no secret values.",
    ),
    Flag.optional,
  ),
  json: jsonFlag,
} as const;

interface LocationFlags {
  readonly baseDir: Option.Option<string>;
  readonly state: Option.Option<string>;
}

/**
 * The manifest checked with nothing but this machine's files: its shape, the
 * ban on secret values, and the target against the id this home holds. It runs
 * before any connection to the app is opened, so a refused file leaves the app
 * untouched. Undefined means the file may go on to the app.
 */
const refusedBeforeTheApp = (flags: LocationFlags, input: ManifestInput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* resolveCliAuthConfig(
      { baseDir: flags.baseDir },
      yield* GlobalFlag.LogLevel,
    );
    const environmentId = (yield* fs
      .readFileString(config.environmentIdPath)
      .pipe(Effect.orElseSucceed(() => ""))).trim();
    // A home with no id yet has no app to protect; the running-app check says so next.
    if (environmentId.length === 0) return undefined;
    const checked = yield* checkManifest(
      {
        environmentId,
        readFile: (path) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => undefined)),
        resolve: (root, folder) => real(NodePath.resolve(root, folder)),
      },
      input,
    );
    return "exitCode" in checked ? checked : undefined;
  });

/** Runs `use` against the app running from this home, with every call it needs opened once. */
const withRunningApp = <A>(
  flags: LocationFlags,
  /** What the routine tools are opened for: reading for `plan` and `export`. */
  mcpAccess: "read-only" | "full-access",
  use: (env: CommandEnv) => Effect.Effect<A, LiveWorkspaceError>,
) =>
  Effect.gen(function* () {
    const cwd = yield* HostProcessWorkingDirectory;
    const fs = yield* FileSystem.FileSystem;
    const crypto = yield* Crypto.Crypto;
    const config = yield* resolveCliAuthConfig(
      { baseDir: flags.baseDir },
      yield* GlobalFlag.LogLevel,
    );
    const access = yield* liveServiceAccess(config).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.mapError((cause) => new LiveWorkspaceError({ reason: messageOf(cause) })),
    );
    if (Option.isNone(access)) {
      return yield* new LiveWorkspaceError({
        reason:
          "SpecWithCode is not running on this machine. Open the app or run `specwithcode start`, then try again. A manifest is applied by the machine it names.",
      });
    }
    // `liveServiceAccess` confirmed the service answering is this home's, by this id.
    const environmentId = (yield* fs
      .readFileString(config.environmentIdPath)
      .pipe(Effect.orElseSucceed(() => ""))).trim();
    const { origin } = access.value.state;
    const headers = bearerHeaders(access.value.token);
    const ticket = yield* liveWebSocketTicket(access.value).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.mapError((cause) => new LiveWorkspaceError({ reason: cause.message })),
    );
    const socketLayer = Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({
        retryTransientErrors: false,
        retryPolicy: Schedule.recurs(0),
      }),
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          Socket.layerWebSocket(serviceWebSocketUrl(origin, ticket), {
            openTimeout: SOCKET_OPEN_TIMEOUT,
          }).pipe(Layer.provide(NodeSocket.layerWebSocketConstructor)),
          RpcSerialization.layerJson,
        ),
      ),
    );

    return yield* withStudioMcp(
      {
        baseDir: flags.baseDir,
        url: Option.none(),
        token: Option.none(),
        access: Option.some(mcpAccess),
      },
      (session) =>
        Effect.gen(function* () {
          const client = yield* RpcClient.make(WsRpcGroup);
          const http = yield* liveServiceClient(origin).pipe(Effect.provide(FetchHttpClient.layer));
          // One loosely typed door to the socket: payloads are built from the manifest and
          // checked by the app, and answers are read as unknown.
          const rpc = (method: string, payload: Json, what: string) =>
            (
              client as unknown as Record<
                string,
                (payload: Json) => Effect.Effect<unknown, { readonly message: string }>
              >
            )[method]!(payload).pipe(
              Effect.timeoutOrElse({
                duration: CALL_TIMEOUT,
                orElse: () => Effect.fail({ message: "it did not answer in time" }),
              }),
              Effect.mapError(failed(what)),
            );
          const record = (value: unknown): Json => (isRecord(value) ? value : {});
          const list = (value: unknown): ReadonlyArray<Json> =>
            Array.isArray(value) ? value.filter(isRecord) : [];

          const transports: LiveTransports = {
            tool: (name, args) =>
              session
                .callTool(name, args)
                .pipe(
                  Effect.mapError((cause) => new LiveWorkspaceError({ reason: cause.message })),
                ),
            projects: http.projects.snapshot({ headers }).pipe(
              Effect.map((snapshot) => list(snapshot.projects)),
              Effect.mapError(failed("list its projects")),
            ),
            mutateProject: (command) =>
              crypto.randomUUIDv4.pipe(
                Effect.flatMap((commandId) =>
                  http.projects.mutate({
                    headers,
                    payload: { ...command, commandId },
                  } as unknown as Parameters<typeof http.projects.mutate>[0]),
                ),
                Effect.asVoid,
                Effect.mapError(failed("change the project")),
              ),
            newId: crypto.randomUUIDv4.pipe(Effect.mapError(failed("make an id"))),
            settings: rpc(WS_METHODS.serverGetSettings, {}, "read its settings").pipe(
              Effect.map(record),
            ),
            updateSettings: (patch) =>
              rpc(WS_METHODS.serverUpdateSettings, { patch }, "save the settings").pipe(
                Effect.asVoid,
              ),
            providers: rpc(WS_METHODS.serverGetConfig, {}, "list its providers").pipe(
              Effect.map((config) =>
                list(record(config).providers).flatMap((provider) =>
                  typeof provider.instanceId === "string"
                    ? [
                        {
                          instanceId: provider.instanceId,
                          driver:
                            typeof provider.driver === "string"
                              ? provider.driver
                              : provider.instanceId,
                        },
                      ]
                    : [],
                ),
              ),
            ),
            connections: (projectId) =>
              rpc(WS_METHODS.projectsConnectionsRead, { projectId }, "read the connections").pipe(
                Effect.map((result) => list(record(result).connections)),
              ),
            saveConnection: (input) =>
              rpc(WS_METHODS.projectsConnectionSave, input, "save the connection").pipe(
                Effect.map(record),
              ),
            checkConnection: (input) =>
              rpc(WS_METHODS.projectsConnectionCheck, input, "check the connection").pipe(
                Effect.map(record),
              ),
            revokeConnection: (input) =>
              rpc(WS_METHODS.projectsConnectionRevoke, input, "turn the connection off").pipe(
                Effect.map(record),
              ),
            setConnectionCredential: (input) =>
              rpc(
                WS_METHODS.projectsConnectionCredentialSet,
                input,
                "store the connection's value",
              ).pipe(Effect.map(record)),
            skills: (projectId) =>
              rpc(WS_METHODS.projectsSkillsRead, { projectId }, "read the skills").pipe(
                Effect.map((snapshot) =>
                  list(record(snapshot).rows).flatMap((row) => [
                    ...(typeof row.name === "string" ? [row.name] : []),
                    ...(Array.isArray(row.aliases)
                      ? row.aliases.filter((alias): alias is string => typeof alias === "string")
                      : []),
                  ]),
                ),
              ),
            installSkill: (input) =>
              rpc(
                WS_METHODS.projectsSkillsUpdate,
                {
                  projectId: input.projectId,
                  operation: "install",
                  install: { repo: input.repo, skill: input.skill },
                },
                "install the skill",
              ).pipe(
                Effect.map((result) => {
                  const outcome = list(record(result).outcomes).find(
                    (entry) => entry.skill === input.skill,
                  );
                  if (outcome === undefined) return "the app reported no result for it.";
                  return outcome.outcome === "failed" || outcome.outcome === "skipped"
                    ? typeof outcome.message === "string"
                      ? outcome.message
                      : `the install was ${String(outcome.outcome)}.`
                    : null;
                }),
              ),
          };

          const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
          const env: CommandEnv = {
            environmentId,
            live: makeLiveWorkspace(transports),
            readFile: (path) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => undefined)),
            writeFile: (path, text) =>
              fs.makeDirectory(NodePath.dirname(path), { recursive: true }).pipe(
                Effect.andThen(fs.writeFileString(path, text)),
                Effect.mapError(
                  (cause) =>
                    new LiveWorkspaceError({ reason: `Could not write ${path}: ${cause.message}` }),
                ),
              ),
            folderExists: (path) => fs.exists(path).pipe(Effect.orElseSucceed(() => false)),
            variables: process.env,
            resolve: (root, folder) => real(NodePath.resolve(root, folder)),
            relative: (root, folder) =>
              isInside(real(root), folder) ? NodePath.relative(real(root), folder) || "." : folder,
            isInside: (root, folder) => isInside(real(root), folder),
            statePath: Option.match(flags.state, {
              onNone: () =>
                NodePath.join(config.baseDir, STATE_FOLDER, `${environmentId || "machine"}.json`),
              onSome: (path) => NodePath.resolve(cwd, path),
            }),
            rules: ({ root, file, live }) =>
              Effect.gen(function* () {
                const path = NodePath.resolve(root, file);
                const text = yield* fs
                  .readFileString(path)
                  .pipe(Effect.orElseSucceed(() => undefined));
                const parsed = text === undefined ? undefined : parseTeamRulesRepositoryText(text);
                // What the app enforces here: this machine's rules narrowed by the repository's.
                const state = yield* Effect.promise(() =>
                  readTeamRulesFolderState(readTeamRulesFile(machineTeamRulesPath()), root),
                );
                return {
                  issues:
                    text === undefined
                      ? [`${file} is not in this repository.`]
                      : parsed !== undefined && !parsed.ok
                        ? parsed.issues.map((issue) => `${file}: ${issue}`)
                        : [],
                  modelRefusal: (model) => {
                    const split = splitModel(model);
                    if (split === null) return null;
                    return (
                      teamRulesSelectionRefusal(state, {
                        driver: live.providerDrivers[split.provider] ?? split.provider,
                        model: split.model,
                      })?.message ?? null
                    );
                  },
                  connectionRefusal: (connection) =>
                    teamRulesConnectionRefusal(state, [connection.name])?.message ?? null,
                };
              }),
            now,
          };
          return yield* use(env);
        }).pipe(Effect.scoped, Effect.provide(socketLayer)),
    );
  });

/** Prints a command's result and sets its exit code; a refusal goes to standard error. */
const report = (result: CommandResult) =>
  Effect.gen(function* () {
    if (result.out.length > 0) yield* Console.log(result.out);
    if (result.err.length > 0) yield* Console.error(result.err);
    yield* setExitCode(result.exitCode);
  });

const reportFailures = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catch((error: unknown) =>
      Console.error(messageOf(error)).pipe(Effect.andThen(setExitCode(1))),
    ),
  );

export const planCommand = Command.make("plan", workspaceFlags).pipe(
  Command.withDescription(
    `Show how this machine differs from ${MANIFEST_PATH}: what apply would create, change and delete. Changes nothing. Exit 0 when nothing differs, 2 when changes are pending, 1 when the file or a check is refused.`,
  ),
  Command.withHandler(
    Effect.fn("cli.workspace.plan")(function* (flags) {
      const cwd = yield* HostProcessWorkingDirectory;
      const manifest = locateManifest(cwd, Option.getOrUndefined(flags.file));
      const input = { ...manifest, json: flags.json, display: shown(cwd, manifest.file) };
      const result =
        (yield* refusedBeforeTheApp(flags, input)) ??
        (yield* withRunningApp(flags, "read-only", (env) => runPlan(env, input)));
      return yield* report(result);
    }, reportFailures),
  ),
);

export const applyCommand = Command.make("apply", {
  ...workspaceFlags,
  deleteThreads: Flag.Boolean("delete-threads").pipe(
    Flag.withDescription(
      "Let the deletion of a project delete the threads it still has. Without it, such a project is left as it is and the run stops there.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    `Make this machine match ${MANIFEST_PATH}: its projects, model tracks, routines, connections and skills. Refuses a file for another machine, a secret value in the file, and the deletion of anything still protected.`,
  ),
  Command.withHandler(
    Effect.fn("cli.workspace.apply")(function* (flags) {
      const cwd = yield* HostProcessWorkingDirectory;
      const manifest = locateManifest(cwd, Option.getOrUndefined(flags.file));
      const input = {
        ...manifest,
        json: flags.json,
        display: shown(cwd, manifest.file),
        deleteThreads: flags.deleteThreads,
      };
      const result =
        (yield* refusedBeforeTheApp(flags, input)) ??
        (yield* withRunningApp(flags, "full-access", (env) => runApply(env, input)));
      return yield* report(result);
    }, reportFailures),
  ),
);

export const exportCommand = Command.make("export", {
  baseDir: baseDirFlag,
  out: Flag.String("out").pipe(
    Flag.withAlias("o"),
    Flag.withDescription(
      `Where to write the manifest; \`-\` prints it. Default: ${MANIFEST_PATH} in this repository.`,
    ),
    Flag.optional,
  ),
  all: Flag.Boolean("all").pipe(
    Flag.withDescription(
      "Include every project on this machine. Default: only projects inside this repository.",
    ),
    Flag.withDefault(false),
  ),
  force: Flag.Boolean("force").pipe(
    Flag.withDescription("Replace a manifest that is already there."),
    Flag.withDefault(false),
  ),
  unchecked: Flag.Boolean("unchecked").pipe(
    Flag.withDescription(
      "Write `target: unchecked` instead of this machine's id, for a file meant to be applied on any machine.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    `Write ${MANIFEST_PATH} from this machine as it is now. Applying that file here changes nothing. It holds no secret values.`,
  ),
  Command.withHandler(
    Effect.fn("cli.workspace.export")(function* (flags) {
      const cwd = yield* HostProcessWorkingDirectory;
      const located = locateManifest(cwd, undefined);
      const out = Option.match(flags.out, {
        onNone: () => located.file,
        onSome: (path) => (path === "-" ? "-" : NodePath.resolve(cwd, path)),
      });
      const root = out === "-" || Option.isNone(flags.out) ? located.root : rootOfManifest(out);
      const result = yield* withRunningApp(
        { baseDir: flags.baseDir, state: Option.none() },
        "read-only",
        (env) =>
          runExport(env, {
            out,
            ...(out === "-" ? {} : { display: shown(cwd, out) }),
            root,
            all: flags.all,
            force: flags.force,
            unchecked: flags.unchecked,
            ...(NodeFS.existsSync(NodePath.join(root, TEAM_RULES_REPOSITORY_PATH))
              ? { teamRules: TEAM_RULES_REPOSITORY_PATH }
              : {}),
          }),
      );
      return yield* report(result);
    }, reportFailures),
  ),
);
