/**
 * The ChatGPT plan check behind the setup page's plan status and Recheck. It only runs the
 * installed Codex CLI's app-server and asks it who is signed in, which models the plan offers and
 * whether a limit is reached. It never reads Codex's credential files, and nothing it returns
 * holds an email, a plan name or a token.
 */
import {
  describePlanState,
  LIVE_AGENT_PLAN_DEFAULT_MODEL,
  LIVE_AGENT_PLAN_DEFAULT_TIER,
  LIVE_AGENT_PLAN_TIERS,
  planModelTest,
  type LiveAgentPlanModel,
  type LiveAgentPlanState,
  type LiveAgentPlanStatus,
  type LiveAgentPlanTier,
} from "@specweave-studio/shared/liveAgent/planStatus";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { CodexPlanClient, CodexPlanModel } from "./adapters/codexPlan.ts";

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** The saved speed tier, in its own small file next to the Persi Jarvis settings. */
export const LIVE_AGENT_PLAN_CHOICE_FILE = "live-agent-plan-choice.json";

/**
 * The saved tier and whether one was saved. A missing file reads as the default, not saved; a
 * damaged one reads as the default but saved, so a setup never preselects a faster tier over it.
 */
export const readPlanTierChoice = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  stateDir: string,
): Effect.Effect<{ readonly tier: LiveAgentPlanTier; readonly saved: boolean }> =>
  Effect.gen(function* () {
    const text = yield* fs
      .readFileString(path.join(stateDir, LIVE_AGENT_PLAN_CHOICE_FILE))
      .pipe(Effect.option);
    if (Option.isNone(text)) return { tier: LIVE_AGENT_PLAN_DEFAULT_TIER, saved: false };
    const value = decodeJson(text.value);
    const tier = Option.isSome(value) ? (value.value as { tier?: unknown } | null)?.tier : null;
    return {
      tier: (LIVE_AGENT_PLAN_TIERS as readonly unknown[]).includes(tier)
        ? (tier as LiveAgentPlanTier)
        : LIVE_AGENT_PLAN_DEFAULT_TIER,
      saved: true,
    };
  }).pipe(Effect.orElseSucceed(() => ({ tier: LIVE_AGENT_PLAN_DEFAULT_TIER, saved: true })));

/** The saved tier; a missing or damaged file reads as the default, never as a faster tier. */
export const readPlanTier = (fs: FileSystem.FileSystem, path: Path.Path, stateDir: string) =>
  Effect.map(readPlanTierChoice(fs, path, stateDir), (choice) => choice.tier);

/**
 * Saves the tier: written to a private temporary file of its own, then moved into place, so two
 * saves at once never move each other's file.
 */
export const writePlanTier = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  crypto: Crypto.Crypto,
  stateDir: string,
  tier: LiveAgentPlanTier,
) =>
  Effect.gen(function* () {
    const file = path.join(stateDir, LIVE_AGENT_PLAN_CHOICE_FILE);
    const temp = `${file}.${yield* crypto.randomUUIDv4}.tmp`;
    yield* fs.makeDirectory(stateDir, { recursive: true, mode: 0o700 });
    yield* fs.writeFileString(temp, `{"tier":"${tier}"}\n`, { mode: 0o600 });
    yield* fs.rename(temp, file).pipe(Effect.tapError(() => fs.remove(temp).pipe(Effect.ignore)));
  });

/** The models the setup lists: the recommended one first, then by name. */
export function planModelsOf(models: readonly CodexPlanModel[]): LiveAgentPlanModel[] {
  const rank = { recommended: 0, tested: 1, untested: 2 } as const;
  return models
    .map((model) => {
      const test = planModelTest(model.id);
      return {
        id: model.id,
        label: model.label,
        result: test.result,
        note: test.note,
        faster: model.priority,
        ultrafast: model.ultrafast,
      };
    })
    .sort(
      (a, b) =>
        rank[a.result] - rank[b.result] ||
        Number(b.id === LIVE_AGENT_PLAN_DEFAULT_MODEL) -
          Number(a.id === LIVE_AGENT_PLAN_DEFAULT_MODEL) ||
        a.label.localeCompare(b.label),
    );
}

/** A plan check that takes longer than this reports `check_failed`. */
export const PLAN_CHECK_MS = 28_000;
/**
 * The whole status call, client set-up included. It stays below the desktop's 35 s wait, so a
 * result the server reaches is one the page shows.
 */
export const PLAN_STATUS_MS = 32_000;
/** How long a check is shown without running again; a recheck always runs. */
export const PLAN_CHECK_FRESH_MS = 60_000;

/** The status the setup page shows for one check. */
export function planStatusOf(input: {
  readonly state: LiveAgentPlanState;
  readonly model: string;
  readonly effort: string | null;
  readonly version: string | null;
  readonly resetsAtMs: number | null;
  readonly checkedAtMs: number;
  readonly tier: LiveAgentPlanTier;
  readonly tierSaved: boolean;
  readonly models: readonly LiveAgentPlanModel[];
}): LiveAgentPlanStatus {
  const text = describePlanState(input.state, undefined, input.version);
  return {
    state: input.state,
    sentence: text.sentence,
    next: text.next,
    action: text.action,
    model: input.model,
    effort: input.state === "ready" || input.state === "limit_reached" ? input.effort : null,
    version: input.version,
    resetsAtMs: input.state === "limit_reached" ? input.resetsAtMs : null,
    checkedAtMs: input.checkedAtMs,
    tier: input.tier,
    tierSaved: input.tierSaved,
    models: input.models,
  };
}

/**
 * One check on the client, or the state that stopped it before a client existed. A check that
 * fails or times out is `check_failed`, never `ready`.
 */
export const probePlan = (
  client: CodexPlanClient | "codex_missing" | "check_failed",
  model: string,
  fresh: boolean,
) =>
  typeof client === "string"
    ? Effect.succeed({
        state: client,
        version: null,
        effort: null,
        resetsAtMs: null,
        models: [] as LiveAgentPlanModel[],
      })
    : Effect.tryPromise((signal) => client.check(model, fresh, signal)).pipe(
        Effect.timeout(PLAN_CHECK_MS),
        Effect.map((checked) => ({
          state: checked.state,
          version: checked.version,
          effort: checked.effort,
          models: planModelsOf(checked.models),
          resetsAtMs:
            checked.state === "limit_reached" ? (client.lastLimit()?.resetsAtMs ?? null) : null,
        })),
        Effect.orElseSucceed(() => ({
          state: "check_failed" as const,
          version: null,
          effort: null,
          resetsAtMs: null,
          models: [] as LiveAgentPlanModel[],
        })),
      );
