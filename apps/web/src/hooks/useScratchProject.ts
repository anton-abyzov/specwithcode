import { scopeProjectRef } from "@specweave-studio/client-runtime/environment";
import {
  isRpcTransportError,
  isTransportConnectionErrorMessage,
} from "@specweave-studio/client-runtime/errors";
import { availableScratchWorkspaceRoot } from "@specweave-studio/client-runtime/operations/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@specweave-studio/contracts";
import {
  awaitEnvironmentScope,
  readEnvironmentScope,
  readEnvironmentScopeAccess,
} from "../state/session";
import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { isThisMachineTarget } from "~/connection/desktopLocal";
import { readEnvironments, useEnvironments } from "~/state/environments";
import { machineNickname } from "~/studio/machineNickname";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { useNewThreadHandler } from "./useHandleNewThread";
import { defaultProjectMachine } from "../studio/projectCreation";
import {
  newChatBlockToast,
  newChatDecision,
  unansweredRequestToast,
  type NewChatMachine,
} from "./newChatAvailability";

// Different new-thread surfaces share one router and must respect the latest host intent.
const latestScratchRequestByRouter = new WeakMap<object, symbol>();

/** The wait a New chat press began, kept so that pressing again does not start the clock over. */
const newChatWaitByRouter = new WeakMap<
  object,
  { readonly current: EnvironmentId | null; readonly location: object; readonly deadline: number }
>();

interface RequestRouter {
  readonly state: { readonly location: { readonly href: string } };
}

/**
 * Marks a request as the router's latest. `superseded` tells whether a newer
 * request replaced it; `abandoned` also covers the person leaving the page,
 * including away and back to the same address.
 */
function beginScratchRequest(router: RequestRouter) {
  const request = Symbol();
  latestScratchRequestByRouter.set(router, request);
  // Whatever replaces a waiting New chat also ends its wait; a repeat press reads
  // the wait before it begins and writes it back.
  newChatWaitByRouter.delete(router);
  const location = router.state.location;
  const href = location.href;
  const superseded = () => latestScratchRequestByRouter.get(router) !== request;
  return {
    superseded,
    abandoned: () =>
      superseded() || router.state.location !== location || router.state.location.href !== href,
  };
}

/** Resolves to false when the answer does not come within `ms`. */
function answeredWithin(answer: Promise<boolean>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void answer.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/** The scratch project, why opening it failed, or null when the request was interrupted. */
type ScratchOpened = { readonly project: EnvironmentProject } | { readonly error: unknown } | null;

/** A request the machine never answered: its socket dropped or timed out under it. */
function isUnanswered(error: unknown): boolean {
  return (
    isRpcTransportError(error) ||
    isTransportConnectionErrorMessage(error instanceof Error ? error.message : null)
  );
}

/**
 * Says why a chat or a machine switch did not start. A machine that stopped
 * answering is named as that; only a real failure shows its own message.
 */
function reportScratchFailure(
  title: string,
  error: unknown,
  target?: { readonly environmentId: EnvironmentId; readonly startsChat: boolean },
) {
  const machine =
    target && isUnanswered(error)
      ? readNewChatMachines(NONE_CONFIRMED).find(
          (entry) => entry.environmentId === target.environmentId,
        )
      : undefined;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      ...(machine && target
        ? unansweredRequestToast({ title, machine, startsChat: target.startsChat })
        : { title, description: error instanceof Error ? error.message : "An error occurred." }),
    }),
  );
}

const NONE_CONFIRMED: ReadonlySet<EnvironmentId> = new Set();
/** The title of a chat that failed to start for a reason of its own. */
const NEW_CHAT_FAILED_TITLE = "Could not start a chat";

/** How long New chat waits for a machine that is connecting, or for its permission record. */
export const NEW_CHAT_WAIT_MS = 6_000;
const NEW_CHAT_POLL_MS = 250;

/**
 * The machines as they are now. `confirmed` holds machines whose permission
 * was just loaded for this request, so a record dropped again is not re-read.
 */
function readNewChatMachines(confirmed: ReadonlySet<EnvironmentId>): NewChatMachine[] {
  return readEnvironments().map((environment) => ({
    environmentId: environment.environmentId,
    label: machineNickname(environment.environmentId, environment.label),
    isThisMachine: isThisMachineTarget(environment.entry),
    connection: environment.connection,
    access: confirmed.has(environment.environmentId)
      ? "granted"
      : readEnvironmentScopeAccess(environment.environmentId, AuthOrchestrationOperateScope),
    configLoaded: environment.serverConfig !== null,
    scratchWorkspaceRoot: environment.serverConfig?.scratchWorkspaceRoot ?? null,
  }));
}

/**
 * Threads without a project live in the environment's scratch project, a
 * plain folder the server owns (users see it as "No project"). The server
 * creates it on first use; after that it is an ordinary project on the
 * non-git path, and each thread gets its own subfolder.
 */
export function useScratchProject() {
  const router = useRouter();
  const { environments } = useEnvironments();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const handleNewThread = useNewThreadHandler();

  /** The scratch folder of a connected environment, or null when it offers none. */
  const scratchWorkspaceRootFor = useCallback(
    (environmentId: EnvironmentId | null): string | null => {
      const environment = environments.find((entry) => entry.environmentId === environmentId);
      return environmentId !== null &&
        readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
        ? availableScratchWorkspaceRoot(environment?.connection.phase, environment?.serverConfig)
        : null;
    },
    [environments],
  );

  // A thread without a project starts on the machine the user is working on,
  // and only there. With no current machine (the hosted app with nothing
  // open), it starts on the one machine that offers it, never a silent pick.
  const scratchEnvironmentId = useCallback(
    (current: EnvironmentId | null): EnvironmentId | null => {
      const offering = environments.filter(
        (entry) => scratchWorkspaceRootFor(entry.environmentId) !== null,
      );
      return defaultProjectMachine(
        current,
        offering.map((entry) => entry.environmentId),
      );
    },
    [environments, scratchWorkspaceRootFor],
  );

  const requestScratchProject = useCallback(
    async (environmentId: EnvironmentId): Promise<ScratchOpened> => {
      const result = await openScratch({ environmentId, input: {} });
      if (result._tag === "Success") return { project: result.value };
      return isAtomCommandInterrupted(result) ? null : { error: squashAtomCommandFailure(result) };
    },
    [openScratch],
  );

  /** Resolves to the scratch project once it is in this client's store. */
  const openScratchProject = useCallback(
    async (
      environmentId: EnvironmentId,
      failureTitle = "Could not start without a project",
    ): Promise<EnvironmentProject | null> => {
      const opened = await requestScratchProject(environmentId);
      if (opened === null) return null;
      if ("project" in opened) return opened.project;
      reportScratchFailure(failureTitle, opened.error, { environmentId, startsChat: false });
      return null;
    },
    [requestScratchProject],
  );

  const startScratchThread = useCallback(
    async (environmentId: EnvironmentId) => {
      const request = beginScratchRequest(router);
      const opened = await requestScratchProject(environmentId);
      // The normal draft handler's route guard begins after this await. Preserve
      // navigation (including away and back) and newer Scratch requests here: a
      // request the person left or replaced starts nothing and says nothing.
      if (request.abandoned() || opened === null) return null;
      if ("error" in opened) {
        reportScratchFailure(NEW_CHAT_FAILED_TITLE, opened.error, {
          environmentId,
          startsChat: true,
        });
        return null;
      }
      // Scratch is a server-owned plain folder, even when Git projects default to worktrees.
      return await handleNewThread(
        scopeProjectRef(opened.project.environmentId, opened.project.id),
        { envMode: "local" },
      ).catch((error: unknown) => {
        // The handler changes the page itself, so only a newer request silences this one.
        if (!request.superseded())
          reportScratchFailure(NEW_CHAT_FAILED_TITLE, error, { environmentId, startsChat: true });
        return null;
      });
    },
    [handleNewThread, requestScratchProject, router],
  );

  /**
   * New chat, from the sidebar or a shortcut. It starts on `current`, the
   * machine the person is working on. A machine that is still connecting, or
   * whose permission record is not loaded, is waited for a few seconds in all;
   * when the chat cannot start, the toast names the real cause.
   */
  const startNewChat = useCallback(
    async (current: EnvironmentId | null) => {
      const location = router.state.location;
      // Pressing again while the first press still waits keeps its clock, so the
      // reason arrives on time however often the control is pressed.
      const waiting = newChatWaitByRouter.get(router);
      const deadline =
        waiting && waiting.current === current && waiting.location === location
          ? waiting.deadline
          : Date.now() + NEW_CHAT_WAIT_MS;
      const request = beginScratchRequest(router);
      newChatWaitByRouter.set(router, { current, location, deadline });
      const confirmed = new Set<EnvironmentId>();
      const checked = new Set<EnvironmentId>();
      try {
        for (;;) {
          const decision = newChatDecision({
            current,
            machines: readNewChatMachines(confirmed),
            permissionChecked: checked,
            giveUp: Date.now() >= deadline,
          });
          if (decision.kind === "start") return await startScratchThread(decision.environmentId);
          if (decision.kind === "blocked") {
            toastManager.add(
              stackedThreadToast({ type: "error", ...newChatBlockToast(decision.block) }),
            );
            return null;
          }
          if (decision.for === "permission") {
            // The grant is dropped after five idle minutes; load it before reading it as a
            // refusal. Asked together and inside the same wait, so a machine that does not
            // answer neither holds another one up nor makes the wait longer.
            const remaining = Math.max(0, deadline - Date.now());
            await Promise.all(
              [decision.environmentId, ...(decision.alongside ?? [])].map(async (environmentId) => {
                const granted = await answeredWithin(
                  awaitEnvironmentScope(environmentId, AuthOrchestrationOperateScope).catch(
                    () => false,
                  ),
                  remaining,
                );
                (granted ? confirmed : checked).add(environmentId);
              }),
            );
          } else {
            await new Promise((resolve) => setTimeout(resolve, NEW_CHAT_POLL_MS));
          }
          // Leaving the page, or asking again, ends this request without a word.
          if (request.abandoned()) return null;
        }
      } finally {
        // The wait ends with the request, unless a repeat press has taken it over.
        if (!request.superseded()) newChatWaitByRouter.delete(router);
      }
    },
    [router, startScratchThread],
  );

  return {
    scratchWorkspaceRootFor,
    scratchEnvironmentId,
    openScratchProject,
    startScratchThread,
    startNewChat,
  };
}
