// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import { createPendingAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  ProjectWorkspaceError,
  SERVICE_UPDATE_IN_PROGRESS_MESSAGE,
  type Project,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Coordinator from "./ProjectCoordinatorService.ts";
import * as Workspace from "./ProjectWorkspaceService.ts";
import * as Projects from "./ProjectService.ts";
import * as Launch from "../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../serverSettings.ts";
import * as Providers from "../provider/ProviderRegistry.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import { provider } from "../studio/fixtures.ts";
import { OrchestratorDispatchError } from "../orchestration-v2/Orchestrator.ts";
import { ServiceUpdateInProgressError } from "../serviceUpdate/ServiceUpdateHold.ts";
import { UnopenableHolds, UsageLimitHolds } from "../orchestration-v2/UnopenableHolds.ts";
import { takeCapacityRecheck } from "../studio/Capacity.ts";

const id = ProjectId.make("project:coordinator");
const commandId = CommandId.make("request:one");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "sonnet" };
const fixture = (afterCoordinatorLaunch: Effect.Effect<void> = Effect.void) => {
  let providers: ReadonlyArray<ServerProvider> = [provider("claude", "claudeAgent")];
  let serverSettings = DEFAULT_SERVER_SETTINGS;
  let project: Project = {
    id,
    title: "Project",
    workspaceRoot: "/tmp/fixture",
    repositoryIdentity: null,
    defaultModelSelection: model,
    defaultThreadEnvMode: null,
    autoPull: false,
    projectIcon: null,
    faviconPath: null,
    scripts: [],
    createdAt: "2026-10-09T00:00:00Z",
    updatedAt: "2026-10-09T00:00:00Z",
    deletedAt: null,
    workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS },
  };
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>();
  const launches: Launch.ThreadLaunchInput[] = [];
  const sends: Parameters<Threads.ThreadManagementService["Service"]["sendToThread"]>[0][] = [];
  const receipts = new Set<string>();
  // With `honest`, the mocks below keep no receipts of their own: every dispatch is counted
  // and its event is what `readByCommandId` returns, as the real sink does.
  let honest = false;
  const dispatched: Array<{ commandId: string; event: unknown }> = [];
  const runs: OrchestrationV2Run[] = [];
  const turnItems: Array<{
    type: string;
    text?: string;
    failure?: { class: string; message?: string };
  }> = [];
  const updates: Projects.ProjectUpdateInput[] = [];
  let sendFailure: unknown = null;
  const refreshes: string[] = [];
  let onRefresh: (instanceId: string) => void = () => {};
  const dependencies = Layer.mergeAll(
    Layer.mock(EventSink.EventSinkV2)({
      readByCommandId: ({ commandId: wanted }) =>
        Stream.suspend(() =>
          Stream.fromIterable(
            dispatched
              .filter((entry) => entry.commandId === wanted)
              .map((entry) => entry.event) as never[],
          ),
        ),
    }),
    Layer.mock(Projects.ProjectService)({
      getById: () => Effect.sync(() => (project.deletedAt ? Option.none() : Option.some(project))),
      update: (input) =>
        Effect.sync(() => {
          updates.push(input);
          const previous = project.workspaceSettings ?? DEFAULT_PROJECT_WORKSPACE_SETTINGS;
          const { expectedRevision: _expected, ...patch } = input.workspaceSettings ?? {};
          project = {
            ...project,
            workspaceSettings: {
              ...previous,
              ...Object.fromEntries(
                Object.entries(patch).filter(([, value]) => value !== undefined),
              ),
              coordinatorThreadId: input.coordinatorThreadId ?? previous.coordinatorThreadId,
              revision: previous.revision + 1,
            },
          };
          return project;
        }),
    }),
    Layer.mock(Workspace.ProjectWorkspaceService)({
      assertAdmission: () =>
        Effect.suspend(() =>
          project.deletedAt ||
          project.workspaceSettings?.paused ||
          project.workspaceSettings?.archived
            ? Effect.fail(
                new ProjectWorkspaceError({
                  projectId: id,
                  code: project.deletedAt
                    ? "not_found"
                    : project.workspaceSettings?.paused
                      ? "paused"
                      : "archived",
                }),
              )
            : Effect.void,
        ),
      readWorkspace: () =>
        Effect.sync(() => ({
          settings: project.workspaceSettings!,
          memory: { files: [], totalBytes: 0 },
        })),
    }),
    Layer.mock(Threads.ThreadManagementService)({
      getThreadShell: (threadId) => Effect.sync(() => shells.get(threadId) ?? null),
      sendToThread: (input) =>
        sendFailure !== null
          ? (Effect.fail(sendFailure) as never)
          : honest
            ? Effect.gen(function* () {
                // A dispatch takes a moment: a second one racing it must wait its turn.
                yield* Effect.yieldNow;
                yield* Effect.yieldNow;
                sends.push(input);
                dispatched.push({
                  commandId: input.commandId,
                  event: {
                    event: {
                      type: "message.updated",
                      threadId: input.threadId,
                      payload: {
                        id: input.messageId,
                        threadId: input.threadId,
                        text: input.text,
                        senderThreadId: input.senderThreadId,
                        createdBy: "user",
                      },
                    },
                  },
                });
                return {
                  message: { attachments: input.attachments },
                } as Threads.ThreadManagementSendResult;
              })
            : Effect.sync(() => {
                if (!receipts.has(input.commandId)) {
                  receipts.add(input.commandId);
                  sends.push(input);
                }
                return {
                  message: { attachments: input.attachments },
                } as Threads.ThreadManagementSendResult;
              }),
    }),
    Layer.mock(Launch.ThreadLaunchService)({
      launch: (input) =>
        Effect.sync(() => {
          launches.push(input);
          const threadId = input.threadId!;
          shells.set(threadId, {
            ...liveThreadShell(threadId, { activeRunId: null }),
            projectId: id,
          });
          return { threadId, resumed: false } as Launch.ThreadLaunchResult;
        }).pipe(Effect.tap(() => afterCoordinatorLaunch)),
    }),
    Layer.mock(Settings.ServerSettingsService)({
      getSettings: Effect.sync(() => serverSettings),
    }),
    Layer.mock(Providers.ProviderRegistry)({
      getProviders: Effect.sync(() => providers),
      refreshInstance: (instanceId, options) =>
        Effect.sync(() => {
          refreshes.push(options?.fresh ? `${instanceId}:fresh` : instanceId);
          onRefresh(instanceId);
          return providers;
        }),
    }),
    Layer.mock(ProjectionStore.ProjectionStoreV2)({
      getThreadRecords: (() => Effect.sync(() => ({ runs, turnItems }))) as never,
    }),
  ).pipe(
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "project-coordinator-test-" }),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return {
    dependencies,
    updates,
    launches,
    sends,
    shells,
    runs,
    turnItems,
    refreshes,
    setOnRefresh: (next: (instanceId: string) => void) => {
      onRefresh = next;
    },
    get project() {
      return project;
    },
    setProject: (patch: Partial<Project>) => {
      project = { ...project, ...patch };
    },
    setProviders: (next: ReadonlyArray<ServerProvider>) => {
      providers = next;
    },
    setSettings: (patch: Partial<ServerSettings>) => {
      serverSettings = { ...serverSettings, ...patch };
    },
    /** Dispatches are counted as they are; only the service's own checks stop a repeat. */
    countEveryDispatch: () => {
      honest = true;
    },
    setSendFailure: (failure: unknown) => {
      sendFailure = failure;
    },
  };
};

const readyWithUsage = (
  instance: string,
  driver: string,
  usedPercent: number,
  checkedAt = "2026-10-13T00:00:00Z",
): ServerProvider => ({
  ...provider(instance, driver),
  models: [
    {
      slug: `${driver}-model`,
      name: "Default",
      isCustom: false,
      isDefault: true,
      capabilities: null,
    },
  ],
  usageLimits: {
    checkedAt,
    windows: [
      {
        id: "session",
        kind: "session",
        label: "Session",
        usedPercent,
        resetsAt: "2099-01-01T00:00:00Z",
      },
    ],
  },
});

it.effect("keeps coordinator usage fallback inside the project's approved folder support", () =>
  Effect.gen(function* () {
    const f = fixture();
    // A usage fallback only trusts a read taken within the last few minutes.
    const observedAt = DateTime.formatIso(yield* DateTime.now);
    const native = readyWithUsage("claude", "claudeAgent", 100, observedAt);
    const copilot = readyWithUsage("copilot", "acpRegistry", 10, observedAt);
    const codex = readyWithUsage("codex", "codex", 20, observedAt);
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
        environment: { additionalFolders: ["/approved-a", "/approved-b"], repositories: [] },
      },
    });
    f.setSettings({
      ...DEFAULT_SERVER_SETTINGS,
      threadModelMode: "model",
      providerLimitAction: "switch",
      providerLimitSwitchAtPercent: 95,
    });
    f.setProviders([native, copilot, codex]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      // An existing fallback on ACP must not be kept when the saved model is full.
      f.shells.set(threadId, {
        ...f.shells.get(threadId)!,
        modelSelection: { instanceId: copilot.instanceId, model: "opus" },
        runtimeMode: "approval-required",
      });
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:compatible-fallback"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual({
        instanceId: codex.instanceId,
        model: "codex-model",
      });
      expect(f.project.workspaceSettings?.coordinatorModelSelection).toEqual(model);
      // Without compatible headroom, keep the native choice instead of choosing ACP.
      f.setProviders([native, copilot]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:no-compatible-fallback"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
      expect(f.project.workspaceSettings?.coordinatorModelSelection).toEqual(model);
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
  }),
);

it.effect(
  "accepts an explicit switch to Antigravity on a full-access personal coordinator only",
  () =>
    Effect.gen(function* () {
      const f = fixture();
      const threadId = ThreadId.make("existing-coordinator");
      const codex = readyWithUsage("codex", "codex", 10);
      const target = readyWithUsage("antigravity", "antigravity", 10);
      const saved = { instanceId: target.instanceId, model: "antigravity-model" };
      const shell = {
        ...liveThreadShell(threadId),
        projectId: id,
        modelSelection: { instanceId: codex.instanceId, model: "codex-model" },
        interactionMode: "default" as const,
      };
      f.setProviders([codex, target]);
      f.setProject({
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          kind: "personal",
          narrowConversations: true,
          reach: "all",
          coordinatorThreadId: threadId,
          coordinatorModelSelection: saved,
          environment: { additionalFolders: ["/approved"], repositories: [] },
        },
      });
      yield* Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        f.shells.set(threadId, { ...shell, runtimeMode: "full-access" });
        yield* service.send({ projectId: id, commandId, prompt: "Next" });
        expect(f.sends.at(-1)?.modelSelection).toEqual(saved);
        f.shells.set(threadId, { ...shell, runtimeMode: "approval-required" });
        const error = yield* service
          .send({
            projectId: id,
            commandId: CommandId.make("request:restricted"),
            prompt: "Next",
          })
          .pipe(Effect.flip);
        expect(error.code).toBe("unsupported_provider");
        expect(error.message).toContain("Supervised");
        expect(f.sends).toHaveLength(1);
        expect(f.project.workspaceSettings?.coordinatorModelSelection).toEqual(saved);
        expect(f.updates).toHaveLength(0);
      }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provide(f.dependencies))));
    }),
);

it.effect("rejects incompatible saved or active ACP after coordinator selection recovery", () =>
  Effect.gen(function* () {
    for (const saved of [{ instanceId: ProviderInstanceId.make("copilot"), model: "opus" }, null]) {
      const f = fixture();
      const threadId = ThreadId.make("existing-coordinator");
      const current =
        saved === null
          ? { instanceId: ProviderInstanceId.make("copilot"), model: "opus" }
          : { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
      f.shells.set(threadId, {
        ...liveThreadShell(threadId),
        projectId: id,
        modelSelection: current,
        runtimeMode: "approval-required",
      });
      f.setProject({
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          coordinatorThreadId: threadId,
          coordinatorModelSelection: saved,
          environment: { additionalFolders: ["/approved"], repositories: [] },
        },
      });
      f.setProviders([
        readyWithUsage("copilot", "acpRegistry", 10),
        readyWithUsage("codex", "codex", 20),
      ]);
      yield* Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        const error = yield* service
          .send({ projectId: id, commandId, prompt: "Next" })
          .pipe(Effect.flip);
        expect(error.code).toBe("unsupported_provider");
        expect(error.message).toContain("Codex, Claude or Muse Code");
        expect(f.sends).toHaveLength(0);
        expect(f.launches).toHaveLength(0);
        expect(f.updates).toHaveLength(0);
        expect(f.project.workspaceSettings?.coordinatorModelSelection).toEqual(saved);
      }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
    }
  }),
);

it.effect(
  "chooses a compatible automatic coordinator default without overriding a saved ACP choice",
  () =>
    Effect.gen(function* () {
      for (const explicit of [false, true]) {
        const f = fixture();
        const copilot = readyWithUsage("copilot", "acpRegistry", 10);
        const codex = readyWithUsage("codex", "codex", 20);
        const saved = explicit ? { instanceId: copilot.instanceId, model: "opus" } : null;
        f.setSettings({ defaultRuntimeMode: "approval-required" });
        f.setProject({
          defaultModelSelection: null,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            coordinatorModelSelection: saved,
            environment: { additionalFolders: ["/approved"], repositories: [] },
          },
        });
        f.setProviders([copilot, codex]);
        yield* Effect.gen(function* () {
          const service = yield* Coordinator.ProjectCoordinatorService;
          if (explicit) {
            const error = yield* service.start({ projectId: id, commandId }).pipe(Effect.flip);
            expect(error.code).toBe("unsupported_provider");
            expect(f.updates).toHaveLength(0);
            expect(f.launches).toHaveLength(0);
            expect(f.project.workspaceSettings?.coordinatorModelSelection).toEqual(saved);
          } else {
            yield* service.start({ projectId: id, commandId });
            expect(f.launches[0]?.modelSelection).toEqual({
              instanceId: codex.instanceId,
              model: "codex-model",
            });
          }
        }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
      }
    }),
);
it.effect(
  "preserves a full-access ACP coordinator using its existing policy instead of new defaults",
  () =>
    Effect.gen(function* () {
      for (const interactionMode of ["default", "plan"] as const) {
        const f = fixture();
        const copilot = readyWithUsage("copilot", "acpRegistry", 10);
        const saved = { instanceId: copilot.instanceId, model: "opus" };
        f.setProject({
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            coordinatorModelSelection: saved,
            environment: { additionalFolders: ["/approved"], repositories: [] },
          },
        });
        f.setSettings({ defaultRuntimeMode: "full-access" });
        f.setProviders([copilot]);
        yield* Effect.gen(function* () {
          const service = yield* Coordinator.ProjectCoordinatorService;
          const { threadId } = yield* service.start({ projectId: id, commandId });
          expect(f.launches[0]?.modelSelection).toEqual(saved);
          expect(f.launches[0]?.runtimeMode).toBe("full-access");
          f.shells.set(threadId, {
            ...f.shells.get(threadId)!,
            runtimeMode: "full-access",
            interactionMode,
          });
          f.setSettings({ defaultRuntimeMode: "approval-required" });
          const request = service.send({
            projectId: id,
            commandId: CommandId.make("policy:" + interactionMode),
            prompt: "Next",
          });
          if (interactionMode === "default") {
            yield* request;
            expect(f.sends.at(-1)?.modelSelection).toEqual(saved);
          } else {
            expect((yield* request.pipe(Effect.flip)).code).toBe("unsupported_provider");
            expect(f.sends).toHaveLength(0);
          }
          expect(f.project.workspaceSettings?.coordinatorModelSelection).toEqual(saved);
        }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
      }
    }),
);
it.effect(
  "launches with the project's approval mode instead of the host's full-access default",
  () =>
    Effect.gen(function* () {
      const f = fixture();
      f.setSettings({
        defaultRuntimeMode: "full-access",
        projectSettingsOverrides: { [id]: { defaultRuntimeMode: "approval-required" } },
      });
      yield* Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        yield* service.start({ projectId: id, commandId });
      }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
      expect(f.launches).toHaveLength(1);
      expect(f.launches[0]?.runtimeMode).toBe("approval-required");
    }),
);
it.effect("inherits the host approval mode when only another project has a runtime override", () =>
  Effect.gen(function* () {
    const f = fixture();
    f.setSettings({
      defaultRuntimeMode: "approval-required",
      projectSettingsOverrides: {
        [ProjectId.make("another-project")]: { defaultRuntimeMode: "full-access" },
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      yield* service.start({ projectId: id, commandId });
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
    expect(f.launches).toHaveLength(1);
    expect(f.launches[0]?.runtimeMode).toBe("approval-required");
  }),
);
it.effect(
  "serializes concurrent starts and finds the same retained coordinator after service restart",
  () =>
    Effect.gen(function* () {
      const f = fixture();
      const run = Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        return yield* Effect.all(
          [1, 2, 3].map(() => service.start({ projectId: id, commandId })),
          { concurrency: 3 },
        );
      });
      const first = yield* run.pipe(
        Effect.provide(Coordinator.layer),
        Effect.provide(f.dependencies),
      );
      expect(new Set(first.map((r) => r.threadId)).size).toBe(1);
      expect(f.launches).toHaveLength(1);
      const restarted = yield* run.pipe(
        Effect.provide(Coordinator.layer),
        Effect.provide(f.dependencies),
      );
      expect(restarted.every((r) => r.created === false)).toBe(true);
      expect(f.launches).toHaveLength(1);
    }),
);
it.effect(
  "replays send identity and preserves source provenance without using worker model defaults",
  () =>
    Effect.gen(function* () {
      const f = fixture();
      const sourceThreadId = ThreadId.make("worker");
      f.shells.set(sourceThreadId, { ...liveThreadShell(sourceThreadId), projectId: id });
      yield* Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        const input = { projectId: id, commandId, prompt: "Continue this work", sourceThreadId };
        const result = yield* service.send(input);
        yield* service.send(input);
        expect(f.sends).toHaveLength(1);
        expect(f.sends[0]).toMatchObject({
          threadId: result.threadId,
          senderThreadId: sourceThreadId,
          createdBy: "user",
          creationSource: "web",
        });
        expect(f.sends[0]?.text).toContain(sourceThreadId);
        f.setProject({ defaultModelSelection: null });
        expect((yield* service.start({ projectId: id, commandId })).created).toBe(false);
      }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
    }),
);
it.effect("starts a coordinator nobody chose a model for on the host's default", () =>
  Effect.gen(function* () {
    const f = fixture();
    f.setProject({ defaultModelSelection: null });
    f.setProviders([
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-10-10T00:00:00Z",
        version: null,
        models: [
          { slug: "claude-sonnet-5-5", name: "Sonnet", isCustom: false, capabilities: null },
          { slug: "claude-opus-5-5", name: "Opus", isCustom: false, capabilities: null },
        ],
        slashCommands: [],
        skills: [],
      },
    ]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      expect((yield* service.start({ projectId: id, commandId })).created).toBe(true);
      expect(f.launches[0]?.modelSelection).toEqual({
        instanceId: "claudeAgent",
        model: "claude-opus-5-5",
      });
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
  }),
);
it.effect("saves the model a first launch fell back to together with the reservation", () =>
  Effect.gen(function* () {
    const f = fixture();
    // A project from before workspace settings: no settings row and no worker default.
    f.setProject({ defaultModelSelection: null, workspaceSettings: undefined });
    f.setProviders([
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-10-10T00:00:00Z",
        version: null,
        models: [{ slug: "claude-opus-5-5", name: "Opus", isCustom: false, capabilities: null }],
        slashCommands: [],
        skills: [],
      },
    ]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      expect(f.updates).toHaveLength(1);
      expect(f.updates[0]).toMatchObject({
        coordinatorThreadId: threadId,
        workspaceSettings: {
          expectedRevision: 0,
          coordinatorModelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
        },
      });
      expect(f.project.workspaceSettings).toMatchObject({
        kind: "code",
        revision: 1,
        coordinatorThreadId: threadId,
        coordinatorModelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
      });
      expect(f.launches[0]?.modelSelection).toEqual(
        f.project.workspaceSettings?.coordinatorModelSelection,
      );
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
  }),
);
it.effect("leaves a saved coordinator model alone when it binds the thread", () =>
  Effect.gen(function* () {
    const f = fixture();
    const saved = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-astra" };
    f.setProviders([provider("codex", "codex")]);
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        revision: 4,
        coordinatorModelSelection: saved,
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      yield* service.start({ projectId: id, commandId });
      expect(f.updates).toHaveLength(1);
      expect(f.updates[0]?.workspaceSettings).toBeUndefined();
      expect(f.launches[0]?.modelSelection).toEqual(saved);
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
  }),
);
it.effect.each(["deleted", "foreign"] as const)(
  "reports an unavailable %s coordinator without misleading memory guidance",
  (scenario) =>
    Effect.gen(function* () {
      const f = fixture();
      const threadId = ThreadId.make(`project-coordinator:${id}`);
      f.shells.set(threadId, {
        ...liveThreadShell(threadId),
        projectId: scenario === "foreign" ? ProjectId.make("another-project") : id,
        deletedAt: scenario === "deleted" ? DateTime.makeUnsafe("2026-10-13T00:00:00Z") : null,
      });
      yield* Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        const failure = yield* service.start({ projectId: id, commandId }).pipe(Effect.flip);
        expect(failure.code).toBe("invalid_coordinator");
        expect(failure.message).toContain("Reload the project");
        expect(failure.message).not.toMatch(/memory|KiB/);
        expect(f.launches).toHaveLength(0);
        expect(f.sends).toHaveLength(0);
      }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
    }),
);
it.effect("says a message was refused for an update instead of that the project failed", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      yield* service.start({ projectId: id, commandId });
      f.setSendFailure(
        new OrchestratorDispatchError({
          commandId: CommandId.make("request:two"),
          commandType: "message.dispatch",
          cause: new ServiceUpdateInProgressError({ action: "message.dispatch" }),
        }),
      );
      const refused = yield* service
        .send({ projectId: id, commandId: CommandId.make("request:two"), prompt: "Hello" })
        .pipe(Effect.flip);
      expect(refused.code).toBe("update_in_progress");
      expect(refused.message).toBe(SERVICE_UPDATE_IN_PROGRESS_MESSAGE);

      f.setSendFailure(new Error("database is locked"));
      const failed = yield* service
        .send({ projectId: id, commandId: CommandId.make("request:three"), prompt: "Hello" })
        .pipe(Effect.flip);
      expect(failed.code).toBe("operation_failed");
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

it.effect("rejects foreign sources, paused projects and missing model choices before launch", () =>
  Effect.gen(function* () {
    const f = fixture();
    const sourceThreadId = ThreadId.make("foreign");
    f.shells.set(sourceThreadId, liveThreadShell(sourceThreadId));
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      expect(
        (yield* service
          .send({ projectId: id, commandId, prompt: "Send", sourceThreadId })
          .pipe(Effect.flip)).code,
      ).toBe("invalid_source_thread");
      f.setProject({ defaultModelSelection: null });
      expect((yield* service.start({ projectId: id, commandId }).pipe(Effect.flip)).code).toBe(
        "model_required",
      );
      f.setProject({ workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, paused: true } });
      expect((yield* service.start({ projectId: id, commandId }).pipe(Effect.flip)).code).toBe(
        "paused",
      );
      expect(f.launches).toHaveLength(0);
      expect(f.sends).toHaveLength(0);
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
  }),
);

it.effect(
  "routes an attachment-only worker reply through coordinator creation and native intake",
  () =>
    Effect.gen(function* () {
      const f = fixture();
      const sourceThreadId = ThreadId.make("attachment-worker");
      f.shells.set(sourceThreadId, { ...liveThreadShell(sourceThreadId), projectId: id });
      yield* Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const attachment = {
          id: createPendingAttachmentId("txt"),
          type: "file" as const,
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 3,
        };
        NodeFS.mkdirSync(config.attachmentsDir, { recursive: true });
        NodeFS.writeFileSync(
          resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment })!,
          "abc",
        );
        const service = yield* Coordinator.ProjectCoordinatorService;
        const result = yield* service.send({
          projectId: id,
          commandId,
          prompt: "",
          sourceThreadId,
          attachments: [attachment],
        });
        expect(f.launches).toHaveLength(1);
        expect(f.sends).toHaveLength(1);
        expect(f.sends[0]?.threadId).toBe(result.threadId);
        expect(f.sends[0]?.senderThreadId).toBe(sourceThreadId);
        const delivered = f.sends[0]!.attachments[0]!;
        expect(delivered.id).not.toBe(attachment.id);
        expect(
          NodeFS.readFileSync(
            resolveAttachmentPath({
              attachmentsDir: config.attachmentsDir,
              attachment: delivered,
            })!,
            "utf8",
          ),
        ).toBe("abc");
      }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
    }),
);

it.effect.each(["deleted", "foreign"] as const)(
  "rejects a selected worker becoming %s during coordinator creation without transferring its upload",
  (scenario) =>
    Effect.gen(function* () {
      const launched = yield* Deferred.make<void>();
      const continueLaunch = yield* Deferred.make<void>();
      const f = fixture(
        Deferred.succeed(launched, undefined).pipe(Effect.andThen(Deferred.await(continueLaunch))),
      );
      const sourceThreadId = ThreadId.make(`racing-worker-${scenario}`);
      const source = { ...liveThreadShell(sourceThreadId), projectId: id };
      f.shells.set(sourceThreadId, source);
      yield* Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const attachment = {
          id: createPendingAttachmentId("txt"),
          type: "file" as const,
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 3,
        };
        NodeFS.mkdirSync(config.attachmentsDir, { recursive: true });
        const stagedPath = resolveAttachmentPath({
          attachmentsDir: config.attachmentsDir,
          attachment,
        })!;
        NodeFS.writeFileSync(stagedPath, "abc");
        const before = NodeFS.readdirSync(config.attachmentsDir, { recursive: true });
        const service = yield* Coordinator.ProjectCoordinatorService;
        const sending = yield* service
          .send({
            projectId: id,
            commandId,
            prompt: "Continue",
            sourceThreadId,
            attachments: [attachment],
          })
          .pipe(Effect.flip, Effect.forkScoped);
        // The initial source check has passed; ensure is still finishing coordinator creation.
        yield* Deferred.await(launched);
        f.shells.set(
          sourceThreadId,
          scenario === "deleted"
            ? { ...source, deletedAt: DateTime.makeUnsafe("2026-10-09T00:01:00Z") }
            : { ...source, projectId: ProjectId.make("other-project") },
        );
        yield* Deferred.succeed(continueLaunch, undefined);
        expect((yield* Fiber.join(sending)).code).toBe("invalid_source_thread");
        expect(f.launches).toHaveLength(1); // Reservation can precede the final admission check.
        expect(f.sends).toHaveLength(0);
        expect(NodeFS.readdirSync(config.attachmentsDir, { recursive: true })).toEqual(before);
        expect(NodeFS.readFileSync(stagedPath, "utf8")).toBe("abc");
      }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
    }).pipe(Effect.scoped),
);
it.effect("keeps a coordinator on its fallback while the saved model's provider is full", () =>
  Effect.gen(function* () {
    const f = fixture();
    const usage = (usedPercent: number) => ({
      checkedAt: "2026-10-10T00:00:00Z",
      windows: [
        {
          id: "five_hour",
          kind: "session" as const,
          label: "Session",
          usedPercent,
          resetsAt: "2099-01-01T00:00:00Z",
        },
      ],
    });
    const ready = (instance: string, driver: string, usedPercent: number): ServerProvider => ({
      instanceId: ProviderInstanceId.make(instance),
      driver: ProviderDriverKind.make(driver),
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-10-10T00:00:00Z",
      version: null,
      models: [
        {
          slug: `${driver}-model`,
          name: "Model",
          isCustom: false,
          isDefault: true,
          capabilities: null,
        },
      ],
      slashCommands: [],
      skills: [],
      usageLimits: usage(usedPercent),
    });
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      // The limit rule moved the coordinator to Codex.
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      f.setProviders([ready("claude", "claudeAgent", 100), ready("codex", "codex", 20)]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:full"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      // Claude's last run failed after its last usage read: a stale read that
      // shows room does not pull the coordinator back.
      f.runs.push({
        providerInstanceId: model.instanceId,
        ordinal: 1,
        status: "failed",
        completedAt: DateTime.makeUnsafe("2098-12-31T00:00:00Z"),
      } as OrchestrationV2Run);
      f.turnItems.push({ type: "error", failure: { class: "usage_limit" } });
      f.setProviders([ready("claude", "claudeAgent", 10), ready("codex", "codex", 20)]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:stale"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      // The same failure for any other reason is no limit: Claude has room, so
      // the coordinator goes back to it.
      f.turnItems.length = 0;
      f.turnItems.push({ type: "error", failure: { class: "provider_error" } });
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:other-failure"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
      f.runs.length = 0;
      f.turnItems.length = 0;
      // Claude has room again: the next message goes back to the saved model.
      f.setProviders([ready("claude", "claudeAgent", 10), ready("codex", "codex", 20)]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:room"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
    }).pipe(Effect.provide(Coordinator.layer), Effect.provide(f.dependencies));
  }),
);

it.effect("keeps a coordinator off a provider a thread recently could not open", () =>
  Effect.gen(function* () {
    const f = fixture();
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    let held: ReadonlyMap<string, number> = new Map([[model.instanceId, 0]]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      // Both read as having room; only the hold says the saved one would not open.
      f.setProviders([
        readyWithUsage(model.instanceId, "claudeAgent", 10),
        readyWithUsage("codex", "codex", 20),
      ]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:held"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      held = new Map();
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:released"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
    }).pipe(
      Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))),
      Effect.provideService(UnopenableHolds, {
        get: Effect.sync(() => held),
        set: () => Effect.void,
      }),
    );
  }),
);

it.effect("keeps a coordinator off a no-usage provider held on its limit", () =>
  Effect.gen(function* () {
    const f = fixture();
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    // The sweep holds a provider that reports no usage (Copilot) once a
    // thread stopped on its quota; nothing in its snapshot says it is full.
    let held: ReadonlyMap<string, number> = new Map([[model.instanceId, Number.MAX_SAFE_INTEGER]]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      f.setProviders([
        readyWithUsage(model.instanceId, "claudeAgent", 10),
        readyWithUsage("codex", "codex", 20),
      ]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:quota-held"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      held = new Map();
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:quota-released"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
    }).pipe(
      Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))),
      Effect.provideService(UsageLimitHolds, {
        get: Effect.sync(() => held),
        set: () => Effect.void,
      }),
    );
  }),
);

it.effect.each(["missing", "disabled", "signed-out", "unknown", "no-tools"] as const)(
  "refuses a %s coordinator before binding or sending, with setup guidance",
  (scenario) =>
    Effect.gen(function* () {
      const f = fixture();
      const p = provider("claude", "claudeAgent");
      f.setProviders(
        scenario === "missing"
          ? []
          : [
              {
                ...p,
                ...(scenario === "disabled" ? { enabled: false } : {}),
                ...(scenario === "signed-out"
                  ? { auth: { status: "unauthenticated" as const } }
                  : {}),
                // An unknown sign-in before the status check passed.
                ...(scenario === "unknown"
                  ? { status: "warning" as const, auth: { status: "unknown" as const } }
                  : {}),
                models: [
                  {
                    slug: "sonnet",
                    name: "Sonnet",
                    isCustom: false,
                    capabilities: null,
                    toolCalls: scenario !== "no-tools",
                  },
                ],
              },
            ],
      );
      yield* Effect.gen(function* () {
        const service = yield* Coordinator.ProjectCoordinatorService;
        const result = yield* Effect.result(
          service.send({ projectId: id, commandId, prompt: "Hello" }),
        );
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") {
          expect(result.failure.code).toBe(
            scenario === "no-tools" ? "coordinator_tools_required" : "provider_unavailable",
          );
          expect(result.failure.message).toContain(
            scenario === "no-tools" ? "tool support" : "Settings > Providers",
          );
          // The refusal names the provider and model it could not run, and why.
          if (scenario !== "no-tools")
            expect(result.failure.message).toMatch(
              {
                missing: /^claude · sonnet is not set up on this machine\. /,
                disabled: /^claude · Sonnet is turned off in Settings > Providers\. /,
                "signed-out": /^claude · Sonnet is not signed in\. /,
                unknown: /^claude · Sonnet is not signed in\. /,
              }[scenario],
            );
        }
        expect(f.updates).toEqual([]);
        expect(f.launches).toEqual([]);
        expect(f.sends).toEqual([]);
      }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
    }),
);

it.effect("sends through a ready provider that never reports its sign-in", () =>
  Effect.gen(function* () {
    const f = fixture();
    const p = provider("claude", "claudeAgent");
    f.setProviders([{ ...p, auth: { status: "unknown" as const } }]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      yield* service.send({ projectId: id, commandId, prompt: "Hello" });
      expect(f.sends).toHaveLength(1);
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

// Increment 1886: words said aloud are stored alone; the turn adds the instruction.
it.effect("keeps a spoken message's words alone and passes on that they were said", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const spoken = { surface: "watch", locale: "en-US", reply: "short" } as const;
      yield* service.send({ projectId: id, commandId, prompt: "Is it green?", spoken });
      expect(f.sends.at(-1)).toMatchObject({ text: "Is it green?", spoken, mode: "queue" });
      // Typed words carry nothing extra.
      yield* service.send({ projectId: id, commandId: CommandId.make("typed"), prompt: "Hi" });
      expect(f.sends.at(-1)?.spoken).toBeUndefined();
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

// Increment 1681: one press is one message, whatever the window sends again.
it.effect("delivers a repeated command once, one after another or at the same time", () =>
  Effect.gen(function* () {
    const f = fixture();
    f.countEveryDispatch();
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const message = { projectId: id, commandId, prompt: "Install it on the watch." };
      yield* service.send(message);
      // A retry after a lost answer.
      yield* service.send(message);
      expect(f.sends).toHaveLength(1);
      // A double press that reached the host twice in the same moment.
      const twice = { ...message, commandId: CommandId.make("pressed-twice") };
      yield* Effect.all([service.send(twice), service.send(twice)], { concurrency: "unbounded" });
      expect(f.sends).toHaveLength(2);
      expect(f.sends.map((sent) => sent.messageId)).toEqual([
        `coordinator-send:${id}:${commandId}`,
        `coordinator-send:${id}:pressed-twice`,
      ]);
      // An old command with other words is refused, never delivered as the old message.
      const conflict = yield* service
        .send({ ...message, prompt: "Install it on the watch. " })
        .pipe(Effect.flip);
      expect(conflict).toMatchObject({ code: "conflict" });
      expect(f.sends).toHaveLength(2);
      // The same words under a new command are a new message: a person may repeat themselves.
      yield* service.send({ ...message, commandId: CommandId.make("said-again") });
      expect(f.sends).toHaveLength(3);
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

it.effect("checks an existing coordinator again when its provider is signed out", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      yield* service.start({ projectId: id, commandId });
      f.setProviders([]);
      const result = yield* Effect.result(
        service.send({ projectId: id, commandId, prompt: "Hello" }),
      );
      expect(result._tag).toBe("Failure");
      expect(f.sends).toEqual([]);
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

it.effect("returns a coordinator to its saved Claude once that login bills API credits", () =>
  Effect.gen(function* () {
    const f = fixture();
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    // Signed in to the Claude Console: ready, billed to API credits, no usage read.
    const claudeApi: ServerProvider = {
      ...provider(model.instanceId, "claudeAgent"),
      auth: { status: "authenticated", type: "apiKey", apiKeyBilling: true },
    };
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      f.setProviders([claudeApi, readyWithUsage("codex", "codex", 20)]);
      f.runs.push({
        providerInstanceId: model.instanceId,
        ordinal: 1,
        status: "failed",
        completedAt: DateTime.makeUnsafe("2098-12-31T00:00:00Z"),
      } as OrchestrationV2Run);
      // An API rate limit on the same instance still keeps the coordinator away.
      f.turnItems.push({
        type: "error",
        failure: {
          class: "usage_limit",
          message: "Claude API rate limit reached. Try again later.",
        },
      });
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:api-rate-limit"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      // The stop was the subscription's session limit: the Console login is past it.
      f.turnItems.push({
        type: "assistant_message",
        text: "You've hit your session limit · resets 11:40am (America/New_York)",
      });
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:plan-limit-outlived"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

it.effect("a retry reads the providers afresh and goes back to a saved model that has room", () =>
  Effect.gen(function* () {
    const f = fixture();
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    // The last read says the saved Claude is out of room, and a hold keeps it off.
    const held: ReadonlyMap<string, number> = new Map([[model.instanceId, 0]]);
    f.setProviders([
      readyWithUsage(model.instanceId, "claudeAgent", 100),
      readyWithUsage("codex", "codex", 20),
    ]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      const plain = yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:cached"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      expect(f.refreshes).toEqual([]);
      expect(plain.routing).toMatchObject({ selection: fallback, rechecked: false });
      // A new sign-in shows only in a fresh read: the retry asks for one.
      f.setOnRefresh(() =>
        f.setProviders([
          readyWithUsage(model.instanceId, "claudeAgent", 5),
          readyWithUsage("codex", "codex", 20),
        ]),
      );
      const retried = yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:recheck"),
        prompt: "Next",
        recheck: true,
      });
      expect(f.refreshes).toEqual(expect.arrayContaining(["claude:fresh", "codex:fresh"]));
      expect(f.sends.at(-1)?.modelSelection).toEqual(model);
      expect(retried.routing).toEqual({ selection: model, reason: "saved", rechecked: true });
      // The session start that follows skips the cached limit verdict once,
      // and relies on this fresh read rather than probing the provider again.
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      expect(yield* takeCapacityRecheck(model.instanceId, now)).toEqual({ freshlyRead: true });
      expect(yield* takeCapacityRecheck(model.instanceId, now)).toBeUndefined();
    }).pipe(
      Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))),
      Effect.provideService(UnopenableHolds, {
        get: Effect.sync(() => held),
        set: () => Effect.void,
      }),
    );
  }),
);

it.effect("a retry counts only the providers it actually read afresh", () =>
  Effect.gen(function* () {
    const f = fixture();
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    f.setProviders([
      readyWithUsage(model.instanceId, "claudeAgent", 100),
      readyWithUsage("codex", "codex", 20),
    ]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      // One failing read does not stop the other.
      f.setOnRefresh((instanceId) => {
        if (instanceId === "codex") throw new Error("codex read failed");
        f.setProviders([
          readyWithUsage(model.instanceId, "claudeAgent", 5),
          readyWithUsage("codex", "codex", 20),
        ]);
      });
      const partly = yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:recheck-partly"),
        prompt: "Next",
        recheck: true,
      });
      expect(f.refreshes).toEqual(expect.arrayContaining(["claude:fresh", "codex:fresh"]));
      expect(partly.routing).toEqual({ selection: model, reason: "saved", rechecked: true });
      // Only the instance read afresh spares its start a second probe.
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      expect(yield* takeCapacityRecheck(model.instanceId, now)).toEqual({ freshlyRead: true });
      expect(yield* takeCapacityRecheck("codex", now)).toEqual({ freshlyRead: false });
      // When no read succeeds, the retry does not claim it checked again.
      f.setOnRefresh(() => {
        throw new Error("read failed");
      });
      const none = yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:recheck-none"),
        prompt: "Next",
        recheck: true,
      });
      expect(none.routing?.rechecked).toBe(false);
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

it.effect("a retry keeps the fallback when the fresh read still shows no room", () =>
  Effect.gen(function* () {
    const f = fixture();
    const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "codex-model" };
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: model,
      },
    });
    f.setProviders([
      readyWithUsage(model.instanceId, "claudeAgent", 100),
      readyWithUsage("codex", "codex", 20),
    ]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      f.shells.set(threadId, { ...f.shells.get(threadId)!, modelSelection: fallback });
      const retried = yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:still-full"),
        prompt: "Next",
        recheck: true,
      });
      expect(f.refreshes).toContain("claude:fresh");
      expect(f.sends.at(-1)?.modelSelection).toEqual(fallback);
      expect(retried.routing?.selection).toEqual(fallback);
      expect(retried.routing?.reason).not.toBe("saved");
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);

it.effect("a stop on Fable's own weekly keeps the coordinator on Opus of the same account", () =>
  Effect.gen(function* () {
    const f = fixture();
    const observedAt = DateTime.formatIso(yield* DateTime.now);
    const fable = { instanceId: ProviderInstanceId.make("claude"), model: "claude-fable-5-2" };
    const opus = { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus-5-5" };
    const claude = (windows: NonNullable<ServerProvider["usageLimits"]>["windows"]) => ({
      ...provider("claude", "claudeAgent"),
      models: [fable.model, opus.model].map((slug, index) => ({
        slug,
        name: slug,
        isCustom: false,
        ...(index === 0 ? { isDefault: true } : {}),
        capabilities: null,
      })),
      usageLimits: { checkedAt: observedAt, windows },
    });
    const session = (usedPercent: number) => ({
      id: "five_hour",
      kind: "session" as const,
      label: "Session",
      usedPercent,
      resetsAt: "2099-01-01T00:00:00Z",
    });
    const fableWeekly = {
      id: "seven_day_fable",
      kind: "weekly" as const,
      label: "Weekly · Fable",
      usedPercent: 100,
      resetsAt: "2099-01-01T00:00:00Z",
      modelScope: "fable",
    };
    const muse = readyWithUsage("muse", "muse", 14, observedAt);
    f.setProject({
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        coordinatorModelSelection: fable,
      },
    });
    f.setSettings({
      ...DEFAULT_SERVER_SETTINGS,
      providerLimitAction: "switch",
      providerLimitFallbackModels: [opus],
    });
    f.setProviders([claude([session(40), fableWeekly]), muse]);
    yield* Effect.gen(function* () {
      const service = yield* Coordinator.ProjectCoordinatorService;
      const { threadId } = yield* service.start({ projectId: id, commandId });
      // The coordinator's last turn on Fable stopped on the usage limit.
      f.shells.set(threadId, {
        ...f.shells.get(threadId)!,
        modelSelection: fable,
        providerInstanceId: fable.instanceId,
        status: "failed",
        lastErrorClass: "usage_limit",
        usageLimitResetAt: "2099-01-01T00:00:00Z",
      });
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:fable-weekly"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).toMatchObject(opus);
      // A spent session covers every model: the whole account waits, and the
      // turn goes elsewhere, never back to Opus on it.
      f.setProviders([claude([session(100)]), muse]);
      yield* service.send({
        projectId: id,
        commandId: CommandId.make("request:session-spent"),
        prompt: "Next",
      });
      expect(f.sends.at(-1)?.modelSelection).not.toMatchObject(opus);
    }).pipe(Effect.provide(Coordinator.layer.pipe(Layer.provideMerge(f.dependencies))));
  }),
);
