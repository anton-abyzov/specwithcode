/**
 * Explain a failed planner turn without repeating upstream text. For ChatGPT,
 * the server's plan check decides the reason, since one code
 * (`provider_rate_limited`) covers both a spent plan and a busy moment.
 *
 * None of these sentences switches the planner: a plan that cannot run is never replaced by a
 * paid key. The person chooses another route in the setup.
 */
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  parsePlanStatus,
  type LiveAgentPlanStatus,
} from "@specweave-studio/shared/liveAgent/planStatus";
import type {
  LiveAgentBridgeError,
  LiveAgentProvider,
  LiveAgentTurnError,
} from "@specweave-studio/shared/liveAgent/protocol";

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
        ? "Your ChatGPT plan allowance, shared by ChatGPT and Codex, is reached. Use an OpenAI key or your own server until it resets."
        : `Your ChatGPT plan allowance, shared by ChatGPT and Codex, is reached until ${spokenReset(status.resetsAtMs, timeZone)}. Use an OpenAI key or your own server until then.`;
    default:
      return `${status.sentence} ${status.next}`;
  }
}

/** Both discovery at session start and a running turn can lose access to Claude. */
export function claudeFailureText(code: LiveAgentTurnError | LiveAgentBridgeError): string | null {
  switch (code) {
    case "provider_auth":
      return "Anthropic denied access. Check your Anthropic API key in Settings.";
    case "provider_billing":
      return "Check your Anthropic API balance and spending limit before trying again.";
    case "provider_model":
      return "Check the available Claude models in Settings and choose one that accepts images.";
    case "provider_rate_limited":
      return "Anthropic is limiting requests. Wait a moment before trying again.";
    case "provider_overloaded":
      return "Claude is busy. Try again in a moment.";
    case "provider_timeout":
      return "Claude took too long to answer. Try again.";
    case "provider_unavailable":
      return "Persi couldn't reach Anthropic. Check your connection and try again.";
    case "provider_bad_output":
      return "Persi couldn't use Claude's reply. Try a shorter request.";
    default:
      return null;
  }
}

export function turnFailureText(
  code: LiveAgentTurnError | undefined,
  provider: LiveAgentProvider | undefined,
): string {
  if (provider === "anthropic" && code) {
    if (code === "not_configured") return "Finish setting up Claude in Settings.";
    return claudeFailureText(code) ?? LOST_ANSWER_TEXT;
  }
  if (provider !== "codex-plan") return LOST_ANSWER_TEXT;
  switch (code) {
    case "provider_rate_limited":
      return "OpenAI is limiting steps on your ChatGPT plan right now. Try again in a minute.";
    case "provider_auth":
      return "Codex is not signed in with ChatGPT. Run codex login, then try again.";
    case "provider_unavailable":
      return "Codex could not take this step right now. Try again.";
    case "provider_timeout":
      return "Codex took too long to answer. Try again.";
    case "not_configured":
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
