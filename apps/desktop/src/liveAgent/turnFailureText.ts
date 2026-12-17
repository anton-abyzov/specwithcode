/**
 * t103: what the person hears when a planner turn ends without an answer. Each sentence names the
 * true reason and the next step; "lost the model's answer" is left for a reply that broke on the
 * way (bad output, a cut stream). On the ChatGPT plan the server's plan check decides the reason,
 * since one code (`provider_rate_limited`) covers both a spent plan and a busy moment.
 *
 * None of these sentences switches the planner: a plan that cannot run is never replaced by a
 * paid key. The person chooses another route in the setup.
 */
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  parsePlanStatus,
  type LiveAgentPlanStatus,
} from "@specweave-studio/shared/liveAgent/planStatus";
import type { LiveAgentTurnError } from "@specweave-studio/shared/liveAgent/protocol";

export const LOST_ANSWER_TEXT = `${LIVE_AGENT_NAME} lost the model's answer. Try again.`;

/** Codes whose true reason on the plan is the plan check's state, not the code. */
export const PLAN_CHECKED_CODES: ReadonlySet<LiveAgentTurnError> = new Set([
  "provider_rate_limited",
  "provider_unavailable",
  "provider_auth",
  "not_configured",
]);

/** How long the spoken ending waits for the plan check before it falls back to the code. */
export const PLAN_STATUS_WAIT_MS = 3_000;

/** A reset time as it is said: "December 21 at 10:33 PM", in this Mac's time zone. */
export function spokenReset(ms: number, timeZone?: string): string {
  // @effect-diagnostics-next-line globalDate:off - plain formatting of a spoken time, no Effect.
  return new Date(ms).toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone }),
  });
}

/**
 * The ending for a plan check that names a reason, or null when the plan is ready (the code then
 * decides). A reached limit says until when and which routes work meanwhile.
 */
export function planFailureText(status: LiveAgentPlanStatus, timeZone?: string): string | null {
  switch (status.state) {
    case "ready":
      return null;
    case "limit_reached":
      return status.resetsAtMs === null
        ? "Your ChatGPT plan's Codex limit is reached. Use an OpenAI key or your own server until it resets."
        : `Your ChatGPT plan's Codex limit is reached until ${spokenReset(status.resetsAtMs, timeZone)}. Use an OpenAI key or your own server until then.`;
    default:
      return `${status.sentence} ${status.next}`;
  }
}

/** The ending for a code alone: off the plan, or when the plan check did not answer. */
export function turnFailureText(code: LiveAgentTurnError | undefined, onPlan: boolean): string {
  switch (code) {
    case "provider_rate_limited":
      return onPlan
        ? "OpenAI is limiting steps on your ChatGPT plan right now. Try again in a minute."
        : "The model provider is limiting requests right now. Try again in a minute.";
    case "provider_auth":
      return onPlan
        ? "Codex is not signed in with ChatGPT. Run codex login, then try again."
        : "The model provider refused the key. Check it in Settings.";
    case "provider_unavailable":
      return onPlan
        ? "Codex could not take this step right now. Try again."
        : "The model provider did not answer. Try again.";
    case "provider_timeout":
      return "The model took too long to answer. Try again.";
    case "not_configured":
    case "no_key":
    case "no_price":
      return `${LIVE_AGENT_NAME} is not set up to plan steps yet. Finish the setup in Settings.`;
    default:
      return LOST_ANSWER_TEXT;
  }
}

/** A plan status route answer (`{ok, value}`), or null for anything else. */
export function planStatusOf(answer: unknown): LiveAgentPlanStatus | null {
  if (answer === null || typeof answer !== "object") return null;
  const { ok, value } = answer as { ok?: unknown; value?: unknown };
  return ok === true ? parsePlanStatus(value) : null;
}
