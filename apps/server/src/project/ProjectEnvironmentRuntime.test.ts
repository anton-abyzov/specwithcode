import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  type Project,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type {
  ProviderAdapterV2SessionRuntime,
  ProviderAdapterV2TurnInput,
} from "../orchestration-v2/ProviderAdapter.ts";
import type { ProjectEnvironmentProblem } from "./ProjectEnvironmentPaths.ts";
import { makeEnvironmentRuntime, originUrlOfGitConfig } from "./ProjectEnvironmentRuntime.ts";
import { managedRepositoryFolder } from "./DeclaredRepositories.ts";
import * as ServerConfig from "../config.ts";
import { writeWorktreeSet } from "../worktreeSet.ts";
import { makeProviderFailure } from "../orchestration-v2/ProviderFailure.ts";
import { buildCodexTurnStartParams } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import { makeClaudeQueryOptions } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
const turn = () =>
  ({
    appThread: { projectId: ProjectId.make("p") },
    threadId: ThreadId.make("t"),
    runId: RunId.make("r"),
    providerThread: { id: ProviderThreadId.make("pt") },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
    message: { text: "user", attachments: [], createdBy: "user", creationSource: "web" },
    runtimePolicy: { cwd: "/main", runtimeMode: "auto", interactionMode: "default" },
  }) as unknown as ProviderAdapterV2TurnInput;
it.layer(NodeServices.layer)("project folder runtime boundary", (it) => {
  it.effect(
    "rejects ACP folder grants with actionable diagnostics before start or compaction",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "environment-acp-boundary-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "main");
        const extra = path.join(root, "extra");
        yield* fs.makeDirectory(main);
        yield* fs.makeDirectory(extra);
        const project = {
          id: ProjectId.make("p"),
          workspaceRoot: main,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            kind: "personal",
            environment: { additionalFolders: [extra], repositories: [] },
          },
        } as unknown as Project;
        let providerCalls = 0;
        const called = () => Effect.sync(() => providerCalls++);
        const wrap = yield* makeEnvironmentRuntime;
        const runtime = wrap(
          {
            driver: ProviderDriverKind.make("acpRegistry"),
            startTurn: called,
            compactThread: called,
            prepareTurn: () => called().pipe(Effect.as([])),
          } as unknown as ProviderAdapterV2SessionRuntime,
          () => Effect.succeed(Option.some(project)),
        );
        const input = { ...turn(), runtimePolicy: { ...turn().runtimePolicy, cwd: main } };
        for (const operation of [
          runtime.startTurn(input),
          runtime.compactThread!(input),
          runtime.prepareTurn!(input),
        ]) {
          const error = yield* operation.pipe(Effect.flip);
          assert.equal(error._tag, "ProviderAdapterTurnStartError");
          const failureMessage = makeProviderFailure({ cause: error }).message;
          assert.include(
            failureMessage,
            "needs Full access to use additional project folders, but this thread is set to Auto",
          );
          assert.include(failureMessage, "Full access");
          assert.notInclude(failureMessage, "ACP");
        }
        assert.equal(providerCalls, 0);
      }),
  );
  it.effect(
    "gives a thread in its own folder the project folder, where the provider takes one",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "environment-own-folder-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "main");
        const thread = path.join(root, "worktrees", "thread");
        const plain = path.join(root, "worktrees", "plain");
        for (const folder of [main, thread, plain])
          yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(
          path.join(root, "worktrees", ".thread.worktree-set.json"),
          '{"version":1,"members":[]}\n',
        );
        // Nothing is saved in Environment.
        const project = { id: ProjectId.make("p"), workspaceRoot: main } as unknown as Project;
        const wrap = yield* makeEnvironmentRuntime;
        const directories = (driver: string, cwd: string) =>
          Effect.gen(function* () {
            let seen: ReadonlyArray<string> | undefined;
            const runtime = wrap(
              {
                driver: ProviderDriverKind.make(driver),
                startTurn: (input: ProviderAdapterV2TurnInput) =>
                  Effect.sync(() => void (seen = input.projectAdditionalDirectories)),
              } as unknown as ProviderAdapterV2SessionRuntime,
              () => Effect.succeed(Option.some(project)),
            );
            yield* runtime.startTurn({
              ...turn(),
              runtimePolicy: { ...turn().runtimePolicy, cwd },
            } as ProviderAdapterV2TurnInput);
            return seen;
          });
        assert.deepEqual(yield* directories("claudeAgent", thread), [main]);
        assert.deepEqual(yield* directories("codex", thread), [main]);
        // A plain worktree and the project folder itself run as before.
        assert.isUndefined(yield* directories("claudeAgent", plain));
        assert.isUndefined(yield* directories("claudeAgent", main));
        // A provider that takes no folder still runs, without one.
        assert.isUndefined(yield* directories("opencode", thread));
      }),
  );
  it.effect("refuses a project folder that moved or went missing, naming it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs
        .makeTempDirectoryScoped({ prefix: "environment-root-moved-" })
        .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
      const main = path.join(root, "main");
      const elsewhere = path.join(root, "elsewhere");
      yield* fs.makeDirectory(elsewhere);
      yield* fs.symlink(elsewhere, main);
      const project = {
        id: ProjectId.make("p"),
        workspaceRoot: main,
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          kind: "personal",
          environment: { additionalFolders: [elsewhere], repositories: [] },
        },
      } as unknown as Project;
      let providerCalls = 0;
      const called = () => Effect.sync(() => providerCalls++);
      const wrap = yield* makeEnvironmentRuntime;
      const runtime = wrap(
        {
          driver: ProviderDriverKind.make("codex"),
          startTurn: called,
        } as unknown as ProviderAdapterV2SessionRuntime,
        () => Effect.succeed(Option.some(project)),
      );
      const input = { ...turn(), runtimePolicy: { ...turn().runtimePolicy, cwd: main } };
      const moved = yield* runtime.startTurn(input).pipe(Effect.flip);
      assert.equal((moved.cause as { code: string }).code, "folder_changed");
      assert.include((moved.cause as Error).message, `now leads to ${elsewhere}`);
      yield* fs.remove(main);
      const missing = yield* runtime.startTurn(input).pipe(Effect.flip);
      assert.equal((missing.cause as { code: string }).code, "folder_changed");
      assert.include((missing.cause as Error).message, main);
      assert.equal(providerCalls, 0);
    }),
  );
  it.effect(
    "passes canonical approvals to both supported drivers and reflects removed approvals next turn",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "environment-runtime-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "main");
        const extra = path.join(root, "extra");
        yield* fs.makeDirectory(main);
        yield* fs.makeDirectory(extra);
        const wrap = yield* makeEnvironmentRuntime;
        const received: ProviderAdapterV2TurnInput[] = [];
        let project = {
          id: ProjectId.make("p"),
          workspaceRoot: main,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: { additionalFolders: [extra], repositories: [] },
          },
        } as unknown as Project;
        for (const driver of ["codex", "claudeAgent", "muse"]) {
          const session = {
            driver: ProviderDriverKind.make(driver),
            startTurn: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input);
              }),
            prepareTurn: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input);
                return [];
              }),
            compactThread: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input);
              }),
          } as unknown as ProviderAdapterV2SessionRuntime;
          const runtime = wrap(session, () => Effect.succeed(Option.some(project)));
          yield* runtime.prepareTurn!(turn());
          yield* runtime.startTurn(turn());
          yield* runtime.compactThread!(turn());
        }
        assert.equal(received.length, 9);
        for (const input of received)
          assert.deepEqual(input.projectAdditionalDirectories, [main, extra]);
        project = {
          ...project,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: { additionalFolders: [], repositories: [] },
          },
        };
        yield* wrap(
          {
            driver: ProviderDriverKind.make("codex"),
            startTurn: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input);
              }),
          } as unknown as ProviderAdapterV2SessionRuntime,
          () => Effect.succeed(Option.some(project)),
        ).startTurn(turn());
        assert.isUndefined(received[9]?.projectAdditionalDirectories);
      }),
  );
  it.effect(
    "allows the Persi ACP coordinator's approved folders only with effective Full access",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "aide-acp-folders-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "aide"),
          first = path.join(root, "specweave"),
          second = path.join(root, "easychamp");
        yield* fs.makeDirectory(main);
        yield* fs.makeDirectory(first);
        yield* fs.makeDirectory(second);
        const project = {
          id: ProjectId.make("p"),
          workspaceRoot: main,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: { additionalFolders: [first, second], repositories: [] },
          },
        } as unknown as Project;
        const received: ProviderAdapterV2TurnInput[] = [];
        const wrap = yield* makeEnvironmentRuntime;
        const session = {
          driver: ProviderDriverKind.make("acpRegistry"),
          startTurn: (value: ProviderAdapterV2TurnInput) =>
            Effect.sync(() => {
              received.push(value);
            }),
        } as unknown as ProviderAdapterV2SessionRuntime;
        const skips: ProjectEnvironmentProblem[][] = [];
        const runtime = wrap(
          session,
          () => Effect.succeed(Option.some(project)),
          (_turn, problems) =>
            Effect.sync(() => {
              skips.push([...problems]);
            }),
        );
        const input = {
          ...turn(),
          runtimePolicy: {
            ...turn().runtimePolicy,
            cwd: main,
            runtimeMode: "full-access" as const,
          },
        };
        yield* runtime.startTurn(input);
        yield* runtime.startTurn({
          ...input,
          runtimePolicy: {
            ...input.runtimePolicy,
            approvalPolicy: "never",
            sandboxPolicy: { type: "dangerFullAccess" },
          },
        });
        assert.equal(received.length, 2);
        assert.deepEqual(received[0]?.projectAdditionalDirectories, [first, second]);
        assert.include(received[0]!.message.text, JSON.stringify([first, second]));
        assert.isTrue(received[0]!.message.text.endsWith("\n\nuser"));
        assert.deepEqual(received[0]!.message.attachments, input.message.attachments);
        for (const override of [
          { runtimeMode: "approval-required" as const },
          { interactionMode: "plan" as const },
          { approvalPolicy: "on-request" },
          { approvalPolicy: "never", sandboxPolicy: { type: "readOnly" } },
          { sandboxPolicy: { type: "workspaceWrite", writableRoots: [first, second] } },
          { sandboxPolicy: { type: "externalSandbox" } },
          { sandboxPolicy: { type: "unknown" } },
          { sandboxPolicy: null },
          { approvalPolicy: null },
        ]) {
          const error = yield* runtime
            .startTurn({ ...input, runtimePolicy: { ...input.runtimePolicy, ...override } })
            .pipe(Effect.flip);
          assert.equal(error._tag, "ProviderAdapterTurnStartError");
          assert.equal((error.cause as { code: string }).code, "unsupported_provider");
        }
        assert.equal(received.length, 2);
        yield* fs.remove(second, { recursive: true });
        yield* fs.symlink(first, second);
        // A folder that now leads elsewhere is skipped and named, never followed or fatal.
        assert.deepEqual(skips, []);
        yield* runtime.startTurn(input);
        assert.equal(received.length, 3);
        assert.deepEqual(received[2]?.projectAdditionalDirectories, [first]);
        assert.deepEqual(skips, [
          [{ kind: "folder", path: second, reason: "moved", resolvedPath: first }],
        ]);
      }),
  );
  it.effect(
    "allows Antigravity under full access and explains exact missing permissions when restricted",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "persi-antigravity-folders-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "persi");
        const extra = path.join(root, "approved");
        yield* fs.makeDirectory(main);
        yield* fs.makeDirectory(extra);
        const project = {
          id: ProjectId.make("p"),
          workspaceRoot: main,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: { additionalFolders: [extra], repositories: [] },
          },
        } as unknown as Project;
        const received: ProviderAdapterV2TurnInput[] = [];
        const bound: (readonly string[])[] = [];
        const wrap = yield* makeEnvironmentRuntime;
        const runtime = wrap(
          {
            driver: ProviderDriverKind.make("antigravity"),
            bindProjectFolders: (value: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                bound.push(value.projectAdditionalDirectories ?? []);
                return value.providerThread;
              }),
            startTurn: (value: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(value);
              }),
          } as unknown as ProviderAdapterV2SessionRuntime,
          () => Effect.succeed(Option.some(project)),
        );
        const input = {
          ...turn(),
          runtimePolicy: {
            ...turn().runtimePolicy,
            cwd: main,
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
          },
        };
        yield* runtime.bindProjectFolders!({ ...input, projectAdditionalDirectories: [root] });
        const refused = yield* runtime.bindProjectFolders!({
          ...input,
          runtimePolicy: { ...input.runtimePolicy, runtimeMode: "approval-required" },
        }).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(refused));
        assert.deepEqual(bound, [[extra]]);
        yield* runtime.startTurn(input);
        yield* runtime.startTurn({
          ...input,
          runtimePolicy: {
            ...input.runtimePolicy,
            approvalPolicy: "never",
            sandboxPolicy: { type: "dangerFullAccess" },
          },
        });
        assert.equal(received.length, 2);
        assert.deepEqual(received[0]?.projectAdditionalDirectories, [extra]);
        assert.include(received[0]!.message.text, JSON.stringify([extra]));
        assert.isTrue(received[0]!.message.text.endsWith("\n\nuser"));

        const supervisedError = yield* runtime
          .startTurn({
            ...input,
            runtimePolicy: { ...input.runtimePolicy, runtimeMode: "approval-required" },
          })
          .pipe(Effect.flip);
        assert.equal(supervisedError._tag, "ProviderAdapterTurnStartError");
        assert.equal((supervisedError.cause as { code: string }).code, "unsupported_provider");
        assert.include(
          (supervisedError.cause as { detail?: string }).detail ?? "",
          "Antigravity needs Full access",
        );
        assert.include(
          (supervisedError.cause as { detail?: string }).detail ?? "",
          "set to Supervised",
        );
        assert.notInclude((supervisedError.cause as { detail?: string }).detail ?? "", "ACP");

        const planError = yield* runtime
          .startTurn({
            ...input,
            runtimePolicy: { ...input.runtimePolicy, interactionMode: "plan" },
          })
          .pipe(Effect.flip);
        assert.include(
          (planError.cause as { detail?: string }).detail ?? "",
          "while Plan mode is on",
        );

        const overrideError = yield* runtime
          .startTurn({
            ...input,
            runtimePolicy: {
              ...input.runtimePolicy,
              approvalPolicy: "on-request",
              sandboxPolicy: { type: "readOnly" },
            },
          })
          .pipe(Effect.flip);
        assert.include(
          (overrideError.cause as { detail?: string }).detail ?? "",
          "approval override is set to Ask on request",
        );
        assert.include(
          (overrideError.cause as { detail?: string }).detail ?? "",
          "sandbox override is set to Read only",
        );
        assert.equal(received.length, 2);
      }),
  );
  it.effect(
    "fails closed for unsupported providers and missing projects, skips moved symlinks",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "environment-boundary-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "main");
        const extra = path.join(root, "extra");
        yield* fs.makeDirectory(main);
        yield* fs.makeDirectory(extra);
        const wrap = yield* makeEnvironmentRuntime;
        let called = 0;
        const session = {
          driver: ProviderDriverKind.make("grok"),
          startTurn: () =>
            Effect.sync(() => {
              called++;
            }),
        } as unknown as ProviderAdapterV2SessionRuntime;
        const project = {
          id: ProjectId.make("p"),
          workspaceRoot: main,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: { additionalFolders: [extra], repositories: [] },
          },
        } as unknown as Project;
        const runtime = wrap(session, () => Effect.succeed(Option.some(project)));
        assert.equal(
          (yield* runtime.startTurn(turn()).pipe(Effect.flip))._tag,
          "ProviderAdapterTurnStartError",
        );
        yield* fs.remove(extra, { recursive: true });
        yield* fs.symlink(main, extra);
        const skipped: ProjectEnvironmentProblem[] = [];
        const seen: ProviderAdapterV2TurnInput[] = [];
        yield* wrap(
          {
            ...session,
            driver: ProviderDriverKind.make("codex"),
            startTurn: (value: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                seen.push(value);
              }),
          },
          () => Effect.succeed(Option.some(project)),
          (_turn, problems) =>
            Effect.sync(() => {
              skipped.push(...problems);
            }),
        ).startTurn(turn());
        assert.deepEqual(seen[0]?.projectAdditionalDirectories, [main]);
        assert.deepEqual(skipped, [
          { kind: "folder", path: extra, reason: "moved", resolvedPath: main },
        ]);
        assert.equal(
          (yield* wrap(session, () => Effect.succeed(Option.none()))
            .startTurn(turn())
            .pipe(Effect.flip))._tag,
          "ProviderAdapterTurnStartError",
        );
        assert.equal(called, 0);
      }),
  );
  it.effect(
    "grants the configured umbrella beside a worktree and refuses unsupported drivers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "environment-worktree-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        const main = path.join(root, "umbrella");
        const worktree = path.join(root, "worktree");
        yield* fs.makeDirectory(main);
        yield* fs.makeDirectory(worktree);
        const wrap = yield* makeEnvironmentRuntime;
        const seen: ProviderAdapterV2TurnInput[] = [];
        const project = {
          id: ProjectId.make("p"),
          workspaceRoot: main,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: {
              additionalFolders: [],
              repositories: [
                { id: "code", url: "https://github.com/synthetic/code", localPath: main },
              ],
            },
          },
        } as unknown as Project;
        const input = { ...turn(), runtimePolicy: { ...turn().runtimePolicy, cwd: worktree } };
        const session = {
          driver: ProviderDriverKind.make("codex"),
          startTurn: (value: ProviderAdapterV2TurnInput) =>
            Effect.sync(() => {
              seen.push(value);
            }),
        } as unknown as ProviderAdapterV2SessionRuntime;
        yield* wrap(session, () => Effect.succeed(Option.some(project))).startTurn(input);
        assert.equal(seen[0]?.runtimePolicy.cwd, worktree);
        assert.deepEqual(seen[0]?.projectAdditionalDirectories, [main]);
        const unsupported = wrap({ ...session, driver: ProviderDriverKind.make("grok") }, () =>
          Effect.succeed(Option.some(project)),
        );
        assert.equal(
          (yield* unsupported.startTurn(input).pipe(Effect.flip))._tag,
          "ProviderAdapterTurnStartError",
        );
        const external = wrap(session, () => Effect.succeed(Option.some(project)));
        assert.equal(
          (yield* external
            .startTurn({
              ...input,
              runtimePolicy: { ...input.runtimePolicy, sandboxPolicy: { type: "externalSandbox" } },
            })
            .pipe(Effect.flip))._tag,
          "ProviderAdapterTurnStartError",
        );
        assert.equal(seen.length, 1);
      }),
  );
  it.effect(
    "keeps a project attached through a linked parent running after its thread gains a repository",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "environment-linked-parent-" })
          .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
        // The project was attached as home/project, and home has always been a link.
        const real = path.join(root, "disk", "project");
        yield* fs.makeDirectory(real, { recursive: true });
        yield* fs.symlink(path.join(root, "disk"), path.join(root, "home"));
        const attached = path.join(root, "home", "project");
        const threadFolder = path.join(root, "threads", "one");
        yield* fs.makeDirectory(threadFolder, { recursive: true });
        const project = {
          id: ProjectId.make("p"),
          workspaceRoot: attached,
          workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        } as unknown as Project;
        const received: ProviderAdapterV2TurnInput[] = [];
        const wrap = yield* makeEnvironmentRuntime;
        const runtime = wrap(
          {
            driver: ProviderDriverKind.make("codex"),
            startTurn: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input);
              }),
          } as unknown as ProviderAdapterV2SessionRuntime,
          () => Effect.succeed(Option.some(project)),
        );
        const input = { ...turn(), runtimePolicy: { ...turn().runtimePolicy, cwd: threadFolder } };
        yield* runtime.startTurn(input);
        assert.equal(received[0]?.projectAdditionalDirectories, undefined);
        // Adding a repository writes the thread folder's manifest, which turns the check on.
        yield* writeWorktreeSet(threadFolder, [{ repository: attached, relativePath: "" }]);
        yield* runtime.startTurn(input);
        assert.deepEqual(received[1]?.projectAdditionalDirectories, [real]);
      }),
  );

  it.effect("follows a linked project folder with approvals only on a saved repository", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs
        .makeTempDirectoryScoped({ prefix: "environment-linked-saved-" })
        .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
      const real = path.join(root, "disk", "project");
      const clone = path.join(real, "service");
      yield* fs.makeDirectory(path.join(clone, ".git"), { recursive: true });
      const origin = (url: string) =>
        fs.writeFileString(
          path.join(clone, ".git", "config"),
          `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n`,
        );
      yield* origin("git@github.com:synthetic/service.git");
      yield* fs.symlink(path.join(root, "disk"), path.join(root, "home"));
      const attached = path.join(root, "home", "project");
      const saved = (localPath: string) =>
        ({
          id: ProjectId.make("p"),
          workspaceRoot: attached,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            environment: {
              additionalFolders: [],
              repositories: [
                { id: "service", url: "https://github.com/synthetic/service", localPath },
              ],
            },
          },
        }) as unknown as Project;
      let project = saved(path.join(attached, "service"));
      const received: ProviderAdapterV2TurnInput[] = [];
      const wrap = yield* makeEnvironmentRuntime;
      const runtime = wrap(
        {
          driver: ProviderDriverKind.make("codex"),
          startTurn: (input: ProviderAdapterV2TurnInput) =>
            Effect.sync(() => {
              received.push(input);
            }),
        } as unknown as ProviderAdapterV2SessionRuntime,
        () => Effect.succeed(Option.some(project)),
      );
      const input = { ...turn(), runtimePolicy: { ...turn().runtimePolicy, cwd: attached } };
      // The saved repository is really inside where the folder leads: the turn runs there,
      // and nothing beyond the folder itself is granted.
      yield* runtime.startTurn(input);
      assert.deepEqual(received[0]?.projectAdditionalDirectories, [real]);
      // Another repository at that place vouches for nothing.
      yield* origin("https://github.com/synthetic/other");
      const other = yield* runtime.startTurn(input).pipe(Effect.flip);
      assert.equal((other.cause as { code: string }).code, "folder_changed");
      // Nor does a saved repository kept outside the project folder.
      yield* origin("https://github.com/synthetic/service");
      project = saved(path.join(root, "disk", "elsewhere"));
      const outside = yield* runtime.startTurn(input).pipe(Effect.flip);
      assert.equal((outside.cause as { code: string }).code, "folder_changed");
      assert.equal(received.length, 1);
      // A checkout whose `.git` is a link to another repository's vouches for nothing.
      project = saved(path.join(attached, "service"));
      const donor = path.join(root, "disk", "donor");
      yield* fs.rename(path.join(clone, ".git"), donor);
      yield* fs.symlink(donor, path.join(clone, ".git"));
      const linked = yield* runtime.startTurn(input).pipe(Effect.flip);
      assert.equal((linked.cause as { code: string }).code, "folder_changed");
      // A saved repository with no folder of its own is looked for at the app's place for it.
      project = saved(null as never);
      const unset = yield* runtime.startTurn(input).pipe(Effect.flip);
      assert.equal((unset.cause as { code: string }).code, "folder_changed");
      const kept = path.join(real, ".studio-repositories", "service", ".git");
      yield* fs.makeDirectory(kept, { recursive: true });
      yield* fs.writeFileString(
        path.join(kept, "config"),
        '[Remote "origin"]\n\tURL = "https://github.com/synthetic/service.git" ; ours\n',
      );
      yield* runtime.startTurn(input);
      assert.equal(received.length, 2);
    }),
  );

  it.effect("never follows a linked project folder into a folder the app protects", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs
        .makeTempDirectoryScoped({ prefix: "environment-linked-protected-" })
        .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
      // The registered folder was replaced by a link to the top of the disk.
      const attached = path.join(root, "project");
      yield* fs.symlink(path.parse(root).root, attached);
      const threadFolder = path.join(root, "threads", "one");
      yield* fs.makeDirectory(threadFolder, { recursive: true });
      yield* writeWorktreeSet(threadFolder, [{ repository: attached, relativePath: "" }]);
      const received: ProviderAdapterV2TurnInput[] = [];
      const wrap = yield* makeEnvironmentRuntime;
      const runtime = wrap(
        {
          driver: ProviderDriverKind.make("codex"),
          startTurn: (input: ProviderAdapterV2TurnInput) =>
            Effect.sync(() => {
              received.push(input);
            }),
        } as unknown as ProviderAdapterV2SessionRuntime,
        () =>
          Effect.succeed(
            Option.some({
              id: ProjectId.make("p"),
              workspaceRoot: attached,
              workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            } as unknown as Project),
          ),
      );
      const refused = yield* runtime
        .startTurn({ ...turn(), runtimePolicy: { ...turn().runtimePolicy, cwd: threadFolder } })
        .pipe(Effect.flip);
      assert.equal((refused.cause as { code: string }).code, "folder_changed");
      assert.equal(received.length, 0);
    }),
  );

  it("reads a clone's origin as Git writes it", () => {
    assert.equal(
      originUrlOfGitConfig('[core]\n\tbare = false\n[remote "origin"]\n\turl = git@host:a/b.git\n'),
      "git@host:a/b.git",
    );
    assert.equal(
      originUrlOfGitConfig('[REMOTE "origin"]\n  Url = "https://host/a/b" # note\n'),
      "https://host/a/b",
    );
    assert.equal(
      originUrlOfGitConfig('[remote "origin"]\n\turl = https://host/a/b ; note\n'),
      "https://host/a/b",
    );
    // Subsection names keep their case, and another remote is not the origin.
    assert.equal(originUrlOfGitConfig('[remote "Origin"]\n\turl = https://host/a/b\n'), null);
    assert.equal(originUrlOfGitConfig('[remote "fork"]\n\turl = https://host/a/b\n'), null);
  });

  it.effect("lets a worktree of the app's own clone commit into that clone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs
        .makeTempDirectoryScoped({ prefix: "environment-managed-clone-" })
        .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
      const main = path.join(root, "main");
      const baseDir = path.join(root, "data");
      const managed = managedRepositoryFolder(baseDir, "p", {
        key: "github.com/synthetic/app",
        name: "synthetic/app",
        path: "repositories/synthetic/app",
      });
      const threadFolder = path.join(root, "threads", "one");
      // Another project's clone, and a link out of this project's clones: neither is opened.
      const theirs = managedRepositoryFolder(baseDir, "q", {
        key: "github.com/synthetic/app",
        name: "synthetic/app",
        path: "repositories/synthetic/app",
      });
      const link = managedRepositoryFolder(baseDir, "p", {
        key: "github.com/synthetic/link",
        name: "synthetic/link",
        path: "link",
      });
      yield* fs.makeDirectory(main);
      yield* fs.makeDirectory(managed, { recursive: true });
      yield* fs.makeDirectory(theirs, { recursive: true });
      yield* fs.makeDirectory(path.join(root, "unrelated"));
      yield* fs.makeDirectory(path.dirname(link), { recursive: true });
      yield* fs.symlink(path.join(root, "unrelated"), link);
      yield* fs.makeDirectory(threadFolder, { recursive: true });
      yield* writeWorktreeSet(threadFolder, [
        { repository: main, relativePath: "" },
        { repository: managed, relativePath: "app" },
        { repository: theirs, relativePath: "theirs" },
        { repository: link, relativePath: "link" },
        { repository: path.join(root, "unrelated"), relativePath: "unrelated" },
      ]);
      const project = {
        id: ProjectId.make("p"),
        workspaceRoot: main,
        workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      } as unknown as Project;
      const received: ProviderAdapterV2TurnInput[] = [];
      const wrap = yield* makeEnvironmentRuntime.pipe(
        Effect.provideService(ServerConfig.ServerConfig, { baseDir } as never),
      );
      const runtime = wrap(
        {
          driver: ProviderDriverKind.make("codex"),
          startTurn: (input: ProviderAdapterV2TurnInput) =>
            Effect.sync(() => {
              received.push(input);
            }),
        } as unknown as ProviderAdapterV2SessionRuntime,
        () => Effect.succeed(Option.some(project)),
      );
      yield* runtime.startTurn({
        ...turn(),
        runtimePolicy: { ...turn().runtimePolicy, cwd: threadFolder },
      });
      assert.deepEqual(received[0]?.projectAdditionalDirectories, [main, managed]);
      // A single worktree of the clone (a launch naming one repository) has no manifest:
      // its `.git` file names the clone.
      const single = path.join(root, "threads", "two");
      yield* fs.makeDirectory(single, { recursive: true });
      yield* fs.writeFileString(
        path.join(single, ".git"),
        `gitdir: ${path.join(managed, ".git", "worktrees", "two")}\n`,
      );
      yield* runtime.startTurn({
        ...turn(),
        runtimePolicy: { ...turn().runtimePolicy, cwd: single },
      });
      assert.deepEqual(received[1]?.projectAdditionalDirectories, [main, managed]);
      // A relative pointer (`worktree.useRelativePaths`) names the same clone.
      yield* fs.writeFileString(
        path.join(single, ".git"),
        `gitdir: ${path.relative(single, path.join(managed, ".git", "worktrees", "two"))}\n`,
      );
      yield* runtime.startTurn({
        ...turn(),
        runtimePolicy: { ...turn().runtimePolicy, cwd: single },
      });
      assert.deepEqual(received[2]?.projectAdditionalDirectories, [main, managed]);
      // A worktree of any other checkout runs as it did.
      yield* fs.writeFileString(
        path.join(single, ".git"),
        `gitdir: ${path.join(theirs, ".git", "worktrees", "two")}\n`,
      );
      yield* runtime.startTurn({
        ...turn(),
        runtimePolicy: { ...turn().runtimePolicy, cwd: single },
      });
      assert.equal(received[3]?.projectAdditionalDirectories, undefined);
    }),
  );

  it.effect("rejects a replaced primary folder before passing any grant to an adapter", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs
        .makeTempDirectoryScoped({ prefix: "environment-main-identity-" })
        .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
      const main = path.join(root, "main");
      const outside = path.join(root, "outside");
      yield* fs.makeDirectory(main);
      yield* fs.makeDirectory(outside);
      const project = {
        id: ProjectId.make("p"),
        workspaceRoot: main,
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          environment: {
            additionalFolders: [],
            repositories: [
              { id: "repo", url: "https://github.com/synthetic/repo", localPath: null },
            ],
          },
        },
      } as unknown as Project;
      yield* fs.rename(main, path.join(root, "retained-main"));
      yield* fs.symlink(outside, main);
      let calls = 0;
      const wrap = yield* makeEnvironmentRuntime;
      const runtime = wrap(
        {
          driver: ProviderDriverKind.make("codex"),
          startTurn: () =>
            Effect.sync(() => {
              calls++;
            }),
        } as unknown as ProviderAdapterV2SessionRuntime,
        () => Effect.succeed(Option.some(project)),
      );
      assert.equal(
        (yield* runtime.startTurn(turn()).pipe(Effect.flip))._tag,
        "ProviderAdapterTurnStartError",
      );
      assert.equal(calls, 0);
    }),
  );
});
it.effect("Codex writable-root grants preserve approval, sandbox and network restrictions", () =>
  Effect.gen(function* () {
    const input = {
      nativeThreadId: "native",
      codexInput: [{ type: "text" as const, text: "test" }],
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      projectAdditionalDirectories: ["/extra"],
      runtimePolicy: {
        cwd: "/main",
        runtimeMode: "auto-accept-edits" as const,
        interactionMode: "default" as const,
        sandboxPolicy: {
          type: "workspaceWrite",
          writableRoots: ["/existing"],
          networkAccess: false,
        },
      },
    };
    const params = yield* buildCodexTurnStartParams(input);
    assert.deepEqual(params.sandboxPolicy, {
      type: "workspaceWrite",
      writableRoots: ["/existing", "/main", "/extra"],
      networkAccess: false,
    });
    assert.equal(params.approvalPolicy, "on-request");
    const readonly = yield* buildCodexTurnStartParams({
      ...input,
      runtimePolicy: {
        ...input.runtimePolicy,
        sandboxPolicy: { type: "readOnly", networkAccess: false },
      },
    });
    assert.deepEqual(readonly.sandboxPolicy, { type: "readOnly", networkAccess: false });
  }),
);
it("Claude SDK receives additional project folders alongside cwd and attachment access", () => {
  const options = makeClaudeQueryOptions({
    nativeThreadId: "native",
    resume: false,
    cwd: "/main",
    attachmentsDir: "/attachments",
    projectAdditionalDirectories: ["/extra"],
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
    },
  });
  assert.deepEqual(options.additionalDirectories, ["/extra", "/main", "/attachments"]);
});

it.layer(NodeServices.layer)("logical coordinator runtime fence", (it) => {
  it.effect(
    "blocks native start and compaction after transfer while allowing acknowledged source workers",
    () =>
      Effect.gen(function* () {
        const wrap = yield* makeEnvironmentRuntime;
        let state: "transferring" | "transferred" = "transferring";
        const received: string[] = [];
        const runtime = wrap(
          {
            driver: "codex",
            startTurn: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input.threadId);
              }),
            compactThread: (input: ProviderAdapterV2TurnInput) =>
              Effect.sync(() => {
                received.push(input.threadId);
              }),
          } as unknown as ProviderAdapterV2SessionRuntime,
          () =>
            Effect.succeed(
              Option.some({
                id: ProjectId.make("p"),
                workspaceRoot: "/main",
                workspaceSettings: {
                  ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                  coordinatorThreadId: ThreadId.make("t"),
                  coordinatorBinding: { epoch: 0, state },
                },
              } as Project),
            ),
        );
        for (const phase of ["transferring", "transferred"] as const) {
          state = phase;
          assert.isTrue(Exit.isFailure(yield* Effect.exit(runtime.startTurn(turn()))));
          assert.isTrue(Exit.isFailure(yield* Effect.exit(runtime.compactThread!(turn()))));
        }
        assert.deepEqual(received, []);
        const worker = { ...turn(), threadId: ThreadId.make("worker") };
        yield* runtime.startTurn(worker);
        yield* runtime.compactThread!(worker);
        assert.deepEqual(received, ["worker", "worker"]);
        state = "transferring";
        assert.isTrue(Exit.isFailure(yield* Effect.exit(runtime.startTurn(worker))));
      }),
  );
});
