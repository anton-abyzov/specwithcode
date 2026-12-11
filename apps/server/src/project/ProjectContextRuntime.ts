import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import {
  ProviderAdapterTurnStartError,
  type ProviderAdapterV2SessionRuntime,
  type ProviderAdapterV2TurnInput,
} from "../orchestration-v2/ProviderAdapter.ts";
import type { ProjectContextDelivery } from "./ProjectContextDelivery.ts";

/**
 * Drivers that confirm each delivered prompt, so the next turn sends only
 * changed sections. Others get the full snapshot every turn and therefore
 * receive project knowledge as a catalog to search.
 */
const RECEIPT_DRIVERS = new Set(["claudeAgent", "codex"]);

/** Last boundary before native dispatch, after historical handoffs are composed. */
export function withProjectContext(
  session: ProviderAdapterV2SessionRuntime,
  delivery: ProjectContextDelivery["Service"],
): ProviderAdapterV2SessionRuntime {
  const start = (input: ProviderAdapterV2TurnInput, compact = false) =>
    Effect.gen(function* () {
      const projectId = input.appThread.projectId;
      const identity = {
        projectId,
        threadId: input.threadId,
        runId: input.runId,
        driver: session.driver,
        providerInstanceId: input.modelSelection.instanceId,
        providerThreadId: input.providerThread.id,
        nativeThreadId: input.providerThread.nativeThreadRef?.nativeId ?? null,
      };
      const restoring = delivery.restore(identity).pipe(
        Effect.catchCause(() =>
          Effect.logWarning("Project context restoration unavailable", {
            threadId: input.threadId,
          }).pipe(Effect.as("")),
        ),
      );
      // Native continuation consumes already queued work. Never use it to acknowledge a prompt.
      const nativeOnly = compact || input.restartContinuationOfRunId !== undefined;
      const nativeCommand = /^\/goal(?:\s|$)/.test(input.message.text.trim());
      const prepared = nativeOnly
        ? null
        : yield* delivery.prepare({
            ...identity,
            inlineKnowledge: RECEIPT_DRIVERS.has(session.driver) && !nativeCommand,
          });
      // The personal assistant's owner check (1771), on the stored words a person
      // typed, never this composed text. Outside the receipt, so a same-run retry
      // computes it again.
      const note =
        nativeOnly || nativeCommand || delivery.ownerNote === undefined
          ? ""
          : yield* delivery
              .ownerNote({
                projectId,
                threadId: input.threadId,
                runId: input.runId,
                messageId: input.message.messageId,
              })
              .pipe(
                // A hint never stops a turn.
                Effect.catchCause(() => Effect.succeed("")),
              );
      const lead = [prepared?.text ?? "", note].filter((part) => part !== "").join("\n\n");
      const contextInput: ProviderAdapterV2TurnInput = {
        ...input,
        projectContext: {
          restore: restoring,
          ...(nativeCommand && prepared ? { nativeCommandText: prepared.text } : {}),
          accepted:
            prepared?.accepted.pipe(
              Effect.catchCause(() =>
                Effect.logWarning(
                  "Project context acceptance receipt unavailable; restore on next real prompt",
                  { threadId: input.threadId, runId: input.runId },
                ),
              ),
            ) ?? Effect.void,
        },
        message:
          lead !== "" && !nativeCommand
            ? { ...input.message, text: `${lead}\n\nCurrent user message:\n${input.message.text}` }
            : input.message,
      };
      return yield* compact && session.compactThread
        ? session.compactThread(contextInput)
        : session.startTurn(contextInput);
    }).pipe(
      Effect.mapError((cause) =>
        Schema.is(ProviderAdapterTurnStartError)(cause)
          ? cause
          : new ProviderAdapterTurnStartError({
              driver: session.driver,
              threadId: input.threadId,
              providerThreadId: input.providerThread.id,
              runId: input.runId,
              cause,
            }),
      ),
    );
  return {
    ...session,
    startTurn: (input) => start(input),
    ...(session.compactThread
      ? { compactThread: (input: ProviderAdapterV2TurnInput) => start(input, true) }
      : {}),
  };
}
