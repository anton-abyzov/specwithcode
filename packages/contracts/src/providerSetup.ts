import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";

import {
  EnvironmentId,
  ForwardCompatibleArray,
  ForwardCompatibleNullable,
  ForwardCompatibleOptional,
  IsoDateTime,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderAccountRefusal } from "./acpRegistry.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

export const ProviderSetupInput = Schema.Struct({
  instanceId: ProviderInstanceId,
});
export type ProviderSetupInput = typeof ProviderSetupInput.Type;

export const ProviderAuthLogoutInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  /**
   * The person confirmed the sign-out may also clear a credential store other
   * tools on the machine share (`auth.sharedCredentialWarning`). Older servers ignore it.
   */
  clearShared: Schema.optionalKey(Schema.Boolean),
});
export type ProviderAuthLogoutInput = typeof ProviderAuthLogoutInput.Type;

export const CodexAuthCallbackInput = Schema.Struct({
  authorizationUrl: Schema.String.check(Schema.isMaxLength(16_384)),
  returnUrl: Schema.String.check(Schema.isMaxLength(4_096)),
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId,
  flowId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type CodexAuthCallbackInput = typeof CodexAuthCallbackInput.Type;
export const CodexAuthCallbackState = Schema.Union([
  Schema.Struct({ phase: Schema.Literal("ready") }),
  Schema.Struct({
    phase: Schema.Literal("finished"),
    callbackUrl: Schema.String.check(Schema.isMaxLength(16_384)),
  }),
]);

const SetupOperationId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
// An environment supplies these links and the client opens them, so anything
// but a web address (a `javascript:` URL runs as the client) is refused. Only
// decoding checks: the server encodes any link it has, and the client drops it.
function hasWebHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname !== "";
  } catch {
    return false;
  }
}
const SignInUrl = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transformEffect({
      decode: (raw, options) => {
        const url = raw.trim();
        return url.length <= 16_384 && /^https?:\/\//i.test(url) && hasWebHost(url)
          ? Effect.succeed(url)
          : Effect.fail(
              new SchemaIssue.InvalidValue({ message: "Expected a web address" }, raw, options),
            );
      },
      encode: (url) => Effect.succeed(url),
    }),
  ),
);

export const ProviderAuthMethod = Schema.Struct({
  id: SetupOperationId,
  accountEmail: Schema.optional(TrimmedNonEmptyString),
  name: TrimmedNonEmptyString,
  description: Schema.NullOr(Schema.String),
  type: Schema.Literals(["agent", "terminal", "credentials"]),
});
export type ProviderAuthMethod = typeof ProviderAuthMethod.Type;

// These describe client interactions, not OAuth grant types. The provider
// adapter remains responsible for credentials, callbacks, and refresh.
export const ProviderAuthInteraction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("browser"),
    id: SetupOperationId,
    url: SignInUrl,
    requiresConsent: Schema.Boolean,
    acceptsCallback: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("deviceCode"),
    id: SetupOperationId,
    url: SignInUrl,
    userCode: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  }),
  Schema.Struct({
    type: Schema.Literal("terminal"),
    id: SetupOperationId,
    output: Schema.String.check(Schema.isMaxLength(16_384)),
    outputOffset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    // Keep native prompts available (for example, keychain consent) while the
    // controlling client presents a device authorization link outside the PTY.
    // A link that is not a web address drops only the link, not the terminal.
    deviceCode: ForwardCompatibleOptional(
      Schema.Struct({
        url: SignInUrl,
        userCode: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("credentials"),
    id: SetupOperationId,
    fields: Schema.Array(
      Schema.Struct({
        name: SetupOperationId,
        label: TrimmedNonEmptyString,
        secret: Schema.Boolean,
      }),
    ).check(Schema.isMaxLength(16)),
  }),
]);
export type ProviderAuthInteraction = typeof ProviderAuthInteraction.Type;

export const ProviderAuthResponse = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("browser"),
    action: Schema.Literals(["accept", "decline"]),
  }),
  Schema.Struct({
    type: Schema.Literal("terminal"),
    data: Schema.String.check(Schema.isMaxLength(4_096)),
    size: Schema.optionalKey(
      Schema.Struct({
        cols: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
        rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("credentials"),
    values: Schema.Record(SetupOperationId, Schema.String.check(Schema.isMaxLength(16_384))).check(
      Schema.isMaxProperties(16),
    ),
  }),
]);
export type ProviderAuthResponse = typeof ProviderAuthResponse.Type;

/** A DNS hostname for Copilot sign-in. The last label cannot be all digits. */
export const CopilotSignInHostPattern =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

export const ProviderAuthStartInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  methodId: Schema.optionalKey(SetupOperationId),
  returnUrl: Schema.optionalKey(Schema.String),
  callbackMode: Schema.optionalKey(Schema.Literals(["server", "client"])),
  /**
   * The GitHub host to sign in to (GitHub Copilot only): `github.com` or an
   * enterprise host such as `company.ghe.com`. Older servers ignore it.
   */
  host: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(253), Schema.isPattern(CopilotSignInHostPattern)),
  ),
  /**
   * Change account: start a fresh credential choice instead of reusing the
   * credential the instance has now. Sent only to a server that advertises
   * `auth.freshSignIn`; older servers ignore it.
   */
  fresh: Schema.optionalKey(Schema.Boolean),
});
export type ProviderAuthStartInput = typeof ProviderAuthStartInput.Type;

export const ProviderAuthRespondInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  flowId: SetupOperationId,
  interactionId: SetupOperationId,
  response: ProviderAuthResponse,
});
export type ProviderAuthRespondInput = typeof ProviderAuthRespondInput.Type;

/**
 * GitHub Copilot sign-ins this machine already has, found without reading a
 * token: whether VS Code has the Copilot extension, and the hosts and accounts
 * `gh auth status` lists (github.com or an enterprise host).
 */
export const CopilotExistingSignIns = Schema.Struct({
  vscodeCopilot: Schema.Boolean,
  ghAccounts: Schema.Array(
    Schema.Struct({
      host: TrimmedNonEmptyString.check(Schema.isMaxLength(253)),
      account: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
    }),
  ).check(Schema.isMaxLength(16)),
});
export type CopilotExistingSignIns = typeof CopilotExistingSignIns.Type;

export const ProviderAuthState = Schema.Struct({
  instanceId: ProviderInstanceId,
  phase: Schema.Literals([
    "idle",
    "starting",
    "waiting",
    "verifying",
    "succeeded",
    "failed",
    "cancelled",
  ]),
  flowId: Schema.NullOr(SetupOperationId),
  // A link that is not a web address decodes as no link rather than failing the state.
  authorizationUrl: ForwardCompatibleNullable(SignInUrl),
  expiresAt: Schema.NullOr(IsoDateTime),
  message: Schema.NullOr(Schema.String),
  // Newer servers may add method types, interactions, or owners; older
  // clients drop what they cannot decode instead of rejecting the state.
  methods: Schema.optionalKey(
    ForwardCompatibleArray(ProviderAuthMethod).check(Schema.isMaxLength(32)),
  ),
  interaction: ForwardCompatibleOptional(Schema.NullOr(ProviderAuthInteraction)),
  credentialOwner: ForwardCompatibleOptional(Schema.Literals(["provider", "specweave-studio"])),
  /** Only for the GitHub Copilot registry agent; older clients ignore it. */
  copilotExistingSignIns: Schema.optionalKey(CopilotExistingSignIns),
  copilotCanSelectHost: Schema.optionalKey(Schema.Boolean),
  copilotCanInstallAgent: Schema.optionalKey(Schema.Boolean),
  /**
   * False on a failed sign-in that only an install, update or enable on that
   * machine can fix, so trying again as is cannot help. Absent on older
   * servers and whenever trying again may help.
   */
  retryable: Schema.optionalKey(Schema.Boolean),
  /** The sign-in finished, but the provider refuses to serve this account. */
  refusal: ForwardCompatibleOptional(ProviderAccountRefusal),
});
export type ProviderAuthState = typeof ProviderAuthState.Type;

export const ProviderAuthCompleteInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  flowId: SetupOperationId,
  callbackUrl: TrimmedNonEmptyString.check(Schema.isMaxLength(16_384)),
});
export type ProviderAuthCompleteInput = typeof ProviderAuthCompleteInput.Type;

export const ProviderAuthCancelInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  flowId: SetupOperationId,
});
export type ProviderAuthCancelInput = typeof ProviderAuthCancelInput.Type;

const ByteCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const ProviderInstallState = Schema.Struct({
  driver: ProviderDriverKind,
  operationId: Schema.NullOr(SetupOperationId),
  phase: Schema.Literals([
    "idle",
    "downloading",
    "extracting",
    "verifying",
    "succeeded",
    "failed",
    "cancelled",
  ]),
  downloadedBytes: ByteCount,
  totalBytes: Schema.NullOr(ByteCount),
  version: Schema.NullOr(TrimmedNonEmptyString),
  installedVersion: Schema.NullOr(TrimmedNonEmptyString),
  executablePath: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  source: Schema.optionalKey(Schema.NullOr(Schema.Literals(["managed", "local"]))),
  canRemove: Schema.Boolean,
  message: Schema.NullOr(Schema.String),
});
export type ProviderInstallState = typeof ProviderInstallState.Type;

export const ProviderInstallCancelInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  operationId: SetupOperationId,
});
export type ProviderInstallCancelInput = typeof ProviderInstallCancelInput.Type;

/** Safe setup failure text. Never include OAuth codes, URLs, or native token data. */
export class ProviderSetupError extends Schema.TaggedError<ProviderSetupError>()(
  "ProviderSetupError",
  {
    instanceId: ProviderInstanceId,
    operation: Schema.String,
    detail: Schema.String,
    /** Native admission denied work; structured so recovery never parses prose. */
    usageLimit: Schema.optional(Schema.Struct({ resetAt: Schema.optional(IsoDateTime) })),
    /**
     * The provider cannot run on this machine until its setup is fixed (not
     * prepared, not installed, signed out). Retrying it cannot help, so the run
     * settles at once and the limit fallback may move the thread elsewhere.
     */
    unavailable: Schema.optional(
      Schema.Struct({
        reason: Schema.Literals(["not_prepared", "not_installed", "signed_out", "disabled"]),
      }),
    ),
    /** The provider signed the person in but refuses to serve this account. */
    refusal: ForwardCompatibleOptional(ProviderAccountRefusal),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

// A selected registration is reused on the primary without copying refresh ownership.
export const ChatGptReconnectProfile = Schema.Struct({
  clientId: Schema.String.check(Schema.isPattern(/^oaiapp_[\w-]+$/u)),
  subject: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.NullOr(Schema.String)),
  redirectUri: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}\/auth\/callback$/u),
    ),
  ),
  connectionLabel: Schema.optionalKey(Schema.String),
  sharingEnabled: Schema.optionalKey(Schema.Boolean),
  idTokenHint: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(16_384))),
});
export type ChatGptReconnectProfile = typeof ChatGptReconnectProfile.Type;
export const ChatGptTransferredProfile = Schema.Struct({
  registration: ChatGptReconnectProfile,
  credentials: Schema.Struct({
    clientId: Schema.String,
    accessToken: Schema.NonEmptyString.check(Schema.isMaxLength(16_384)),
    refreshToken: Schema.NullOr(Schema.String.check(Schema.isMaxLength(16_384))),
    idToken: Schema.NonEmptyString.check(Schema.isMaxLength(16_384)),
    issuer: Schema.String,
    expiresAt: Schema.Finite,
    earliestRefreshAt: Schema.NullOr(Schema.Finite),
    scopes: Schema.Array(Schema.String),
    subject: Schema.String,
    email: Schema.NullOr(Schema.String),
  }),
});
export type ChatGptTransferredProfile = typeof ChatGptTransferredProfile.Type;
export const ChatGptReconnectProfileInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  methodId: Schema.String,
});
export const ChatGptImportProfileInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  profile: ChatGptTransferredProfile,
});
export const ChatGptHandoffInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  environmentId: EnvironmentId,
  attemptId: Schema.String.check(Schema.isMaxLength(128)),
  returnUrl: Schema.String.check(Schema.isMaxLength(4_096)),
  profile: Schema.NullOr(ChatGptReconnectProfile),
});
export type ChatGptHandoffInput = typeof ChatGptHandoffInput.Type;
export const ChatGptHandoffState = Schema.Union([
  Schema.Struct({ phase: Schema.Literal("auth"), state: ProviderAuthState }),
  Schema.Struct({ phase: Schema.Literal("finished"), profile: ChatGptTransferredProfile }),
]);
export type ChatGptHandoffState = typeof ChatGptHandoffState.Type;
