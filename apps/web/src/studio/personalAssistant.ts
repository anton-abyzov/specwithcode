import {
  isPersonalAssistantProject,
  machineAssistantOf,
} from "@specweave-studio/shared/personalAssistant";

interface AssistantCandidate {
  id?: string;
  environmentId?: string;
  createdAt?: string;
  workspaceSettings?:
    | { kind?: string | undefined; archived?: boolean | undefined }
    | null
    | undefined;
}

/**
 * The one line for anyone asking where Persi lives or how to move it (1448
 * AC-23): Persi belongs to the Connect account, and a chat stays where it began.
 */
export const PERSONAL_ASSISTANT_SHARED_LINE =
  "Persi is the same on each machine where you turned it on. Use Continue on… to copy a conversation into a new topic. The original stays here.";

/**
 * One machine's seat of the personal assistant: the project that holds Persi
 * on that machine. A duplicate from before one seat per machine keeps its
 * history; the earliest one is the machine's seat.
 */
export function findMachineAssistant<T extends AssistantCandidate>(
  projects: readonly T[],
  environmentId: string,
): T | undefined {
  const own = projects.filter((project) => project.environmentId === environmentId);
  const chosen = machineAssistantOf(
    own.map((project, index) => ({
      ...project,
      id: project.id ?? String(index),
      createdAt: project.createdAt ?? "",
    })),
  );
  return chosen === undefined
    ? undefined
    : own.find((project, index) => (project.id ?? String(index)) === chosen.id);
}

/** Whether `project` is a personal assistant but not its machine's own: a duplicate from before one assistant per machine. */
export function isExtraAssistant<T extends AssistantCandidate>(
  project: T,
  projects: readonly T[],
): boolean {
  if (project.workspaceSettings?.kind !== "personal" || project.environmentId === undefined)
    return false;
  const own = findMachineAssistant(projects, project.environmentId);
  return own !== undefined && own.id !== project.id;
}

/**
 * Whether this machine still lacks its assistant, so Set up stays offered even
 * while another machine's is listed. A client with no machine of its own only
 * sees other machines, so any assistant counts.
 */
export function machineNeedsAssistantSetup<T extends AssistantCandidate>(input: {
  readonly assistants: readonly T[];
  readonly ownEnvironmentId: string | null;
}): boolean {
  return input.ownEnvironmentId === null
    ? input.assistants.length === 0
    : findMachineAssistant(input.assistants, input.ownEnvironmentId) === undefined;
}

export type PersonalAssistantSidebarOffer =
  | {
      /** Opens the switch "Use my Persi on <machine>" in Settings > Persi. */
      readonly kind: "share";
      readonly machine: string;
      readonly label: string;
    }
  | { readonly kind: "create"; readonly label: string };

/** The switch's name, with its machine: the sidebar offer and Settings say the same words. */
export const USE_MY_PERCY_PHRASE = "Use my Persi on {machine}";

/**
 * The sidebar's assistant offer (1448 AC-11). While this machine's switch is
 * off and an assistant exists on another machine, it offers the switch: Persi
 * belongs to the Connect account, so nothing separate is set up here. With no
 * assistant anywhere, Set up makes the first one.
 */
export function personalAssistantSidebarOffer<T extends AssistantCandidate>(input: {
  readonly assistants: readonly T[];
  readonly ownEnvironmentId: string | null;
  readonly ownMachineLabel: string | null | undefined;
  readonly machineCount: number;
  /** This machine's `personalAssistantShared.enabled`. */
  readonly sharedHere: boolean;
}): PersonalAssistantSidebarOffer | null {
  const elsewhere = input.assistants.some(
    (assistant) =>
      assistant.workspaceSettings?.kind === "personal" &&
      assistant.workspaceSettings?.archived !== true &&
      assistant.environmentId !== input.ownEnvironmentId,
  );
  if (input.ownEnvironmentId !== null && !input.sharedHere && elsewhere && input.ownMachineLabel) {
    return {
      kind: "share",
      machine: input.ownMachineLabel,
      label: USE_MY_PERCY_PHRASE.replace("{machine}", input.ownMachineLabel),
    };
  }
  if (!machineNeedsAssistantSetup(input)) return null;
  return {
    kind: "create",
    label: input.machineCount > 1 ? "Set up here" : "Set up",
  };
}

export type PersonalAssistantSetupStep<T> =
  | { readonly kind: "open"; readonly assistant: T }
  | { readonly kind: "create"; readonly environmentId: string }
  | { readonly kind: "choose-machine" };

/**
 * What Set up does: on this window's own machine, or without one the machine
 * in context (or the only connected one), open its assistant or make it one.
 * Looking at another machine's project never turns Persi into that machine's.
 * Otherwise the user picks the machine.
 */
export function personalAssistantSetupStep<T extends AssistantCandidate>(input: {
  readonly projects: readonly T[];
  readonly connectedEnvironmentIds: readonly string[];
  readonly ownEnvironmentId?: string | null | undefined;
  readonly preferredEnvironmentId?: string | null | undefined;
}): PersonalAssistantSetupStep<T> {
  const { connectedEnvironmentIds: connected, ownEnvironmentId: own } = input;
  // This machine unreachable: ask, so "Set up here" never lands on another machine.
  if (own != null && !connected.includes(own)) return { kind: "choose-machine" };
  const preferred = own ?? input.preferredEnvironmentId;
  const target =
    preferred != null && connected.includes(preferred)
      ? preferred
      : connected.length === 1
        ? connected[0]
        : undefined;
  if (target === undefined) return { kind: "choose-machine" };
  const assistant = findMachineAssistant(input.projects, target);
  return assistant ? { kind: "open", assistant } : { kind: "create", environmentId: target };
}

/** "Persi · Anna's MacBook" once more than one machine is connected; the plain name otherwise. */
export function assistantDisplayTitle(
  title: string,
  machineLabel: string | null | undefined,
  machineCount: number,
): string {
  return machineCount > 1 && machineLabel ? `${title} · ${machineLabel}` : title;
}

/**
 * The projects a list shows: every one while the personal assistant is on, and
 * all but personal ones while it is off. Hiding never deletes; turning it back
 * on brings the same assistant back.
 */
export function visibleWithAide<T extends Parameters<typeof isPersonalAssistantProject>[0]>(
  projects: readonly T[],
  aideEnabled: boolean,
): readonly T[] {
  if (aideEnabled || !projects.some(isPersonalAssistantProject)) return projects;
  return projects.filter((project) => !isPersonalAssistantProject(project));
}

/**
 * `visibleWithAide` for a picker that has a saved choice: a hidden personal
 * project stays listed while it is the one saved or selected (`keepIds`), so
 * hiding Persi never silently changes or blanks what a setting points at.
 */
export function visibleWithAideKeeping<
  T extends Parameters<typeof isPersonalAssistantProject>[0] & { readonly id: string },
>(
  projects: readonly T[],
  aideEnabled: boolean,
  keepIds: ReadonlyArray<string | null | undefined>,
): readonly T[] {
  if (aideEnabled || !projects.some(isPersonalAssistantProject)) return projects;
  return projects.filter(
    (project) => !isPersonalAssistantProject(project) || keepIds.includes(project.id),
  );
}

/** The chats a list shows: a hidden personal assistant's chats leave with it. */
export function threadsVisibleWithAide<
  T extends { readonly environmentId: string; readonly projectId: string },
>(
  threads: readonly T[],
  projects: readonly {
    readonly environmentId: string;
    readonly id: string;
    readonly workspaceSettings?: { readonly kind?: string | undefined } | null | undefined;
  }[],
  aideEnabled: boolean,
): readonly T[] {
  if (aideEnabled) return threads;
  const hidden = new Set(
    projects
      .filter(isPersonalAssistantProject)
      .map((project) => `${project.environmentId}:${project.id}`),
  );
  if (hidden.size === 0) return threads;
  return threads.filter((thread) => !hidden.has(`${thread.environmentId}:${thread.projectId}`));
}

/**
 * Whether Set up may make an assistant on this machine. The switch is saved on
 * each machine, and a change reaches only the machines connected at the time,
 * so machines can disagree: only one whose own settings turn Persi on (or that
 * already has its assistant, which is then opened) is offered.
 */
export function machineOffersAssistant<T extends AssistantCandidate>(input: {
  readonly environmentId: string;
  readonly aideEnabledOnMachine: boolean;
  readonly projects: readonly T[];
}): boolean {
  return (
    input.aideEnabledOnMachine ||
    findMachineAssistant(input.projects, input.environmentId) !== undefined
  );
}

/** Why Set up was refused, naming the machine that keeps Persi off. */
export function personalAssistantDisabledMessage(machineLabel: string | null | undefined): string {
  return machineLabel
    ? `The personal assistant is turned off on ${machineLabel}. Turn it on in Settings > Persi while ${machineLabel} is connected.`
    : "The personal assistant is turned off on this machine. Turn it on in Settings > Persi.";
}

/** Whether a failed create is the server refusing a personal assistant because Persi is off there. */
export function isPersonalAssistantDisabledError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const reason = (error as { readonly reason?: unknown }).reason;
  if (reason === "project_assistant_disabled" || reason === "assistant_disabled") return true;
  const message = (error as { readonly message?: unknown }).message;
  return typeof message === "string" && message.startsWith("The personal assistant is turned off.");
}

/**
 * The copy of a linked personal assistant that runs its routines (1448 AC-09),
 * or null when none does, such as after a runner change that failed partway.
 * A copy with no flag runs them, as the server defaults to.
 */
export function personalRoutineRunnerOf<
  T extends {
    readonly workspaceSettings?:
      | {
          readonly coordinatorBinding?:
            | { readonly routineOwner?: boolean | undefined }
            | null
            | undefined;
        }
      | null
      | undefined;
  },
>(copies: readonly T[]): T | null {
  return (
    copies.find((copy) => copy.workspaceSettings?.coordinatorBinding?.routineOwner !== false) ??
    null
  );
}

/** Whether choosing `environmentId` as the runner needs a change: always, unless it already runs them. */
export function personalRoutineRunnerChangeNeeded(
  runner: { readonly environmentId?: string | undefined } | null,
  environmentId: string | null | undefined,
): boolean {
  return (
    typeof environmentId === "string" &&
    environmentId.length > 0 &&
    runner?.environmentId !== environmentId
  );
}
