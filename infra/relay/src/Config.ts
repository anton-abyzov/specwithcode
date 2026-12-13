import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

export const ApnsEnvironment = Schema.Literals(["sandbox", "production"]);
export type ApnsEnvironment = typeof ApnsEnvironment.Type;

export const ManagedEndpointCleanupMode = Schema.Literals(["off", "dry-run", "enabled"]);
export type ManagedEndpointCleanupMode = typeof ManagedEndpointCleanupMode.Type;
const decodeManagedEndpointCleanupMode = Schema.decodeUnknownEffect(ManagedEndpointCleanupMode);

const RELAY_TUNNEL_CLEANUP_MODE = "RELAY_TUNNEL_CLEANUP_MODE";
/** Separate switch for tunnels whose host never registered recovery. */
const RELAY_LEGACY_TUNNEL_CLEANUP_MODE = "RELAY_LEGACY_TUNNEL_CLEANUP_MODE";

const cleanupModeConfig = (name: string) =>
  Config.String(name).pipe(
    Config.withDefault("off"),
    Config.map((value) => value.trim() || "off"),
    Config.mapEffect((value) =>
      decodeManagedEndpointCleanupMode(value).pipe(
        Effect.mapError((error) => new Config.ConfigError(error)),
      ),
    ),
  );

export const managedEndpointCleanupModeConfig = cleanupModeConfig(RELAY_TUNNEL_CLEANUP_MODE);
export const legacyManagedEndpointCleanupModeConfig = cleanupModeConfig(
  RELAY_LEGACY_TUNNEL_CLEANUP_MODE,
);

/**
 * Overrides the 7-day legacy grace period, in minutes, so the disposable
 * canary stage can exercise legacy cleanup. Ignored on the prod stage.
 */
const RELAY_LEGACY_TUNNEL_GRACE_MINUTES = "RELAY_LEGACY_TUNNEL_GRACE_MINUTES";

// A zero or negative override would be ignored at runtime, silently leaving
// the canary on the 7-day grace period, so reject it when the deploy reads it.
export const legacyTunnelGraceMinutesConfig = Config.option(
  Config.schema(
    Schema.NumberFromString.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0))),
    RELAY_LEGACY_TUNNEL_GRACE_MINUTES,
  ),
);

const decodePositiveInteger = Schema.decodeUnknownEffect(
  Schema.NumberFromString.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0))),
);

// Unset GitHub variables reach the deploy as empty strings, so blank means unset.
const optionalPositiveIntegerConfig = (name: string) =>
  Config.String(name).pipe(
    Config.withDefault(""),
    Config.mapEffect((raw) => {
      const value = raw.trim();
      return value === ""
        ? Effect.succeed(undefined)
        : decodePositiveInteger(value).pipe(
            Effect.mapError((error) => new Config.ConfigError(error)),
          );
    }),
  );

/** Managed machines an account without an override or founder seat may link. */
export const DEFAULT_CONNECT_FREE_TUNNEL_LIMIT = 3;

export const connectFreeTunnelLimitConfig = optionalPositiveIntegerConfig(
  "RELAY_CONNECT_FREE_TUNNEL_LIMIT",
).pipe(Config.map((value) => value ?? DEFAULT_CONNECT_FREE_TUNNEL_LIMIT));

/**
 * Total managed tunnels; unset means no global cap. Checked against this
 * stage's allocations and against the cron's count of every tunnel in the
 * Cloudflare account. Required on the prod stage.
 */
export const globalManagedTunnelCapConfig = optionalPositiveIntegerConfig(
  "RELAY_GLOBAL_MANAGED_TUNNEL_CAP",
);

/**
 * Free managed links across all accounts, founders included: the shared free
 * pool. Paid and granted links sit outside it. Unset means no free-pool cap.
 * Required on the prod stage, and never above the global cap.
 */
export const freeManagedTunnelCapConfig = optionalPositiveIntegerConfig(
  "RELAY_FREE_MANAGED_TUNNEL_CAP",
);

/** The kill switch: "true" refuses every new managed link and keeps existing ones. */
export const managedLinksDisabledConfig = Config.String("RELAY_MANAGED_LINKS_DISABLED").pipe(
  Config.withDefault(""),
  Config.map((raw) => ["true", "1", "yes", "on"].includes(raw.trim().toLowerCase())),
);

/**
 * From this date a second free account linking a managed machine from an
 * install that already has one is refused; before it, the relay only logs it.
 */
export const DEFAULT_INSTALL_GUARD_ENFORCE_AFTER = "2027-01-04T00:00:00.000Z";

const decodeIsoDate = Schema.decodeUnknownEffect(Schema.DateTimeUtcFromString);

export const installGuardEnforceAfterConfig = Config.String(
  "RELAY_INSTALL_GUARD_ENFORCE_AFTER",
).pipe(
  Config.withDefault(""),
  Config.mapEffect((raw) =>
    decodeIsoDate(raw.trim() || DEFAULT_INSTALL_GUARD_ENFORCE_AFTER).pipe(
      Effect.map(DateTime.formatIso),
      Effect.mapError((error) => new Config.ConfigError(error)),
    ),
  ),
);

export class ProductionTunnelCapsMissing extends Schema.TaggedError<ProductionTunnelCapsMissing>()(
  "ProductionTunnelCapsMissing",
  { detail: Schema.String },
) {
  override get message(): string {
    return `Production relay deploy refused: ${this.detail}`;
  }
}

/**
 * The prod stage must not run without caps: free users could otherwise grow
 * the Cloudflare tunnel count past what is included.
 */
export function checkProductionTunnelCaps(input: {
  readonly stage: string;
  readonly globalCap: number | undefined;
  readonly freeCap: number | undefined;
  readonly cleanupMode: ManagedEndpointCleanupMode;
}): ProductionTunnelCapsMissing | undefined {
  if (input.stage !== "prod") return undefined;
  if (input.globalCap === undefined) {
    return new ProductionTunnelCapsMissing({ detail: "RELAY_GLOBAL_MANAGED_TUNNEL_CAP is unset" });
  }
  if (input.freeCap === undefined) {
    return new ProductionTunnelCapsMissing({ detail: "RELAY_FREE_MANAGED_TUNNEL_CAP is unset" });
  }
  if (input.freeCap > input.globalCap) {
    return new ProductionTunnelCapsMissing({
      detail: "RELAY_FREE_MANAGED_TUNNEL_CAP is above RELAY_GLOBAL_MANAGED_TUNNEL_CAP",
    });
  }
  if (input.cleanupMode !== "enabled") {
    return new ProductionTunnelCapsMissing({
      detail: "RELAY_TUNNEL_CLEANUP_MODE must be enabled on prod",
    });
  }
  return undefined;
}

const decodeAdminUserIds = Schema.decodeUnknownEffect(
  Schema.Array(Schema.String.pipe(Schema.check(Schema.isPattern(/^user_[A-Za-z0-9]+$/u)))),
);

/**
 * Clerk user ids of the owners who may use the admin routes, comma separated
 * in `RELAY_ADMIN_USER_IDS`. Unset or blank means nobody: the routes answer
 * 404. A malformed id fails the deploy instead of silently admitting no one.
 */
export const adminUserIdsConfig = Config.String("RELAY_ADMIN_USER_IDS").pipe(
  Config.withDefault(""),
  Config.mapEffect((raw) =>
    decodeAdminUserIds(
      raw
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id !== ""),
    ).pipe(
      Effect.map((ids): ReadonlyArray<string> => [...new Set(ids)]),
      Effect.mapError((error) => new Config.ConfigError(error)),
    ),
  ),
);

/**
 * The Svix signing secret of the Clerk webhook endpoint for user.deleted. It
 * is optional so a deploy without it still succeeds; blank counts as unset
 * because an unset GitHub secret reaches the deploy as an empty string.
 */
export const clerkWebhookSigningSecretConfig = Config.option(
  Config.Redacted("CLERK_WEBHOOK_SIGNING_SECRET"),
).pipe(Config.map(Option.filter((value) => Redacted.value(value).trim().length > 0)));

export interface ApnsCredentials {
  readonly teamId: string;
  readonly keyId: string;
  readonly privateKey: Redacted.Redacted<string>;
  readonly bundleId: string;
  readonly environment: ApnsEnvironment;
}

export class RelayConfiguration extends Context.Service<
  RelayConfiguration,
  {
    readonly relayIssuer: string;
    readonly apns: ApnsCredentials | null;
    readonly fcmServiceAccount?: Redacted.Redacted<string>;
    readonly clerkSecretKey: Redacted.Redacted<string>;
    readonly clerkPublishableKey: string;
    readonly clerkJwtAudience: string;
    /**
     * Clerk's PEM public key. When set, session tokens verify without fetching
     * JWKS from Clerk's Backend API on every cold isolate.
     */
    readonly clerkJwtKey?: string;
    /** Signs Clerk's user.deleted webhook (`whsec_...`). Unset: the webhook refuses every request. */
    readonly clerkWebhookSigningSecret?: Redacted.Redacted<string>;
    readonly apnsDeliveryJobSigningSecret: Redacted.Redacted<string>;
    readonly cloudMintPrivateKey: Redacted.Redacted<string>;
    readonly cloudMintPublicKey: string;
    readonly managedEndpointBaseDomain: string | undefined;
    readonly managedEndpointNamespace: string | undefined;
    readonly managedEndpointCleanupMode?: ManagedEndpointCleanupMode;
    readonly legacyManagedEndpointCleanupMode?: ManagedEndpointCleanupMode;
    /** Canary-only override of the legacy grace period; ignored on prod. */
    readonly legacyTunnelGraceMinutes?: number;
    /** Managed machines for accounts without an override or founder seat. Default 3. */
    readonly connectFreeTunnelLimit?: number;
    /** New managed machine allocations stop at this total. Unset means no cap. */
    readonly globalManagedTunnelCap?: number;
    /** New free links stop at this total across all accounts. Unset means no cap. */
    readonly freeManagedTunnelCap?: number;
    /** The kill switch: no new managed link at all. */
    readonly managedLinksDisabled?: boolean;
    /** From this ISO time the one-free-account-per-install guard refuses instead of logging. */
    readonly installGuardEnforceAfter?: string;
    /** Peppers the per-install hash the relay stores; unset means it stores none. */
    readonly installIdentityPepper?: Redacted.Redacted<string>;
    /** Owners who may use the admin routes. Unset or empty means nobody. */
    readonly adminUserIds?: ReadonlyArray<string>;
  }
>()("studio-relay/Config/RelayConfiguration") {}

export const make = (configuration: RelayConfiguration["Service"]) =>
  RelayConfiguration.of(configuration);

export const layer = (configuration: RelayConfiguration["Service"]) =>
  Layer.succeed(RelayConfiguration, make(configuration));
