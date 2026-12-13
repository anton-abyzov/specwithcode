import type { OrchestrationV2ProviderFailure } from "@specweave-studio/contracts";

import { makeProviderFailure } from "../ProviderFailure.ts";
import type { LimitReplyTurn } from "./acpLimitReply.ts";

/**
 * GitHub Copilot answers a prompt for a model its account is not offered with
 * a plain reply, `Error: Execution failed: Model "<id>" is not available.`,
 * and ends the turn normally. Read alone, that looks like a finished turn and
 * names neither the account nor the fix.
 */
const MODEL_UNAVAILABLE =
  /^(?:Error:\s*)?(?:Execution failed:\s*)?Model "([^"\r\n]{1,128})" is not available\.?$/u;

/** The model id of such a reply, or null. */
export function modelUnavailableReplyModel(text: string): string | null {
  return MODEL_UNAVAILABLE.exec(text.trim())?.[1] ?? null;
}

export function modelUnavailableMessage(model: string): string {
  return `${model} is not available to the account this agent runs as. Check which account is signed in under Settings > Providers, or pick another model.`;
}

/**
 * The run failure for a turn that did no work and replied only with that
 * notice; null for anything else, including continuations and slash commands.
 */
export function modelUnavailableTurnFailure(
  turn: Omit<LimitReplyTurn, "nowMs">,
): OrchestrationV2ProviderFailure | null {
  if (turn.continuation || turn.didWork || turn.messageText.trimStart().startsWith("/")) {
    return null;
  }
  const reply = turn.assistantText
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .join("\n");
  const model = modelUnavailableReplyModel(reply);
  if (model === null) return null;
  return makeProviderFailure({
    message: modelUnavailableMessage(model),
    code: "model_unavailable",
    class: "provider_error",
  });
}
