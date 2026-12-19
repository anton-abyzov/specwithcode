/**
 * The ChatGPT plan check for Ask Persi: one state, one plain sentence and the next action. The
 * server fills it from the installed Codex CLI; the setup page shows it and offers Check again.
 *
 * The check never reads, copies or logs a credential: it only asks the Codex app-server who is
 * signed in, which models the plan offers and whether a limit is reached. A refused sign-in (an
 * API key bills per use) is never replaced by a paid key.
 */
import { LIVE_AGENT_NAME } from "./names.ts";
import { LIVE_AGENT_ROUTE_PREFIX, clearlyFastest } from "./protocol.ts";

/** GET: the last check, running one first if there is none. POST `"recheck"`: a new check. */
export const LIVE_AGENT_PLAN_ROUTE = `${LIVE_AGENT_ROUTE_PREFIX}/plan`;
/**
 * PUT a `LiveAgentPlanChoice`: the speed tier, the model, or both. Answers the plan status. A
 * model must be one the last check listed; saving it changes the config, which ends any session.
 */
export const LIVE_AGENT_PLAN_CHOICE_ROUTE = `${LIVE_AGENT_ROUTE_PREFIX}/plan/choice`;
/**
 * POST `{session}` when speech starts: Codex and one warmed thread get ready for this session.
 * Grant-checked; it carries no screen, no request and no personal data. Answers `LiveAgentPlanWarm`.
 */
export const LIVE_AGENT_PLAN_WARM_ROUTE = `${LIVE_AGENT_ROUTE_PREFIX}/plan/warm`;
/** Response header of a plan turn: the model, effort and tier this turn runs on, as JSON. */
export const LIVE_AGENT_PLAN_TURN_HEADER = "x-persi-plan-turn";

/** The model Ask Persi names to Codex on the plan. Never the Codex default. */
export const LIVE_AGENT_PLAN_DEFAULT_MODEL = "gpt-6.1-terra";

/**
 * `standard` uses the plan at its normal rate; `faster` asks for the model's priority tier;
 * `ultrafast` asks for the model's ultrafast tier, stepping down to priority, then the normal
 * rate, on a model without it. On any tier, each screen step also warms the next thread with one
 * short turn, so the copy says so once (`LIVE_AGENT_PLAN_WARM_SENTENCE`).
 */
export const LIVE_AGENT_PLAN_TIERS = ["standard", "faster", "ultrafast"] as const;
export type LiveAgentPlanTier = (typeof LIVE_AGENT_PLAN_TIERS)[number];
export const LIVE_AGENT_PLAN_DEFAULT_TIER: LiveAgentPlanTier = "standard";

/**
 * The speed a new plan setup starts on: Faster on a model that offers it, else Standard. Only the
 * setup window preselects it, only when the plan is being chosen for the first time and no speed
 * was ever saved, and it is saved on Continue like any choice. A saved speed, or a plan already in
 * use without a saved speed, is never changed. Ultrafast is never preselected: it uses the plan up
 * to 8 times as fast and the planners were not tested on it.
 */
export function planRecommendedTier(
  model: Pick<LiveAgentPlanModel, "faster"> | undefined,
): LiveAgentPlanTier {
  return model?.faster === true ? "faster" : "standard";
}

/**
 * How fast each speed uses the plan's included allowance, relative to Standard on the same model
 * (increment 1907, reports/protocol.md, from the saved pricing page). Absent: not published; the
 * page then shows the speed's general sentence. Bought credits are never used by Persi Jarvis.
 */
const TIER_USAGE: Readonly<
  Record<string, { readonly faster?: number; readonly ultrafast?: number }>
> = {
  "gpt-6.3-astra": { faster: 2 },
  "gpt-6.2-astra": { faster: 2, ultrafast: 6 },
  "gpt-6.2-sol": { faster: 2, ultrafast: 6 },
  "gpt-6.1-sol": { faster: 2.5, ultrafast: 8 },
  "gpt-6.1-terra": { faster: 2.5 },
  "gpt-6-astra": { faster: 2.5, ultrafast: 8 },
  "gpt-6-sol": { faster: 2.5 },
  "gpt-6-luna": { faster: 2.5 },
};

/** How many times as fast as Standard a speed uses the plan on a model; null when not known. */
export function planTierUsage(model: string, tier: LiveAgentPlanTier): number | null {
  if (tier === "standard") return 1;
  return TIER_USAGE[model]?.[tier] ?? null;
}

/** Shown once under the speeds: the warm-up turn each step costs, whatever the tier. */
export const LIVE_AGENT_PLAN_WARM_SENTENCE =
  "On any speed, each step also readies the next one, about one more turn of your plan.";

/** The setting's label and its one honest sentence. */
export const LIVE_AGENT_PLAN_TIER_TEXT: Record<
  LiveAgentPlanTier,
  { readonly label: string; readonly sentence: string }
> = {
  standard: {
    label: "Standard",
    sentence: "Uses your plan at its normal rate.",
  },
  faster: {
    label: "Faster",
    sentence: "Answers sooner, but each step uses more of your plan.",
  },
  ultrafast: {
    label: "Ultrafast",
    sentence: "Uses your plan fastest. Only some models offer it.",
  },
};

/**
 * What the accuracy tests found per model on this route (t77 and t79, synthetic screens). A model
 * listed here as `left_out` planned wrongly in testing and is never offered. Any other model the
 * plan offers is shown as not tested.
 */
const MODEL_TESTS: Record<
  string,
  {
    readonly result: "recommended" | "tested" | "left_out";
    readonly note: string;
    /** Median ms of one warm planned step on this route (t77, warm thread); absent when not measured. */
    readonly stepMs?: number;
  }
> = {
  "gpt-6.1-terra": {
    result: "recommended",
    note: "Right on every test screen, and the fastest.",
    stepMs: 1876,
  },
  "gpt-6.3-astra": {
    result: "tested",
    note: "Right on every test screen, but slower.",
    stepMs: 2346,
  },
  "gpt-6.2-sol": { result: "tested", note: "Missed 3 of 20 test screens." },
};

export type LiveAgentPlanModelResult = "recommended" | "tested" | "untested";

/** One image model the plan offers now. */
export interface LiveAgentPlanModel {
  readonly id: string;
  /** The name Codex shows for it. */
  readonly label: string;
  readonly result: LiveAgentPlanModelResult;
  /** One plain sentence on how it did in testing. */
  readonly note: string;
  /** Whether it offers a faster tier on this plan. Without one, Faster runs at Standard. */
  readonly faster: boolean;
  /**
   * Whether it offers the ultrafast tier on this plan. Without it, Ultrafast runs at Faster, or
   * at Standard when the model has no faster tier either.
   */
  readonly ultrafast: boolean;
}

/**
 * The tier steps on a model run at for a chosen tier: Ultrafast steps down to Faster, then
 * Standard, and Faster to Standard, when the model lacks it. The server's turn header says the same.
 */
export function planTierRuns(
  chosen: LiveAgentPlanTier,
  model: Pick<LiveAgentPlanModel, "faster" | "ultrafast">,
): LiveAgentPlanTier {
  if (chosen === "ultrafast" && model.ultrafast) return "ultrafast";
  if (chosen !== "standard" && model.faster) return "faster";
  return "standard";
}

/**
 * Whether a listed model is left out: it failed the accuracy test (Luna planned wrongly in 3 of
 * 12 and repeated its answer), so a model of that family is never offered or used.
 */
export function planModelLeftOut(id: string): boolean {
  return MODEL_TESTS[id]?.result === "left_out" || /(?:^|[-.])luna(?:$|[-.])/i.test(id);
}

/** The test result and note shown for a model the plan offers. */
export function planModelTest(id: string): {
  readonly result: LiveAgentPlanModelResult;
  readonly note: string;
} {
  const test = MODEL_TESTS[id];
  if (test === undefined || test.result === "left_out")
    return { result: "untested", note: `Not tested with ${LIVE_AGENT_NAME} yet.` };
  return { result: test.result, note: test.note };
}

/** t98: the measured step time of a model on the plan route, or null when it was not measured. */
export function planModelStepMs(id: string): number | null {
  const test = MODEL_TESTS[id];
  return test === undefined || test.result === "left_out" ? null : (test.stepMs ?? null);
}

/** t98: of the listed models, the one clearly fastest by measured step, marked Fastest; null if none. */
export function planFastestModel(ids: readonly string[]): string | null {
  return clearlyFastest(
    ids.flatMap((id) => {
      const ms = planModelStepMs(id);
      return ms === null ? [] : [[id, ms] as const];
    }),
  );
}

/** What the plan choice route takes. At least one field. */
export interface LiveAgentPlanChoice {
  readonly tier?: LiveAgentPlanTier;
  readonly model?: string;
}

/** What one turn runs on, named in `LIVE_AGENT_PLAN_TURN_HEADER`. */
export interface LiveAgentPlanTurn {
  readonly model: string;
  /** The reasoning effort named to Codex; null when the model takes none. */
  readonly effort: string | null;
  /**
   * The tier the turn actually runs on, which can be lower than the chosen one: Ultrafast steps
   * down to Faster, then Standard, when the model lacks it. It names what Persi asked Codex for;
   * Codex does not say which tier served the turn.
   */
  readonly tier: LiveAgentPlanTier;
  /** The tier this turn asked for before any step-down: the saved choice, or Ultrafast on request. */
  readonly asked?: LiveAgentPlanTier;
}

/** What the warm route answers: `ready` (a warmed thread waits), `warming`, or `off`. */
export interface LiveAgentPlanWarm {
  readonly warm: "ready" | "warming" | "off";
}

/**
 * The Codex CLI releases the plan route was measured on, oldest first: the t63 tool-call and disk
 * checks, the handshake and a real plan step, each on that exact release. Only these plan. A
 * release is added only after those checks are rerun on it.
 */
export const LIVE_AGENT_PLAN_TESTED_CODEX: readonly string[] = [
  "0.177.3",
  "0.177.4",
  "0.178.0",
  "0.179.0",
];

/** Whether a plain Codex release ("0.177.3") is one the plan route was measured on. */
export function planCodexTested(version: string): boolean {
  return LIVE_AGENT_PLAN_TESTED_CODEX.includes(version);
}

/**
 * The Codex CLI releases ChatGPT voice (route B, 1953) ran on end to end: `thread/realtime/*` over
 * WebRTC with a ChatGPT sign-in and no API key. Separate from the planner list: 0.177.4, 0.178.0
 * and 0.179.0 are planner-tested, not voice-tested, and 0.178.0 and 0.179.0 changed realtime voice.
 * A release is added only after the fake app-server tests and the voice check pass on it.
 */
export const LIVE_AGENT_VOICE_TESTED_CODEX: readonly string[] = ["0.177.3"];

/** Whether a plain Codex release is one ChatGPT voice ran on. Exact match: no patch, no pre-release. */
export function voiceCodexTested(version: string): boolean {
  return LIVE_AGENT_VOICE_TESTED_CODEX.includes(version);
}

/** A Codex release ("0.177.3") with an optional pre-release ("-alpha.1"). */
const CODEX_RELEASE = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})(-[0-9A-Za-z.-]+)?$/u;

/**
 * Whether a Codex release is older than every tested one, so updating Codex is the way out. A
 * pre-release of the oldest tested release comes before it; a malformed version is never older.
 */
export function planCodexOlderThanTested(version: string): boolean {
  const seen = CODEX_RELEASE.exec(version);
  const oldest = CODEX_RELEASE.exec(LIVE_AGENT_PLAN_TESTED_CODEX[0]!);
  if (seen === null || oldest === null) return false;
  for (let index = 1; index <= 3; index++) {
    const a = Number(seen[index]);
    const b = Number(oldest[index]);
    if (a !== b) return a < b;
  }
  return seen[4] !== undefined && oldest[4] === undefined;
}

/** The tested releases as a phrase: "0.177.3, 0.177.4, 0.178.0 and 0.179.0". */
export function planCodexTestedPhrase(): string {
  const all = LIVE_AGENT_PLAN_TESTED_CODEX;
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}

export const LIVE_AGENT_PLAN_STATES = [
  "ready",
  "codex_missing",
  "signed_out",
  "api_key",
  "untested_version",
  "no_model",
  "limit_reached",
  "check_failed",
] as const;
export type LiveAgentPlanState = (typeof LIVE_AGENT_PLAN_STATES)[number];

/** What the setup page offers next. `recheck` alone means the button is the next step. */
export const LIVE_AGENT_PLAN_ACTIONS = [
  "none",
  "install",
  "sign_in",
  "update",
  "choose_model",
  "wait",
  "recheck",
] as const;
export type LiveAgentPlanAction = (typeof LIVE_AGENT_PLAN_ACTIONS)[number];

export interface LiveAgentPlanStatus {
  readonly state: LiveAgentPlanState;
  /** One plain sentence: what is true now. */
  readonly sentence: string;
  /** One plain sentence: what to do next. */
  readonly next: string;
  readonly action: LiveAgentPlanAction;
  /** The model named to Codex on every step. */
  readonly model: string;
  /** The reasoning effort named with it: the lowest the model supports. Null until known. */
  readonly effort: string | null;
  /** The Codex CLI version seen, for example `0.177.3`. Null when it was not reached. */
  readonly version: string | null;
  /** When the reached limit resets, in epoch milliseconds. Only for `limit_reached`, when known. */
  readonly resetsAtMs: number | null;
  readonly checkedAtMs: number;
  /** The saved speed tier: the one chosen, not always the one a turn runs on. */
  readonly tier: LiveAgentPlanTier;
  /**
   * Whether a speed was ever saved. False only when none was: `tier` is then the default. A status
   * without this field (an older server) counts as saved, so nothing is preselected over it.
   */
  readonly tierSaved: boolean;
  /**
   * The image models the plan offers now, recommended first, models that failed testing left
   * out. Empty when the check did not reach the model list.
   */
  readonly models: readonly LiveAgentPlanModel[];
}

/**
 * What each step on the plan sends to OpenAI through Codex, in the words the setup shows. It names
 * everything the planner context holds (`contextText` on the server) and the fixed instructions.
 */
export const LIVE_AGENT_PLAN_DISCLOSURE =
  "Each step sends OpenAI, through Codex, a picture of your screen, the front app, the names and places of the controls on screen, what you said or typed, the pointer position, the earlier steps of this task and your last few requests in this session, with the app's fixed instructions.";

/** Shown with the plan option, whatever the state. */
export const LIVE_AGENT_PLAN_COVERAGE =
  "Your ChatGPT plan covers planning only. The OpenAI Decisions action risk check needs its own OpenAI key, or choose Jev. Voice is set up separately.";

const TEXT: Record<
  LiveAgentPlanState,
  { readonly sentence: string; readonly next: string; readonly action: LiveAgentPlanAction }
> = {
  ready: {
    sentence: `Codex is signed in with ChatGPT, and ${LIVE_AGENT_NAME} can plan on your plan.`,
    next: "Nothing to do. Each step uses your ChatGPT plan allowance, shared by ChatGPT and Codex, never bought credits.",
    action: "none",
  },
  codex_missing: {
    sentence: "The Codex CLI is not installed on this Mac.",
    next: "Install Codex in Settings > Providers > Codex, then press Check again.",
    action: "install",
  },
  signed_out: {
    sentence: "The Codex CLI is not signed in.",
    next: "Run codex login in Terminal, choose Sign in with ChatGPT, then press Check again.",
    action: "sign_in",
  },
  api_key: {
    sentence: `Codex is signed in with an API key, which bills per use, so ${LIVE_AGENT_NAME} will not use it.`,
    next: "Run codex login in Terminal, choose Sign in with ChatGPT, then press Check again.",
    action: "sign_in",
  },
  untested_version: {
    sentence: `This Codex CLI version has not been tested with ${LIVE_AGENT_NAME}.`,
    next: `It was tested with Codex ${planCodexTestedPhrase()}. Choose another model, or press Check again after a Persi update.`,
    action: "update",
  },
  no_model: {
    sentence: "Your ChatGPT plan does not offer the chosen model with picture input.",
    next: "Choose another model, then press Check again.",
    action: "choose_model",
  },
  limit_reached: {
    sentence: "Your ChatGPT plan allowance, shared by ChatGPT and Codex, is reached.",
    next: "Steps are refused until it resets, so no bought credits are used. Press Check again then.",
    action: "wait",
  },
  check_failed: {
    sentence: "Persi could not check your ChatGPT plan.",
    next: "Check that Codex is turned on in Settings > Providers > Codex, then press Check again.",
    action: "recheck",
  },
};

/**
 * The sentence and next action for a state. `resetLabel` is the reset time as the reader's clock
 * shows it; the server, which does not know the reader's time zone, leaves it out. `version` is
 * the Codex release seen, named for an untested one.
 */
export function describePlanState(
  state: LiveAgentPlanState,
  resetLabel?: string,
  version?: string | null,
): { readonly sentence: string; readonly next: string; readonly action: LiveAgentPlanAction } {
  const text = TEXT[state];
  if (state === "untested_version" && typeof version === "string" && version !== "")
    return {
      ...text,
      sentence: `Codex ${version} has not been tested with ${LIVE_AGENT_NAME}.`,
      next: planCodexOlderThanTested(version)
        ? `It was tested with Codex ${planCodexTestedPhrase()}. Update Codex, or choose another model, then press Check again.`
        : text.next,
    };
  if (state === "limit_reached" && resetLabel !== undefined && resetLabel !== "")
    return {
      ...text,
      next: `Steps are refused until it resets at ${resetLabel}. Press Check again after that.`,
    };
  return text;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const FIELDS = [
  "state",
  "sentence",
  "next",
  "action",
  "model",
  "effort",
  "version",
  "resetsAtMs",
  "checkedAtMs",
  "tier",
  "models",
] as const;
const SHORT = /^[\x20-\x7e]{0,240}$/;
const ID = /^[A-Za-z0-9._:-]{1,100}$/;
const SESSION = /^[A-Za-z0-9_-]{8,64}$/;
const stamp = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * The plan status, or null when a known field is missing or malformed. Every known field is
 * checked; a key a newer service adds is left out, never a reason to drop the whole status, as
 * with the turn header. `tierSaved` came later: a status without it counts as saved.
 */
export function parsePlanStatus(value: unknown): LiveAgentPlanStatus | null {
  if (!isRecord(value)) return null;
  if (!FIELDS.every((name) => Object.prototype.hasOwnProperty.call(value, name))) return null;
  if (value.tierSaved !== undefined && typeof value.tierSaved !== "boolean") return null;
  const ok =
    (LIVE_AGENT_PLAN_STATES as readonly unknown[]).includes(value.state) &&
    (LIVE_AGENT_PLAN_ACTIONS as readonly unknown[]).includes(value.action) &&
    typeof value.sentence === "string" &&
    SHORT.test(value.sentence) &&
    typeof value.next === "string" &&
    SHORT.test(value.next) &&
    typeof value.model === "string" &&
    ID.test(value.model) &&
    (value.effort === null || (typeof value.effort === "string" && ID.test(value.effort))) &&
    (value.version === null || (typeof value.version === "string" && ID.test(value.version))) &&
    (value.resetsAtMs === null || (value.state === "limit_reached" && stamp(value.resetsAtMs))) &&
    stamp(value.checkedAtMs) &&
    (LIVE_AGENT_PLAN_TIERS as readonly unknown[]).includes(value.tier) &&
    Array.isArray(value.models) &&
    value.models.length <= MAX_MODELS &&
    value.models.every(planModel);
  if (!ok) return null;
  const known = Object.fromEntries(FIELDS.map((name) => [name, value[name]]));
  return { ...known, tierSaved: value.tierSaved ?? true } as unknown as LiveAgentPlanStatus;
}

const MAX_MODELS = 40;
const RESULTS = new Set<unknown>(["recommended", "tested", "untested"]);
const MODEL_FIELDS = ["id", "label", "result", "note", "faster", "ultrafast"];

function planModel(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const names = Object.keys(value);
  return (
    names.length === MODEL_FIELDS.length &&
    MODEL_FIELDS.every((name) => names.includes(name)) &&
    typeof value.id === "string" &&
    ID.test(value.id) &&
    !planModelLeftOut(value.id) &&
    typeof value.label === "string" &&
    /^[\x20-\x7e]{1,80}$/.test(value.label) &&
    RESULTS.has(value.result) &&
    typeof value.note === "string" &&
    SHORT.test(value.note) &&
    typeof value.faster === "boolean" &&
    typeof value.ultrafast === "boolean"
  );
}

/** A plan choice body, or null. Unknown fields, an empty choice or a left-out model are refused. */
export function parsePlanChoice(value: unknown): LiveAgentPlanChoice | null {
  if (!isRecord(value)) return null;
  const names = Object.keys(value);
  if (names.length === 0 || names.some((name) => name !== "tier" && name !== "model")) return null;
  if (
    value.tier !== undefined &&
    !(LIVE_AGENT_PLAN_TIERS as readonly unknown[]).includes(value.tier)
  )
    return null;
  if (
    value.model !== undefined &&
    (typeof value.model !== "string" || !ID.test(value.model) || planModelLeftOut(value.model))
  )
    return null;
  return value as LiveAgentPlanChoice;
}

/** The warm route body: exactly `{session}`. */
export function parsePlanWarmRequest(value: unknown): { readonly session: string } | null {
  if (!isRecord(value)) return null;
  const names = Object.keys(value);
  if (names.length !== 1 || typeof value.session !== "string" || !SESSION.test(value.session))
    return null;
  return { session: value.session };
}

export function parsePlanWarm(value: unknown): LiveAgentPlanWarm | null {
  if (!isRecord(value) || Object.keys(value).length !== 1) return null;
  return value.warm === "ready" || value.warm === "warming" || value.warm === "off"
    ? { warm: value.warm }
    : null;
}

/**
 * The turn header value, or null when it is missing or malformed. Only the known fields are read
 * and checked; a key a newer service adds is left out, never a reason to drop the whole header.
 */
export function parsePlanTurnHeader(header: string | null | undefined): LiveAgentPlanTurn | null {
  if (typeof header !== "string" || header.length > 300) return null;
  let value: unknown;
  try {
    value = JSON.parse(header);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const tiers = LIVE_AGENT_PLAN_TIERS as readonly unknown[];
  const ok =
    typeof value.model === "string" &&
    ID.test(value.model) &&
    (value.effort === null || (typeof value.effort === "string" && ID.test(value.effort))) &&
    tiers.includes(value.tier) &&
    (value.asked === undefined || tiers.includes(value.asked));
  return ok
    ? {
        model: value.model as string,
        effort: value.effort as string | null,
        tier: value.tier as LiveAgentPlanTier,
        ...(value.asked === undefined ? {} : { asked: value.asked as LiveAgentPlanTier }),
      }
    : null;
}

export function encodePlanTurnHeader(turn: LiveAgentPlanTurn): string {
  return JSON.stringify({
    model: turn.model,
    effort: turn.effort,
    tier: turn.tier,
    ...(turn.asked === undefined ? {} : { asked: turn.asked }),
  });
}
