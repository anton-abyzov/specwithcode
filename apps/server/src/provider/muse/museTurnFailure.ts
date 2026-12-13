import type { TurnOutcome } from "@muse-code/sdk";
import type { OrchestrationV2ProviderFailure } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { unwrapProviderErrorMessage } from "@specweave-studio/shared/orchestrationV2ThreadError";

import { makeProviderFailure } from "../../orchestration-v2/ProviderFailure.ts";

/** Muse's settled turn failure (`{kind, message, quota?, retryable}`); the SDK does not export its name. */
export type MuseTurnError = NonNullable<
  Extract<TurnOutcome, { readonly kind: "completed" }>["params"]["error"]
>;

/**
 * A Muse turn that ended `failed`, with what Muse said about it: the typed
 * `TurnError` (kind, message, quota detail, retryable) or, for a terminal the
 * SDK synthesized after the host died, only the free-text `reason`.
 */
export class MuseTurnFailure extends Error {
  readonly turnError: MuseTurnError | undefined;
  readonly reason: string | undefined;
  constructor(input: {
    readonly error?: MuseTurnError | undefined;
    readonly reason?: string | undefined;
  }) {
    super(input.error?.message?.trim() || input.reason?.trim() || "Muse turn failed");
    this.name = "MuseTurnFailure";
    this.turnError = input.error;
    this.reason = input.reason;
  }
}

/** The innermost MuseTurnFailure in a cause chain, bounded and cycle-safe. */
export function findMuseTurnFailure(cause: unknown): MuseTurnFailure | undefined {
  const seen = new Set<unknown>();
  let current = cause;
  for (let depth = 0; depth < 16 && current != null && !seen.has(current); depth++) {
    if (current instanceof MuseTurnFailure) return current;
    seen.add(current);
    if (typeof current !== "object") return undefined;
    try {
      current = (current as { readonly cause?: unknown }).cause;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// Muse's own refusal wording when the typed quota is missing (an older host):
// "API error 429 […]: Subscription quota exhausted. Your usage window resets at
// 2026-11-30T00:00:00Z. (rate_limit_error)". Read only on a model error (or a
// failure with no kind): a config or MCP error that mentions a limit or an HTTP
// 429 from a tool is not Muse's own quota, and a false limit holds the provider.
// The refusal line itself: a 429 status first, then the quota phrase in Muse's
// own words, not inside a quoted value ("unknown enum value 'quota exceeded'").
const QUOTA_TEXT =
  /^(?:API error |HTTP |Error: )*429\b[^:\n]*:\s*[^'"`\n]*?\b(?:(?:subscription |usage )?quota (?:exhausted|exceeded)|rate limit (?:exceeded|reached))\b/iu;
// Only a provider status line or a direct refusal, never a tool diagnostic.
const BILLING_STATUS =
  /^(?:Error: )?(?:(?:API error |HTTP )402\b|402(?:\s*[:[]| Payment Required\b))/iu;
const REFUSAL_PREFIX =
  /^(?:Error:\s*)?(?:API error:\s*|(?:API error |HTTP )?(?:400|403|429)\b[^:\n]*:\s*)?/iu;
const PLAN_REFUSAL =
  /^(?:(?:you have|you are|your account has) )?(?:no (?:active )?(?:credits?|(?:Muse Code )?subscription|plan)|out of credits|insufficient credits|(?:Muse Code )?(?:subscription|plan) required|credits exhausted|this Muse model is not available to the signed-in account)\b/iu;
const TEXT_QUOTA_KINDS: ReadonlySet<string> = new Set(["modelError"]);
/** Kinds that name a quota by themselves; matched whole, never as a substring. */
const QUOTA_KINDS: ReadonlySet<string> = new Set([
  "quota",
  "quotaExhausted",
  "quotaExceeded",
  "rateLimit",
  "rateLimited",
  "tierLimit",
  "usageLimit",
]);
const RESET_IN_TEXT =
  /\bresets? at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/iu;

/** ISO time for epoch milliseconds, or null when Muse sent no usable instant. */
function isoFromMs(ms: unknown): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  return Option.match(DateTime.make(ms), { onNone: () => null, onSome: DateTime.formatIso });
}

function resetFromText(text: string): string | null {
  const match = RESET_IN_TEXT.exec(text);
  if (match?.[1] === undefined) return null;
  return isoFromMs(Date.parse(match[1]));
}

// Muse diagnostics can name local files and quote a credential in prose
// ("invalid API key abc…"), which makeProviderFailure's key=value redaction
// does not catch. Home folders become "~", and a key-shaped word after a
// credential name is hidden, before the text is stored or shown. A plain word
// ("token expired") is not key-shaped and stays.
const HOME_PATH = /(?:\/Users|\/home)\/[^/\s"'`]+|[A-Za-z]:\\Users\\[^\\\s"'`]+/gu;
const CREDENTIAL_IN_PROSE =
  /\b(api[ _-]?key|access[ _-]?token|auth(?:orization)?[ _-]?token|secret|password|token)(\s+(?:is\s+|was\s+)?)(["'`]?)([A-Za-z0-9._~+/=-]{6,})\3/giu;
const keyShaped = (value: string): boolean =>
  /\d/u.test(value) || value.length >= 16 || (value.length >= 8 && value === value.toUpperCase());

export function sanitizeMuseDiagnostic(text: string): string {
  return text
    .replace(HOME_PATH, "~")
    .replace(
      CREDENTIAL_IN_PROSE,
      (match, name: string, gap: string, _quote: string, value: string) =>
        keyShaped(value) ? `${name}${gap}[REDACTED]` : match,
    );
}

/**
 * How a failed Muse turn reaches the thread. Muse's typed quota detail (or,
 * from an older host, its refusal wording) makes it a usage limit with Muse's
 * reset time, so the stopped-limit card, the auto-continue at the reset and
 * the fallback rules apply. Any other failure keeps Muse's own message and
 * its kind as the code. Undefined when the cause holds no Muse terminal, so
 * the adapter's generic mapping applies.
 */
export function museTurnProviderFailure(
  cause: unknown,
): OrchestrationV2ProviderFailure | undefined {
  const turn = findMuseTurnFailure(cause);
  if (turn === undefined) return undefined;
  const error = turn.turnError;
  // A JSON error envelope is unwrapped first, so the sanitizer reads the real
  // text instead of escaped quotes and doubled backslashes.
  const message = sanitizeMuseDiagnostic(unwrapProviderErrorMessage(turn.message));
  const quota = error?.quota;
  const kind = typeof error?.kind === "string" && error.kind.trim() ? error.kind.trim() : null;
  if (quota !== undefined) {
    return makeProviderFailure({
      message,
      code: (typeof quota.limitKind === "string" && quota.limitKind.trim()) || kind,
      class: "usage_limit",
      retryable: false,
      resetAt: isoFromMs(quota.resetsAtMs) ?? resetFromText(message),
    });
  }
  const textCanName = kind === null || TEXT_QUOTA_KINDS.has(kind);
  if (
    (kind !== null && QUOTA_KINDS.has(kind)) ||
    (textCanName &&
      (QUOTA_TEXT.test(message) ||
        BILLING_STATUS.test(message) ||
        PLAN_REFUSAL.test(message.replace(REFUSAL_PREFIX, ""))))
  ) {
    return makeProviderFailure({
      message,
      code: kind,
      class: "usage_limit",
      retryable: false,
      resetAt: resetFromText(message),
    });
  }
  return makeProviderFailure({
    message,
    code: kind,
    class: "provider_error",
    retryable: typeof error?.retryable === "boolean" ? error.retryable : null,
  });
}
