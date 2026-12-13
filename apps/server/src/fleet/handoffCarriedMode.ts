/**
 * The access mode a handoff carries onto this machine (1550 AC-10).
 *
 * A bundle names the mode its project ran in on the sending machine. Applying
 * Full access is a project access save, which raises the project's chats, so
 * only a person may make it, like any other save. When the receiving session
 * is not a person (a fleet-paired window, another machine's management key,
 * local code), the handoff goes ahead and keeps this machine's own mode for
 * the project: the carried Full access is dropped, never refused, and the
 * person can raise it here afterwards.
 *
 * @module handoffCarriedMode
 */
import type { CardAnswerProvenance, RuntimeMode } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

/**
 * The carried mode to apply, or undefined to keep the destination's own mode
 * (the path an older bundle with no mode takes). `receivedBy` is read only for
 * Full access.
 */
export const carriedModeFor = (
  carried: RuntimeMode | undefined,
  receivedBy: Effect.Effect<CardAnswerProvenance>,
): Effect.Effect<RuntimeMode | undefined> =>
  carried !== "full-access"
    ? Effect.succeed(carried)
    : Effect.map(receivedBy, (provenance) =>
        provenance.presence === "person" ? carried : undefined,
      );
