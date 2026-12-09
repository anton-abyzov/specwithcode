import { EnvironmentId, type ThreadId } from "@specweave-studio/contracts";
import {
  StudioFleetWorkerAccess,
  StudioWorkGrantAccounts,
  StudioWorkGrantOwner,
  StudioWorkGrantProjects,
  WORK_GRANT_DURATION_MS,
  WORK_GRANT_REVOKE_GRACE_MS,
  workGrantHopLimit,
  type StudioWorkGrantUpdateInput,
} from "@specweave-studio/contracts/studioFleet";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import {
  coordinatorOfPrincipal,
  coordinatorOfWorkerLabel,
  type EffectiveWorkGrant,
  grantKindOf,
  managingCoordinators,
  newGrantDefaults,
  unscopedGrant,
  type WorkOrigin,
} from "./workGrantPolicy.ts";

/**
 * What this machine lets other machines' coordinators do here: one policy per
 * coordinator machine (projects, sign-ins, whose machine it is, revoked), and
 * where each thread they started came from. The machine doing the work keeps
 * and enforces these; the coordinator's own records are only a convenience.
 *
 * A JSON file, like the remote worker records, so the database stays
 * byte-identical across an update. Written only when something changes.
 */
const FILE_NAME = "work-grants.json";
const ORIGIN_KEEP = Duration.days(90);
const MAX_ORIGINS = 5_000;

export const WorkGrantPolicyRecord = Schema.Struct({
  coordinatorEnvironmentId: Schema.String,
  projects: StudioWorkGrantProjects,
  accounts: StudioWorkGrantAccounts,
  owner: StudioWorkGrantOwner,
  /** Allowed before grants had scopes; unscoped until the user edits it. */
  legacy: Schema.Boolean,
  /**
   * Whether its coordinator may manage scheduled routines in the grant's
   * projects. Absent in files written before it existed: off, unless legacy.
   */
  routines: Schema.optionalKey(Schema.Boolean),
  /**
   * When routines were settled for good: turned on once because the grant
   * became `own` (its coordinator manages this machine), or chosen by the
   * owner. After it is set nothing turns routines on by itself again.
   */
  routinesSettledAt: Schema.optionalKey(Schema.String),
  /**
   * Routines are on only because the grant became `own`, not by the owner's
   * choice: they count while it stays `own`. The owner's own choice clears it.
   */
  routinesAutoGranted: Schema.optionalKey(Schema.Boolean),
  runtimeCap: Schema.NullOr(StudioFleetWorkerAccess),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  revokedAt: Schema.NullOr(Schema.String),
  interruptAt: Schema.NullOr(Schema.String),
  interruptedAt: Schema.NullOr(Schema.String),
  /**
   * The owner's time limit, from this machine's clock. Past it the grant is
   * refused at once, and the sweeper turns it into a revoke (1326).
   * Absent or null: until stopped.
   */
  endsAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /**
   * Set while this machine's sign-ins for the grant may not match it yet:
   * cleared once they are revoked (or allowed again) to match. The sweeper
   * retries until then, so a failure or restart between the two never leaves
   * renewable sign-ins behind a stopped grant.
   */
  principalPending: Schema.optionalKey(Schema.Boolean),
});
export type WorkGrantPolicyRecord = typeof WorkGrantPolicyRecord.Type;

export const WorkOriginRecord = Schema.Struct({
  singleHop: Schema.optionalKey(Schema.Literal(true)),
  threadId: Schema.String,
  coordinatorEnvironmentId: Schema.String,
  path: Schema.Array(Schema.String),
  hops: Schema.Int,
  recordedAt: Schema.String,
});
export type WorkOriginRecord = typeof WorkOriginRecord.Type;

const StoreFile = Schema.Struct({
  version: Schema.Literal(1),
  initializedAt: Schema.String,
  policies: Schema.Array(WorkGrantPolicyRecord),
  origins: Schema.Array(WorkOriginRecord),
});
type StoreFile = typeof StoreFile.Type;
const StoreFileJson = Schema.fromJsonString(StoreFile);
const decodeStoreFile = Schema.decodeUnknownEffect(StoreFileJson);
const encodeStoreFile = Schema.encodeEffect(StoreFileJson);

export class WorkGrantsError extends Schema.TaggedError<WorkGrantsError>()("WorkGrantsError", {
  reason: Schema.Literals(["storage", "unknown_grant", "reapproval_required", "ended"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason === "reapproval_required"
      ? "Approve this device again in SpecWithCode."
      : this.reason === "ended"
        ? "This machine's time limit here ended. Allow it again with a new time limit."
        : this.reason === "unknown_grant"
          ? "No machine with that id may run work here."
          : "This machine could not read or save who may run work on it.";
  }
}

export interface WorkGrantsShape {
  readonly enabled: boolean;
  /**
   * The grant a worker-grant client acts under, noting the runtime cap it
   * signed in with; undefined for every other caller.
   */
  readonly forClient: (
    client:
      | {
          readonly principal?: import("@specweave-studio/contracts").AuthPrincipal;
          readonly label: string;
          readonly access: string;
        }
      | undefined,
  ) => Effect.Effect<EffectiveWorkGrant | undefined, WorkGrantsError>;
  readonly forCoordinator: (
    coordinatorEnvironmentId: EnvironmentId,
  ) => Effect.Effect<EffectiveWorkGrant, WorkGrantsError>;
  /** Where a thread's work came from, its own record or its root thread's. */
  readonly originOf: (thread: {
    readonly id: ThreadId;
    readonly lineage?: {
      readonly rootThreadId: ThreadId;
      readonly parentThreadId: ThreadId | null;
    };
  }) => Effect.Effect<WorkOrigin | undefined, WorkGrantsError>;
  readonly recordOrigin: (
    threadId: ThreadId,
    origin: WorkOrigin,
  ) => Effect.Effect<void, WorkGrantsError>;
  /** Drops a thread's own origin record, as when the move that recorded it failed. */
  readonly forgetOrigin: (threadId: ThreadId) => Effect.Effect<void, WorkGrantsError>;
  readonly policies: Effect.Effect<ReadonlyArray<WorkGrantPolicyRecord>, WorkGrantsError>;
  /**
   * The policy this machine already keeps for a coordinator, read without
   * creating, settling or initializing anything: undefined when none exists.
   * For checks that must refuse a coordinator nobody allowed (1427).
   */
  readonly peekPolicy?: (
    coordinatorEnvironmentId: EnvironmentId,
  ) => Effect.Effect<WorkGrantPolicyRecord | undefined, WorkGrantsError>;
  /**
   * The coordinators that manage this machine now (the owner's own machines),
   * read from this machine's sessions: what makes a grant `own`. Fails rather
   * than guess when the sessions cannot be read.
   */
  readonly managers: Effect.Effect<ReadonlySet<string>, WorkGrantsError>;
  readonly origins: Effect.Effect<ReadonlyArray<WorkOriginRecord>, WorkGrantsError>;
  readonly update: (
    input: StudioWorkGrantUpdateInput,
  ) => Effect.Effect<WorkGrantPolicyRecord, WorkGrantsError>;
  /** Refuses the machine at once; its running threads are interrupted after the grace. */
  readonly revoke: (
    coordinatorEnvironmentId: EnvironmentId,
  ) => Effect.Effect<WorkGrantPolicyRecord, WorkGrantsError>;
  readonly restore: (
    coordinatorEnvironmentId: EnvironmentId,
  ) => Effect.Effect<WorkGrantPolicyRecord, WorkGrantsError>;
  readonly markInterrupted: (
    coordinatorEnvironmentId: EnvironmentId,
  ) => Effect.Effect<void, WorkGrantsError>;
  /**
   * Lifts a stopped or ended grant's principal revocation before the owner
   * mints a fresh invitation for that coordinator. Active grants keep their
   * existing limits; pre-Stop sessions remain permanently revoked.
   */
  readonly prepareForRejoin: (
    coordinatorEnvironmentId: EnvironmentId,
  ) => Effect.Effect<void, WorkGrantsError>;
  /**
   * Revokes every grant whose time limit has passed, as Stop would: refused,
   * its sessions revoked, its threads interrupted after the grace. Returns
   * the coordinators it ended.
   */
  readonly expireDue: Effect.Effect<ReadonlyArray<string>, WorkGrantsError>;
}

/** Without the layer nothing is scoped: grants act as they did before scopes. */
const disabled: WorkGrantsShape = {
  enabled: false,
  forClient: () => Effect.succeed(undefined),
  forCoordinator: (id) => Effect.succeed(unscopedGrant(id)),
  originOf: () => Effect.succeed(undefined),
  recordOrigin: () => Effect.void,
  forgetOrigin: () => Effect.void,
  policies: Effect.succeed([]),
  managers: Effect.succeed(new Set<string>()),
  origins: Effect.succeed([]),
  update: () => Effect.fail(new WorkGrantsError({ reason: "storage" })),
  revoke: () => Effect.fail(new WorkGrantsError({ reason: "storage" })),
  restore: () => Effect.fail(new WorkGrantsError({ reason: "storage" })),
  markInterrupted: () => Effect.void,
  prepareForRejoin: () => Effect.void,
  expireDue: Effect.succeed([]),
};

export class WorkGrants extends Context.Reference<WorkGrantsShape>("studio/fleet/WorkGrants", {
  defaultValue: () => disabled,
}) {}
const isWorkGrantsError = Schema.is(WorkGrantsError);
const decodeWorkerAccess = Schema.decodeUnknownOption(StudioFleetWorkerAccess);

/**
 * Whether a scoped grant lets its coordinator manage routines: on by the
 * owner's choice, or on by the one-time `own` upgrade while it is still
 * `own`. A grant upgraded that way and since become `team` (its management
 * pairing was revoked or expired) is off again.
 */
export const routinesAllowed = (
  record: Pick<WorkGrantPolicyRecord, "routines" | "routinesAutoGranted">,
  kind: "own" | "team",
): boolean => record.routines === true && (record.routinesAutoGranted !== true || kind === "own");

/** Whether the owner's time limit on `record` has passed at `now`. */
export const grantEnded = (record: Pick<WorkGrantPolicyRecord, "endsAt">, now: number): boolean =>
  record.endsAt !== undefined && record.endsAt !== null && Date.parse(record.endsAt) <= now;

/**
 * The grant `record` allows; `managers` are the coordinators that manage this
 * machine, which decide whether it is `own` and so whether an upgraded
 * grant's routines still count. Past its time limit it is revoked even
 * before the sweeper records that.
 */
export const effectiveGrant = (
  record: WorkGrantPolicyRecord,
  managers: ReadonlySet<string>,
  /** Epoch milliseconds; omitted, only a recorded revoke counts. */
  now?: number,
): EffectiveWorkGrant => {
  const revoked = record.revokedAt !== null || (now !== undefined && grantEnded(record, now));
  if (record.legacy)
    return {
      ...unscopedGrant(EnvironmentId.make(record.coordinatorEnvironmentId)),
      legacy: true,
      revoked,
      kind: grantKindOf({ ...record, owner: "self" }, managers),
    };
  const kind = grantKindOf(record, managers);
  return {
    coordinatorEnvironmentId: EnvironmentId.make(record.coordinatorEnvironmentId),
    projects: record.projects,
    accounts: record.accounts,
    owner: record.owner,
    hopLimit: workGrantHopLimit(record.owner),
    revoked,
    routines: routinesAllowed(record, kind),
    kind,
  };
};

/**
 * Turns routines on once for a scoped grant that has become `own`, and
 * stamps when, so the owner's later "off" is kept. A legacy grant already
 * allows routines and is left as it is.
 */
export const withOwnRoutines = (
  record: WorkGrantPolicyRecord,
  managers: ReadonlySet<string>,
  now: string,
): WorkGrantPolicyRecord =>
  !record.legacy &&
  record.routinesSettledAt === undefined &&
  grantKindOf(record, managers) === "own"
    ? {
        ...record,
        routines: true,
        routinesSettledAt: now,
        // Already on by the owner's choice: nothing was granted by itself.
        ...(record.routines === true ? {} : { routinesAutoGranted: true }),
        updatedAt: now,
      }
    : record;

/**
 * A coordinator that holds this machine's management pairing is a machine of
 * the same owner, even if an older join or a corrected policy left it marked
 * as "other". Normalize it to the owner's full, renewable grant.
 */
export const withOwnIdentity = (
  record: WorkGrantPolicyRecord,
  managers: ReadonlySet<string>,
  now: string,
): WorkGrantPolicyRecord =>
  !record.legacy &&
  managers.has(record.coordinatorEnvironmentId) &&
  (record.owner !== "self" ||
    record.projects.kind !== "all" ||
    record.accounts.kind !== "all" ||
    record.revokedAt !== null ||
    (record.endsAt !== undefined && record.endsAt !== null) ||
    record.interruptAt !== null ||
    record.interruptedAt !== null)
    ? {
        ...record,
        owner: "self",
        projects: { kind: "all" },
        accounts: { kind: "all" },
        revokedAt: null,
        endsAt: null,
        interruptAt: null,
        interruptedAt: null,
        principalPending: true,
        updatedAt: now,
      }
    : record;

const isoOf = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const config = yield* ServerConfig.ServerConfig;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const filePath = path.join(config.stateDir, FILE_NAME);
  const lock = yield* Semaphore.make(1);
  const storageError = (cause: unknown) => new WorkGrantsError({ reason: "storage", cause });

  /** Every coordinator whose worker grant is live here now. */
  const liveCoordinators = auth.listSessions().pipe(
    Effect.map(
      (sessions) =>
        new Set(
          sessions
            .filter((session) => session.subject === EnvironmentAuth.MCP_CLIENT_SUBJECT)
            .flatMap((session) => {
              const id = coordinatorOfPrincipal(session.principal);
              return id === undefined ? [] : [id as string];
            }),
        ),
    ),
  );

  /** Coordinators holding a management pairing here: the owner's own machines. */
  const readManagers = auth
    .listSessions()
    .pipe(
      Effect.map((sessions) =>
        managingCoordinators(sessions, EnvironmentAuth.FLEET_INVITATION_SUBJECT),
      ),
    );
  const managers = readManagers.pipe(Effect.orElseSucceed((): ReadonlySet<string> => new Set()));

  const write = (file: StoreFile) =>
    Effect.gen(function* () {
      const text = yield* encodeStoreFile(file);
      const temporary = `${filePath}.${(yield* crypto.randomUUIDv4).slice(0, 8)}.tmp`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fileSystem.open(temporary, { flag: "w", mode: 0o600 });
          yield* handle.writeAll(new TextEncoder().encode(text));
          yield* handle.sync;
        }),
      );
      yield* fileSystem.chmod(temporary, 0o600);
      yield* fileSystem.rename(temporary, filePath);
    }).pipe(Effect.mapError(storageError));

  /**
   * The first read after an update finds no file: every coordinator already
   * allowed here keeps working as before (legacy, unscoped). Grants made
   * after that start scoped.
   */
  const read: Effect.Effect<StoreFile, WorkGrantsError> = Effect.gen(function* () {
    if (yield* fileSystem.exists(filePath))
      return yield* decodeStoreFile(yield* fileSystem.readFileString(filePath));
    const now = isoOf(yield* Clock.currentTimeMillis);
    const existing = yield* liveCoordinators;
    const file: StoreFile = {
      version: 1,
      initializedAt: now,
      policies: [...existing].map((coordinatorEnvironmentId) => ({
        coordinatorEnvironmentId,
        projects: { kind: "all" },
        accounts: { kind: "all" },
        owner: "self",
        legacy: true,
        runtimeCap: null,
        createdAt: now,
        updatedAt: now,
        revokedAt: null,
        interruptAt: null,
        interruptedAt: null,
      })),
      origins: [],
    };
    yield* write(file);
    return file;
  }).pipe(Effect.mapError((cause) => (isWorkGrantsError(cause) ? cause : storageError(cause))));

  const modify = <A>(
    change: (file: StoreFile, now: number) => readonly [A, StoreFile | undefined],
  ) =>
    lock.withPermit(
      Effect.gen(function* () {
        const file = yield* read;
        const [result, next] = change(file, yield* Clock.currentTimeMillis);
        if (next !== undefined) yield* write(next);
        return result;
      }),
    );

  /** The sign-ins for a coordinator follow its policy. Runs under the lock. */
  const settlePrincipal = (coordinatorEnvironmentId: string) =>
    Effect.gen(function* () {
      const file = yield* read;
      const policy = file.policies.find(
        (entry) => entry.coordinatorEnvironmentId === coordinatorEnvironmentId,
      );
      if (policy === undefined) return;
      yield* auth
        .setPrincipalRevoked(
          { kind: "coordinator", environmentId: EnvironmentId.make(coordinatorEnvironmentId) },
          policy.revokedAt !== null,
        )
        .pipe(Effect.mapError(storageError));
      if (policy.principalPending === true) {
        const { principalPending: _settled, ...rest } = policy;
        yield* write({
          ...file,
          policies: file.policies.map((entry) => (entry === policy ? rest : entry)),
        });
      }
    });

  /**
   * Like `modify`, then brings the coordinator's sign-ins in line under the
   * same lock, so a policy change and its sign-in change are never reordered.
   */
  const modifySettling = <A>(
    coordinatorEnvironmentId: string,
    change: (file: StoreFile, now: number) => readonly [A, StoreFile | undefined],
    settle: (result: A) => boolean,
  ) =>
    lock.withPermit(
      Effect.gen(function* () {
        const file = yield* read;
        const [result, next] = change(file, yield* Clock.currentTimeMillis);
        if (next !== undefined) yield* write(next);
        if (settle(result)) yield* settlePrincipal(coordinatorEnvironmentId);
        return result;
      }),
    );

  const freshPolicy = (
    coordinatorEnvironmentId: string,
    now: number,
    managing: ReadonlySet<string>,
  ): WorkGrantPolicyRecord => ({
    coordinatorEnvironmentId,
    ...newGrantDefaults("self", managing.has(coordinatorEnvironmentId)),
    legacy: false,
    runtimeCap: null,
    createdAt: isoOf(now),
    updatedAt: isoOf(now),
    revokedAt: null,
    interruptAt: null,
    interruptedAt: null,
  });

  const upsertPolicy = (
    file: StoreFile,
    coordinatorEnvironmentId: string,
    now: number,
    change: (record: WorkGrantPolicyRecord) => WorkGrantPolicyRecord,
    /** The coordinators that manage this machine: a new grant to one of them is the owner's own. */
    managing: ReadonlySet<string> = new Set(),
  ) => {
    const index = file.policies.findIndex(
      (policy) => policy.coordinatorEnvironmentId === coordinatorEnvironmentId,
    );
    const current =
      index === -1 ? freshPolicy(coordinatorEnvironmentId, now, managing) : file.policies[index]!;
    const next = change(current);
    const changed = index === -1 || JSON.stringify(next) !== JSON.stringify(current);
    return [
      next,
      changed
        ? {
            ...file,
            policies:
              index === -1
                ? [...file.policies, next]
                : file.policies.map((policy, position) => (position === index ? next : policy)),
          }
        : undefined,
    ] as const;
  };

  /**
   * Settles one coordinator's policy: `change`, then the one-time routines
   * upgrade when it has become `own`, logged as the audit line. The record
   * keeps it too (`routinesSettledAt`, `routinesAutoGranted`).
   */
  const settle = (
    coordinatorEnvironmentId: string,
    change: (record: WorkGrantPolicyRecord) => WorkGrantPolicyRecord,
  ) =>
    Effect.gen(function* () {
      const managing = yield* managers;
      let upgraded = false;
      let at = 0;
      const record = yield* modify((file, now) =>
        upsertPolicy(
          file,
          coordinatorEnvironmentId,
          now,
          (current) => {
            at = now;
            const changed = change(current);
            const normalized = withOwnIdentity(changed, managing, isoOf(now));
            const next = withOwnRoutines(normalized, managing, isoOf(now));
            upgraded = next !== normalized;
            return next;
          },
          managing,
        ),
      );
      if (upgraded)
        yield* Effect.logInfo(
          "Work grant: allowed routines for the owner's own machine, once. Turn it off in Settings > Machines.",
          { coordinatorEnvironmentId },
        );
      return effectiveGrant(record, managing, at);
    });

  const forCoordinator: WorkGrantsShape["forCoordinator"] = (coordinatorEnvironmentId) =>
    settle(coordinatorEnvironmentId, (record) => record);

  const forClient: WorkGrantsShape["forClient"] = (client) => {
    if (
      client &&
      (!client.principal ||
        (coordinatorOfWorkerLabel(client.label) !== undefined &&
          client.principal.kind !== "coordinator"))
    ) {
      return Effect.fail(new WorkGrantsError({ reason: "reapproval_required" }));
    }
    const coordinator = coordinatorOfPrincipal(client?.principal);
    if (client === undefined || coordinator === undefined) return Effect.succeed(undefined);
    const cap = decodeWorkerAccess(client.access);
    return settle(coordinator, (record) =>
      cap._tag === "Some" && record.runtimeCap !== cap.value
        ? { ...record, runtimeCap: cap.value }
        : record,
    );
  };

  const originOf: WorkGrantsShape["originOf"] = (thread) =>
    lock.withPermit(read).pipe(
      Effect.map((file) => {
        const candidates = [
          thread.id,
          thread.lineage?.parentThreadId ?? undefined,
          thread.lineage?.rootThreadId,
        ].filter((id): id is ThreadId => id !== undefined && id !== null);
        for (const id of candidates) {
          const found = file.origins.find((origin) => origin.threadId === id);
          if (found !== undefined)
            return {
              coordinatorEnvironmentId: EnvironmentId.make(found.coordinatorEnvironmentId),
              path: found.path.map((entry) => EnvironmentId.make(entry)),
              hops: found.hops,
              ...(found.singleHop ? { singleHop: true } : {}),
            } satisfies WorkOrigin;
        }
        return undefined;
      }),
    );

  const recordOrigin: WorkGrantsShape["recordOrigin"] = (threadId, origin) =>
    modify((file, now) => {
      const keepAfter = now - Duration.toMillis(ORIGIN_KEEP);
      const origins = [
        ...file.origins.filter(
          (entry) => entry.threadId !== threadId && Date.parse(entry.recordedAt) >= keepAfter,
        ),
        {
          threadId,
          coordinatorEnvironmentId: origin.coordinatorEnvironmentId,
          path: [...origin.path],
          hops: origin.hops,
          ...(origin.singleHop ? { singleHop: true as const } : {}),
          recordedAt: isoOf(now),
        },
      ].slice(-MAX_ORIGINS);
      return [undefined, { ...file, origins }] as const;
    });

  const forgetOrigin: WorkGrantsShape["forgetOrigin"] = (threadId) =>
    modify((file) =>
      file.origins.some((entry) => entry.threadId === threadId)
        ? ([
            undefined,
            { ...file, origins: file.origins.filter((entry) => entry.threadId !== threadId) },
          ] as const)
        : ([undefined, undefined] as const),
    );

  const known = (file: StoreFile, coordinatorEnvironmentId: string) =>
    file.policies.some((policy) => policy.coordinatorEnvironmentId === coordinatorEnvironmentId);

  const update: WorkGrantsShape["update"] = (input) =>
    modifySettling(
      input.coordinatorEnvironmentId,
      (file, now) => {
        if (!known(file, input.coordinatorEnvironmentId)) return [undefined, undefined] as const;
        return upsertPolicy(file, input.coordinatorEnvironmentId, now, (record) => {
          // A legacy record holds the unscoped values, so editing it starts from them.
          const owner = input.owner ?? record.owner;
          // Marking it another person's withdraws the sign-ins unless chosen in the same edit.
          const accounts =
            input.accounts ??
            (owner === "other" && record.owner !== "other"
              ? ({ kind: "none" } as const)
              : record.accounts);
          // A legacy grant allowed routines, so leaving legacy keeps them unless turned off.
          const routines = input.routines ?? (record.legacy || record.routines === true);
          // The owner's own choice replaces the one-time upgrade.
          const { routinesAutoGranted, ...kept } = record;
          // A duration starts a fresh period from now, and allows a stopped or ended grant again.
          const period =
            input.duration === undefined
              ? {}
              : {
                  endsAt:
                    input.duration === "until-stopped"
                      ? null
                      : isoOf(now + WORK_GRANT_DURATION_MS[input.duration]),
                  revokedAt: null,
                  interruptAt: null,
                  interruptedAt: null,
                  principalPending: true,
                };
          return {
            ...kept,
            ...(input.routines === undefined && routinesAutoGranted !== undefined
              ? { routinesAutoGranted }
              : {}),
            ...(input.routines === undefined || record.routinesSettledAt !== undefined
              ? {}
              : { routinesSettledAt: isoOf(now) }),
            projects: input.projects ?? record.projects,
            accounts,
            owner,
            routines,
            legacy: false,
            ...period,
            updatedAt: isoOf(now),
          };
        });
      },
      (record) => record !== undefined && input.duration !== undefined,
    ).pipe(
      Effect.flatMap((record) =>
        record === undefined
          ? Effect.fail(new WorkGrantsError({ reason: "unknown_grant" }))
          : Effect.succeed(record),
      ),
    );

  const revoked = (current: WorkGrantPolicyRecord, now: number): WorkGrantPolicyRecord =>
    current.revokedAt !== null
      ? current
      : {
          ...current,
          revokedAt: isoOf(now),
          interruptAt: isoOf(now + WORK_GRANT_REVOKE_GRACE_MS),
          interruptedAt: null,
          principalPending: true,
          updatedAt: isoOf(now),
        };

  const revoke: WorkGrantsShape["revoke"] = (coordinatorEnvironmentId) =>
    Effect.gen(function* () {
      // The policy refuses it first, so a session minted meanwhile is refused too.
      const record = yield* modifySettling(
        coordinatorEnvironmentId,
        (file, now) => {
          if (!known(file, coordinatorEnvironmentId)) return [undefined, undefined] as const;
          return upsertPolicy(file, coordinatorEnvironmentId, now, (current) =>
            revoked(current, now),
          );
        },
        (record) => record !== undefined,
      );
      if (record === undefined) return yield* new WorkGrantsError({ reason: "unknown_grant" });
      return record;
    });

  const restore: WorkGrantsShape["restore"] = (coordinatorEnvironmentId) =>
    modifySettling<WorkGrantPolicyRecord | "ended" | undefined>(
      coordinatorEnvironmentId,
      (file, now) => {
        if (!known(file, coordinatorEnvironmentId)) return [undefined, undefined] as const;
        const current = file.policies.find(
          (policy) => policy.coordinatorEnvironmentId === coordinatorEnvironmentId,
        );
        // Restore lifts a Stop; a grant whose time ran out needs Allow with a new limit.
        if (current !== undefined && grantEnded(current, now))
          return ["ended" as const, undefined] as const;
        return upsertPolicy(file, coordinatorEnvironmentId, now, (current) => ({
          ...current,
          revokedAt: null,
          interruptAt: null,
          interruptedAt: null,
          principalPending: true,
          updatedAt: isoOf(now),
        }));
      },
      (record) => record !== undefined && record !== "ended",
    ).pipe(
      Effect.flatMap((record) =>
        record === undefined
          ? Effect.fail(new WorkGrantsError({ reason: "unknown_grant" }))
          : record === "ended"
            ? Effect.fail(new WorkGrantsError({ reason: "ended" }))
            : Effect.succeed(record),
      ),
    );

  const markInterrupted: WorkGrantsShape["markInterrupted"] = (coordinatorEnvironmentId) =>
    modify((file, now) =>
      upsertPolicy(file, coordinatorEnvironmentId, now, (current) =>
        current.revokedAt === null ? current : { ...current, interruptedAt: isoOf(now) },
      ),
    ).pipe(Effect.asVoid);

  const prepareForRejoin: WorkGrantsShape["prepareForRejoin"] = (coordinatorEnvironmentId) =>
    lock.withPermit(
      Effect.gen(function* () {
        const file = yield* read;
        const current = file.policies.find(
          (policy) => policy.coordinatorEnvironmentId === coordinatorEnvironmentId,
        );
        if (current === undefined) {
          yield* auth
            .setPrincipalRevoked(
              { kind: "coordinator", environmentId: EnvironmentId.make(coordinatorEnvironmentId) },
              false,
            )
            .pipe(Effect.mapError(storageError));
          return;
        }
        const now = yield* Clock.currentTimeMillis;
        const blocked = current.revokedAt !== null || grantEnded(current, now);
        if (!blocked && current.principalPending !== true) return;
        if (blocked) {
          const [, updated] = upsertPolicy(file, coordinatorEnvironmentId, now, (record) => ({
            ...record,
            revokedAt: null,
            endsAt: null,
            interruptAt: null,
            interruptedAt: null,
            principalPending: true,
            updatedAt: isoOf(now),
          }));
          if (updated !== undefined) yield* write(updated);
        }
        yield* settlePrincipal(coordinatorEnvironmentId);
      }),
    );

  /**
   * Turns each grant whose time limit passed into a revoke, then brings every
   * grant still marked pending in line with its sign-ins, all under the lock:
   * a failed or interrupted revoke is retried on the next sweep, and an Allow
   * cannot land between a policy change and its sign-in change.
   */
  const expireDue: WorkGrantsShape["expireDue"] = lock.withPermit(
    Effect.gen(function* () {
      const file = yield* read;
      const now = yield* Clock.currentTimeMillis;
      const ended = file.policies
        .filter((policy) => policy.revokedAt === null && grantEnded(policy, now))
        .map((policy) => policy.coordinatorEnvironmentId);
      if (ended.length > 0) {
        const ids = new Set(ended);
        yield* write({
          ...file,
          policies: file.policies.map((policy) =>
            ids.has(policy.coordinatorEnvironmentId) ? revoked(policy, now) : policy,
          ),
        });
      }
      const pending = (yield* read).policies
        .filter((policy) => policy.principalPending === true)
        .map((policy) => policy.coordinatorEnvironmentId);
      for (const coordinatorEnvironmentId of pending)
        yield* settlePrincipal(coordinatorEnvironmentId).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not update a revoked machine's sign-ins; retrying.", {
              coordinatorEnvironmentId,
              error,
            }),
          ),
        );
      for (const coordinatorEnvironmentId of ended)
        yield* Effect.logInfo("Work grant: its time limit ended; refused like a Stop.", {
          coordinatorEnvironmentId,
        });
      return ended;
    }),
  );

  // Settles which grants predate scopes before any new one can be minted.
  yield* lock
    .withPermit(read)
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not read who may run work here.", { error }),
      ),
    );

  return {
    enabled: true,
    forClient,
    forCoordinator,
    originOf,
    recordOrigin,
    forgetOrigin,
    policies: lock.withPermit(read).pipe(Effect.map((file) => file.policies)),
    peekPolicy: (coordinatorEnvironmentId) =>
      lock.withPermit(
        Effect.gen(function* () {
          // No file yet: nothing is kept, and the first-read migration is not this read's to run.
          if (!(yield* fileSystem.exists(filePath))) return undefined;
          const file = yield* decodeStoreFile(yield* fileSystem.readFileString(filePath));
          return file.policies.find(
            (policy) => policy.coordinatorEnvironmentId === coordinatorEnvironmentId,
          );
        }).pipe(
          Effect.mapError((cause) => (isWorkGrantsError(cause) ? cause : storageError(cause))),
        ),
      ),
    managers: readManagers.pipe(Effect.mapError(storageError)),
    origins: lock.withPermit(read).pipe(Effect.map((file) => file.origins)),
    update,
    revoke,
    restore,
    markInterrupted,
    prepareForRejoin,
    expireDue,
  } satisfies WorkGrantsShape;
});

export const layer = Layer.effect(WorkGrants, make);
