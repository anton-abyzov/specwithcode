import type {
  OrchestrationV2Run,
  OrchestrationV2ConversationMessage as Message,
} from "@specweave-studio/contracts";
import { parseJarvisGuideRequest } from "@specweave-studio/shared/liveAgent/jarvisAssistant";
import * as Effect from "effect/Effect";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import { ownerCheckWords, type TypedMessage } from "../project/workerFollowUp.ts";

type Request = Omit<TypedMessage, "messageId"> & { readonly id: string; readonly role: string };

/** Never parse the composed prompt, a tool result, or an assistant's offer as consent. */
export function guideRequest(message: Request) {
  if (message.role !== "user" || message.text.length > 1000) return null;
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

// The engine alone issues a turn-scoped handoff. The MCP caller cannot supply
// consent text. A restart forgets the handoff. No page data or words are cached.
type Turn = Pick<OrchestrationV2Run, "id" | "threadId" | "ordinal" | "status" | "userMessageId">;
interface Step {
  readonly runId: string;
  readonly messageId: string;
  destination: string | undefined;
  state: "ready" | "claimed" | "shown";
}
const steps = new Map<string, Step>();

export const guideRun = (threadId: string) => steps.get(threadId)?.runId;

export function reserveGuideStep(run: Turn, destination: string) {
  const step = steps.get(run.threadId);
  if (
    step?.runId !== run.id ||
    step.messageId !== run.userMessageId ||
    step.state !== "ready" ||
    (step.destination && step.destination !== destination)
  )
    return null;
  // A timeout may have reached Chrome. Never replay it automatically.
  step.state = "claimed";
  step.destination = destination;
  return (outcome: "shown" | "miss") => {
    step.state = outcome === "shown" ? "shown" : "ready";
  };
}

// A coordinator can forward a person's words unchanged. Check the actual source
// turn and selected worker, not an agent's attribution or a quoted old message.
function forwardedRequest(message: Message, read: ProjectionStoreV2Shape["getThreadRecords"]) {
  const { senderThreadId, senderRunId } = message;
  if (
    message.role !== "user" ||
    message.createdBy !== "user" ||
    message.creationSource !== "mcp" ||
    !senderThreadId ||
    !senderRunId ||
    message.delegatedCompletion ||
    message.notification ||
    message.peerMessage ||
    message.scheduledTaskId ||
    !parseJarvisGuideRequest(message.text)
  )
    return Effect.succeed(null);
  return read(senderThreadId, ["runs", "messages"], {
    runIds: [senderRunId],
    messageRunIds: [senderRunId],
    messageRoles: ["user"],
  }).pipe(
    Effect.map(({ runs, messages }) => {
      const run = runs.find((row) => row.id === senderRunId);
      const original = messages.find((row) => row.id === run?.userMessageId);
      if (
        !original ||
        original.role !== "user" ||
        (original.senderThreadId && original.senderThreadId !== message.threadId)
      )
        return null;
      const words = ownerCheckWords({ ...original, messageId: original.id });
      return words?.trim() === message.text.trim() ? parseJarvisGuideRequest(words) : null;
    }),
    Effect.orElseSucceed(() => null),
  );
}

export function prepareGuide(
  message: Message,
  run: Turn,
  runs: ReadonlyArray<Turn>,
  read: ProjectionStoreV2Shape["getThreadRecords"],
) {
  return Effect.gen(function* () {
    const last = steps.get(run.threadId);
    const request = guideRequest(message) ?? (yield* forwardedRequest(message, read));
    const prior = runs.findLast((row) => row.ordinal < run.ordinal);
    const priorGuide = prior?.status === "completed" && last?.runId === prior.id ? last : undefined;
    const shown = priorGuide?.state === "shown";
    const retry =
      request === "context" && priorGuide?.state === "ready" && !!priorGuide.destination;
    const previous =
      request === "context" && prior?.status === "completed" && !shown && !retry
        ? yield* read(run.threadId, ["messages"], {
            messageRoles: ["assistant"],
            messageRunIds: [prior.id],
          }).pipe(
            Effect.map(({ messages }) => messages.findLast((m) => !m.streaming)?.text ?? ""),
            Effect.orElseSucceed(() => ""),
          )
        : "";
    const step = retry ? "first" : guideStep(request, previous, shown);
    if (last?.runId === run.id && last.messageId === message.id) return step;
    steps.delete(run.threadId);
    if (step) {
      steps.set(run.threadId, {
        runId: run.id,
        messageId: message.id,
        state: "ready",
        destination:
          step === "next" || retry || (shown && request === "context")
            ? priorGuide?.destination
            : undefined,
      });
      if (steps.size > 2048) steps.delete(steps.keys().next().value!);
    }
    return step;
  });
}

export function guideNote(step: "first" | "next") {
  return `[Persi Jarvis Guide] Show only the ${step === "next" ? "next" : "requested or first unfinished"} step from this conversation. Use the earlier setup instructions to identify the machine, site, tab, control and known public value. For a paired Chrome tab use chrome_profiles, chrome_tabs with an explicit machine and profile, then chrome_jarvis_show with that tab’s guideTarget and exact control label. Correct a refused target only if the conversation resolves it. Keep native help in the existing Jarvis Guide and request_access flow. Never guess, switch machines or use a screenshot, page dump, input, navigation or script as a substitute. If unclear or unavailable, ask which target. Never handle credentials or payments or make changes. After a verified cue, give the one nonsecret instruction in chat and wait for “next”.`;
}
