import type { CardAnswerProvenance } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

/**
 * Runs an effect only when this connection is a person, asked again on each
 * call so a device removed a moment ago is refused at once. Anything else is
 * refused with `refusal`: code (the CLI, an agent, another machine's key), the
 * app's own responders and an answer with no provenance at all.
 *
 * `session` is who this connection is, classified per call (the provenance a
 * card answer gets). `log` names the warning a refusal writes.
 */
export const requirePerson =
  <Refusal>(
    session: Effect.Effect<CardAnswerProvenance | undefined>,
    options: {
      readonly method: string;
      readonly log: string;
      readonly refusal: () => Refusal;
    },
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | Refusal, R> =>
    Effect.flatMap(session, (by): Effect.Effect<A, E | Refusal, R> =>
      by?.presence === "person"
        ? effect
        : Effect.logWarning(options.log, {
            method: options.method,
            presence: by?.presence ?? "none",
            route: by?.route ?? "none",
          }).pipe(Effect.andThen(Effect.fail(options.refusal()))),
    );
