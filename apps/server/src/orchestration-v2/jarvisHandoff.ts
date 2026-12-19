import type { OrchestrationV2Run, RunId } from "@specweave-studio/contracts";
import { parseJarvisGuideRequest } from "@specweave-studio/shared/liveAgent/jarvisAssistant";
import * as Effect from "effect/Effect";
import { ownerCheckWords, type TypedMessage } from "../project/workerFollowUp.ts";

type Request = Omit<TypedMessage, "messageId"> & { readonly id: string; readonly role: string };

/** Never parse the composed prompt, a tool result, or an assistant's offer as consent. */
export function guideRequest(message: Request) {
  if (message.role !== "user") return null;
  const words = ownerCheckWords({ ...message, messageId: message.id });
  return words === null ? null : parseJarvisGuideRequest(words);
}

export function guideStep(
  request: ReturnType<typeof guideRequest>,
  previous: string,
  shown: boolean,
) {
  if (request === "next") return shown ? "next" : null;
  if (request === "explicit") return "first";
  if (request !== "context") return null;
  const instructions = previous.slice(-4000);
  return shown ||
    (/\b(?:chrome|browser|tab|window|screen|button|field|jarvis|dropdown|menu|settings|form)\b/i.test(
      instructions,
    ) &&
      /\b(?:open|go to|choose|click|type|paste|select|enter|fill|check|turn on|show (?:me|you)|point (?:out|to))\b/i.test(
        instructions,
      ))
    ? "first"
    : null;
}

// A delivered step permits "next" only in the immediately following turn. No page data
// or message text is cached. A restart forgets the continuation rather than guessing.
const steps = new Map<string, { runId: string; messageId: string; shown: boolean }>();

/** Reserve before any asynchronous dispatch. A transport timeout may already have shown the cue. */
export function reserveGuideStep(run: OrchestrationV2Run) {
  if (steps.get(run.threadId)?.messageId === run.userMessageId) return null;
  const step = { runId: run.id, messageId: run.userMessageId, shown: false };
  steps.delete(run.threadId);
  steps.set(run.threadId, step);
  if (steps.size > 1024) steps.delete(steps.keys().next().value!);
  return () => {
    step.shown = true;
  };
}

export function guideForTurn(
  message: Request,
  run: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
  priorReply: (id: RunId) => Effect.Effect<string, unknown>,
) {
  return Effect.gen(function* () {
    const request = guideRequest(message);
    if (!request) return null;
    const prior = runs.findLast((row) => row.ordinal < run.ordinal);
    const shown =
      prior?.status === "completed" &&
      steps.get(run.threadId)?.runId === prior.id &&
      steps.get(run.threadId)?.shown === true;
    const previous =
      request === "context" && prior?.status === "completed" && !shown
        ? yield* priorReply(prior.id).pipe(Effect.orElseSucceed(() => ""))
        : "";
    return guideStep(request, previous, shown);
  });
}

export function guideNote(step: "first" | "next") {
  return `[Persi Jarvis Guide] Show only the ${step === "next" ? "next" : "requested or first unfinished"} step from this conversation. Use the earlier setup instructions to identify the machine, site, tab, control and known public value. For Chrome use chrome_profiles, chrome_tabs on that exact machine/profile, then chrome_jarvis_show once. Never guess, switch machines or use a screenshot, page dump, input, navigation or script as a substitute. If unclear or unavailable, ask which target. Never handle credentials or payments or make changes. After a verified cue, give the one nonsecret instruction in chat and wait for “next”.`;
}
