import type {
  RelayAgentActivityAggregateState,
  RelayAgentActivityState,
  RelayAgentAwarenessPreferences,
  RelayManagedEndpointOrigin,
} from "@specweave-studio/contracts/relay";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const relayMobileDevices = sqliteTable(
  "relay_mobile_devices",
  {
    userId: text("user_id").notNull(),
    deviceId: text("device_id").notNull(),
    label: text("label").notNull().default("iOS device"),
    platform: text("platform").notNull().$type<"ios" | "android">(),
    iosMajorVersion: integer("ios_major_version"),
    androidApiLevel: integer("android_api_level"),
    appVersion: text("app_version"),
    bundleId: text("bundle_id"),
    apsEnvironment: text("aps_environment").$type<"sandbox" | "production">(),
    pushToken: text("push_token"),
    pushToStartToken: text("push_to_start_token"),
    // The DPoP key and Clerk session the phone last used; a removal copies
    // them so the phone stays refused until a fresh interactive sign-in.
    proofKeyThumbprint: text("proof_key_thumbprint"),
    clerkSessionId: text("clerk_session_id"),
    model: text("model"),
    lastSeenAt: text("last_seen_at"),
    // Per-account hash of the phone's own grouping hint. Display grouping
    // only: never read by dropStaleRegistrations, the push-token claim, touch,
    // PhoneRemovals.remove, tombstones or token exchange.
    phoneIdentity: text("phone_identity"),
    preferencesJson: text("preferences_json", { mode: "json" })
      .notNull()
      .$type<RelayAgentAwarenessPreferences>(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.deviceId] }),
    uniqueIndex("idx_relay_mobile_devices_push_token").on(table.pushToken),
    uniqueIndex("idx_relay_mobile_devices_push_to_start_token").on(table.pushToStartToken),
  ],
);

/**
 * Phones removed from an account. While a row matches a phone's device id or
 * DPoP key, the relay refuses its token exchange, registration and connect
 * requests; only a Clerk session created after `removedAt` (a fresh
 * interactive sign-in) clears it.
 */
export const relayMobileDeviceRemovals = sqliteTable(
  "relay_mobile_device_removals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    deviceId: text("device_id"),
    proofKeyThumbprint: text("proof_key_thumbprint"),
    clerkSessionId: text("clerk_session_id"),
    label: text("label"),
    removedAt: text("removed_at").notNull(),
  },
  (table) => [
    index("idx_relay_mobile_device_removals_device").on(table.userId, table.deviceId),
    // Key first: the removal-status check knows only the key.
    index("idx_relay_mobile_device_removals_key").on(table.proofKeyThumbprint, table.userId),
    index("idx_relay_mobile_device_removals_session").on(table.userId, table.clerkSessionId),
  ],
);

/**
 * The DPoP keys an account exchanged Clerk sessions for, written on each
 * token exchange. Removing a phone uses them to find every key and Clerk
 * session the phone used, even one that never registered for notifications,
 * and to tell a phone's key from a browser's.
 */
export const relayClientKeys = sqliteTable(
  "relay_client_keys",
  {
    userId: text("user_id").notNull(),
    proofKeyThumbprint: text("proof_key_thumbprint").notNull(),
    clientId: text("client_id").notNull(),
    deviceId: text("device_id"),
    clerkSessionId: text("clerk_session_id"),
    lastSeenAt: text("last_seen_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.proofKeyThumbprint] }),
    index("idx_relay_client_keys_device").on(table.userId, table.deviceId),
  ],
);

export const relayLiveActivities = sqliteTable(
  "relay_live_activities",
  {
    userId: text("user_id").notNull(),
    deviceId: text("device_id").notNull(),
    activityPushToken: text("activity_push_token"),
    remoteStartQueuedAt: text("remote_start_queued_at"),
    remoteStartedAt: text("remote_started_at"),
    endedAt: text("ended_at"),
    lastAggregateJson: text("last_aggregate_json", {
      mode: "json",
    }).$type<RelayAgentActivityAggregateState>(),
    lastLiveActivityDeliveryAt: text("last_live_activity_delivery_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.deviceId] }),
    uniqueIndex("idx_relay_live_activities_activity_push_token").on(table.activityPushToken),
  ],
);

export const relayEnvironmentLinks = sqliteTable(
  "relay_environment_links",
  {
    userId: text("user_id").notNull(),
    environmentId: text("environment_id").notNull(),
    environmentLabel: text("environment_label").notNull().default("Studio Environment"),
    environmentPublicKey: text("environment_public_key").notNull(),
    endpointHttpBaseUrl: text("endpoint_http_base_url").notNull(),
    endpointWsBaseUrl: text("endpoint_ws_base_url").notNull(),
    endpointProviderKind: text("endpoint_provider_kind").notNull(),
    notificationsEnabled: integer("notifications_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    liveActivitiesEnabled: integer("live_activities_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    managedTunnelsEnabled: integer("managed_tunnels_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    // Opt-in: hold webhook requests while the environment is offline.
    holdWebhooksWhileOffline: integer("hold_webhooks_while_offline", { mode: "boolean" })
      .notNull()
      .default(false),
    createdByDeviceId: text("created_by_device_id"),
    // Hash of the machine's hardware identity, salted with the user id. The
    // machine sends only its own hash of the hardware id and home folder, so
    // the raw hardware id never leaves it. A new link with the same value
    // replaces the account's older link for that machine.
    hardwareIdentity: text("hardware_identity"),
    // The install's identity, not salted per account, hashed with a relay-only
    // pepper. Lets the relay allow one free account's managed links per install.
    installHash: text("install_hash"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.environmentId] }),
    index("idx_relay_environment_links_environment").on(table.environmentId, table.revokedAt),
    index("idx_relay_environment_links_hardware").on(
      table.userId,
      table.hardwareIdentity,
      table.revokedAt,
    ),
    index("idx_relay_environment_links_install").on(table.installHash, table.revokedAt),
  ],
);

export const relayManagedEndpointAllocations = sqliteTable(
  "relay_managed_endpoint_allocations",
  {
    userId: text("user_id").notNull(),
    environmentId: text("environment_id").notNull(),
    hostname: text("hostname").notNull(),
    tunnelId: text("tunnel_id"),
    tunnelName: text("tunnel_name").notNull(),
    dnsRecordId: text("dns_record_id"),
    readyAt: text("ready_at"),
    recoveryEnabledAt: text("recovery_enabled_at"),
    recoveryEnvironmentPublicKey: text("recovery_environment_public_key"),
    // Set when cleanup deletes the recorded tunnel; cleared when a tunnel is recorded again.
    tunnelReleasedAt: text("tunnel_released_at"),
    // Set once Cloudflare confirms the recorded tunnel is deleted; cleared when a
    // tunnel is recorded again. A recorded tunnel without it may still exist, so
    // it keeps holding its slots.
    tunnelDeletedAt: text("tunnel_deleted_at"),
    /** When the current tunnel id was first recorded; the census adds tunnels recorded after its count. */
    tunnelRecordedAt: text("tunnel_recorded_at"),
    // Which capacity the slot draws on: "free" (the shared free pool), "paid"
    // (an entitlement) or "granted" (a manual override).
    pool: text("pool").notNull().default("free"),
    origin: text("origin", { mode: "json" }).$type<RelayManagedEndpointOrigin>(),
    generation: integer("generation").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.environmentId] }),
    uniqueIndex("idx_relay_managed_endpoint_allocations_hostname").on(table.hostname),
    uniqueIndex("idx_relay_managed_endpoint_allocations_tunnel_name").on(table.tunnelName),
  ],
);

/**
 * The last count of every tunnel in the Cloudflare account, read by the cron.
 * All stages and anything else in the account share Cloudflare's tunnel limit,
 * so this, not one stage's allocation rows, is what new tunnels are checked
 * against. One row, id "cloudflare-account".
 */
export const relayTunnelCensus = sqliteTable("relay_tunnel_census", {
  id: text("id").primaryKey(),
  totalTunnels: integer("total_tunnels").notNull(),
  checkedAt: text("checked_at").notNull(),
  /** The highest alert threshold already sent for the current climb; 0 for none. */
  alertedLevel: integer("alerted_level").notNull().default(0),
  alertedAt: text("alerted_at"),
});

/**
 * Extra managed links on top of an account's free or founder limit: granted by
 * the owner today, bought through checkout once it is on. While `periodEnd` is
 * unset or in the future the links count; after it they stop counting, and
 * links over the new limit are unlinked once the notice period has passed.
 */
export const relayConnectEntitlements = sqliteTable(
  "relay_connect_entitlements",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    extraLinks: integer("extra_links").notNull(),
    /** "manual" (the owner) or "checkout" (a payment webhook). */
    source: text("source").notNull(),
    /** The payment provider's subscription id, so a repeated webhook is a no-op. */
    externalRef: text("external_ref"),
    periodEnd: text("period_end"),
    /** When the account was told its extra links ended; links over the limit go 7 days later. */
    noticeSentAt: text("notice_sent_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_relay_connect_entitlements_user").on(table.userId),
    uniqueIndex("idx_relay_connect_entitlements_external_ref").on(table.externalRef),
  ],
);

/** Every change to an entitlement, and every link removed when one ended. */
export const relayConnectEntitlementEvents = sqliteTable(
  "relay_connect_entitlement_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    entitlementId: text("entitlement_id"),
    /** "granted", "changed", "ended", "notice_sent", "unlinked_over_limit". */
    kind: text("kind").notNull(),
    detailJson: text("detail_json"),
    /** The owner's user id, "checkout", or "cron". */
    actor: text("actor").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_relay_connect_entitlement_events_user").on(table.userId, table.createdAt)],
);

export const relayManagedTunnelLimits = sqliteTable("relay_managed_tunnel_limits", {
  userId: text("user_id").primaryKey(),
  maxTunnels: integer("max_tunnels").notNull(),
  unlimited: integer("unlimited", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * A Connect promo such as the "Founding 300". `seatsGranted` only grows:
 * deleting a founder's account never returns the seat. `grantsOpen` is the
 * kill switch for new founder numbers; existing founders keep theirs.
 */
export const relayConnectPromos = sqliteTable("relay_connect_promos", {
  id: text("id").primaryKey(),
  seatCap: integer("seat_cap").notNull(),
  seatsGranted: integer("seats_granted").notNull().default(0),
  founderTunnelLimit: integer("founder_tunnel_limit").notNull(),
  grantsOpen: integer("grants_open", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** One row per account that has linked a managed machine, in signup order. */
export const relayConnectAccounts = sqliteTable(
  "relay_connect_accounts",
  {
    userId: text("user_id").primaryKey(),
    promoId: text("promo_id"),
    founderNumber: integer("founder_number"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_relay_connect_accounts_founder_number").on(table.promoId, table.founderNumber),
  ],
);

/**
 * Accounts whose deletion has started. Written first by account deletion and
 * never removed (Clerk user ids are not reused), so a link racing the
 * deletion cannot create a Connect account or a managed allocation for it.
 */
export const relayAccountDeletions = sqliteTable("relay_account_deletions", {
  userId: text("user_id").primaryKey(),
  startedAt: text("started_at").notNull(),
});

export const relayEnvironmentCredentials = sqliteTable(
  "relay_environment_credentials",
  {
    credentialId: text("credential_id").primaryKey(),
    environmentId: text("environment_id").notNull(),
    environmentPublicKey: text("environment_public_key").notNull(),
    credentialHash: text("credential_hash").notNull(),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_relay_environment_credentials_hash").on(table.credentialHash),
    index("idx_relay_environment_credentials_environment").on(table.environmentId, table.revokedAt),
    index("idx_relay_environment_credentials_environment_key").on(
      table.environmentId,
      table.environmentPublicKey,
      table.revokedAt,
    ),
  ],
);

export const relayAgentActivityRows = sqliteTable(
  "relay_agent_activity_rows",
  {
    environmentId: text("environment_id").notNull(),
    environmentPublicKey: text("environment_public_key").notNull(),
    threadId: text("thread_id").notNull(),
    stateJson: text("state_json", { mode: "json" }).notNull().$type<RelayAgentActivityState>(),
    updatedAt: text("updated_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.environmentId, table.environmentPublicKey, table.threadId] }),
    index("idx_relay_agent_activity_rows_updated").on(table.updatedAt),
  ],
);

export const relayDeliveryAttempts = sqliteTable(
  "relay_delivery_attempts",
  {
    id: text("id").primaryKey(),
    createdAt: text("created_at").notNull(),
    userId: text("user_id"),
    environmentId: text("environment_id"),
    threadId: text("thread_id"),
    deviceId: text("device_id"),
    kind: text("kind").notNull(),
    sourceJobId: text("source_job_id"),
    tokenSuffix: text("token_suffix"),
    apnsStatus: integer("apns_status"),
    apnsReason: text("apns_reason"),
    apnsId: text("apns_id"),
    transportError: text("transport_error"),
  },
  (table) => [
    index("idx_relay_delivery_attempts_created").on(table.createdAt),
    uniqueIndex("idx_relay_delivery_attempts_source_job").on(table.sourceJobId),
  ],
);

export const relayDpopProofs = sqliteTable(
  "relay_dpop_proofs",
  {
    thumbprint: text("thumbprint").notNull(),
    jti: text("jti").notNull(),
    iat: integer("iat").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.thumbprint, table.jti] }),
    index("idx_relay_dpop_proofs_expires_at").on(table.expiresAt),
  ],
);

/**
 * What an owner did from the Connect admin page: one row per action, written
 * before the action runs. Rows are never updated except for `outcome`, and
 * deleted only with the account they name, when that person deletes it.
 * `beforeJson` and `afterJson` hold no key, credential or token.
 */
export const relayAdminActions = sqliteTable(
  "relay_admin_actions",
  {
    id: text("id").primaryKey(),
    /** The owner who acted. */
    ownerUserId: text("owner_user_id").notNull(),
    /** "set_machine_limit", "unlink_machine" or "remove_phone". */
    action: text("action").notNull(),
    /** The account acted on. */
    targetUserId: text("target_user_id").notNull(),
    /** The machine's environment id or the phone's device id; null for a limit change. */
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    /** "started", "done" or "failed". */
    outcome: text("outcome").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_relay_admin_actions_created").on(table.createdAt),
    index("idx_relay_admin_actions_target").on(table.targetUserId, table.createdAt),
  ],
);
