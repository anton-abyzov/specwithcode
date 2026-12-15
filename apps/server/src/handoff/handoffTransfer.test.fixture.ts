// @effect-diagnostics nodeBuiltinImport:off - disposable real Git fixtures only.
/**
 * Two or three machines in one process for the transfer record tests. Every
 * machine runs the real receiver and the real moves over its own handoff
 * document, its own transfer records and its own clone of one repository; a
 * stub peer client carries each call to the machine it names.
 *
 * A machine "restarts" by being booted again: it gets a new receiver and new
 * moves over the same document and records, as a server does after a crash.
 * A test cuts a move at an exact point by answering a call or a command with
 * `hang`, which never returns, and then restarting the machine.
 *
 * A machine marked `previous` answers as the latest release does, from the
 * rules pinned in `previousRelease383.test.fixture.ts`.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type HandoffCheckpoint,
  type HandoffRunEnding,
  ProjectId,
  type ThreadId,
  threadTurnKey,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { unscopedGrant } from "../fleet/workGrantPolicy.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { writeCheckpoint } from "./checkpointGit.ts";
import { HandoffConnectivity } from "./handoffConnectivity.ts";
import { HandoffMode } from "./HandoffMode.ts";
import {
  type FolderWorkReceiver,
  HandoffBatchAdmission,
  HandoffFolderWork,
  makeFolderWorkReceiver,
} from "./HandoffBatch.ts";
import { unknownCheckPath } from "./handoffPlan.ts";
import { unknownFolderWorkPath } from "./handoffWire.ts";
import * as HandoffMoves from "./HandoffMoves.ts";
import { HandoffPeerError, HandoffPeers } from "./handoffPeers.ts";
import * as HandoffReceiver from "./HandoffReceiver.ts";
import { EMPTY_HANDOFF_DOCUMENT, emptyThreadRecord, type HandoffDocument } from "./handoffState.ts";
import {
  EMPTY_HANDOFF_TRANSFER_DOCUMENT,
  type HandoffTransferMemory,
  HandoffTransferStore,
  makeMemory,
} from "./HandoffTransferStore.ts";
import {
  PREVIOUS_PEER_PATHS,
  PREVIOUS_PROTOCOL_VERSION,
  PreviousHeartbeatRequest,
  PreviousPeerPreflightRequest,
  PreviousTakeoverRequest,
  encodePreviousHeartbeatResponse,
  encodePreviousPreflightResponse,
  encodePreviousTakeoverResponse,
  overTheWire,
  previousHeartbeatContinued,
  previousMarkContinued,
  previousTakeoverVerdict,
} from "./previousRelease383.test.fixture.ts";

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd: string, ...args: Array<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    [
      "-c",
      "user.name=Handoff Test",
      "-c",
      "user.email=handoff@example.invalid",
      "-C",
      cwd,
      ...args,
    ],
    { encoding: "utf8", env: gitEnv, stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

export const modelSelection = { instanceId: "claudeAgent", model: "claude-opus-5-5" } as never;

export type PeerCallPath =
  | "negotiate"
  | "replicate"
  | "bundle-part"
  | "preflight"
  | "takeover"
  | "heartbeat"
  | "transfer-status"
  | "transfer-pull"
  | "check"
  | "folder-work";

export interface PeerCall {
  readonly from: EnvironmentId;
  readonly to: EnvironmentId;
  readonly path: PeerCallPath;
  readonly request: unknown;
}

/**
 * What the network does with one call. `lose-request` never reaches the other
 * machine; `lose-answer` reaches it and loses what it said; `hang` never
 * returns (the caller's process is about to be restarted) and
 * `deliver-then-hang` does so after the other machine handled the call; `wait`
 * holds the call back until the effect ends, to reorder two calls.
 */
export type NetworkVerdict =
  | "pass"
  | "lose-request"
  | "lose-answer"
  | "hang"
  | "deliver-then-hang"
  | { readonly wait: Effect.Effect<void> }
  /** The other machine refuses at its door, before its receiver reads anything. */
  | { readonly refuse: HandoffReceiver.HandoffRefusal };

export interface RigThread {
  readonly title: string;
  activeRunId: string | null;
  worktreePath: string | null;
  /** A question, approval or sign-in the thread waits on; absent means none. */
  /** Messages held behind its turn; absent means none. */
  heldQueuedCount?: number;
  /** Set once the thread was settled; absent means it waits for the next message. */
  settledAt?: string | null;
  pendingRuntimeRequest?: {
    readonly id: string;
    readonly kind: string;
    readonly createdAt: string;
  } | null;
}

export interface RigMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly projectId: ProjectId;
  readonly root: string;
  /** Answers as the latest release does. */
  /** Answers as the previous release does; set to false to update the machine. */
  previous: boolean;
  document: HandoffDocument;
  readonly transfers: HandoffTransferMemory;
  readonly threads: Map<string, RigThread>;
  readonly launches: Array<ThreadLaunchService.ThreadLaunchInput>;
  readonly dispatched: Array<{ readonly type: string } & Record<string, unknown>>;
  /** How a run that is not running ended, for the next checkpoint. */
  runEnding: HandoffRunEnding;
  /** A turn that keeps running through an interrupt. */
  ignoreInterrupt: boolean;
  /** Runs before a command is applied; `Effect.never` cuts the caller there. */
  onDispatch: ((command: { readonly type: string }) => Effect.Effect<void>) | null;
  /** Runs before a continuation is launched; a failure fails the launch. */
  onLaunch:
    | ((
        input: ThreadLaunchService.ThreadLaunchInput,
      ) => Effect.Effect<void, { readonly message: string }>)
    | null;
  /** Runs after each change to the handoff document, with the document as written. */
  onDocument: ((document: HandoffDocument) => Effect.Effect<void>) | null;
  /** Makes this machine's thread lookups fail, as an unreadable projection does. */
  threadLookupFails: boolean;
  /** How many times this machine was started. */
  boots: number;
  /** Where this machine keeps what must outlive a restart. */
  readonly stateDir: string;
  /** Asked at each read of this machine's projects; false reads as the project unlinked. */
  linked: () => boolean;
  receiver: HandoffReceiver.HandoffReceiver["Service"];
  /** This machine's side of a batch's folder work. */
  folderWork: FolderWorkReceiver["Service"]["apply"];
  /**
   * The capabilities this machine names, when it is a build between two
   * releases: null answers as the current build does.
   */
  capabilities: ReadonlyArray<string> | null;
  /** The project's folder when it is not the repository's top level; null: the top level. */
  projectRoot: string | null;
  /** How many of the next project lookups fail, as an unreadable store does. */
  projectLookupFails: number;
  /** The next project lookup waits on this first; it is used once. */
  projectLookupGate: Effect.Effect<void> | null;
  /** This machine's own folder work, read at the next start; null: it cannot read any. */
  folderSource: HandoffFolderWork["Service"] | null;
  /** The account its Claude sign-in is on, and that account's usage; null: neither is known. */
  providerAccount: { readonly email: string; readonly usedPercent: number | null } | null;
  /** The usage-limit rule's answer for an automatic start, read at the next start; null: no rule is readable. */
  admission: HandoffBatchAdmission["Service"] | null;
  moves: Effect.Success<typeof HandoffMoves.make>;
}

export interface Rig {
  readonly machines: ReadonlyArray<RigMachine>;
  readonly network: {
    readonly calls: Array<PeerCall>;
    /** Decides each call; absent or undefined passes it. */
    rule: ((call: PeerCall) => NetworkVerdict | undefined) | null;
    /** Runs once the other machine has handled a call, before its answer travels back. */
    afterDelivery: ((call: PeerCall) => Effect.Effect<void>) | null;
  };
  /** Starts the machine again over the same document and records. */
  readonly restart: (machine: RigMachine) => Effect.Effect<void>;
  /** A thread this machine runs, with handoff on and the lease held at epoch 1. */
  readonly addThread: (
    machine: RigMachine,
    threadId: ThreadId,
    options?: { readonly running?: boolean },
  ) => void;
  readonly callsOf: (path: PeerCallPath, to?: RigMachine) => ReadonlyArray<PeerCall>;
}

const silent = (label: string) =>
  new HandoffPeerError({
    code: "unreachable",
    message: `${label} did not answer.`,
    uncertain: true,
  });

const refused = (refusal: HandoffReceiver.HandoffRefusal) =>
  new HandoffPeerError({
    code: refusal.code,
    message: refusal.message,
    check: refusal.check,
    uncertain: refusal.uncertain === true,
  });

/** What this build's peer client makes of the previous release's 404 for a path it does not know. */
const unknownPath = (label: string) =>
  new HandoffPeerError({
    code: "invalid",
    check: "version",
    message: `Needs update: ${label} runs a Persi from before handoff transfer records. Update Persi on ${label} first.`,
    uncertain: false,
    needsUpdate: true,
  });

export const makeRig = (
  temporary: Array<string>,
  shape: ReadonlyArray<{
    readonly name: string;
    readonly previous?: boolean;
    readonly capabilities?: ReadonlyArray<string>;
  }> = [{ name: "a" }, { name: "b" }],
): Effect.Effect<Rig> =>
  Effect.gen(function* () {
    const base = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-handoff-transfer-")),
    );
    temporary.push(base);
    const worktreesDir = NodePath.join(base, "worktrees");
    const sequences = new Map<string, number>();

    const machines: Array<RigMachine> = shape.map((entry, index) => {
      const root = NodePath.join(base, `${entry.name}-repo`);
      if (index === 0) {
        NodeFS.mkdirSync(root);
        git(root, "init", "-q", "-b", "main");
        NodeFS.writeFileSync(NodePath.join(root, "app.ts"), "export const a = 1;\n");
        git(root, "add", "-A");
        git(root, "commit", "-q", "-m", "base");
      } else {
        git(base, "clone", "-q", NodePath.join(base, `${shape[0]!.name}-repo`), root);
      }
      // A bundle fetch would otherwise start Git's own maintenance as a detached
      // process that repacks objects after the case has ended, so the temporary
      // folder could not be removed (ENOTEMPTY). The servers' own Git runs here.
      git(root, "config", "maintenance.auto", "false");
      git(root, "config", "gc.auto", "0");
      return {
        environmentId: EnvironmentId.make(`env-${entry.name}`),
        label: entry.name.toUpperCase(),
        projectId: ProjectId.make(`project-${entry.name}`),
        root,
        previous: entry.previous === true,
        document: EMPTY_HANDOFF_DOCUMENT,
        transfers: { document: EMPTY_HANDOFF_TRANSFER_DOCUMENT },
        threads: new Map(),
        launches: [],
        dispatched: [],
        runEnding: "usage-limit",
        ignoreInterrupt: false,
        onDispatch: null,
        onLaunch: null,
        onDocument: null,
        threadLookupFails: false,
        boots: 0,
        stateDir: NodeFS.mkdtempSync(NodePath.join(base, "state-")),
        linked: () => true,
        receiver: undefined as never,
        folderWork: undefined as never,
        capabilities: entry.capabilities ?? null,
        projectRoot: null,
        projectLookupFails: 0,
        projectLookupGate: null,
        folderSource: null,
        providerAccount: null,
        admission: { automatic: () => Effect.succeed(null) },
        moves: undefined as never,
      };
    });
    const byId = new Map(machines.map((machine) => [machine.environmentId as string, machine]));
    const members = machines.map((machine) => ({
      environmentId: machine.environmentId,
      projectId: machine.projectId,
    }));
    const network: Rig["network"] = { calls: [], rule: null, afterDelivery: null };

    const handoffFor = (target: RigMachine) =>
      ({
        environmentId: target.environmentId,
        machineLabel: target.label,
        document: Effect.sync(() => target.document),
        updateDocument: <A>(change: (document: HandoffDocument) => readonly [A, HandoffDocument]) =>
          Effect.suspend(() => {
            const [result, next] = change(target.document);
            target.document = next;
            return (target.onDocument?.(next) ?? Effect.void).pipe(Effect.as(result));
          }),
        snapshot: Effect.sync(() => ({}) as never),
        checkpoint: (threadId: ThreadId) =>
          Effect.promise(async () => {
            const thread = target.threads.get(threadId);
            const cwd = thread?.worktreePath ?? target.root;
            const written = await writeCheckpoint({ cwd, threadId });
            const key = `${target.environmentId}/${threadId}`;
            const sequence = (sequences.get(key) ?? 0) + 1;
            sequences.set(key, sequence);
            const record = target.document.threads[threadId] ?? emptyThreadRecord(target.projectId);
            const checkpoint: HandoffCheckpoint = {
              sequence,
              commit: written.commit,
              baseCommit: written.baseCommit,
              branch: written.branch,
              ref: written.ref,
              createdAt: "2026-11-19T14:00:00.000Z",
              reason: "handoff",
              skipped: [...written.skipped],
              overLimit: written.overLimit,
              excludedSecretCount: written.excludedSecretCount,
              requiredSecretPaths: [...written.requiredSecretPaths],
              transcriptMessageCount: 1,
              note: {
                done: "Fixed the types",
                next: "Run the build",
                openQuestions: "",
                createdAt: "2026-11-19T14:00:00.000Z",
              },
              pushedToOrigin: false,
              epoch: record.lease?.epoch ?? 0,
              latestRunId: null,
              turnKey: threadTurnKey(threadId, "run-1"),
              runEnding:
                record.fencedBy ?? (thread?.activeRunId == null ? target.runEnding : "active"),
              sideEffects: [],
              sourceRoot: {
                environmentId: target.environmentId,
                machineLabel: target.label,
                projectId: target.projectId,
                threadId,
                workspaceRoot: written.root,
                branch: written.branch,
              },
            };
            target.document = {
              ...target.document,
              threads: { ...target.document.threads, [threadId]: { ...record, checkpoint } },
            };
            return checkpoint;
          }),
      }) as unknown as HandoffMode["Service"];

    const projectOf = (target: RigMachine) => ({
      id: target.projectId,
      title: "App",
      workspaceRoot: target.projectRoot ?? target.root,
      workspaceSettings: { logicalProject: { members } },
    });

    const shellOf = (target: RigMachine, id: ThreadId) => {
      const thread = target.threads.get(id);
      return thread === undefined
        ? null
        : {
            id,
            projectId: target.projectId,
            title: thread.title,
            worktreePath: thread.worktreePath,
            activeRunId: thread.activeRunId,
            latestRunId: null,
            pendingRuntimeRequest: thread.pendingRuntimeRequest ?? null,
            status: thread.activeRunId === null ? "idle" : "running",
            archivedAt: null,
            lineage: { relationshipToParent: null },
            heldQueuedCount: thread.heldQueuedCount ?? 0,
            executionMachineId: null,
            settledAt: thread.settledAt ?? null,
            settledOverride: null,
            updatedAt: "2026-11-19T12:00:00.000Z",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            deletedAt: null,
          };
    };

    const servicesFor = (target: RigMachine) =>
      Layer.mergeAll(
        Layer.succeed(HandoffMode, handoffFor(target)),
        Layer.succeed(ServerSettings.ServerSettingsService, {
          getSettings: Effect.succeed({
            ...DEFAULT_SERVER_SETTINGS,
            // The rig's copies run one fixed model; tracks scenarios opt in.
            threadModelMode: "model" as const,
            projectSettingsOverrides: {
              [target.projectId]: { defaultThreadEnvMode: "worktree" as const },
            },
          }),
        } as never),
        Layer.succeed(ServerConfig.ServerConfig, {
          worktreesDir,
          // Each machine keeps its own state, as two installs do.
          stateDir: target.stateDir,
        } as never),
        Layer.succeed(ProjectService.ProjectService, {
          getById: (id: ProjectId) =>
            Effect.suspend(() => {
              const gate = target.projectLookupGate;
              if (gate !== null) {
                target.projectLookupGate = null;
                return gate.pipe(
                  Effect.as(
                    id === target.projectId ? Option.some(projectOf(target)) : Option.none(),
                  ),
                );
              }
              if (target.projectLookupFails > 0) {
                target.projectLookupFails -= 1;
                return Effect.fail(new Error("The projects could not be read.") as never);
              }
              return Effect.succeed(
                id === target.projectId ? Option.some(projectOf(target)) : Option.none(),
              );
            }),
          snapshot: Effect.sync(() => ({ projects: target.linked() ? [projectOf(target)] : [] })),
        } as never),
        Layer.succeed(ProviderRegistry.ProviderRegistry, {
          getProviders: Clock.currentTimeMillis.pipe(
            Effect.map((nowMs) => {
              const account = target.providerAccount;
              const at = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
              return [
                {
                  instanceId: "claudeAgent",
                  driver: "claudeAgent",
                  displayName: "Claude",
                  enabled: true,
                  installed: true,
                  auth: {
                    status: "authenticated",
                    ...(account === null ? {} : { email: account.email }),
                  },
                  models: [{ slug: "claude-opus-5-5" }],
                  ...(account?.usedPercent == null
                    ? {}
                    : {
                        usageLimits: {
                          checkedAt: at(nowMs),
                          windows: [
                            {
                              id: "session",
                              kind: "session",
                              label: "Session",
                              usedPercent: account.usedPercent,
                              resetsAt: at(nowMs + 3_600_000),
                            },
                          ],
                        },
                      }),
                },
              ];
            }),
          ),
        } as never),
        Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
          launch: (input: ThreadLaunchService.ThreadLaunchInput) =>
            Effect.suspend(() => target.onLaunch?.(input) ?? Effect.void).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  target.launches.push(input);
                  const strategy = input.workspaceStrategy as
                    | { readonly type: string; readonly worktreePath?: string }
                    | undefined;
                  if (input.threadId !== undefined) {
                    target.threads.set(input.threadId, {
                      title: input.title ?? "Continued",
                      activeRunId: null,
                      worktreePath: strategy?.worktreePath ?? null,
                    });
                  }
                  return { threadId: input.threadId, projection: {}, resumed: false };
                }),
              ),
            ),
        } as never),
        Layer.succeed(Orchestrator.OrchestratorV2, {
          dispatch: (command: { type: string; threadId?: string }) =>
            Effect.suspend(() => target.onDispatch?.(command) ?? Effect.void).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  target.dispatched.push(command);
                  const thread =
                    command.threadId === undefined
                      ? undefined
                      : target.threads.get(command.threadId);
                  if (command.type === "run.interrupt" && !target.ignoreInterrupt && thread) {
                    thread.activeRunId = null;
                  }
                  return {};
                }),
              ),
            ),
        } as never),
        Layer.succeed(ProjectionStore.ProjectionStoreV2, {
          getThreadShell: (id: ThreadId) =>
            Effect.suspend(() =>
              target.threadLookupFails
                ? Effect.fail(silent(target.label))
                : Effect.succeed(shellOf(target, id)),
            ),
          getShellSnapshot: () =>
            Effect.sync(() => ({
              threads: [...target.threads.keys()].flatMap((id) => {
                const shell = shellOf(target, id as ThreadId);
                return shell === null ? [] : [shell];
              }),
            })),
          getThread: () => Effect.succeed({ execution: null }),
          getThreadRecords: () =>
            Effect.succeed({
              messages: [{ role: "user", text: "Fix the build", streaming: false }],
            }),
        } as never),
      );

    /** The previous release's answer to one call, from its pinned rules. */
    const previousAnswer = (
      from: RigMachine,
      to: RigMachine,
      path: PeerCallPath,
      request: unknown,
    ): Effect.Effect<unknown, HandoffPeerError | HandoffReceiver.HandoffRefusal> =>
      Effect.gen(function* () {
        if (!PREVIOUS_PEER_PATHS.has(path)) {
          if (path === "check") return yield* new HandoffPeerError(unknownCheckPath(to.label));
          if (path === "folder-work") {
            return yield* new HandoffPeerError(unknownFolderWorkPath(to.label));
          }
          return yield* unknownPath(to.label);
        }
        const caller = {
          sourceEnvironmentId: from.environmentId,
          grant: unscopedGrant(from.environmentId),
        };
        // The route decodes a body with no parse options: fields it does not know are dropped.
        const json = overTheWire(request);
        const invalid = new HandoffReceiver.HandoffRefusal({
          status: 400,
          code: "invalid",
          message: "The request does not match this version.",
        });
        if (path === "negotiate") return yield* to.receiver.negotiate(caller, request as never);
        if (path === "preflight") {
          const decoded = Schema.decodeUnknownOption(PreviousPeerPreflightRequest)(json);
          if (Option.isNone(decoded)) return yield* invalid;
          return encodePreviousPreflightResponse({
            machineLabel: to.label,
            protocolVersion: PREVIOUS_PROTOCOL_VERSION,
            appVersion: "1.0.383",
            results: decoded.value.threads.map((thread) => ({
              sourceThreadId: thread.sourceThreadId,
              failures: [],
            })),
          });
        }
        if (path === "heartbeat") {
          const decoded = Schema.decodeUnknownOption(PreviousHeartbeatRequest)(json);
          if (Option.isNone(decoded)) return yield* invalid;
          const [continued, next] = previousHeartbeatContinued(
            to.document,
            decoded.value,
            "2026-11-19T14:00:00.000Z",
          );
          to.document = next;
          return encodePreviousHeartbeatResponse({ machineLabel: to.label, continued });
        }
        const decoded = Schema.decodeUnknownOption(PreviousTakeoverRequest)(json);
        if (Option.isNone(decoded)) return yield* invalid;
        const verdict = previousTakeoverVerdict(to.document, decoded.value, to.label);
        if (verdict.kind === "repeat") return verdict.response;
        if (verdict.kind === "refuse") {
          return yield* new HandoffReceiver.HandoffRefusal({
            status: 409,
            code: verdict.code,
            message: verdict.message,
            check: verdict.check,
          });
        }
        const response = encodePreviousTakeoverResponse({
          threadId: HandoffReceiver.continuationThreadId(
            decoded.value.sourceEnvironmentId,
            decoded.value.sourceThreadId,
            decoded.value.epoch,
          ),
          projectId: to.projectId,
          machineLabel: to.label,
          modelSelection: decoded.value.modelSelection,
          resumed: true,
          notice: null,
        });
        to.launches.push({ threadId: response.threadId } as never);
        to.document = previousMarkContinued(
          to.document,
          decoded.value,
          response as never,
          "2026-11-19T14:00:00.000Z",
        );
        return response;
      });
    const currentAnswer = (
      from: RigMachine,
      to: RigMachine,
      path: PeerCallPath,
      request: unknown,
      bundle: unknown,
    ): Effect.Effect<unknown, HandoffReceiver.HandoffRefusal> => {
      const caller = {
        sourceEnvironmentId: from.environmentId,
        grant: unscopedGrant(from.environmentId),
      };
      switch (path) {
        case "negotiate":
          return to.receiver.negotiate(caller, request as never);
        case "replicate":
          return to.receiver.replicate(caller, request as never, bundle as never);
        case "bundle-part":
          return to.receiver.bundlePart(caller, request as never, bundle as never);
        case "preflight":
          return to.receiver
            .preflight(caller, request as never)
            .pipe(
              Effect.map((response) =>
                to.capabilities === null
                  ? response
                  : { ...response, capabilities: to.capabilities },
              ),
            );
        case "takeover":
          return to.receiver.takeover(caller, request as never);
        case "heartbeat":
          return to.receiver.heartbeat(caller, request as never);
        case "transfer-status":
          return to.receiver.transferStatus(caller, request as never);
        case "transfer-pull":
          return to.receiver.transferPull(caller, request as never);
        case "check":
          return to.receiver.check(caller, request as never);
        case "folder-work":
          return to.folderWork(caller, request as never);
      }
    };

    const send = (
      from: RigMachine,
      destination: EnvironmentId,
      path: PeerCallPath,
      request: unknown,
      bundle?: unknown,
    ): Effect.Effect<never, HandoffPeerError> =>
      Effect.suspend(() => {
        const to = byId.get(destination);
        if (to === undefined) return Effect.fail(silent(String(destination)));
        const call: PeerCall = { from: from.environmentId, to: to.environmentId, path, request };
        network.calls.push(call);
        const verdict = network.rule?.(call) ?? "pass";
        if (verdict === "lose-request") return Effect.fail(silent(to.label));
        if (verdict === "hang") return Effect.never;
        if (typeof verdict === "object" && "refuse" in verdict) {
          return Effect.fail(refused(verdict.refuse));
        }
        const answered = (
          to.previous && path !== "replicate"
            ? previousAnswer(from, to, path, request)
            : currentAnswer(from, to, path, request, bundle)
        ).pipe(
          Effect.mapError((error) => (error._tag === "HandoffRefusal" ? refused(error) : error)),
        );
        const handled = answered.pipe(
          Effect.onExit(() => network.afterDelivery?.(call) ?? Effect.void),
        );
        const timed =
          typeof verdict === "object" ? verdict.wait.pipe(Effect.andThen(handled)) : handled;
        if (verdict === "deliver-then-hang") {
          return timed.pipe(Effect.result, Effect.andThen(Effect.never));
        }
        return verdict === "lose-answer"
          ? timed.pipe(Effect.result, Effect.andThen(Effect.fail(silent(to.label))))
          : timed;
      }) as Effect.Effect<never, HandoffPeerError>;

    const peersFor = (self: RigMachine) => {
      const others = machines
        .filter((machine) => machine !== self)
        .map((machine) => ({
          machineId: machine.label.toLowerCase(),
          environmentId: machine.environmentId,
          label: machine.label,
        }));
      const unused = () => Effect.die("unused");
      return HandoffPeers.of({
        coordinatorMessage: () =>
          Effect.die("Coordinator messages are outside this handoff fixture."),
        coordinatorMessageRead: () =>
          Effect.die("Coordinator messages are outside this handoff fixture."),
        coordinatorMessageReceipt: () =>
          Effect.die("Coordinator messages are outside this handoff fixture."),
        target: (environmentId) =>
          Effect.succeed(
            others.find((other) => other.environmentId === environmentId) ?? others[0]!,
          ),
        targets: Effect.succeed(others),
        negotiate: (to, request) => send(self, to, "negotiate", request),
        replicate: (to, meta, bundle) => send(self, to, "replicate", meta, bundle),
        bundlePart: (to, meta, bytes) => send(self, to, "bundle-part", meta, bytes),
        preflight: (to, request) => send(self, to, "preflight", request),
        takeover: (to, request) => send(self, to, "takeover", request),
        heartbeat: (to, request) => send(self, to, "heartbeat", request),
        transferStatus: (to, request) => send(self, to, "transfer-status", request),
        transferPull: (to, request) => send(self, to, "transfer-pull", request),
        check: (to, request) => send(self, to, "check", request),
        folderWork: (to, request) => send(self, to, "folder-work", request),
        coordinatorLease: unused,
        coordinatorReplica: unused,
        memoryExport: unused,
        memoryMerge: unused,
        linkedDigest: unused,
        linkedContent: unused,
        linkedReplica: unused,
        linkedSupersede: unused,
        linkedMembers: unused,
        personalContinuation: unused,
        personalShare: unused,
        reachable: unused,
        planExport: unused,
        planMerge: unused,
        extrasNegotiate: unused,
        extrasReplicate: unused,
      });
    };

    const restart = (machine: RigMachine) =>
      Effect.gen(function* () {
        const store = yield* makeMemory(machine.transfers);
        const services = Layer.mergeAll(
          servicesFor(machine),
          Layer.succeed(HandoffTransferStore, store),
          Layer.succeed(HandoffPeers, peersFor(machine)),
          Layer.succeed(HandoffConnectivity, { probe: Effect.succeed("online" as const) }),
          machine.folderSource === null
            ? Layer.empty
            : Layer.succeed(HandoffFolderWork, machine.folderSource),
          machine.admission === null
            ? Layer.empty
            : Layer.succeed(HandoffBatchAdmission, machine.admission),
        );
        const receiver = yield* HandoffReceiver.make.pipe(Effect.provide(services));
        const moves = yield* HandoffMoves.make.pipe(
          Effect.provideService(HandoffReceiver.HandoffReceiver, receiver),
          Effect.provide(services),
        );
        machine.receiver = receiver;
        machine.folderWork = (yield* makeFolderWorkReceiver.pipe(Effect.provide(services))).apply;
        machine.moves = moves;
        machine.boots += 1;
      }).pipe(Effect.orDie);

    for (const machine of machines) yield* restart(machine);

    return {
      machines,
      network,
      restart,
      addThread: (machine, threadId, options) => {
        machine.threads.set(threadId, {
          title: `Thread ${threadId}`,
          activeRunId: options?.running === true ? `run:${threadId}` : null,
          worktreePath: null,
        });
        machine.document = {
          ...machine.document,
          threads: {
            ...machine.document.threads,
            [threadId]: {
              ...emptyThreadRecord(machine.projectId),
              mode: "on",
              lease: {
                holderEnvironmentId: machine.environmentId,
                holderLabel: machine.label,
                holderThreadId: threadId,
                epoch: 1,
                renewedAt: "2026-11-19T14:00:00.000Z",
                state: "active",
              },
            },
          },
        };
      },
      callsOf: (path, to) =>
        network.calls.filter(
          (call) => call.path === path && (to === undefined || call.to === to.environmentId),
        ),
    };
  });
