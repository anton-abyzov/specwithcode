import { formatStudioThreadLink } from "@specweave-studio/shared/studioThreadLinks";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2Subagent,
} from "@specweave-studio/contracts";
import { lastingThreadTitle } from "../orchestration-v2/LastingThreadTitle.ts";

type Topic = Pick<
  OrchestrationV2ThreadShell,
  | "createdBy"
  | "creationSource"
  | "origin"
  | "purpose"
  | "movedTo"
  | "id"
  | "projectId"
  | "title"
  | "archivedAt"
  | "deletedAt"
  | "reviewOf"
  | "status"
  | "heldQueuedCount"
> & { readonly lineage: { readonly parentThreadId: string | null } };

export const topicKey = (text: string) =>
  lastingThreadTitle(text).normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

export function topicOwner(
  parent: { readonly id: string; readonly projectId: string },
  title: string,
  threads: readonly Topic[],
) {
  const wanted = topicKey(title);
  if (!wanted) return;
  return threads.find(
    (t) =>
      t.projectId === parent.projectId &&
      !t.movedTo &&
      !t.origin &&
      !t.purpose &&
      (t.lineage.parentThreadId === parent.id ||
        (t.lineage.parentThreadId === null &&
          t.createdBy === "agent" &&
          t.creationSource === "mcp")) &&
      t.id !== parent.id &&
      !t.reviewOf &&
      t.deletedAt === null &&
      t.archivedAt === null &&
      topicKey(t.title) === wanted,
  );
}

export function topicRefusal(owner: Topic): string {
  return held(owner)
    ? "The matching topic is stopped or held. Respect Stop. Do not resume it or start a replacement without an explicit user request."
    : `This coordinator already has a topic with that title. Check ${formatStudioThreadLink(owner.id, owner.title)} with studio_thread_read for ${owner.id}. For the same work, use studio_thread_send there once unless already sent. For distinct work choose a distinct title. Respect Stop.`;
}

// High-confidence requests get a routing decision even on a resumed provider
// session with no project-context delta. Other languages and implicit requests
// still use the coordinator's general role and semantic owner check.
const detailed =
  /\b(?:in detail|in[- ]depth|step[- ]by[- ]step|deep dive|walk me through|detailed (?:explanation|analysis|report|guide)|(?:draw|make|create|show|with) (?:me )?(?:an? )?(?:diagrams?|graphics?|visuali[sz]ations?|flowcharts?)|with examples)\b|(?:объясни|расскажи|разбери|покажи|поясни)[^.!?]{0,100}(?:подробно|детально|по шагам|с примерами|со схемами)|(?:подробно|детально)\s+(?:объясни|расскажи|разбери|поясни)/iu;
const short =
  /\b(?:briefly|in (?:one|1) (?:line|sentence)|short answer|yes or no)\b|кратко|коротко|одним предложением/iu;

export function coordinatorTurnNote(input: {
  readonly coordinator: boolean | undefined;
  readonly completion: boolean;
  readonly followUp?: boolean;
  readonly words: string | null;
}): string {
  if (!input.coordinator) return "";
  if (input.completion)
    return "[Persi coordinator] Worker event. Track delivery and any remaining work. Keep the result in its thread. End silently unless a new user action is needed or a destination link is missing. Give only that action or one short line with the thread link.";
  const words = input.words;
  if (!words) return "";
  if (input.followUp)
    return "[Persi coordinator] Check project ownership first. Unless misdirected, forward this follow-up once to its original worker with forwardMessageId. Respect Stop. When forwarded there, end silently.";
  if (short.test(words) || !detailed.test(words)) return "";
  return "[Persi coordinator] Route this substantial request, even for familiar facts. Check project ownership first. For local work use studio_thread_list and check the matching topic, regardless of which pane is open. Continue its worker with studio_thread_send. Only if none owns it, start one async worker now using the project's placement rules. Respect Stop and decisions. Presentation rules apply to the worker only. Keep all explanation and visuals there. Reply only with one short acknowledgement and its returned threadLink.";
}

const held = (t: Topic) =>
  t.status === "interrupted" || t.status === "cancelled" || (t.heldQueuedCount ?? 0) > 0;

// Look up at most one shell, using the coordinator's own delegation index.
// A name match is a candidate for inspection, never a routing grant.
function mentionsTitle(words: string, title: string) {
  const tokens = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  return (
    (title.length >= 5 && words.includes(title.toLowerCase())) ||
    tokens.some(
      (token) =>
        /^[A-Z]{4,}$/u.test(token) && words.match(/[\p{L}\p{N}]+/gu)?.includes(token.toLowerCase()),
    )
  );
}

export function matchingDelegation(
  words: string,
  tasks: readonly Pick<OrchestrationV2Subagent, "origin" | "purpose" | "childThreadId" | "title">[],
) {
  const query = words.toLowerCase();
  const matches = tasks.filter(
    (t) =>
      t.origin === "app_owned" &&
      !t.purpose &&
      t.childThreadId &&
      t.title &&
      mentionsTitle(query, t.title),
  );
  return matches.length === 1 ? matches[0]!.childThreadId : null;
}

export function verifiedTopicHint(
  parent: { id: string; projectId: string },
  words: string,
  shell: Topic | null,
) {
  if (
    !shell ||
    !topicOwner(parent, shell.title, [shell]) ||
    !mentionsTitle(words.toLowerCase(), shell.title)
  )
    return "";
  if (held(shell)) return topicRefusal(shell);
  return (
    "For local work only, check this possible owner with studio_thread_read before launching: " +
    JSON.stringify(shell.id)
  );
}
