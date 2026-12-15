import type {
  EnvironmentId,
  LogicalProject,
  PersonalContinuationDraft,
  PersonalContinuationPlan,
  PersonalContinuationPrepareInput,
  PersonalContinuationPreview,
  PersonalContinuationResult,
  PersonalContinuationSendInput,
  ProjectId,
  ScopedThreadRef,
  ThreadId,
} from "@specweave-studio/contracts";
import { personalContinuationDraftDigestInput } from "@specweave-studio/contracts";
import { randomUUID } from "../lib/utils";

interface Seat {
  environmentId: EnvironmentId;
  id: ProjectId;
  workspaceSettings?:
    | {
        kind?: string | undefined;
        archived?: boolean | undefined;
        logicalProject?: LogicalProject | undefined;
        coordinatorThreadId?: ThreadId | null | undefined;
      }
    | null
    | undefined;
}
interface Machine {
  environmentId: EnvironmentId;
  label: string;
  connection: { phase: string };
  serverConfig: { settings: { personalAssistantShared: { enabled: boolean } } } | null;
}

export type ContinuationBinding = Omit<PersonalContinuationPlan, "digest">;
export interface ContinuationChoice {
  environmentId: EnvironmentId;
  label: string;
  reason: string | null;
  binding: ContinuationBinding | null;
}

const relink = "Check Settings › Persi";
const approved = "Connect as owner";

function namesBoth(link: LogicalProject, source: Seat, target: Seat) {
  return [source, target].every((seat) => {
    const matches = link.members.filter((entry) => entry.environmentId === seat.environmentId);
    return matches.length === 1 && matches[0]?.projectId === seat.id;
  });
}

/** The local projects describe membership. The two hosts still check the current account,
 * approved device, switch and grants before copying. No project is ever paired by name. */
export function continuationChoices(input: {
  threadRef: ScopedThreadRef;
  projectId: ProjectId | null;
  projects: readonly Seat[];
  machines: readonly Machine[];
  canOperate: (id: EnvironmentId) => boolean;
  name: (id: EnvironmentId, fallback?: string) => string;
}): ContinuationChoice[] {
  const { threadRef, projects, machines, canOperate, name } = input;
  const source = projects.find(
    (seat) => seat.environmentId === threadRef.environmentId && seat.id === input.projectId,
  );
  const from = source?.workspaceSettings;
  const link = from?.logicalProject;
  const here = machines.find((machine) => machine.environmentId === threadRef.environmentId);
  const others = new Map(machines.map((machine) => [machine.environmentId, machine]));
  const ids = new Set([
    ...others.keys(),
    ...(link?.members ?? []).map((member) => member.environmentId),
  ]);
  ids.delete(threadRef.environmentId);
  return Array.from(ids, (environmentId): ContinuationChoice => {
    const machine = others.get(environmentId);
    const label = name(environmentId, machine?.label);
    const blocked = (reason: string): ContinuationChoice => ({
      environmentId,
      label,
      reason,
      binding: null,
    });
    if (here?.connection.phase !== "connected") return blocked("Source offline");
    if (machine?.connection.phase !== "connected") return blocked("Offline");
    if (!canOperate(threadRef.environmentId) || !canOperate(environmentId))
      return blocked(approved);
    if (
      !here.serverConfig?.settings.personalAssistantShared?.enabled ||
      !machine.serverConfig?.settings.personalAssistantShared?.enabled
    )
      return blocked(relink);
    if (!source || from?.kind !== "personal" || from.archived || !link) return blocked(relink);
    const peer = link.members.find((member) => member.environmentId === environmentId);
    const target = projects.find(
      (seat) => seat.environmentId === environmentId && seat.id === peer?.projectId,
    );
    const to = target?.workspaceSettings;
    if (
      !target ||
      to?.kind !== "personal" ||
      to.archived ||
      to.logicalProject?.id !== link.id ||
      !namesBoth(link, source, target) ||
      !namesBoth(to.logicalProject, source, target)
    ) {
      return blocked(relink);
    }
    return {
      environmentId,
      label,
      reason: null,
      binding: {
        sourceEnvironmentId: source.environmentId,
        sourceProjectId: source.id,
        threadId: threadRef.threadId,
        targetEnvironmentId: target.environmentId,
        targetProjectId: target.id,
        linkId: link.id,
      },
    };
  }).sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || a.label.localeCompare(b.label));
}

export function checkPreview(
  binding: ContinuationBinding | null,
  preview: PersonalContinuationPreview,
) {
  const { plan } = preview;
  if (
    !binding ||
    plan.sourceEnvironmentId !== binding.sourceEnvironmentId ||
    plan.sourceProjectId !== binding.sourceProjectId ||
    plan.threadId !== binding.threadId ||
    plan.targetEnvironmentId !== binding.targetEnvironmentId ||
    plan.targetProjectId !== binding.targetProjectId ||
    plan.linkId !== binding.linkId ||
    !/^[a-f0-9]{64}$/.test(plan.digest) ||
    ![preview.messageCount, preview.attachmentCount, preview.skippedCount].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  ) {
    throw new Error("The machine or conversation changed. Recheck before continuing.");
  }
}

async function hash(text: string) {
  if (!globalThis.crypto?.subtle)
    throw new Error("Open Persi Connect in a secure window and try again.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function identity(plan: PersonalContinuationPlan) {
  return [
    plan.sourceEnvironmentId,
    plan.sourceProjectId,
    plan.threadId,
    plan.targetEnvironmentId,
    plan.targetProjectId,
    plan.linkId,
    plan.digest,
  ];
}

// An uncertain reply can outlive a dialog or a reload. Keep only the request ID under a
// hash of the confirmed snapshot. In particular, the single-use permit is never persisted.
const inFlight = new Map<string, string>();
export async function continuationAttempt(plan: PersonalContinuationPlan) {
  const key = "persi:continue:" + (await hash(JSON.stringify(identity(plan))));
  let id = inFlight.get(key);
  try {
    id ??= sessionStorage.getItem(key) ?? undefined;
  } catch {
    /* Storage may be disabled. */
  }
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    id = randomUUID();
    try {
      sessionStorage.setItem(key, id);
    } catch {
      /* Keep the in-memory retry. */
    }
  }
  inFlight.set(key, id);
  const requestId = id;
  return {
    requestId,
    finish() {
      if (inFlight.get(key) !== requestId) return;
      inFlight.delete(key);
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* Storage may be disabled. */
      }
    },
  };
}

/** Approval and creation must use distinct owner sessions in that order. The destination
 * thread ID is the same operation digest the hosts use to recover a lost response. */
export async function continuePersonalConversation(input: {
  preview: PersonalContinuationPreview;
  requestId: string;
  draft?: PersonalContinuationDraft | null;
  check: () => Promise<ContinuationBinding | null>;
  prepare: (
    id: EnvironmentId,
    input: PersonalContinuationPrepareInput,
  ) => Promise<{ permit: string; draftDigest?: string }>;
  send: (
    id: EnvironmentId,
    input: PersonalContinuationSendInput,
  ) => Promise<PersonalContinuationResult>;
}) {
  const { preview, requestId, draft } = input;
  const { plan } = preview;
  // A changed draft must never produce a second topic after a lost reply.
  // Bind the draft to this permit, keeping the copy receipt stable across retries.
  const expected = "persi-" + (await hash(JSON.stringify([...identity(plan), requestId])));
  const draftDigest = draft ? await hash(personalContinuationDraftDigestInput(draft)) : undefined;
  const approval = { plan, requestId, ...(draftDigest ? { draftDigest } : {}) };
  checkPreview(await input.check(), preview);
  const permission = await input.prepare(plan.targetEnvironmentId, approval);
  if (
    !permission ||
    !/^[a-f0-9]{64}$/.test(permission.permit) ||
    permission.draftDigest !== draftDigest
  ) {
    throw new Error(
      "The destination could not confirm this copy. Update both machines and try again.",
    );
  }
  checkPreview(await input.check(), preview);
  const result = await input.send(plan.sourceEnvironmentId, {
    ...approval,
    permit: permission.permit,
    ...(draft ? { draft } : {}),
  });
  if (
    !result ||
    result.environmentId !== plan.targetEnvironmentId ||
    result.threadId !== expected ||
    result.threadId === plan.threadId ||
    typeof result.reused !== "boolean"
  ) {
    throw new Error("Could not verify the new topic. Recheck both machines and try again.");
  }
  return result;
}
