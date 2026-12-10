import type { CloudEnvironment, SshHost } from "@specweave-studio/contracts";
import type * as Effect from "effect/Effect";
import type { CloudEnvironmentProvider } from "./CloudEnvironmentProvider.ts";

/**
 * What the cloud environment service needs from the rest of the server
 * (1648). The live layer wires the real secret store, relay, fleet and
 * provider; tests pass fakes, so the whole lifecycle runs without a network.
 */

/** A stored environment: what clients see, plus what only this machine keeps. */
export interface StoredCloudEnvironment extends CloudEnvironment {
  /** The server name, kept across sleep and wake. */
  readonly name: string;
  /** SHA-256 of the current single-use enrolment code, while one is open. */
  readonly enrolmentHash: string | null;
  readonly enrolmentExpiresAt: string | null;
  /**
   * Set when the VM joins the fleet: this machine's workers are still to be allowed
   * there. Cleared only by a successful allow, so a later Stop is never undone, and
   * missing (false) on records made before 1724, which are never allowed silently.
   */
  readonly workersPending?: boolean;
  /** When the VM joined; the automatic allow stops retrying 10 minutes later. */
  readonly workersPendingSince?: string;
}

/**
 * A host set up over SSH (1647): its own record, never a `StoredCloudEnvironment`,
 * so no provider call (sleep, expiry, destroy) ever touches it.
 */
export interface StoredSshHost extends Omit<SshHost, "logTail"> {
  readonly enrolmentHash: string | null;
  readonly enrolmentExpiresAt: string | null;
}

export interface CloudEnvironmentStoreFile {
  readonly version: 1;
  readonly environments: ReadonlyArray<StoredCloudEnvironment>;
  /** Hosts set up over SSH; absent in files from before 1647. */
  readonly sshHosts?: ReadonlyArray<StoredSshHost>;
  /** Environment ids to unlink from Connect as soon as a sign-in is at hand. */
  readonly pendingUnlinks: ReadonlyArray<string>;
}

export const EMPTY_STORE: CloudEnvironmentStoreFile = {
  version: 1,
  environments: [],
  pendingUnlinks: [],
};

/** A relay answer, passed back to the VM as it came. */
export interface RelayAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface CloudEnvironmentPorts {
  readonly store: {
    readonly read: Effect.Effect<CloudEnvironmentStoreFile>;
    readonly write: (file: CloudEnvironmentStoreFile) => Effect.Effect<void>;
  };
  readonly token: {
    readonly get: Effect.Effect<string | null>;
    readonly set: (token: string) => Effect.Effect<void>;
    readonly clear: Effect.Effect<void>;
  };
  readonly provider: (token: string) => Effect.Effect<CloudEnvironmentProvider>;
  /** This machine as broker: its Connect address and environment id. */
  readonly broker: Effect.Effect<{
    readonly address: string | null;
    readonly environmentId: string;
    readonly machineLabel: string;
  }>;
  readonly relay: {
    /** This server's own Connect sign-in (from `connect link`), when it has one. */
    readonly serverBearer: Effect.Effect<string | null>;
    readonly challenge: (bearer: string, payload: unknown) => Effect.Effect<RelayAnswer>;
    readonly link: (bearer: string, payload: unknown) => Effect.Effect<RelayAnswer>;
    readonly unlink: (bearer: string, environmentId: string) => Effect.Effect<boolean>;
    /** Managed slots in use and the account's limit (null: unlimited). */
    readonly slots: (
      bearer: string,
    ) => Effect.Effect<{ readonly used: number; readonly max: number | null } | null>;
  };
  readonly fleet: {
    /**
     * Redeems a `fleet invite` line from the VM; returns its fleet machine id.
     * Refuses a line that does not name `expectedEnvironmentId` (the VM that linked).
     */
    readonly add: (
      line: string,
      label: string,
      expectedEnvironmentId: string,
    ) => Effect.Effect<string, string>;
    readonly remove: (fleetMachineId: string) => Effect.Effect<void>;
    /**
     * Lets this machine's workers run on the VM it created (full access), minted with
     * the fleet key the VM gave it: no code on the VM. "later" means try again soon.
     */
    readonly allowWorkers: (fleetMachineId: string) => Effect.Effect<"allowed" | "later", string>;
    /**
     * The VM's activity: null when it cannot be reached. `quiet` is true only
     * when nothing runs or waits there (runs, queue, requests, routines, copies).
     */
    readonly activity: (
      fleetMachineId: string,
    ) => Effect.Effect<{ readonly activeRuns: number; readonly quiet: boolean } | null>;
  };
  readonly userData: (input: {
    readonly environmentKey: string;
    readonly brokerAddress: string;
    readonly enrolmentCode: string;
    readonly coordinatorEnvironmentId: string;
    readonly label: string;
    readonly wake: boolean;
  }) => string;
  readonly randomCode: Effect.Effect<string>;
  readonly randomKey: Effect.Effect<string>;
}
