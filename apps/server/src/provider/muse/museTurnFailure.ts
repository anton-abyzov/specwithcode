import type { TurnOutcome } from "@muse-code/sdk";
import type { OrchestrationV2ProviderFailure } from "@specweave-studio/contracts";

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
// 2026-11-30T00:00:00Z. (rate_limit_error)".
const QUOTA_TEXT =
  /\b(?:quota (?:exhausted|exceeded)|usage limit|rate[_ ]limit(?:_error|ed)?|tier[_ ]limit|429)\b/iu;
const QUOTA_KIND = /(?:quota|rate[_ ]?limit|tier[_ ]?limit|usage[_ ]?limit)/iu;
const RESET_IN_TEXT =
  /\bresets? at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/iu;

const isoFromMs = (ms: number): string | null =>
  Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;

function resetFromText(text: string): string | null {
  const match = RESET_IN_TEXT.exec(text);
  if (match?.[1] === undefined) return null;
  const ms = Date.parse(match[1]);
  return isoFromMs(ms);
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
  const message = turn.message;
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
  if (QUOTA_TEXT.test(message) || (kind !== null && QUOTA_KIND.test(kind))) {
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
