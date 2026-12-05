import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";

/**
 * Cloud environments (1648): Linux VMs the app creates in the user's own cloud
 * account (Hetzner first), which join the fleet like any other machine. The
 * user pays the cloud provider directly. The provider token stays on the
 * machine that stores it and is never returned by any of these calls.
 */
const bounded = (max: number) => Schema.String.check(Schema.isMaxLength(max));

export const CloudProviderKind = Schema.Literals(["hetzner"]);
export type CloudProviderKind = typeof CloudProviderKind.Type;

/**
 * `creating`: the server is being made and installs the app.
 * `linking`: it is up and waits to link through this machine (a Connect sign-in is needed).
 * `running`: linked and in the fleet.
 * `going_to_sleep`: snapshot, then delete. `sleeping`: only the snapshot remains.
 * `waking`: recreating from the snapshot. `destroying`: deleting everything.
 * `failed`: the last step stopped; `detail` says why and what is kept.
 */
export const CloudEnvironmentState = Schema.Literals([
  "creating",
  "linking",
  "running",
  "going_to_sleep",
  "sleeping",
  "waking",
  "destroying",
  "failed",
]);
export type CloudEnvironmentState = typeof CloudEnvironmentState.Type;

/** How the fleet reaches it: a managed Connect link, or the user's own route. */
export const CloudEnvironmentRoute = Schema.Literals(["connect", "own"]);
export type CloudEnvironmentRoute = typeof CloudEnvironmentRoute.Type;

export const CloudPrice = Schema.Struct({
  location: bounded(32),
  hourlyNet: Schema.Number,
  monthlyNet: Schema.Number,
});
export type CloudPrice = typeof CloudPrice.Type;

export const CloudSize = Schema.Struct({
  id: bounded(64),
  description: bounded(200),
  cores: Schema.Number,
  memoryGb: Schema.Number,
  diskGb: Schema.Number,
  architecture: bounded(16),
  prices: Schema.Array(CloudPrice),
});
export type CloudSize = typeof CloudSize.Type;

export const CloudLocation = Schema.Struct({
  id: bounded(32),
  description: bounded(200),
  country: bounded(8),
});
export type CloudLocation = typeof CloudLocation.Type;

/** Prices that apply whatever the size: snapshot storage and a Primary IPv4. */
export const CloudPricing = Schema.Struct({
  currency: bounded(8),
  snapshotPerGbMonthNet: Schema.Number,
  ipv4MonthlyNet: Schema.Array(Schema.Struct({ location: bounded(32), monthlyNet: Schema.Number })),
});
export type CloudPricing = typeof CloudPricing.Type;

export const CloudEnvironmentCost = Schema.Struct({
  currency: bounded(8),
  /** The server while it runs; Hetzner caps hourly billing at the monthly price. */
  hourlyNet: Schema.Number,
  monthlyNet: Schema.Number,
  /** Included in the server price while it runs; nothing while asleep (it is deleted). */
  ipv4MonthlyNet: Schema.Number,
  snapshotGb: Schema.NullOr(Schema.Number),
  snapshotMonthlyNet: Schema.NullOr(Schema.Number),
});
export type CloudEnvironmentCost = typeof CloudEnvironmentCost.Type;

export const CloudEnvironment = Schema.Struct({
  id: bounded(64),
  label: bounded(80),
  provider: CloudProviderKind,
  sizeId: bounded(64),
  location: bounded(32),
  state: CloudEnvironmentState,
  detail: Schema.NullOr(bounded(2000)),
  route: Schema.NullOr(CloudEnvironmentRoute),
  serverId: Schema.NullOr(Schema.Number),
  snapshotId: Schema.NullOr(Schema.Number),
  /** The VM's own environment id, once it linked. */
  environmentId: Schema.NullOr(bounded(128)),
  /** Its id in this machine's fleet, once paired. */
  fleetMachineId: Schema.NullOr(bounded(128)),
  /** It still holds one of the account's managed Connect slots. */
  slotHeld: Schema.Boolean,
  autoSleep: Schema.Boolean,
  idleSleepMinutes: Schema.Number,
  createdAt: bounded(64),
  updatedAt: bounded(64),
  /** The last time it was seen with work running, or woken. */
  lastActiveAt: Schema.NullOr(bounded(64)),
  cost: Schema.NullOr(CloudEnvironmentCost),
});
export type CloudEnvironment = typeof CloudEnvironment.Type;

export const CloudEnvironmentsSnapshot = Schema.Struct({
  provider: CloudProviderKind,
  tokenStored: Schema.Boolean,
  /** This machine has a Connect address a new VM can reach to link through it. */
  brokerAddress: Schema.NullOr(bounded(512)),
  /** This machine's server holds its own Connect sign-in, so it can link VMs with no window open. */
  serverCanLink: Schema.Boolean,
  /** Slots of slept or destroyed VMs that free at the next Connect sign-in this machine sees. */
  pendingUnlinks: Schema.Number,
  environments: Schema.Array(CloudEnvironment),
});
export type CloudEnvironmentsSnapshot = typeof CloudEnvironmentsSnapshot.Type;

export const CloudCatalog = Schema.Struct({
  sizes: Schema.Array(CloudSize),
  locations: Schema.Array(CloudLocation),
  pricing: CloudPricing,
});
export type CloudCatalog = typeof CloudCatalog.Type;

export const CloudSetTokenInput = Schema.Struct({ token: bounded(512) });
export const CloudCreateInput = Schema.Struct({
  label: bounded(80),
  sizeId: bounded(64),
  location: bounded(32),
});
export const CloudIdInput = Schema.Struct({ id: bounded(64) });
export const CloudDestroyInput = Schema.Struct({
  id: bounded(64),
  /** The person typed the environment's name to confirm. */
  confirmLabel: bounded(80),
  /** Destroy even while threads run there. */
  force: Schema.optionalKey(Schema.Boolean),
});
export const CloudUpdateInput = Schema.Struct({
  id: bounded(64),
  autoSleep: Schema.optionalKey(Schema.Boolean),
  idleSleepMinutes: Schema.optionalKey(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(5), Schema.isLessThanOrEqualTo(1440)),
  ),
});
/** A fresh Connect token from the app window, used at once to link a waiting VM and then dropped. */
/**
 * The window hands this machine a fresh Connect token while Settings is open.
 * Without `id` it only frees queued slots and reads the slot count.
 */
export const CloudLinkStepInput = Schema.Struct({
  id: Schema.optionalKey(bounded(64)),
  clerkToken: bounded(8192),
});
/** Managed Connect links in use on the account; `max` null means no limit. */
export const CloudSlotUse = Schema.Struct({
  used: Schema.Number,
  max: Schema.NullOr(Schema.Number),
});
export type CloudSlotUse = typeof CloudSlotUse.Type;
export const CloudLinkStepResult = Schema.Struct({
  outcome: Schema.Literals(["linked", "not_waiting", "limit", "failed"]),
  detail: Schema.NullOr(bounded(2000)),
  slots: Schema.optionalKey(Schema.NullOr(CloudSlotUse)),
});
export type CloudLinkStepResult = typeof CloudLinkStepResult.Type;

export class CloudEnvironmentError extends Schema.TaggedError<CloudEnvironmentError>()(
  "CloudEnvironmentError",
  {
    code: Schema.Literals([
      "no_token",
      "token_rejected",
      "not_found",
      "busy",
      "confirm_mismatch",
      "no_broker",
      "invalid_state",
      "provider",
    ]),
    reason: bounded(2000),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export const CLOUD_ENVIRONMENT_RPC_METHODS = {
  list: "cloudEnvironments.list",
  catalog: "cloudEnvironments.catalog",
  setToken: "cloudEnvironments.setToken",
  clearToken: "cloudEnvironments.clearToken",
  create: "cloudEnvironments.create",
  sleep: "cloudEnvironments.sleep",
  wake: "cloudEnvironments.wake",
  destroy: "cloudEnvironments.destroy",
  update: "cloudEnvironments.update",
  linkStep: "cloudEnvironments.linkStep",
} as const;

const error = Schema.Union([CloudEnvironmentError, EnvironmentAuthorizationError]);
const M = CLOUD_ENVIRONMENT_RPC_METHODS;
export const cloudEnvironmentRpcs = [
  Rpc.make(M.list, { payload: Schema.Struct({}), success: CloudEnvironmentsSnapshot, error }),
  Rpc.make(M.catalog, { payload: Schema.Struct({}), success: CloudCatalog, error }),
  Rpc.make(M.setToken, { payload: CloudSetTokenInput, success: CloudEnvironmentsSnapshot, error }),
  Rpc.make(M.clearToken, {
    payload: Schema.Struct({}),
    success: CloudEnvironmentsSnapshot,
    error,
  }),
  Rpc.make(M.create, { payload: CloudCreateInput, success: CloudEnvironment, error }),
  Rpc.make(M.sleep, { payload: CloudIdInput, success: CloudEnvironment, error }),
  Rpc.make(M.wake, { payload: CloudIdInput, success: CloudEnvironment, error }),
  Rpc.make(M.destroy, { payload: CloudDestroyInput, success: CloudEnvironment, error }),
  Rpc.make(M.update, { payload: CloudUpdateInput, success: CloudEnvironment, error }),
  Rpc.make(M.linkStep, { payload: CloudLinkStepInput, success: CloudLinkStepResult, error }),
] as const;

/** Labels on every server, snapshot and Primary IP the app creates. */
export const CLOUD_LABEL_MANAGED_BY = "managed-by";
export const CLOUD_LABEL_MANAGED_BY_VALUE = "specwithcode";
export const CLOUD_LABEL_ENVIRONMENT = "specwithcode-environment";
