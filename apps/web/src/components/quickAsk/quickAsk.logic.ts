/**
 * Where a message typed into the quick pop-up goes (1678): the personal assistant's
 * seat on a machine, or a plain chat there. Pure, so the rules are tested without a window.
 */
import type { QuickAskTarget } from "@specweave-studio/contracts";

export interface QuickAskMachine {
  readonly environmentId: string;
  readonly label: string;
  /** Whether this window is connected to the machine now. */
  readonly connected: boolean;
  /** The project that holds the personal assistant on this machine, when it has joined. */
  readonly assistantProjectId: string | null;
  /** Whether a plain chat can start here now: connected, permitted, with a chat folder. */
  readonly chatAvailable: boolean;
}

export type QuickAskStart =
  | {
      readonly kind: "assistant";
      readonly environmentId: string;
      readonly projectId: string;
    }
  | {
      readonly kind: "chat";
      readonly environmentId: string;
      /** True when the personal assistant was asked for and is not on this machine. */
      readonly insteadOfAssistant: boolean;
    }
  | { readonly kind: "none" };

/**
 * The conversation a pop-up starts. The personal assistant is used only where it has
 * already joined: the pop-up never sets it up or adds a machine to it. Without it the
 * message goes to a plain chat, which has no memory.
 */
export function resolveQuickAskStart(input: {
  readonly target: QuickAskTarget;
  /** The machine the settings or the chip name; null means this machine. */
  readonly machine: string | null;
  readonly primaryEnvironmentId: string | null;
  readonly assistantEnabled: boolean;
  readonly machines: ReadonlyArray<QuickAskMachine>;
}): QuickAskStart {
  const find = (environmentId: string | null) =>
    environmentId === null
      ? undefined
      : input.machines.find((machine) => machine.environmentId === environmentId);
  // A saved machine that is gone falls back to this machine.
  const preferred = find(input.machine) ?? find(input.primaryEnvironmentId);
  const wantsAssistant = input.target === "assistant" && input.assistantEnabled;
  if (wantsAssistant && preferred?.assistantProjectId) {
    return {
      kind: "assistant",
      environmentId: preferred.environmentId,
      projectId: preferred.assistantProjectId,
    };
  }
  const chatMachine = preferred?.chatAvailable
    ? preferred
    : (find(input.primaryEnvironmentId) ?? input.machines.find((machine) => machine.chatAvailable));
  if (chatMachine?.chatAvailable) {
    return {
      kind: "chat",
      environmentId: chatMachine.environmentId,
      insteadOfAssistant: wantsAssistant,
    };
  }
  return { kind: "none" };
}

export interface QuickAskMachineChoice {
  readonly machine: QuickAskMachine;
  /** Why the target cannot start there today; null when it can. */
  readonly unavailable: "offline" | "no-assistant" | "no-chat" | null;
}

/**
 * Every machine the chip lists for a target. One where the target cannot start today is
 * listed too, unavailable with its reason, so nobody wonders where a machine went.
 */
export function quickAskMachineChoices(
  target: QuickAskTarget,
  machines: ReadonlyArray<QuickAskMachine>,
): ReadonlyArray<QuickAskMachineChoice> {
  return machines.map((machine) => ({
    machine,
    unavailable: !machine.connected
      ? "offline"
      : target === "assistant"
        ? machine.assistantProjectId === null
          ? "no-assistant"
          : null
        : machine.chatAvailable
          ? null
          : "no-chat",
  }));
}

/** Routes the pop-up may show: its start page and one conversation. */
export function isQuickAskPath(pathname: string): boolean {
  if (pathname === "/quick") return true;
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 2) return false;
  // A draft, or `/<environment>/<thread>`; nothing under the app's own sections.
  return !["settings", "projects", "artifact-app", "screen", "pair", "connect"].includes(parts[0]!);
}

const OPEN_ACTION_PREFIX = "quick-ask-open:";

/** The conversation named by the main window's "open from the pop-up" menu action. */
export function parseQuickAskOpenAction(
  action: string,
): { readonly environmentId: string; readonly threadId: string } | null {
  if (!action.startsWith(OPEN_ACTION_PREFIX)) return null;
  const [environment, thread, ...rest] = action.slice(OPEN_ACTION_PREFIX.length).split("/");
  if (!environment || !thread || rest.length > 0) return null;
  try {
    return { environmentId: decodeURIComponent(environment), threadId: decodeURIComponent(thread) };
  } catch {
    return null;
  }
}
