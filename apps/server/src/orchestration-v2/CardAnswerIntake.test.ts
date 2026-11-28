import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthAdministrativeScopes,
  type CardAnswerProvenance,
  CommandId,
  ProjectId,
  ScheduledTaskId,
  type ServerSettingsPatch,
  WS_METHODS,
  WsRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcTest from "effect/rpc/RpcTest";

import type { AnswerSession } from "../auth/answerProvenance.ts";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { layerNamingRecords, writeFleetList } from "../fleet/linkedMachineNames.testkit.ts";
import {
  fullAccessPersonOnlyMessage,
  makeAnswerProvenanceResolver,
  RESERVED_COMMAND_ID_MESSAGE,
  RESERVED_COMMAND_ID_REFUSALS,
  ReservedCommandIds,
  refuseFullAccessUnlessPerson,
  reservedCommandIdsLayer,
  settingsPatchRaisesFullAccess,
} from "./CardAnswerIntake.ts";

const THUMBPRINT = "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe";
const KEY = `jkt:${THUMBPRINT}`;
const MACHINE_A = "env-machine-a";

const layerResolverTest = layerNamingRecords().pipe(
  Layer.provideMerge(ServerEnvironment.layerIdentity),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "studio-card-answer-" })),
  Layer.provideMerge(NodeServices.layer),
);

type SessionFacts = Omit<AnswerSession, "arrivedFromThisMachine">;

const session = (subject: string, rest: Partial<SessionFacts> = {}): SessionFacts => ({
  subject,
  scopes: [AuthAccessWriteScope],
  principal: { kind: "device" },
  clientDeviceType: "desktop",
  ...rest,
});

/** This machine and machine A, as this machine's own fleet list names them. */
const nameMachines = Effect.gen(function* () {
  const here = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  writeFleetList((yield* ServerConfig.ServerConfig).baseDir, [
    { id: "here", label: "Build box", environmentId: here },
    { id: "desk", label: "Desk machine", environmentId: MACHINE_A },
  ]);
  return here;
});

it.effect("the app counts as a person only on a connection straight from this machine", () =>
  Effect.gen(function* () {
    const here = yield* nameMachines;
    const answeredBy = yield* makeAnswerProvenanceResolver;
    const app = session("desktop-bootstrap");
    expect(yield* answeredBy(app, true)).toEqual({
      presence: "person",
      route: "own-app",
      machineId: here,
      machineLabel: "Build box",
    });
    expect(yield* answeredBy(app, false)).toMatchObject({
      presence: "code",
      route: "local-cli",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

it.effect("another machine's credential is code, named as this machine's fleet list names it", () =>
  Effect.gen(function* () {
    yield* nameMachines;
    const answeredBy = yield* makeAnswerProvenanceResolver;
    const window = session("one-time-token", {
      principal: { kind: "coordinator", environmentId: MACHINE_A },
    });
    expect(yield* answeredBy(window, true)).toEqual({
      presence: "code",
      route: "fleet-window",
      machineId: MACHINE_A,
      machineLabel: "Desk machine",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

it.effect("the dev token is code outside dev mode", () =>
  Effect.gen(function* () {
    yield* nameMachines;
    const answeredBy = yield* makeAnswerProvenanceResolver;
    expect(yield* answeredBy(session("reusable-dev-token"), true)).toMatchObject({
      presence: "code",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

it.effect("a Connect device reads the approved list in context, on every answer", () =>
  Effect.gen(function* () {
    yield* nameMachines;
    let listed = true;
    const trust: ConnectDeviceTrust.ConnectDeviceTrustShape = {
      ...(yield* ConnectDeviceTrust.ConnectDeviceTrust),
      snapshot: Effect.sync(
        () =>
          ({
            health: "ok",
            devices: listed ? [{ key: KEY, label: "Work laptop", shortId: "" }] : [],
          }) as unknown as ConnectDeviceTrust.TrustSnapshot,
      ),
    };
    const answeredBy = yield* makeAnswerProvenanceResolver.pipe(
      Effect.provideService(ConnectDeviceTrust.ConnectDeviceTrust, trust),
    );
    const device = session("cloud-connect", { proofKeyThumbprint: THUMBPRINT, deviceKey: KEY });
    expect(yield* answeredBy(device, false)).toMatchObject({
      presence: "person",
      route: "connect-device",
      deviceLabel: "Work laptop",
    });
    // Removed from the list while its socket stays open: no longer a person.
    listed = false;
    expect(yield* answeredBy(device, false)).toMatchObject({
      presence: "code",
      route: "connect-device",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

// ---------------------------------------------------------------------------
// Reserved command ids on every WebSocket input (AC-05).

type WsMethod = keyof typeof RESERVED_COMMAND_ID_REFUSALS;

/** Where a payload carries `commandId`: on the call itself, or deeper inside its data. */
const commandIdPlaces = (root: SchemaAST.AST) => {
  const seen = new Set<SchemaAST.AST>();
  let own = false;
  let nested = false;
  const walk = (ast: SchemaAST.AST, depth: number): void => {
    if (seen.has(ast)) return;
    seen.add(ast);
    for (const link of ast.encoding ?? []) walk(link.to, depth);
    if (SchemaAST.isUnion(ast)) for (const member of ast.types) walk(member, depth);
    else if (SchemaAST.isSuspend(ast)) walk(ast.thunk(), depth);
    else if (SchemaAST.isDeclaration(ast))
      for (const parameter of ast.typeParameters) walk(parameter, depth + 1);
    else if (SchemaAST.isArrays(ast))
      for (const element of [...ast.elements, ...ast.rest]) walk(element, depth + 1);
    else if (SchemaAST.isObjects(ast)) {
      for (const property of ast.propertySignatures) {
        if (property.name === "commandId") {
          if (depth === 0) own = true;
          else nested = true;
        }
        walk(property.type, depth + 1);
      }
      for (const index of ast.indexSignatures) walk(index.type, depth + 1);
    }
  };
  walk(root, 0);
  return { own, nested };
};

/**
 * `commandId`s that name other commands inside a call's data, never the
 * call's own: a plan merge carries evidence recorded under them, and the
 * event store never records the merge itself by them.
 */
const NESTED_ONLY = ["projectLink.planMerge"];

const RESERVED = "server:forged";

/** Throws unless the failure encodes with the RPC's own exit schema, as its client decodes it. */
const encodesForClient = (tag: WsMethod, exit: Exit.Exit<unknown, unknown>) =>
  Schema.encodeUnknownSync(Rpc.exitSchema(WsRpcGroup.requests.get(tag)!))(exit);

/** A call's typed failure as its tag and message, or null when it did not fail with one. */
const failureOf = <A, E extends { readonly _tag: string }>(call: Effect.Effect<A, E>) =>
  Effect.exit(call).pipe(
    Effect.map((exit) => {
      const error = Exit.findErrorOption(exit);
      if (error._tag === "None") return null;
      return [error.value._tag, "message" in error.value ? String(error.value.message) : ""];
    }),
  );
/** One payload with every field a refusal reads. */
const forgedPayload = (commandId: string) => ({
  commandId: CommandId.make(commandId),
  type: "thread.archive",
  threadId: "thread-1",
  projectId: ProjectId.make("project-1"),
  id: ScheduledTaskId.make("task-1"),
});

describe("a client command id starting with server:", () => {
  it("is refused on every WebSocket input whose call takes a commandId", () => {
    const own: Array<string> = [];
    const nested: Array<string> = [];
    for (const [tag, rpc] of WsRpcGroup.requests) {
      const places = commandIdPlaces(rpc.payloadSchema.ast);
      if (places.own) own.push(tag);
      else if (places.nested) nested.push(tag);
    }
    // A new RPC that takes a client commandId fails here until the table names it.
    expect(own.toSorted()).toEqual(Object.keys(RESERVED_COMMAND_ID_REFUSALS).toSorted());
    expect(own).toHaveLength(13);
    expect(nested).toEqual(NESTED_ONLY);
  });

  it.effect("fails each call with that RPC's own error, which its client decodes", () =>
    Effect.gen(function* () {
      for (const [tag, refuse] of Object.entries(RESERVED_COMMAND_ID_REFUSALS)) {
        // Each refusal is typed against its own RPC in the table; here they run as one shape.
        // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off
        const run = refuse as unknown as (
          payload: unknown,
        ) => Effect.Effect<void, { readonly message: string }>;
        const exit = yield* Effect.exit(run(forgedPayload(RESERVED)));
        expect(Exit.isFailure(exit), tag).toBe(true);
        encodesForClient(tag as WsMethod, exit);
        const error = Exit.findErrorOption(exit);
        expect(error._tag === "Some" ? error.value.message : undefined, tag).toBe(
          tag === WS_METHODS.projectsPlanVerify
            ? "This actor cannot perform this plan operation."
            : RESERVED_COMMAND_ID_MESSAGE,
        );
        // Any other id passes, and a call without one too.
        expect(Exit.isSuccess(yield* Effect.exit(run(forgedPayload("client:1")))), tag).toBe(true);
      }
    }),
  );

  it.effect("is refused by the middleware ws.ts installs before the handler runs", () =>
    Effect.gen(function* () {
      const tags = [
        WS_METHODS.projectsThreadsDelete,
        WS_METHODS.scheduledTasksRunNow,
        WS_METHODS.projectsCoordinatorStart,
      ] as const satisfies ReadonlyArray<WsMethod>;
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (tag): tag is Exclude<WsMethod, (typeof tags)[number]> =>
            !(tags as ReadonlyArray<string>).includes(tag),
        ),
      ).middleware(ReservedCommandIds);
      const reached: Array<string> = [];
      const handled = (tag: string) => () =>
        Effect.sync(() => void reached.push(tag)).pipe(Effect.andThen(Effect.die("handled")));
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.projectsThreadsDelete, handled("delete")),
            group.toLayerHandler(WS_METHODS.scheduledTasksRunNow, handled("run")),
            group.toLayerHandler(WS_METHODS.projectsCoordinatorStart, handled("coordinator")),
            RpcAuthorization.layer(AuthAdministrativeScopes),
            reservedCommandIdsLayer,
          ),
        ),
      );
      const projectId = ProjectId.make("project-1");
      const calls = (commandId: string) =>
        Effect.all([
          failureOf(
            client[WS_METHODS.projectsThreadsDelete]({
              projectId,
              commandId: CommandId.make(commandId),
              confirmationTitle: "Project",
            }),
          ),
          failureOf(
            client[WS_METHODS.scheduledTasksRunNow]({
              id: ScheduledTaskId.make("task-1"),
              commandId: CommandId.make(commandId),
            }),
          ),
          failureOf(
            client[WS_METHODS.projectsCoordinatorStart]({
              projectId,
              commandId: CommandId.make(commandId),
            }),
          ),
        ]);
      expect(yield* calls(RESERVED)).toEqual([
        ["ProjectThreadsDeleteError", RESERVED_COMMAND_ID_MESSAGE],
        ["ScheduledTaskError", RESERVED_COMMAND_ID_MESSAGE],
        ["ProjectWorkspaceError", RESERVED_COMMAND_ID_MESSAGE],
      ]);
      expect(reached).toEqual([]);
      yield* calls("client:1");
      expect(reached).toEqual(["delete", "run", "coordinator"]);
    }),
  );
});

// ---------------------------------------------------------------------------
// Full access needs a person to raise it (AC-10).

describe("raising Full access", () => {
  const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
  const code: CardAnswerProvenance = {
    presence: "code",
    route: "local-cli",
    machineLabel: "Build box",
  };
  const fromA: CardAnswerProvenance = {
    presence: "code",
    route: "fleet-window",
    machineId: "env-machine-a",
    machineLabel: "Machine A",
  };
  const refusal = (provenance: CardAnswerProvenance) =>
    refuseFullAccessUnlessPerson(Effect.succeed(provenance), (message) => message).pipe(
      Effect.flip,
      Effect.option,
      Effect.map((message) => (message._tag === "Some" ? message.value : "allowed")),
    );

  it.effect("is open to a person and the app itself, and names this machine to code", () =>
    Effect.gen(function* () {
      expect(yield* refusal(person)).toBe("allowed");
      expect(yield* refusal({ presence: "system", route: "server" })).toBe("allowed");
      expect(yield* refusal(code)).toBe(fullAccessPersonOnlyMessage("Build box"));
      // Another machine's credential carries that machine's name; the refusal names this one.
      expect(yield* refusal(fromA)).toBe(fullAccessPersonOnlyMessage(undefined));
    }),
  );

  const project = ProjectId.make("project-1");
  const approvals = {
    defaultRuntimeMode: "approval-required" as const,
    projectSettingsOverrides: {},
  };
  const fullMachine = { ...approvals, defaultRuntimeMode: "full-access" as const };
  const fullProject = {
    ...approvals,
    projectSettingsOverrides: { [project]: { defaultRuntimeMode: "full-access" as const } },
  };

  type Current = Parameters<typeof settingsPatchRaisesFullAccess>[0];
  it.each<[string, Current, ServerSettingsPatch, boolean]>([
    [
      "a project set to Full access",
      approvals,
      {
        projectSettingsOverrideChanges: {
          [project]: { set: { defaultRuntimeMode: "full-access" } },
        },
      },
      true,
    ],
    [
      "a whole entry carrying Full access",
      approvals,
      { projectSettingsOverrides: { [project]: { defaultRuntimeMode: "full-access" } } },
      true,
    ],
    ["the machine default raised", approvals, { defaultRuntimeMode: "full-access" }, true],
    [
      "a project reset to a Full access machine default",
      fullMachine,
      { projectSettingsOverrideChanges: { [project]: { clear: ["defaultRuntimeMode"] } } },
      true,
    ],
    [
      "a project removed under a Full access machine default",
      fullMachine,
      { projectSettingsOverrides: { [project]: null } },
      true,
    ],
    [
      "a whole entry without a mode under a Full access default",
      {
        ...fullMachine,
        projectSettingsOverrides: { [project]: { defaultRuntimeMode: "approval-required" } },
      },
      { projectSettingsOverrides: { [project]: {} } },
      true,
    ],
    [
      "a Full access project saved again, which raises lowered chats",
      fullProject,
      {
        projectSettingsOverrideChanges: {
          [project]: { set: { defaultRuntimeMode: "full-access" } },
        },
      },
      true,
    ],
    [
      "a project lowered",
      fullProject,
      {
        projectSettingsOverrideChanges: {
          [project]: { set: { defaultRuntimeMode: "approval-required" } },
        },
      },
      false,
    ],
    [
      "the machine default lowered",
      fullMachine,
      { defaultRuntimeMode: "approval-required" },
      false,
    ],
    [
      "another key of a Full access project",
      fullProject,
      { projectSettingsOverrideChanges: { [project]: { set: { defaultAutoPull: true } } } },
      false,
    ],
    [
      "a Full access machine default saved again",
      fullMachine,
      { defaultRuntimeMode: "full-access" },
      false,
    ],
    [
      "a project reset under an approvals default",
      approvals,
      { projectSettingsOverrides: { [project]: null } },
      false,
    ],
  ])("%s", (_, current, patch, raises) => {
    expect(settingsPatchRaisesFullAccess(current, patch)).toBe(raises);
  });
});
