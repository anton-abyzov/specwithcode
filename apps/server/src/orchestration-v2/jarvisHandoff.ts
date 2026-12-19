import type {
  OrchestrationV2Run,
  OrchestrationV2ConversationMessage as Message,
} from "@specweave-studio/contracts";
import { parseJarvisGuideRequest } from "@specweave-studio/shared/liveAgent/jarvisAssistant";
import * as Effect from "effect/Effect";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import { topicOwner } from "../project/coordinatorRouting.ts";
import {
  forwardedRequestKey,
  ownerCheckWords,
  type TypedMessage,
} from "../project/workerFollowUp.ts";

type Request = Omit<TypedMessage, "messageId"> & { readonly id: string; readonly role: string };

/** Never parse the composed prompt, a tool result, or an assistant's offer as consent. */
export function guideRequest(message: Request) {
  if (message.role !== "user" || message.text.length > 1000) return null;
  const words = ownerCheckWords({ ...message, messageId: message.id });
  return words === null ? null : parseJarvisGuideRequest(words);
}

export function coordinatorGuideNote(message: Request, fallback: string) {
  if (!guideRequest(message)) return fallback;
  return "[Persi Jarvis Guide] Respect Stop. Use studio_thread_send with mode=queue and forwardMessageId for the original request. Send only to the selected worker or the one that gave the steps. If ambiguous, ask for the exact worker title, then forward the original request to that worker once.";
}

export function guideStep(
  request: ReturnType<typeof guideRequest>,
  previous: string,
  shown: boolean,
) {
  if (request === "next") return shown ? "next" : null;
  if (request === "explicit") return "first";
  if (request !== "context") return null;
  if (shown) return "first";
  const instructions = previous.slice(-4000).replace(/[*_`]/g, "");
  if (
    !/\b(?:chrome|browser|tab|window|screen|button|field|jarvis|dropdown|menu|settings|form)\b/i.test(
      instructions,
    )
  )
    return null;
  // An invitation or an instruction addressed to the person grounds a short
  // reply. A description of a UI change or a test that clicked a button doesn't.
  const offered =
    /\b(?:(?:say|reply|ask|type)\s+(?:with\s+)?["“‘']?show me\b|(?:I|Jarvis) can (?:show you|point out|walk you through)\b)/i;
  const direction =
    /^(?:(?:on|in|under|from|at)\s+[^.!?;\n]{1,100}?[,:]\s*)?(?:please |you (?:need to|can|should) )?(?:open|go to|choose|click|type|paste|select|enter|fill|check|turn on)\b/i;
  if (offered.test(instructions)) return "first";
  return instructions.split("\n").some((line) => {
    const step = line.trim().replace(/^(?:[-•]|(?:step\s+)?\d+[.):])\s+/i, "");
    return direction.test(step);
  })
    ? "first"
    : null;
}

// The engine alone issues a turn-scoped handoff. The MCP caller cannot supply
// consent text. A restart forgets the handoff. No page data or words are cached.
type Turn = Pick<OrchestrationV2Run, "id" | "threadId" | "ordinal" | "status" | "userMessageId">;
interface Step {
  readonly runId: string;
  readonly kind: "first" | "next";
  readonly messageId: string;
  destination: string | undefined;
  profile: string | undefined;
  state: "ready" | "claimed" | "shown";
}
const steps = new Map<string, Step>();

export const guideRun = (threadId: string) => steps.get(threadId)?.runId;

export function reserveGuideStep(run: Turn, destination: string, profile?: string) {
  const step = steps.get(run.threadId);
  if (
    step?.runId !== run.id ||
    step.messageId !== run.userMessageId ||
    step.state !== "ready" ||
    (step.destination && step.destination !== destination) ||
    (step.profile && step.profile !== profile)
  )
    return null;
  // A timeout may have reached Chrome. Never replay it automatically.
  step.state = "claimed";
  step.destination = destination;
  const priorProfile = step.profile;
  step.profile = profile;
  return (outcome: "shown" | "miss" | "choose_profile") => {
    // Correct a label that never resolved, without changing machines or
    // dropping a profile verified by a prior step.
    if (outcome === "choose_profile") step.profile = priorProfile;
    step.state = outcome === "shown" ? "shown" : "ready";
  };
}

// A coordinator can forward a person's words unchanged. Check the actual source
// turn and selected worker, not an agent's attribution or a quoted old message.
function forwardedRequest(
  message: Message,
  read: ProjectionStoreV2Shape["getThreadRecords"],
  shells: ProjectionStoreV2Shape["getShellSnapshot"],
) {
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
  const matches = (original: Message | undefined) => {
    if (
      !original ||
      original.role !== "user" ||
      (original.senderThreadId && original.senderThreadId !== message.threadId)
    )
      return null;
    const key = forwardedRequestKey(original.id, message.threadId);
    if (
      !message.id.startsWith("message:mcp:") ||
      !message.id.endsWith(":thread-send:" + encodeURIComponent(key))
    )
      return null;
    const words = ownerCheckWords({ ...original, messageId: original.id });
    return words?.trim() === message.text.trim() ? parseJarvisGuideRequest(words) : null;
  };
  return read(senderThreadId, ["runs", "messages"], {
    runIds: [senderRunId],
    messageRunIds: [senderRunId],
    messageRoles: ["user"],
  }).pipe(
    Effect.flatMap(({ runs, messages }) =>
      Effect.gen(function* () {
        const run = runs.find((row) => row.id === senderRunId);
        const current = messages.find((row) => row.id === run?.userMessageId);
        if (
          !run ||
          !current ||
          current.role !== "user" ||
          (run.status !== "running" && run.status !== "completed")
        )
          return null;
        const direct = matches(current);
        if (direct) return direct;
        // A clarification can select the worker, never grant a new request.
        // Require the immediately preceding user request, its real delivery
        // key and an exact, unique worker title chosen in this user turn.
        const answer = ownerCheckWords({ ...current, messageId: current.id });
        if (!answer || current.senderThreadId || answer.length > 160) return null;
        const { runs: history, subagents } = yield* read(senderThreadId, ["runs", "subagents"]);
        const prior = history.find((row) => row.ordinal === run.ordinal - 1);
        if (prior?.status !== "completed" || !prior.userMessageId) return null;
        const choice = answer.trim().toLowerCase().replace(/[.!]$/, "");
        // Top-level project workers have a thread shell but no subagent row.
        // Use live titles so renamed or archived workers cannot claim a choice.
        const { threads } = yield* shells();
        const parent = threads.find((row) => row.id === senderThreadId);
        if (!parent) return null;
        const delegated = new Set(
          subagents
            .filter((row) => row.origin === "app_owned" && !row.purpose)
            .map((row) => row.childThreadId),
        );
        const workers = threads.filter((row) => {
          if (
            row.projectId !== parent.projectId ||
            row.id === parent.id ||
            row.archivedAt !== null ||
            row.deletedAt !== null ||
            row.movedTo ||
            row.reviewOf ||
            row.purpose
          )
            return false;
          const name = row.title.trim().toLowerCase();
          if (choice !== name && choice !== "the " + name && choice !== "the " + name + " worker")
            return false;
          return delegated.has(row.id) || !!topicOwner(parent, row.title, [row]);
        });
        if (workers.length !== 1 || workers[0]?.id !== message.threadId) return null;
        const source = yield* read(senderThreadId, ["messages"], {
          messageIds: [prior.userMessageId],
          messageRoles: ["user"],
        });
        return matches(source.messages.find((row) => row.id === prior.userMessageId));
      }),
    ),
    Effect.orElseSucceed(() => null),
  );
}

export function prepareGuide(
  message: Message,
  run: Turn,
  runs: ReadonlyArray<Turn>,
  read: ProjectionStoreV2Shape["getThreadRecords"],
  shells: ProjectionStoreV2Shape["getShellSnapshot"],
) {
  return Effect.gen(function* () {
    const last = steps.get(run.threadId);
    const request = guideRequest(message) ?? (yield* forwardedRequest(message, read, shells));
    const prior = runs.findLast((row) => row.ordinal < run.ordinal);
    const priorGuide = prior?.status === "completed" && last?.runId === prior.id ? last : undefined;
    const shown = priorGuide?.state === "shown";
    // Only a fresh user message may retry a step once focus was requested.
    // Retain its machine and profile even when the last reply was an error.
    const retry = request === "context" && !shown && !!priorGuide?.destination;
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
    const step = retry ? priorGuide.kind : guideStep(request, previous, shown);
    if (last?.runId === run.id && last.messageId === message.id) return step;
    steps.delete(run.threadId);
    if (step) {
      const previousTarget =
        step === "next" || retry || (shown && request === "context") ? priorGuide : undefined;
      steps.set(run.threadId, {
        runId: run.id,
        kind: step,
        messageId: message.id,
        state: "ready",
        destination: previousTarget?.destination,
        profile: previousTarget?.profile,
      });
      if (steps.size > 2048) steps.delete(steps.keys().next().value!);
    }
    return step;
  });
}

export function guideNote(step: "first" | "next") {
  return `[Persi Jarvis Guide] Show only the ${step === "next" ? "next" : "requested or first unfinished"} step from this conversation. Use the earlier setup instructions to identify the machine, site, tab, control and known public value. For a paired Chrome tab use chrome_profiles, chrome_tabs with an explicit machine and profile, then chrome_jarvis_show with that tab’s guideTarget and exact control label. If the tab has no guideTarget, stop and explain that Guide is unavailable there. Correct a refused target only if the conversation resolves it. Keep native help in the existing Jarvis Guide and request_access flow. Never guess, switch machines or use a screenshot, page dump, input, navigation or script as a substitute. If unclear or unavailable, ask which target. Never handle credentials or payments or make changes. After a verified cue, give the one nonsecret instruction in chat and wait for “next”.`;
}
