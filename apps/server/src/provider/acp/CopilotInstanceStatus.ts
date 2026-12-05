/**
 * A GitHub Copilot instance's status details: the account it runs as and its
 * usage, added on each status check of the ACP Registry driver.
 *
 * @module provider/acp/CopilotInstanceStatus
 */
import type { ServerProvider } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import {
  COPILOT_USAGE_AGENT_ID,
  type CachedCopilotUsage,
  type CopilotUsageReading,
} from "../copilotUsageLimits.ts";

/**
 * Shows the account a Copilot instance is signed in as. A signed-out
 * instance shows none, even when its CLI still remembers the last login.
 */
export function withCopilotLogin(
  provider: ServerProvider,
  login: string | undefined,
): ServerProvider {
  const trimmed = login?.trim();
  if (trimmed && provider.auth.status !== "unauthenticated") {
    return provider.auth.login === trimmed
      ? provider
      : { ...provider, auth: { ...provider.auth, login: trimmed } };
  }
  if (provider.auth.login === undefined) return provider;
  const { login: _login, ...auth } = provider.auth;
  return { ...provider, auth };
}

/**
 * Picks the Copilot login to show after a usage read. The login in the
 * CLI's config.json wins, because the usage read may be cached from before
 * the user switched accounts. Without one, the read's login is used, then
 * the last known one.
 */
export function resolveCopilotLogin(input: {
  readonly configLogin: string | undefined;
  readonly readingLogin: string | undefined;
  readonly known: string | undefined;
}): string | undefined {
  return input.configLogin ?? input.readingLogin ?? input.known;
}

/** How long a status check waits on a Copilot usage read before it moves on. */
export const COPILOT_USAGE_CHECK_BUDGET = "6 seconds";

/**
 * The cache key of a Copilot usage reading: the CLI's sign-in folder, the
 * login it last signed in as and a stamp of gh's sign-in. A switch to another
 * account, in the CLI or through gh, changes the key, so the previous
 * account's quota and subscription are never shown for it.
 */
export function copilotUsageCacheKey(input: {
  readonly copilotHome: string;
  readonly login: string | undefined;
  /** Changes when gh's sign-in changes (see `readCopilotAccountStamp`). */
  readonly accountStamp?: string | undefined;
}): string {
  return JSON.stringify([
    input.copilotHome,
    input.login?.trim().toLowerCase() ?? null,
    input.accountStamp ?? null,
  ]);
}

/**
 * Whether an instance's usage is read from GitHub: every Copilot CLI
 * instance, including one the user installed (source "local"), which signs
 * in the same way as a SpecWithCode-managed one.
 */
export const readsCopilotUsage = (config: { readonly agentId?: string | undefined }): boolean =>
  config.agentId === COPILOT_USAGE_AGENT_ID;

/**
 * Adds a Copilot instance's usage to its status. The reading is keyed by the
 * account the CLI signs in as, so a new sign-in or another COPILOT_HOME
 * reads afresh. The check waits at most `budget`; a slower read keeps
 * running and fills the cache for the next check, and until then the last
 * good bars stay (a probeFailed reading keeps them).
 */
export const withCopilotUsage = <R>(input: {
  readonly provider: ServerProvider;
  readonly cache: CachedCopilotUsage<CopilotUsageReading, R>;
  readonly copilotHome: string;
  /** The login in the CLI's config.json on this status check, if any. */
  readonly configLogin: Ref.Ref<string | undefined>;
  /** The login shown for the instance. */
  readonly login: Ref.Ref<string | undefined>;
  /** gh's sign-in stamp on this status check, if read. */
  readonly accountStamp?: Ref.Ref<string | undefined>;
  readonly budget?: Duration.Input;
}): Effect.Effect<ServerProvider, never, R> =>
  Effect.gen(function* () {
    const { provider } = input;
    if (!provider.enabled || !provider.installed || provider.auth.status === "unauthenticated") {
      return provider;
    }
    const configLogin = yield* Ref.get(input.configLogin);
    const accountStamp =
      input.accountStamp === undefined ? undefined : yield* Ref.get(input.accountStamp);
    const reading = yield* input.cache
      .get(
        copilotUsageCacheKey({ copilotHome: input.copilotHome, login: configLogin, accountStamp }),
      )
      .pipe(Effect.timeoutOption(input.budget ?? COPILOT_USAGE_CHECK_BUDGET));
    let usageLimits: ServerProvider["usageLimits"];
    if (Option.isSome(reading)) {
      yield* Ref.update(input.login, (known) =>
        resolveCopilotLogin({ configLogin, readingLogin: reading.value.login, known }),
      );
      usageLimits = reading.value.limits;
    } else {
      usageLimits = {
        checkedAt: DateTime.formatIso(yield* DateTime.now),
        windows: [],
        unavailable: { reason: "probeFailed" },
      };
    }
    return withCopilotLogin({ ...provider, usageLimits }, yield* Ref.get(input.login));
  });
