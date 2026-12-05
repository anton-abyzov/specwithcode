import type { CloudCatalog } from "@specweave-studio/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * One cloud provider's VM lifecycle (1648). Every call is scoped to resources
 * that carry the app's labels for one environment key; an adapter never
 * changes or deletes anything else in the user's account.
 */
export class CloudProviderError extends Schema.TaggedError<CloudProviderError>()(
  "CloudProviderError",
  {
    operation: Schema.String,
    /** HTTP status, when the provider answered. */
    status: Schema.optional(Schema.Number),
    /** The provider's own error code, such as `unauthorized` or `resource_limit_exceeded`. */
    code: Schema.optional(Schema.String),
    /** The provider's message. Never holds the token. */
    detail: Schema.String,
  },
) {
  override get message(): string {
    return `${this.operation}: ${this.detail}`;
  }
}

export type CloudServerStatus =
  | "initializing"
  | "starting"
  | "running"
  | "stopping"
  | "off"
  | "deleting"
  | "rebuilding"
  | "migrating"
  | "unknown"
  | "missing";

export interface CloudServerRef {
  readonly serverId: number;
  readonly status: CloudServerStatus;
}

export interface CloudCreateServerInput {
  /** The environment key the app labels everything with. */
  readonly environmentKey: string;
  /** Server name; kept across sleep and wake so the host name stays the same. */
  readonly name: string;
  readonly sizeId: string;
  readonly location: string;
  /** Cloud-init user-data. Holds a single-use enrolment code, never a token or key. */
  readonly userData: string;
}

export interface CloudWakeInput extends CloudCreateServerInput {
  readonly snapshotId: number;
}

export interface CloudSleepResult {
  readonly snapshotId: number;
  readonly snapshotGb: number | null;
}

export interface CloudDestroyResult {
  readonly servers: number;
  readonly snapshots: number;
  readonly primaryIps: number;
}

export interface CloudEnvironmentProvider {
  readonly kind: "hetzner";
  /** Checks the token can read and write the project it belongs to. */
  readonly verifyToken: () => Effect.Effect<void, CloudProviderError>;
  readonly listSizes: () => Effect.Effect<CloudCatalog, CloudProviderError>;
  readonly create: (
    input: CloudCreateServerInput,
  ) => Effect.Effect<CloudServerRef, CloudProviderError>;
  readonly status: (serverId: number) => Effect.Effect<CloudServerRef, CloudProviderError>;
  /**
   * Shuts the server down, snapshots it, waits until the snapshot is
   * available, and only then deletes the server. Older snapshots of the same
   * environment are deleted after the new one is available.
   */
  readonly sleep: (input: {
    readonly environmentKey: string;
    readonly serverId: number;
  }) => Effect.Effect<CloudSleepResult, CloudProviderError>;
  /** Deletes one labelled server, keeping its snapshots. */
  /** Deletes every server labelled for this environment; snapshots and IPs stay. */
  readonly removeServers: (input: {
    readonly environmentKey: string;
  }) => Effect.Effect<void, CloudProviderError>;
  readonly deleteServer: (
    serverId: number,
    environmentKey: string,
  ) => Effect.Effect<void, CloudProviderError>;
  /** Recreates the server from its snapshot under the same name. */
  readonly wake: (input: CloudWakeInput) => Effect.Effect<CloudServerRef, CloudProviderError>;
  /** Deletes every labelled server, snapshot and Primary IP of the environment. */
  readonly destroy: (input: {
    readonly environmentKey: string;
  }) => Effect.Effect<CloudDestroyResult, CloudProviderError>;
}
