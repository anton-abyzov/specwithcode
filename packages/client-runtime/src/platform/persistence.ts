import {
  type EnvironmentId,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadDetailSnapshot,
  type ServerConfig,
  type ThreadId,
  type VcsListRefsResult,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { AccountOwners } from "../connection/accountOwners.ts";
import type { ConnectionRegistration } from "../connection/catalog.ts";
import type { ConnectionTarget, PersistedConnectionTarget } from "../connection/model.ts";

export class ConnectionPersistenceError extends Schema.TaggedError<ConnectionPersistenceError>()(
  "ConnectionPersistenceError",
  {
    operation: Schema.Literals([
      "list-targets",
      "list-disabled-targets",
      "register-connection",
      "set-connection-routes",
      "remove-connection",
      "set-connection-enabled",
      "load-shell",
      "save-shell",
      "load-thread",
      "save-thread",
      "remove-thread",
      "load-server-config",
      "save-server-config",
      "load-vcs-refs",
      "save-vcs-refs",
      "remove-vcs-refs",
      "clear-vcs-refs",
      "clear-environment",
      "save-account-owners",
    ]),
    message: Schema.String,
  },
) {}

export class ConnectionTargetStore extends Context.Service<
  ConnectionTargetStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<ConnectionTarget>, ConnectionPersistenceError>;
    /** Saved environments the user switched off. See `ConnectionRegistrationStore.setEnabled`. */
    readonly listDisabled: Effect.Effect<ReadonlyArray<EnvironmentId>, ConnectionPersistenceError>;
  }
>()("@specweave-studio/client-runtime/platform/persistence/ConnectionTargetStore") {}

export class ConnectionRegistrationStore extends Context.Service<
  ConnectionRegistrationStore,
  {
    /**
     * Saves one route's records and sets the environment's full route list,
     * preferred first. Records of routes missing from `routes` are dropped.
     */
    readonly register: (
      registration: ConnectionRegistration,
      routes: ReadonlyArray<PersistedConnectionTarget>,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    /** Reorders or drops routes without adding one. `routes` must not be empty. */
    readonly setRoutes: (
      environmentId: EnvironmentId,
      routes: ReadonlyArray<PersistedConnectionTarget>,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    /** Forgets the environment and every route it had. */
    readonly remove: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    readonly setEnabled: (
      environmentId: EnvironmentId,
      enabled: boolean,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
  }
>()("@specweave-studio/client-runtime/platform/persistence/ConnectionRegistrationStore") {}

export class EnvironmentCacheStore extends Context.Service<
  EnvironmentCacheStore,
  {
    readonly loadShell: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<Option.Option<OrchestrationV2ShellSnapshot>, ConnectionPersistenceError>;
    readonly saveShell: (
      environmentId: EnvironmentId,
      snapshot: OrchestrationV2ShellSnapshot,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    readonly loadThread: (
      environmentId: EnvironmentId,
      threadId: ThreadId,
    ) => Effect.Effect<
      Option.Option<OrchestrationV2ThreadDetailSnapshot>,
      ConnectionPersistenceError
    >;
    readonly saveThread: (
      environmentId: EnvironmentId,
      snapshot: OrchestrationV2ThreadDetailSnapshot,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    readonly removeThread: (
      environmentId: EnvironmentId,
      threadId: ThreadId,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    /**
     * The last complete server configuration. This deliberately includes provider
     * metadata so offline task creation can still offer the models a user last saw.
     */
    readonly loadServerConfig: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<Option.Option<ServerConfig>, ConnectionPersistenceError>;
    readonly saveServerConfig: (
      environmentId: EnvironmentId,
      config: ServerConfig,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    /**
     * The unfiltered branch list for a workspace. Query-specific lists are not
     * cached because they are incomplete and unsafe to present as a full picker.
     */
    readonly loadVcsRefs: (
      environmentId: EnvironmentId,
      cwd: string,
    ) => Effect.Effect<Option.Option<VcsListRefsResult>, ConnectionPersistenceError>;
    readonly saveVcsRefs: (
      environmentId: EnvironmentId,
      cwd: string,
      refs: VcsListRefsResult,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    readonly removeVcsRefs: (
      environmentId: EnvironmentId,
      cwd: string,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    /**
     * Removes every persisted branch-list snapshot for an environment. Git ref
     * mutations are repository-wide, and linked worktrees may have cached the
     * same refs under different working-directory keys.
     */
    readonly clearVcsRefs: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
    readonly clear: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, ConnectionPersistenceError>;
  }
>()("@specweave-studio/client-runtime/platform/persistence/EnvironmentCacheStore") {}

export class EnvironmentOwnedDataCleanup extends Context.Reference<{
  readonly clear: (environmentId: EnvironmentId) => Effect.Effect<void>;
}>("@specweave-studio/client-runtime/platform/persistence/EnvironmentOwnedDataCleanup", {
  defaultValue: () => ({
    clear: () => Effect.void,
  }),
}) {}

/**
 * Which Connect account saved each machine on this client (1434). The default
 * keeps nothing, so a client without one never forgets a machine on a switch.
 */
export class AccountOwnersStore extends Context.Reference<{
  readonly read: Effect.Effect<AccountOwners | null>;
  /** Fails when the record could not be stored, so a save is never left without its owner. */
  readonly write: (owners: AccountOwners) => Effect.Effect<void, ConnectionPersistenceError>;
  /** Runs before a machine is forgotten on a switch, so automatic pairing leaves it. */
  readonly forgotten: (environmentId: EnvironmentId) => Effect.Effect<void>;
  /** Whether automatic pairing skips this machine (forgotten on a switch, or removed by hand). */
  readonly skipped: (environmentId: EnvironmentId) => Effect.Effect<boolean>;
}>("@specweave-studio/client-runtime/platform/persistence/AccountOwnersStore", {
  defaultValue: () => ({
    read: Effect.succeed(null),
    write: () => Effect.void,
    forgotten: () => Effect.void,
    skipped: () => Effect.succeed(false),
  }),
}) {}

/**
 * When this device last had a session with each machine, kept across app
 * restarts so a machine used this week keeps the short retry cap after a
 * relaunch (1517). The default keeps nothing: every launch starts with none.
 */
export interface LastConnectedRecords {
  readonly read: (environmentId: EnvironmentId) => Effect.Effect<number | null>;
  readonly write: (environmentId: EnvironmentId, at: number) => Effect.Effect<void>;
}

export class LastConnectedStore extends Context.Reference<LastConnectedRecords>(
  "@specweave-studio/client-runtime/platform/persistence/LastConnectedStore",
  {
    defaultValue: () => ({
      read: () => Effect.succeed(null),
      write: () => Effect.void,
    }),
  },
) {}

/** One machine's view of a `LastConnectedStore`, as the supervisor takes it. */
export function lastConnectedFor(
  store: LastConnectedRecords,
  environmentId: EnvironmentId,
): {
  readonly read: Effect.Effect<number | null>;
  readonly write: (at: number) => Effect.Effect<void>;
} {
  return { read: store.read(environmentId), write: (at) => store.write(environmentId, at) };
}
