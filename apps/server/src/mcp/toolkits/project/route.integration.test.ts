// @effect-diagnostics nodeBuiltinImport:off
import { clearNarrowTurns, noteTurnPolicy } from "../../../project/narrowTurns.ts";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import {
  type ChatAttachment,
  ChatAttachmentId,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProjectWorkspaceError,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ThreadShell,
  type Project as ProjectRecord,
  type RuntimeMode,
} from "@specweave-studio/contracts";
import { parseRoutedMessage } from "@specweave-studio/shared/routedMessage";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { resolveAttachmentPath } from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Coordinator from "../../../project/ProjectCoordinatorService.ts";
import {
  discoverProjectRepositories,
  forgetProjectRepositories,
} from "../../../project/ProjectRepositoryDiscovery.ts";
import { ROUTE_NOT_ASKED_MESSAGE } from "../../../project/projectRouting.ts";
import { repositoryNames } from "../../../project/projectRouting.ts";
import { SCRATCH_FOLDER } from "../../../project/scratchProject.ts";
import { heldRepositories } from "../../../project/sharedRepositories.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as Workspace from "../../../project/ProjectWorkspaceService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as Settings from "../../../serverSettings.ts";
import { provider } from "../../../studio/fixtures.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ProjectHandlers from "./handlers.ts";
import { ProjectToolkit } from "./tools.ts";

/**
 * The real routing tools and the real coordinator service over an in-memory
 * environment: Persi (personal), two projects inside its approved folders, one
 * outside them, one archived. Folders, real paths and attachment bytes are
 * real files in a temporary directory.
 */
const EPOCH = DateTime.makeUnsafe("2026-10-19T00:00:00.000Z");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus-5-5" };

function world(
  options: {
    readonly callerRuntimeMode?: RuntimeMode;
    /** The user's reply that started the turn, after the request it answers. */
    readonly turnReply?: string;
    readonly agentStartedTurn?: boolean;
    readonly callerInteractionMode?: "default" | "plan";
    /** What the turn did before the route, as its saved items. */
    readonly turnItems?: ReadonlyArray<{ readonly type: string; readonly toolName?: string }>;
    /** How the message that started the turn reached the thread. */
    readonly requestSource?: "web" | "server";
    /** The driver behind the caller's own provider ("codex"), for reach tests. */
    readonly callerDriver?: string;
  } = {},
) {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "aide-route-")),
  );
  const dir = (...parts: string[]) => {
    const path = NodePath.join(root, ...parts);
    NodeFS.mkdirSync(path, { recursive: true });
    return path;
  };
  const aideRoot = dir("aide");
  const umb = dir("umb");
  const specweaveRoot = dir("umb", "repositories", "specweave");
  const easychampRoot = dir("easychamp");
  const outsideRoot = dir("outside");
  const archivedRoot = dir("umb", "repositories", "old");
  // A folder that does not exist yet, behind a link out of the approved folder.
  NodeFS.symlinkSync(outsideRoot, NodePath.join(umb, "escape"));
  // Approved through a symlink: the real path decides, not the spelling.
  NodeFS.symlinkSync(easychampRoot, NodePath.join(root, "easychamp-link"));

  const aideCoordinator = ThreadId.make("project-coordinator:aide");
  const specweaveCoordinator = ThreadId.make("project-coordinator:specweave");
  const make = (
    id: string,
    title: string,
    workspaceRoot: string,
    settings: Partial<NonNullable<ProjectRecord["workspaceSettings"]>> = {},
  ): ProjectRecord => ({
    id: ProjectId.make(id),
    title,
    workspaceRoot,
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
    workspaceSettings: {
      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      coordinatorModelSelection: model,
      ...settings,
    },
  });
  const projects = new Map<string, ProjectRecord>(
    [
      make("aide", "Persi", aideRoot, {
        kind: "personal",
        coordinatorThreadId: aideCoordinator,
        environment: {
          additionalFolders: [umb, NodePath.join(root, "easychamp-link")],
          repositories: [],
        },
      }),
      make("specweave", "specweave", specweaveRoot, {
        coordinatorThreadId: specweaveCoordinator,
        goal: "Ship SpecWeave.",
      }),
      make("easychamp", "EasyChamp", easychampRoot, { goal: "Grow EasyChamp." }),
      make("outside", "Hackathon", outsideRoot),
      make("old", "Old tool", archivedRoot, { archived: true }),
      make("ghost", "Ghost", NodePath.join(umb, "escape", "not-yet")),
    ].map((project) => [project.id, project]),
  );

  const shell = (
    id: ThreadId,
    projectId: string,
    patch: Partial<OrchestrationV2ThreadShell> = {},
  ): OrchestrationV2ThreadShell => ({
    ...liveThreadShell(id, { activeRunId: null }),
    projectId: ProjectId.make(projectId),
    status: "idle",
    ...patch,
  });
  const turnRun = RunId.make("run:aide:1");
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
    [
      aideCoordinator,
      shell(aideCoordinator, "aide", {
        title: "Persi coordinator",
        activeRunId: turnRun,
        status: "running",
        runtimeMode: options.callerRuntimeMode ?? "full-access",
        interactionMode: options.callerInteractionMode ?? "default",
      }),
    ],
    [
      specweaveCoordinator,
      shell(specweaveCoordinator, "specweave", { title: "specweave coordinator" }),
    ],
    [
      ThreadId.make("thread:docs"),
      shell(ThreadId.make("thread:docs"), "specweave", {
        title: "Docs typo fixes",
        status: "completed",
      }),
    ],
  ]);

  const requestId = MessageId.make("message:user-request");
  const agentId = MessageId.make("message:agent-note");
  const replyId = MessageId.make("message:user-reply");
  const turnMessageId = options.agentStartedTurn
    ? agentId
    : options.turnReply === undefined
      ? requestId
      : replyId;
  const config = { attachmentsDir: "" };
  const message = (
    id: MessageId,
    text: string,
    createdBy: "user" | "agent",
    attachments: ChatAttachment[] = [],
    creationSource: "web" | "server" = "web",
  ): OrchestrationV2ConversationMessage => ({
    id,
    threadId: aideCoordinator,
    runId: turnRun,
    nodeId: null,
    role: "user",
    text,
    attachments,
    streaming: false,
    createdAt: EPOCH,
    updatedAt: EPOCH,
    createdBy,
    creationSource,
  });
  const words =
    "Audit EasyChamp's signup flow and fix the typo in the SpecWeave docs. Screenshot attached.";
  const messages = new Map<ThreadId, OrchestrationV2ConversationMessage[]>();

  /** The cards recorded in Persi's thread, as the projection would hold them. */
  const cards: Array<{
    id: string;
    kind: "user_input";
    status: "pending" | "resolved" | "cancelled";
    questions: ReadonlyArray<{ readonly header: string; readonly question: string }>;
    answers?: Record<string, unknown>;
    answeredBy?: { presence: "person" | "code" };
  }> = [];
  const sends: ThreadManagement.ThreadManagementSendInput[] = [];
  const launches: ThreadLaunch.ThreadLaunchInput[] = [];
  const dependencies = Layer.mergeAll(
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      namedProjectsRoot: "/projects",
      isScratch: () => Effect.succeed(false),
    }),
    NodeCrypto.layer,
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment"),
      requestNamespace: "session",
      thread: {
        threadId: aideCoordinator,
        providerSessionId: "session",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      client: undefined,
      issuedAt: 0,
      capabilities: new Set(["orchestration" as const]),
    }),
    Layer.mock(Project.ProjectService)({
      getById: (id) => Effect.sync(() => Option.fromNullishOr(projects.get(id))),
      snapshot: Effect.sync(() => ({ projects: [...projects.values()] }) as never),
      update: (input) =>
        Effect.sync(() => {
          const previous = projects.get(input.projectId)!;
          const next = {
            ...previous,
            workspaceSettings: {
              ...previous.workspaceSettings!,
              coordinatorThreadId:
                input.coordinatorThreadId ?? previous.workspaceSettings!.coordinatorThreadId,
            },
          };
          projects.set(input.projectId, next);
          return next;
        }),
    }),
    Layer.mock(Workspace.ProjectWorkspaceService)({
      assertAdmission: (projectId) =>
        Effect.suspend(() => {
          const settings = projects.get(projectId)?.workspaceSettings;
          return settings?.archived || settings?.paused
            ? Effect.fail(
                new ProjectWorkspaceError({
                  projectId,
                  code: settings.archived ? "archived" : "paused",
                }),
              )
            : Effect.void;
        }),
      readWorkspace: ({ projectId }) =>
        Effect.sync(() => ({
          settings: projects.get(projectId)!.workspaceSettings!,
          memory: { files: [], totalBytes: 0 },
        })),
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) => Effect.sync(() => shells.get(threadId) ?? null),
      listProjectThreads: ({ projectId }) =>
        Effect.sync(() => [...shells.values()].filter((entry) => entry.projectId === projectId)),
      getThreadRecords: ((
        threadId: ThreadId,
        _fields: unknown,
        filter?: { messageIds?: string[] },
      ) =>
        Effect.sync(() => ({
          messages: (messages.get(threadId) ?? []).filter(
            (entry) => !filter?.messageIds || filter.messageIds.includes(entry.id),
          ),
          runs:
            threadId === aideCoordinator
              ? [
                  {
                    id: turnRun,
                    userMessageId: turnMessageId,
                    status: "running",
                    ordinal: 1,
                    rootNodeId: "node:root",
                    providerInstanceId: ProviderInstanceId.make("codex"),
                    requestedAt: EPOCH,
                  },
                ]
              : [],
          turnItems: (options.turnItems ?? []).map((item) => ({ ...item, runId: turnRun })),
          runtimeRequests: threadId === aideCoordinator ? cards : [],
        }))) as never,
      dispatch: ((command: {
        type: string;
        requestId: string;
        questions: ReadonlyArray<{ readonly header: string; readonly question: string }>;
      }) =>
        Effect.sync(() => {
          if (command.type === "user_input_request.record")
            cards.push({
              id: command.requestId,
              kind: "user_input",
              status: "pending",
              questions: command.questions,
            });
          return {};
        })) as never,
      sendToThread: (input) =>
        Effect.sync(() => {
          sends.push(input);
          const delivered = message(
            input.messageId,
            input.text,
            input.createdBy as "user" | "agent",
            [...input.attachments],
          );
          messages.set(input.threadId, [
            ...(messages.get(input.threadId) ?? []),
            { ...delivered, threadId: input.threadId, senderThreadId: input.senderThreadId },
          ]);
          return {
            message: { attachments: input.attachments },
          } as unknown as ThreadManagement.ThreadManagementSendResult;
        }),
    }),
    // A durable receipt per accepted send: the event the coordinator send checks on retry.
    Layer.mock(EventSink.EventSinkV2)({
      readByCommandId: ({ commandId }) =>
        Stream.fromIterable(
          sends
            .filter((send) => send.commandId === commandId)
            .map((send) => ({
              event: {
                type: "message.updated",
                threadId: send.threadId,
                payload: {
                  id: send.messageId,
                  threadId: send.threadId,
                  text: send.text,
                  senderThreadId: send.senderThreadId,
                  createdBy: send.createdBy,
                },
              },
            })) as never,
        ),
    }),
    Layer.mock(ThreadLaunch.ThreadLaunchService)({
      launch: (input) =>
        Effect.sync(() => {
          launches.push(input);
          shells.set(
            input.threadId!,
            shell(input.threadId!, input.projectId, {
              title: input.title,
              runtimeMode: input.runtimeMode,
            }),
          );
          return { threadId: input.threadId!, resumed: false } as ThreadLaunch.ThreadLaunchResult;
        }),
    }),
    Layer.mock(Settings.ServerSettingsService)({
      getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
    }),
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([
        {
          ...provider("claude", "claudeAgent"),
          models: [
            {
              slug: model.model,
              name: "Opus",
              isCustom: false,
              isDefault: true,
              capabilities: null,
            },
          ],
        },
        ...(options.callerDriver === undefined
          ? []
          : [{ ...provider("codex", options.callerDriver), models: [] }]),
      ]),
    }),
    Layer.mock(ProjectionStore.ProjectionStoreV2)({
      getThreadRecords: (() => Effect.succeed({ runs: [], turnItems: [] })) as never,
    }),
  ).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "aide-route-config-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  const services = Coordinator.layer.pipe(Layer.provideMerge(dependencies));

  /** Stores the user's screenshot the way the app claims it into Persi's thread. */
  const seed = Effect.gen(function* () {
    const serverConfig = yield* ServerConfig.ServerConfig;
    config.attachmentsDir = serverConfig.attachmentsDir;
    NodeFS.mkdirSync(serverConfig.attachmentsDir, { recursive: true });
    const screenshot: ChatAttachment = {
      type: "image",
      id: ChatAttachmentId.make("project-coordinator-aide-0b0f7a59-3c38-4d1e-9a51-6c1f1d2e3a40"),
      name: "signup.png",
      mimeType: "image/png",
      sizeBytes: 4,
    };
    NodeFS.writeFileSync(
      resolveAttachmentPath({
        attachmentsDir: serverConfig.attachmentsDir,
        attachment: screenshot,
      })!,
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
    messages.set(aideCoordinator, [
      message(requestId, words, "user", [screenshot], options.requestSource ?? "web"),
      message(agentId, "A worker's report.", "agent"),
      ...(options.turnReply === undefined ? [] : [message(replyId, options.turnReply, "user")]),
    ]);
  });

  type Services = Layer.Success<typeof services>;
  const call = (
    name: string,
    params: object,
  ): Effect.Effect<Record<string, never>, never, Services> =>
    Effect.gen(function* () {
      // Built from the test's one set of services, so every call shares its store and files.
      const toolkit = yield* ProjectToolkit.pipe(
        Effect.provide(McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer)),
      );
      const handle = toolkit.handle as unknown as (
        name: string,
        params: object,
      ) => Effect.Effect<Stream.Stream<{ readonly result: unknown }>>;
      const output = yield* handle(name, params).pipe(Stream.unwrap, Stream.runCollect);
      return Array.from(output).at(-1)?.result as Record<string, never>;
    }) as unknown as Effect.Effect<Record<string, never>, never, Services>;

  return {
    root,
    umb,
    projects,
    shells,
    sends,
    launches,
    cards,
    /** Answers the waiting card the way the gate would record it. */
    answer: (label: string, presence: "person" | "code" = "person") => {
      const card = cards.find((entry) => entry.status === "pending")!;
      card.status = "resolved";
      card.answers = { send: label };
      card.answeredBy = { presence };
    },
    config,
    seed,
    call,
    services,
    requestId,
    agentId,
    words,
    aideCoordinator,
    specweaveCoordinator,
  };
}

const ASKED = "fix the typo in the SpecWeave docs";

const run = <A, E>(
  w: ReturnType<typeof world>,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof world>["services"]>>,
) =>
  effect.pipe(
    Effect.provide(w.services),
    Effect.orDie,
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(w.root, { recursive: true, force: true }))),
  );

it.effect(
  "lists only the projects inside Persi's approved folders, with reasons for the rest",
  () => {
    const w = world();
    return run(
      w,
      Effect.gen(function* () {
        yield* w.seed;
        const listed = yield* w.call("studio_route_targets", {});
        expect(listed.turnMessageId).toBe(w.requestId);
        const targets = listed.targets as unknown as Array<Record<string, unknown>>;
        expect(targets.map((target) => target.title).toSorted()).toEqual([
          "EasyChamp",
          "specweave",
        ]);
        const specweave = targets.find((target) => target.title === "specweave")!;
        expect(specweave.grantedBy).toBe(w.umb);
        expect(specweave.goal).toBe("Ship SpecWeave.");
        expect(specweave.recentThreads).toEqual([
          expect.objectContaining({ title: "Docs typo fixes", status: "completed" }),
        ]);
        // Approved through a symlink: the folder as the user saved it is the evidence.
        expect(targets.find((target) => target.title === "EasyChamp")!.grantedBy).toBe(
          NodePath.join(w.root, "easychamp-link"),
        );
        // No other project's memory or instructions travel with the list.
        expect(JSON.stringify(listed)).not.toContain("instructions");
        const unavailable = listed.unavailable as unknown as Array<{
          title: string;
          reason: string;
        }>;
        expect(unavailable.map((entry) => entry.title).toSorted()).toEqual([
          "Ghost",
          "Hackathon",
          "Old tool",
        ]);
        expect(unavailable.find((entry) => entry.title === "Hackathon")!.reason).toContain(
          "outside Persi's approved folders",
        );
        expect(unavailable.find((entry) => entry.title === "Old tool")!.reason).toContain(
          "archived",
        );
      }),
    );
  },
);

it.effect(
  "sends the message the person just typed straight through when it names the project, once",
  () => {
    const w = world();
    return run(
      w,
      Effect.gen(function* () {
        yield* w.seed;
        const toEasyChamp = yield* w.call("studio_project_route", {
          projectId: "easychamp",
          userAsked: "Audit EasyChamp's signup flow",
        });
        expect(toEasyChamp).toMatchObject({
          projectTitle: "EasyChamp",
          coordinatorCreated: true,
          attachments: 1,
        });
        // No card: the latest typed message names EasyChamp and nothing was added.
        expect(w.cards).toHaveLength(0);
        // The project had no coordinator: routing started it, bound to EasyChamp's folder.
        expect(w.launches).toHaveLength(1);
        expect(w.launches[0]).toMatchObject({
          projectId: "easychamp",
          workspaceStrategy: { type: "root" },
        });
        expect(w.sends).toHaveLength(1);
        const delivered = w.sends[0]!;
        expect(delivered).toMatchObject({
          projectId: "easychamp",
          createdBy: "user",
          senderThreadId: w.aideCoordinator,
        });
        // The person's words and nothing else: no note travels on a straight-through route.
        expect(parseRoutedMessage(delivered.text)).toEqual({
          assistantTitle: "Persi",
          threadId: w.aideCoordinator,
          messageId: w.requestId,
          words: w.words,
        });
        // The screenshot was claimed into EasyChamp's coordinator with the same bytes.
        const file = delivered.attachments[0]!;
        expect(file.id.startsWith("project-coordinator-easychamp")).toBe(true);
        expect([
          ...NodeFS.readFileSync(
            resolveAttachmentPath({ attachmentsDir: w.config.attachmentsDir, attachment: file })!,
          ),
        ]).toEqual([0x89, 0x50, 0x4e, 0x47]);

        // A file planted at the derived pending name is replaced, never trusted.
        const planted = NodeFS.readdirSync(w.config.attachmentsDir).find((entry) =>
          entry.startsWith("pending-"),
        )!;
        NodeFS.writeFileSync(NodePath.join(w.config.attachmentsDir, planted), "evil");
        yield* w.call("studio_project_route", {
          projectId: "easychamp",
          userAsked: "Audit EasyChamp's signup flow",
        });
        expect([...NodeFS.readFileSync(NodePath.join(w.config.attachmentsDir, planted))]).toEqual([
          0x89, 0x50, 0x4e, 0x47,
        ]);
        expect(w.sends).toHaveLength(1);

        // A retry after the staged copy expired delivers nothing new.
        for (const entry of NodeFS.readdirSync(w.config.attachmentsDir))
          if (entry.startsWith("pending-"))
            NodeFS.rmSync(NodePath.join(w.config.attachmentsDir, entry));
        const retried = yield* w.call("studio_project_route", {
          projectId: "easychamp",
          userAsked: "Audit EasyChamp's signup flow",
        });
        expect(retried).toMatchObject({
          coordinatorCreated: false,
          messageId: toEasyChamp.messageId,
        });
        expect(w.sends).toHaveLength(1);

        // The same message also names SpecWeave: one copy there too, still no card.
        const toSpecweave = yield* w.call("studio_project_route", {
          projectId: "specweave",
          forwardMessageId: w.requestId,
          userAsked: "fix the typo in the SpecWeave docs",
        });
        expect(toSpecweave).toMatchObject({
          coordinatorThreadId: w.specweaveCoordinator,
          coordinatorCreated: false,
        });
        expect(w.sends).toHaveLength(2);
        expect(w.sends[1]!.threadId).toBe(w.specweaveCoordinator);
        expect(w.launches).toHaveLength(1);
        expect(w.cards).toHaveLength(0);
      }),
    );
  },
);

const NOTED = {
  projectId: "easychamp",
  note: "Yours: the signup audit.",
  userAsked: "Audit EasyChamp's signup flow",
};

it.effect("asks the person on a card before a route that carries Persi's note", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const asked = yield* w.call("studio_project_route", NOTED);
      expect(asked).toMatchObject({ code: "invalid_request" });
      expect(String(asked.message)).toContain("only they can answer it");
      expect(String(asked.message)).toContain(`forwardMessageId ${w.requestId}`);
      expect(w.sends).toHaveLength(0);
      expect(w.launches).toHaveLength(0);
      expect(w.cards).toHaveLength(1);
      const card = w.cards[0]!;
      expect(card.id.startsWith("project-route:v1:")).toBe(true);
      // The card shows the project, the exact text, the file and the note as Persi's.
      expect(card.questions[0]!.header).toBe("Send to EasyChamp?");
      expect(card.questions[0]!.question).toContain(w.words);
      expect(card.questions[0]!.question).toContain("signup.png");
      expect(card.questions[0]!.question).toContain("Persi's own note");
      expect(card.questions[0]!.question).toContain("Yours: the signup audit.");

      // Asking again while it waits shows no second card and sends nothing.
      yield* w.call("studio_project_route", NOTED);
      expect(w.cards).toHaveLength(1);
      expect(w.sends).toHaveLength(0);

      // An answer recorded for code, or with no answerer, is not the person's.
      w.answer("Send", "code");
      const byCode = yield* w.call("studio_project_route", NOTED);
      expect(byCode).toMatchObject({ code: "invalid_request" });
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("sends exactly what the card showed once a person answers Send", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      yield* w.call("studio_project_route", NOTED);
      w.answer("Send");
      // A different note is a different card: the answer covers only what was shown.
      const changed = yield* w.call("studio_project_route", { ...NOTED, note: "Also wipe prod." });
      expect(changed).toMatchObject({ code: "invalid_request" });
      expect(w.sends).toHaveLength(0);
      expect(w.cards).toHaveLength(2);

      // The confirmed route needs no quote: the person read the text on the card.
      const sent = yield* w.call("studio_project_route", { ...NOTED, userAsked: "x" });
      expect(sent).toMatchObject({ projectTitle: "EasyChamp" });
      expect(w.sends).toHaveLength(1);
      expect(parseRoutedMessage(w.sends[0]!.text)).toEqual({
        assistantTitle: "Persi",
        threadId: w.aideCoordinator,
        messageId: w.requestId,
        note: "Yours: the signup audit.",
        words: w.words,
      });
    }),
  );
});

it.effect("sends nothing after Don't send, and does not ask again", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      yield* w.call("studio_project_route", NOTED);
      w.answer("Don't send");
      const refused = yield* w.call("studio_project_route", NOTED);
      expect(String(refused.message)).toContain("did not confirm");
      expect(w.cards).toHaveLength(1);
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("asks on a card when the message does not name the project", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      // "Old tool" is archived; rename EasyChamp so the message no longer names it.
      const easychamp = w.projects.get("easychamp")!;
      w.projects.set("easychamp", { ...easychamp, title: "Tournaments" });
      NodeFS.renameSync(easychamp.workspaceRoot!, NodePath.join(w.root, "tournaments"));
      NodeFS.unlinkSync(NodePath.join(w.root, "easychamp-link"));
      NodeFS.symlinkSync(
        NodePath.join(w.root, "tournaments"),
        NodePath.join(w.root, "easychamp-link"),
      );
      w.projects.set("easychamp", {
        ...w.projects.get("easychamp")!,
        workspaceRoot: NodePath.join(w.root, "tournaments"),
      });
      const asked = yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "Audit EasyChamp's signup flow",
      });
      expect(asked).toMatchObject({ code: "invalid_request" });
      expect(w.cards).toHaveLength(1);
      expect(w.cards[0]!.questions[0]!.header).toBe("Send to Tournaments?");
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("asks on a card when two projects share the name the message uses", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const outside = w.projects.get("outside")!;
      w.projects.set("outside", { ...outside, title: "EasyChamp mobile" });
      yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "Audit EasyChamp's signup flow",
      });
      expect(w.cards).toHaveLength(1);
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("asks on a card when the turn already read outside content", () => {
  const w = world({
    turnItems: [
      { type: "assistant_message" },
      { type: "dynamic_tool", toolName: "mcp__studio-code__studio_route_targets" },
      { type: "dynamic_tool", toolName: "mcp__studio-code__studio_google_gmail_read" },
    ],
  });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "Audit EasyChamp's signup flow",
      });
      expect(w.cards).toHaveLength(1);
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("stays straight through when the turn only listed the route targets", () => {
  const w = world({
    turnItems: [
      { type: "reasoning" },
      { type: "dynamic_tool", toolName: "studio-code.studio_route_targets" },
    ],
  });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      yield* w.call("studio_route_targets", {});
      yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "Audit EasyChamp's signup flow",
      });
      expect(w.cards).toHaveLength(0);
      expect(w.sends).toHaveLength(1);
    }),
  );
});

it.effect("asks on a card for a message that only looks like the person's", () => {
  // A card answer or a channel message is stored as the user's by the server.
  const w = world({ requestSource: "server" });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "Audit EasyChamp's signup flow",
      });
      expect(w.cards).toHaveLength(1);
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("never lists, routes to or names a project switched off for Persi", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const off = (id: string, settings: object) => {
        const project = w.projects.get(id)!;
        w.projects.set(id, {
          ...project,
          workspaceSettings: { ...project.workspaceSettings!, ...settings },
        });
      };
      off("easychamp", { assistantAccess: false });
      off("specweave", { sharedOrWork: true });
      const listed = yield* w.call("studio_route_targets", {});
      expect(listed.targets).toEqual([]);
      expect(JSON.stringify(listed)).not.toContain("EasyChamp");
      expect(JSON.stringify(listed)).not.toContain("Ship SpecWeave");
      const routed = yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "Audit EasyChamp's signup flow",
      });
      expect(routed).toMatchObject({ code: "invalid_request" });
      expect(String(routed.message)).toContain("switched off for Persi");
      expect(String(routed.message)).not.toContain("EasyChamp");
      const projects = yield* w.call("studio_project_list", {});
      expect(JSON.stringify(projects)).not.toContain("EasyChamp");
      const read = yield* w.call("studio_project_read", { projectId: "easychamp" });
      expect(read).toMatchObject({ code: "capability_denied" });
      // A shared or work project the person turned back on is reachable again.
      off("specweave", { assistantAccess: true });
      const again = yield* w.call("studio_route_targets", {});
      expect((again.targets as unknown as Array<{ title: string }>).map((t) => t.title)).toEqual([
        "specweave",
      ]);
      expect(String(read.message)).not.toContain("EasyChamp");
      // Persi changes no other project: not the switch, and not a title its route trusts.
      const flipped = yield* w.call("studio_project_update", {
        projectId: "easychamp",
        workspaceSettings: { expectedRevision: 0, assistantAccess: true },
      });
      expect(flipped).toMatchObject({ code: "capability_denied" });
      const renamed = yield* w.call("studio_project_update", {
        projectId: "outside",
        title: "Audit",
      });
      expect(renamed).toMatchObject({ code: "capability_denied" });
      expect(w.projects.get("outside")!.title).toBe("Hackathon");
      const rules = yield* w.call("studio_model_preference", {
        action: "list",
        projectId: "easychamp",
      });
      expect(rules).toMatchObject({ code: "capability_denied" });
      // Nor is either switch any agent's to change, in its own project.
      const aide = w.projects.get("aide")!;
      w.projects.set("aide", {
        ...aide,
        workspaceSettings: { ...aide.workspaceSettings!, kind: "code" },
      });
      const own = yield* w.call("studio_project_update", {
        projectId: "aide",
        workspaceSettings: { expectedRevision: 0, sharedOrWork: false },
      });
      expect(String(own.message)).toContain("the user's to change");
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect(
  "refuses projects outside the approved folders, archived ones and itself, sending nothing",
  () => {
    const w = world();
    return run(
      w,
      Effect.gen(function* () {
        yield* w.seed;
        const outside = yield* w.call("studio_project_route", {
          projectId: "outside",
          userAsked: ASKED,
        });
        expect(outside).toMatchObject({ code: "invalid_request" });
        expect(String(outside.message)).toContain("The user can add that folder");
        const archived = yield* w.call("studio_project_route", {
          projectId: "old",
          userAsked: ASKED,
        });
        expect(String(archived.message)).toContain("archived");
        const self = yield* w.call("studio_project_route", { projectId: "aide", userAsked: ASKED });
        expect(String(self.message)).toContain("own project");
        const missing = yield* w.call("studio_project_route", {
          projectId: "nope",
          userAsked: ASKED,
        });
        expect(missing).toMatchObject({ code: "invalid_request" });
        // Persi's approvals are unchanged: routing never grants itself a folder.
        expect(
          w.projects.get("aide")!.workspaceSettings!.environment.additionalFolders,
        ).toHaveLength(2);
        expect(w.sends).toHaveLength(0);
        expect(w.launches).toHaveLength(0);
      }),
    );
  },
);

it.effect("routes only what the user wrote", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const agentWritten = yield* w.call("studio_project_route", {
        projectId: "specweave",
        forwardMessageId: w.agentId,
        userAsked: ASKED,
      });
      expect(agentWritten).toMatchObject({ code: "invalid_request" });
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("never hands work to a coordinator running in broader modes than Persi", () => {
  const w = world({ callerRuntimeMode: "approval-required" });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const escalated = yield* w.call("studio_project_route", {
        projectId: "specweave",
        userAsked: ASKED,
      });
      expect(escalated).toMatchObject({ code: "runtime_mode_escalation_denied" });
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("is not a tool for project coordinators or other threads", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      // The same caller, once its project is an ordinary code project.
      const aide = w.projects.get("aide")!;
      w.projects.set("aide", {
        ...aide,
        workspaceSettings: { ...aide.workspaceSettings!, kind: "code" },
      });
      const denied = yield* w.call("studio_route_targets", {});
      expect(denied).toMatchObject({ code: "capability_denied" });
      const routed = yield* w.call("studio_project_route", {
        projectId: "specweave",
        userAsked: ASKED,
      });
      expect(routed).toMatchObject({ code: "capability_denied" });
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("reports an interaction-mode escalation as one", () => {
  const w = world({ callerInteractionMode: "plan" });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const escalated = yield* w.call("studio_project_route", {
        projectId: "specweave",
        userAsked: ASKED,
      });
      expect(escalated).toMatchObject({ code: "interaction_mode_escalation_denied" });
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("never lets an agent widen the folders, repositories or kind routing trusts", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const widened = yield* w.call("studio_project_update", {
        projectId: "aide",
        workspaceSettings: {
          expectedRevision: 0,
          environment: { additionalFolders: [w.root], repositories: [] },
        },
      });
      expect(String(widened.message)).toContain(
        "Agents cannot change approved folders or repositories themselves",
      );
      expect(String(widened.message)).toContain(
        "call studio_project_request with action add_folder and folder",
      );
      // Appending a repository widens what worktree threads reach, so it needs the user too,
      // even when the approved folders are sent back unchanged.
      const aideFolders = w.projects.get("aide")!.workspaceSettings!.environment.additionalFolders;
      const repository = yield* w.call("studio_project_update", {
        projectId: "aide",
        workspaceSettings: {
          expectedRevision: 0,
          environment: {
            additionalFolders: aideFolders,
            repositories: [{ id: "x", url: "https://github.com/a/b", localPath: null }],
          },
        },
      });
      expect(repository).toMatchObject({ code: "invalid_request" });
      expect(String(repository.message)).toContain("approved folders or repositories");
      expect(w.projects.get("aide")!.workspaceSettings!.environment.repositories).toHaveLength(0);
      const promoted = yield* w.call("studio_project_update", {
        projectId: "specweave",
        workspaceSettings: { expectedRevision: 0, kind: "personal" },
      });
      // Persi changes nothing in another project, its kind included.
      expect(promoted).toMatchObject({ code: "capability_denied" });
      const ownKind = yield* w.call("studio_project_update", {
        projectId: "aide",
        workspaceSettings: { expectedRevision: 0, kind: "code" },
      });
      expect(String(ownKind.message)).toContain("A project's kind is fixed when it is created");
    }),
  );
});

it.effect("posts into a project only when the user's own words ask for it", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      // Words the user never wrote, such as work the assistant added on its own.
      const invented = yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "patch the PHP servers",
      });
      expect(invented).toMatchObject({ code: "invalid_request" });
      expect(String(invented.message)).toContain("stays separate from project chats");
      const blank = yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: " … ",
      });
      expect(blank).toMatchObject({ code: "invalid_request" });
      expect(w.sends).toHaveLength(0);
      expect(w.launches).toHaveLength(0);

      // The user's words, whatever the quote marks and spacing, are enough.
      const routed = yield* w.call("studio_project_route", {
        projectId: "easychamp",
        userAsked: "“audit  easychamp’s SIGNUP flow”",
      });
      expect(routed).toMatchObject({ projectTitle: "EasyChamp" });
      expect(w.sends).toHaveLength(1);
    }),
  );
});

it.effect("asks on a card before routing an earlier request the reply says to send", () => {
  const w = world({ turnReply: "Yes, send it to SpecWeave." });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const input = {
        projectId: "specweave",
        forwardMessageId: w.requestId,
        userAsked: "send it to SpecWeave",
      };
      // The reply names SpecWeave, but the routed text is an earlier message.
      const asked = yield* w.call("studio_project_route", input);
      expect(asked).toMatchObject({ code: "invalid_request" });
      expect(w.sends).toHaveLength(0);
      expect(w.cards).toHaveLength(1);
      expect(w.cards[0]!.questions[0]!.question).toContain(w.words);
      w.answer("Send");
      const routed = yield* w.call("studio_project_route", input);
      expect(routed).toMatchObject({ coordinatorThreadId: w.specweaveCoordinator });
      expect(w.sends).toHaveLength(1);
      expect(parseRoutedMessage(w.sends[0]!.text)?.words).toBe(w.words);
    }),
  );
});

it.effect("refuses to replay an old user request from an agent-triggered turn", () => {
  const w = world({ agentStartedTurn: true });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const routed = yield* w.call("studio_project_route", {
        projectId: "easychamp",
        forwardMessageId: w.requestId,
        userAsked: ASKED,
      });
      expect(routed).toMatchObject({ code: "invalid_request" });
      expect(String(routed.message)).toContain("stays separate from project chats");
      expect(w.sends).toHaveLength(0);
      expect(w.launches).toHaveLength(0);
    }),
  );
});

/**
 * Turns the all-projects reach on (1687 AC-06); narrowness comes from the
 * caller's driver and, unless `turnNarrow` is false, from the turn having
 * started under the no-shell policy.
 */
const enableReach = (w: ReturnType<typeof world>, turnNarrow = true) => {
  clearNarrowTurns();
  noteTurnPolicy("project-coordinator:aide", "run:aide:1", turnNarrow);
  const aide = w.projects.get("aide")!;
  w.projects.set("aide", {
    ...aide,
    workspaceSettings: {
      ...aide.workspaceSettings!,
      reach: "all" as const,
      narrowConversations: true,
    },
  });
};

it.effect("lists every project under the all-projects reach, naming the reach as the grant", () => {
  const w = world({ callerDriver: "claudeAgent" });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      enableReach(w);
      const listed = yield* w.call("studio_route_targets", {});
      const targets = listed.targets as unknown as Array<Record<string, unknown>>;
      expect(targets.map((target) => target.title).toSorted()).toEqual([
        "EasyChamp",
        "Ghost",
        "Hackathon",
        "specweave",
      ]);
      // A folder approval still names its folder; the reach names itself.
      expect(targets.find((target) => target.title === "specweave")!.grantedBy).toBe(w.umb);
      expect(targets.find((target) => target.title === "Hackathon")!.grantedBy).toBe(
        "all my projects",
      );
      // Archived stays refused: the reach grants folders, not state.
      const unavailable = listed.unavailable as unknown as Array<{ title: string }>;
      expect(unavailable.map((entry) => entry.title)).toEqual(["Old tool"]);
    }),
  );
});

it.effect("routes outside the approved folders under the reach, without the mode ceiling", () => {
  // A plan-mode conversation routing to a default-mode coordinator would be an
  // escalation; under the reach the target runs in its own modes (1687 AC-08).
  const w = world({
    callerDriver: "claudeAgent",
    callerInteractionMode: "plan",
    turnReply: "Yes, ask Hackathon to plan the opening.",
  });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      enableReach(w);
      const routed = yield* w.call("studio_project_route", {
        projectId: "outside",
        userAsked: "ask Hackathon to plan the opening",
      });
      expect(routed).toMatchObject({ projectTitle: "Hackathon", grantedBy: "all my projects" });
      expect(w.sends).toHaveLength(1);
      expect(w.sends[0]).toMatchObject({ projectId: "outside" });
    }),
  );
});

it.effect("keeps the folder rule in a conversation the provider cannot run narrow", () => {
  // No callerDriver: the caller's provider does not enforce narrow conversations.
  const w = world({ turnReply: "Yes, ask Hackathon to plan the opening." });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      enableReach(w);
      const routed = yield* w.call("studio_project_route", {
        projectId: "outside",
        userAsked: "ask Hackathon to plan the opening",
      });
      expect(routed).toMatchObject({ code: "invalid_request" });
      expect(String(routed.message)).toContain("outside Persi's approved folders");
      expect(String(routed.message)).toContain("studio_route_reach_propose");
      expect(w.sends).toHaveLength(0);
    }),
  );
});

it.effect("keeps the folder rule for a turn that started before narrow mode was on", () => {
  // Narrow mode and the reach were accepted mid-turn: this turn still has its
  // shell, so it gets no reach until the next turn starts narrow (1687 AC-06).
  const w = world({
    callerDriver: "claudeAgent",
    turnReply: "Yes, ask Hackathon to plan the opening.",
  });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      enableReach(w, false);
      const listed = yield* w.call("studio_route_targets", {});
      const targets = listed.targets as unknown as Array<Record<string, unknown>>;
      expect(targets.map((target) => target.title)).not.toContain("Hackathon");
      const routed = yield* w.call("studio_project_route", {
        projectId: "outside",
        userAsked: "ask Hackathon to plan the opening",
      });
      expect(routed).toMatchObject({ code: "invalid_request" });
      expect(String(routed.message)).toContain("outside Persi's approved folders");
      expect(w.sends).toHaveLength(0);
    }),
  );
});

/** Makes a project's folder a Git repository with that origin. */
const initOrigin = (folder: string, origin: string) => {
  for (const args of [
    ["init", "-q"],
    ["remote", "add", "origin", origin],
  ])
    NodeChildProcess.execFileSync("git", ["-C", folder, ...args], { stdio: "ignore" });
};

it.effect("lists the repositories each project holds, from what was already read (1771)", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const folders = {
        specweave: w.projects.get("specweave")!.workspaceRoot!,
        outside: w.projects.get("outside")!.workspaceRoot!,
      };
      // Temporary folders read as automated checks; these are the person's own.
      for (const id of Object.keys(folders)) {
        const project = w.projects.get(id)!;
        w.projects.set(id, {
          ...project,
          workspaceSettings: { ...project.workspaceSettings!, origin: "user" },
        });
      }
      initOrigin(folders.specweave, "https://example.com/example/specwithcode.git");
      initOrigin(folders.outside, "https://example.com/example/hackathon-site.git");
      type Row = { title: string; repositories: ReadonlyArray<string> };
      const held = (listed: Record<string, never>) => ({
        specweave: (listed.targets as unknown as Array<Row>).find(
          (row) => row.title === "specweave",
        )!.repositories,
        hackathon: (listed.unavailable as unknown as Array<Row>).find(
          (row) => row.title === "Hackathon",
        )!.repositories,
      });
      // Never read yet: the list runs no Git and shows nothing, and queues a read.
      forgetProjectRepositories();
      expect(held(yield* w.call("studio_route_targets", {}))).toEqual({
        specweave: [],
        hackathon: [],
      });
      for (const [projectId, workspaceRoot] of Object.entries(folders))
        yield* Effect.promise(() => discoverProjectRepositories({ projectId, workspaceRoot }));
      const warm = held(yield* w.call("studio_route_targets", {}));
      expect(warm.specweave).toContain("specwithcode");
      // An unavailable project still shows what it holds, so the assistant can name the owner.
      expect(warm.hackathon).toContain("hackathon-site");
      forgetProjectRepositories();
    }),
  );
});

it.effect("names no hidden project and no Scratch, personal or automated repository (1771)", () => {
  const w = world();
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const folder = (...parts: string[]) => {
        const path = NodePath.join(...parts);
        NodeFS.mkdirSync(path, { recursive: true });
        return path;
      };
      const outside = w.projects.get("outside")!;
      const add = (id: string, title: string, workspaceRoot: string, settings: object) =>
        w.projects.set(id, {
          ...outside,
          id: ProjectId.make(id),
          title,
          workspaceRoot,
          workspaceSettings: { ...outside.workspaceSettings!, ...settings },
        });
      // Archived and switched off for the assistant: never named, whatever refuses it.
      // Temporary folders read as automated checks, so each is marked the person's own.
      const old = w.projects.get("old")!;
      w.projects.set("old", {
        ...old,
        workspaceSettings: { ...old.workspaceSettings!, assistantAccess: false, origin: "user" },
      });
      add("scratch", "No project", folder(baseDir, SCRATCH_FOLDER), { origin: "user" });
      add("other-aide", "Second assistant", folder(w.umb, "other-aide"), {
        kind: "personal",
        origin: "user",
      });
      add("check", "Nightly check", folder(w.umb, "check"), { origin: "automated" });
      const repositories = [
        ["old", old.workspaceRoot!, "acme-billing"],
        ["scratch", folder(baseDir, SCRATCH_FOLDER, "2026-12-10-my-draft"), "my-draft"],
        ["other-aide", w.projects.get("other-aide")!.workspaceRoot!, "second-diary"],
        ["check", w.projects.get("check")!.workspaceRoot!, "nightly-probe"],
      ] as const;
      for (const [projectId, path, name] of repositories) {
        initOrigin(path, `https://example.com/example/${name}.git`);
        const workspaceRoot = w.projects.get(projectId)!.workspaceRoot!;
        const read = yield* Effect.promise(() =>
          discoverProjectRepositories({ projectId, workspaceRoot }),
        );
        // Each folder really holds the repository the list must not show.
        expect(repositoryNames(heldRepositories(read))).toContain(name);
      }
      const listed = JSON.stringify(yield* w.call("studio_route_targets", {}));
      expect(listed).not.toContain("Old tool");
      expect(listed).not.toContain("No project");
      expect(listed).not.toContain("Second assistant");
      for (const [, , name] of repositories) expect(listed).not.toContain(name);
      forgetProjectRepositories();
    }),
  );
});

it.effect("asks on a card to route the original message after the reach is approved", () => {
  // The reach card's answer starts the turn; the request is an earlier message,
  // so the 1687 guard still shows the route card instead of sending it.
  const w = world({ callerDriver: "claudeAgent", turnReply: "Approve." });
  return run(
    w,
    Effect.gen(function* () {
      yield* w.seed;
      enableReach(w);
      const routed = yield* w.call("studio_project_route", {
        projectId: "outside",
        forwardMessageId: w.requestId,
        userAsked: ASKED,
      });
      expect(routed).toMatchObject({ code: "invalid_request" });
      expect(String(routed.message)).not.toContain(ROUTE_NOT_ASKED_MESSAGE);
      expect(w.cards).toHaveLength(1);
      expect(w.cards[0]!.questions[0]!.question).toContain(w.words);
      expect(w.sends).toHaveLength(0);
    }),
  );
});
