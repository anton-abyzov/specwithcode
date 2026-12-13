import {
  DeepSeekBalanceAmount,
  DeepSeekCurrency,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { OPEN_MODEL_MISSING_KEY } from "./ProviderInstanceEnvironment.ts";
import { makeUnavailableUsageLimits } from "./providerUsageLimits.ts";

const origin = "https://api.deepseek.com";
const decode = Schema.decodeUnknownOption(
  Schema.Struct({
    is_available: Schema.Boolean,
    balance_infos: Schema.Array(
      Schema.Struct({
        currency: DeepSeekCurrency,
        total_balance: DeepSeekBalanceAmount,
        granted_balance: DeepSeekBalanceAmount,
        topped_up_balance: DeepSeekBalanceAmount,
      }),
    ),
  }),
);

/** The hardened launch environment of this instance only. Never consult ambient credentials. */
export function readDeepSeekBalance(
  launch: NodeJS.ProcessEnv,
  keyOverridden: boolean,
  fetchImpl: typeof fetch = globalThis.fetch,
): Effect.Effect<ServerProviderUsageLimits> {
  return Effect.gen(function* () {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const unavailable = (message: string, reason: "unsupported" | "probeFailed" = "probeFailed") =>
      makeUnavailableUsageLimits({ checkedAt, message, reason });
    return yield* Effect.tryPromise(async (signal) => {
      const route = URL.parse(launch.ANTHROPIC_BASE_URL ?? "");
      if (route?.origin !== origin || route.username || route.password)
        return unavailable(
          "Balance is available only for a direct DeepSeek API route.",
          "unsupported",
        );
      const key = launch.ANTHROPIC_AUTH_TOKEN?.trim();
      if (keyOverridden || !key || key === OPEN_MODEL_MISSING_KEY)
        return unavailable("The route's DeepSeek key is unavailable.");
      const response = await fetchImpl(new URL("/user/balance", origin), {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return unavailable(`DeepSeek balance request failed (HTTP ${response.status}).`);
      }
      const parsed = decode(await response.json());
      if (Option.isNone(parsed)) return unavailable("DeepSeek returned an unreadable balance.");
      return {
        checkedAt,
        windows: [],
        deepSeekBalance: {
          isAvailable: parsed.value.is_available,
          balances: parsed.value.balance_infos.map((row) => ({
            currency: row.currency,
            total: row.total_balance,
            granted: row.granted_balance,
            toppedUp: row.topped_up_balance,
          })),
        },
      };
    }).pipe(Effect.orElseSucceed(() => unavailable("DeepSeek balance could not be read.")));
  });
}
