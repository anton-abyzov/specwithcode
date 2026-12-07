// @effect-diagnostics nodeBuiltinImport:off - A small best-effort file, read once.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { Project, ProjectId, ProviderInstanceId } from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";

import {
  behindMessage,
  projectRepositories,
  repositorySyncNotes,
  syncRepositories,
  takeProjectMoved,
  type RepositorySyncNote,
} from "../fleet/repositorySync.ts";
import * as ServerConfig from "../config.ts";
import { isScratchWorkspaceRoot } from "./scratchProject.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as IdAllocator from "../orchestration-v2/IdAllocator.ts";
import type {
  ProviderAdapterV2SessionRuntime,
  ProviderAdapterV2TurnInput,
} from "../orchestration-v2/ProviderAdapter.ts";

/** The wait a thread's first turn accepts; whatever is unfinished then is simply left. */
const SYNC_TIMEOUT = Duration.seconds(30);
const QUIET_MS = 24 * 60 * 60 * 1000;
const MEMORY_FILE = "repository-notices.json";

/**
 * What each project was told about its folders in the last 24 hours. The app restarts with
 * every release, so it lives in a file; without one it lasts until the restart.
 */
export function makeNoticeMemory(file: string) {
  let loaded: Promise<Map<string, number>> | undefined;
  const load = async () => {
    const told = new Map<string, number>();
    try {
      const saved: unknown = JSON.parse(await NodeFSP.readFile(file, "utf8"));
      for (const [key, at] of Object.entries(saved ?? {}))
        if (typeof at === "number") told.set(key, at);
    } catch {
      // Missing or unreadable: start from nothing.
    }
    return told;
  };
  let saving: Promise<void> = Promise.resolve();
  const save = (told: ReadonlyMap<string, number>) => {
    saving = saving
      .then(async () => {
        const temporary = `${file}.tmp`;
        await NodeFSP.writeFile(temporary, JSON.stringify(Object.fromEntries(told)), {
          mode: 0o600,
        });
        await NodeFSP.rename(temporary, file);
      })
      .catch(() => undefined);
    return saving;
  };
  /** The notes the project has not been told yet, remembered as told from now on. */
  return async (
    projectId: string,
    notes: ReadonlyArray<RepositorySyncNote>,
    now: number,
  ): Promise<ReadonlyArray<RepositorySyncNote>> => {
    if (notes.length === 0) return [];
    const told = await (loaded ??= load());
    for (const [key, at] of told) if (at > now || now - at >= QUIET_MS) told.delete(key);
    const fresh = notes.filter((note) => !told.has(`${projectId}:${note.key}`));
    for (const note of fresh) told.set(`${projectId}:${note.key}`, now);
    if (fresh.length > 0) await save(told);
    return fresh;
  };
}

const REMEMBERED_RUNS = 1000;

/**
 * True the first time it sees a run. A turn can come through prepare and then start, and a
 * failed start retries: one sync per run keeps those from spending the start's time limit.
 */
export function makeFirstPassOfRun() {
  const seen = new Set<string>();
  return (runId: string): boolean => {
    if (seen.has(runId)) return false;
    seen.add(runId);
    if (seen.size > REMEMBERED_RUNS) seen.delete(seen.values().next().value as string);
    return true;
  };
}

/**
 * Wraps a session so a thread's first turn, and a coordinator's first turn after moving
 * here, starts on current repositories. Best effort from end to end: whatever goes wrong
 * here is logged and the turn starts anyway.
 */
export const makeRepositorySyncRuntime = Effect.gen(function* () {
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const config = yield* ServerConfig.ServerConfig;
  const firstPassOfRun = makeFirstPassOfRun();
  let memory: ReturnType<typeof makeNoticeMemory> | undefined;
  const untold = (projectId: string, notes: ReadonlyArray<RepositorySyncNote>, now: number) =>
    (memory ??= makeNoticeMemory(NodePath.join(config.stateDir, MEMORY_FILE)))(
      projectId,
      notes,
      now,
    );

  const record = (
    turn: ProviderAdapterV2TurnInput,
    providerInstanceId: ProviderInstanceId,
    notice: {
      /** Clients colour the row by it: "repositories-behind" is not a warning. */
      readonly signal: "repositories-behind" | "repositories-synced";
      readonly title: string;
      readonly message: string;
      readonly ordinal: number;
    },
  ) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      yield* eventSink.write({
        events: [
          {
            id: yield* idAllocator.allocate.event({ threadId: turn.threadId }),
            type: "turn-item.updated",
            threadId: turn.threadId,
            runId: turn.runId,
            nodeId: turn.rootNodeId,
            providerInstanceId,
            occurredAt: now,
            payload: {
              id: idAllocator.derive.runSignalTurnItem({
                runId: turn.runId,
                signal: notice.signal,
              }),
              threadId: turn.threadId,
              runId: turn.runId,
              nodeId: turn.rootNodeId,
              providerThreadId: turn.providerThread.id,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              // Before the environment notice, imported context and the user message.
              ordinal: turn.runOrdinal * 100 + notice.ordinal,
              status: "completed",
              title: notice.title,
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "system_notice",
              message: notice.message,
            },
          },
        ],
      });
    });

  const sync = (
    turn: ProviderAdapterV2TurnInput,
    project: Project & { readonly workspaceRoot: string },
    providerInstanceId: ProviderInstanceId,
  ) =>
    Effect.gen(function* () {
      const results = yield* Effect.tryPromise((signal) =>
        projectRepositories(project, { signal }).then((paths) =>
          syncRepositories({ paths, signal }),
        ),
      ).pipe(Effect.timeoutOption(SYNC_TIMEOUT));
      const now = yield* Clock.currentTimeMillis;
      const found: ReadonlyArray<RepositorySyncNote> = Option.isNone(results)
        ? [
            {
              key: "timeout",
              level: "problem",
              text: "Repositories were still being checked after 30 seconds; the thread started anyway.",
            },
          ]
        : repositorySyncNotes(results.value);
      // A thread with its own worktree doesn't work in the project's folders, so how far
      // behind they are doesn't matter to it. An origin that is down still does.
      const ownWorktree = turn.appThread.worktreePath !== null;
      const notes = yield* Effect.promise(() =>
        untold(
          project.id,
          ownWorktree ? found.filter((note) => note.level === "problem") : found,
          now,
        ),
      );
      const problems = notes.filter((note) => note.level === "problem");
      if (problems.length > 0)
        yield* record(turn, providerInstanceId, {
          signal: "repositories-synced",
          title: "Repositories not checked",
          message: problems.map((note) => note.text).join("\n"),
          ordinal: -4,
        });
      const behind = notes.filter((note) => note.level === "behind");
      if (behind.length > 0)
        yield* record(turn, providerInstanceId, {
          signal: "repositories-behind",
          title: "Folders behind origin",
          message: behindMessage(behind),
          ordinal: -3,
        });
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Could not sync repositories", cause)));

  return <E>(
    session: ProviderAdapterV2SessionRuntime,
    read: (projectId: ProjectId) => Effect.Effect<Option.Option<Project>, E>,
    providerInstanceId: ProviderInstanceId,
  ): ProviderAdapterV2SessionRuntime => {
    const before = (turn: ProviderAdapterV2TurnInput) =>
      Effect.gen(function* () {
        const projectId = turn.appThread.projectId;
        if (!firstPassOfRun(turn.runId)) return;
        if (!takeProjectMoved(projectId) && turn.runOrdinal !== 1) return;
        const project = yield* read(projectId).pipe(
          Effect.orElseSucceed(() => Option.none<Project>()),
        );
        if (Option.isNone(project)) return;
        // "No project" and assistants hold no project repositories. What is in their folder
        // belongs to other chats, which this thread has nothing to do with.
        if (isPersonalAssistantProject(project.value)) return;
        // A project with no folder has no repositories to sync.
        const workspaceRoot = project.value.workspaceRoot;
        if (workspaceRoot === null) return;
        if (isScratchWorkspaceRoot(config.baseDir, workspaceRoot)) return;
        yield* sync(turn, { ...project.value, workspaceRoot }, providerInstanceId);
      });
    return {
      ...session,
      startTurn: (turn) => before(turn).pipe(Effect.andThen(session.startTurn(turn))),
      ...(session.prepareTurn === undefined
        ? {}
        : {
            prepareTurn: (turn: ProviderAdapterV2TurnInput) =>
              before(turn).pipe(Effect.andThen(session.prepareTurn!(turn))),
          }),
    };
  };
});
