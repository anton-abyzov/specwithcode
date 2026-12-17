/**
 * Owner-level actions from the machine resource leaderboard (increment 1904, AC-12, AC-15):
 * close a thread's preview tabs, pause or resume them, stop the thread's run, close one of its
 * terminals. Every action re-reads the latest sample and is refused unless the owner exists
 * now, is a thread and still offers that action. Preview actions sit on each thread's own
 * owner, also when its tabs run in a browser shared with other threads; the shared browser's
 * owner offers none. Each one goes through the service that already does it; nothing here
 * signals a process.
 */
import {
  CommandId,
  type MachineResourceActionInput,
  type MachineResourceActionResult,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as PreviewProcessOwners from "../preview/PreviewProcessOwners.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import type { PreviewTabInfo } from "./MachineResourceModel.ts";
import * as MachineResources from "./MachineResources.ts";

export class MachineResourceActions extends Context.Service<
  MachineResourceActions,
  {
    readonly runAction: (
      input: MachineResourceActionInput,
    ) => Effect.Effect<MachineResourceActionResult>;
  }
>()("specweave-studio/resourceTelemetry/MachineResourceActions") {}

const refuse = (message: string): MachineResourceActionResult => ({ ok: false, message });
const done: MachineResourceActionResult = { ok: true };

const STOP_REASON = "Stopped from the machine resource leaderboard.";

const failureMessage = (cause: Cause.Cause<unknown>, fallback: string) => {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
};

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const machineResources = yield* MachineResources.MachineResources;
  const previewManager = yield* PreviewManager.PreviewManager;
  const previewOwners = yield* PreviewProcessOwners.PreviewProcessOwners;
  const terminals = yield* TerminalManager.TerminalManager;
  const threads = yield* ThreadManagementService;

  const runAction: MachineResourceActions["Service"]["runAction"] = (input) =>
    Effect.gen(function* () {
      const model = yield* machineResources.current;
      if (model === undefined) {
        return refuse("This machine's resources cannot be read right now. Try again shortly.");
      }
      const owner = model.owners.find((candidate) => candidate.id === input.ownerId);
      if (owner === undefined) return refuse("That work is no longer running on this machine.");
      if (owner.kind !== "thread") {
        return refuse(
          "Persi stops only work it started for a thread. Quit other apps and system processes yourself.",
        );
      }
      if (!owner.actions.includes(input.action)) {
        return refuse("That action is not available for this work right now.");
      }

      if (!owner.actionRevision || input.actionRevision !== owner.actionRevision) {
        return refuse("This work changed. Check the latest reading and try again.");
      }

      const tabs: ReadonlyArray<PreviewTabInfo> = model.ownerTabs.get(owner.id) ?? [];

      /** The thread's tabs: one of them when the input names it, else all of them. */
      const previewTarget = ():
        | { readonly threadId: string; readonly tabId?: string }
        | MachineResourceActionResult => {
        if (owner.threadId === undefined) return refuse("That preview could not be found.");
        if (input.previewTabId !== undefined) {
          const tab = tabs.find((candidate) => candidate.tabId === input.previewTabId);
          if (tab === undefined || tab.threadId !== owner.threadId) {
            return refuse("That preview tab is no longer open.");
          }
          return { threadId: tab.threadId, tabId: tab.tabId };
        }
        return { threadId: owner.threadId };
      };

      switch (input.action) {
        case "open-thread":
          return refuse("Open the thread from the leaderboard in this window.");
        case "close-preview": {
          const target = previewTarget();
          if ("ok" in target) return target;
          // A thread can also have desktop tabs or open a new tab after confirmation.
          // Never send an unqualified close to the preview manager.
          const confirmedTabs = tabs.filter(
            (tab) =>
              tab.threadId === target.threadId &&
              (target.tabId === undefined || target.tabId === tab.tabId),
          );
          if (confirmedTabs.length === 0) return refuse("That preview tab is no longer open.");
          return yield* Effect.forEach(
            confirmedTabs,
            (tab) =>
              previewManager.close({
                threadId: ThreadId.make(tab.threadId),
                tabId: tab.tabId,
              }),
            { discard: true },
          ).pipe(
            Effect.as(done),
            Effect.catchCause((cause) =>
              Effect.succeed(refuse(failureMessage(cause, "The preview could not be closed."))),
            ),
          );
        }
        case "pause-preview":
        case "resume-preview": {
          const target = previewTarget();
          if ("ok" in target) return target;
          const run = input.action === "pause-preview" ? previewOwners.pause : previewOwners.resume;
          const result = yield* run(target);
          return result.tabIds.length > 0
            ? done
            : refuse(
                input.action === "pause-preview"
                  ? "No preview tab could be paused."
                  : "No paused preview tab was found.",
              );
        }
        case "stop-thread": {
          if (owner.threadId === undefined || owner.projectId === undefined || !owner.activeRunId) {
            return refuse("That thread could not be found.");
          }
          const nowMs = yield* Clock.currentTimeMillis;
          return yield* threads
            .interruptThread({
              projectId: ProjectId.make(owner.projectId),
              commandId: CommandId.make(`machine-resources:stop:${owner.threadId}:${nowMs}`),
              threadId: ThreadId.make(owner.threadId),
              runId: owner.activeRunId,
              reason: STOP_REASON,
            })
            .pipe(
              Effect.map((result) =>
                result.type === "interrupt_requested" ? done : refuse("The thread is not working."),
              ),
              Effect.catchCause((cause) =>
                Effect.succeed(refuse(failureMessage(cause, "The thread could not be stopped."))),
              ),
            );
        }
        case "close-terminal": {
          const terminalIds = model.ownerTerminals.get(owner.id) ?? [];
          if (owner.threadId === undefined || input.terminalId === undefined) {
            return refuse("Choose which terminal to close.");
          }
          if (!terminalIds.includes(input.terminalId)) {
            return refuse("That terminal is no longer running.");
          }
          return yield* terminals
            .close({ threadId: owner.threadId, terminalId: input.terminalId })
            .pipe(
              Effect.as(done),
              Effect.catchCause((cause) =>
                Effect.succeed(refuse(failureMessage(cause, "The terminal could not be closed."))),
              ),
            );
        }
      }
    });

  return MachineResourceActions.of({ runAction });
});

export const layer = Layer.effect(MachineResourceActions, make);
