import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import { personOnlyCardMessage } from "./cardAnswerProvenance.ts";

/**
 * The user's answer to an agent's request for a secret. A saved value is kept
 * by the server under a one-use SecretRef; the thread learns only the status.
 */
export const SecretRequestAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  answer: Schema.Union([
    Schema.Struct({ type: Schema.Literal("save"), secret: TrimmedNonEmptyString }),
    Schema.Struct({ type: Schema.Literal("decline") }),
  ]),
});
export type SecretRequestAnswerInput = typeof SecretRequestAnswerInput.Type;

const SECRET_REQUEST_FAILURE_MESSAGES = {
  load_failed: "Could not load the secret request.",
  not_found: "This secret request no longer exists.",
  already_answered: "This secret request was already answered.",
  agent_stopped: "The agent that asked has stopped, so this secret can't be used.",
  store_failed: "Could not store the secret.",
  record_failed: "Saved the secret, but could not update the request.",
  invalid_ref: "That secretRef is not valid.",
  read_failed: "Could not read the secret.",
  ref_unavailable:
    "That secretRef was already used or does not exist. Ask the user again with request_secret.",
  ref_expired: "That secretRef expired. Ask the user again with request_secret.",
  consume_failed: "Could not use that secretRef. Try again.",
} as const;

export const SecretRequestFailureReason = Schema.Literals(
  Object.keys(SECRET_REQUEST_FAILURE_MESSAGES) as Array<
    keyof typeof SECRET_REQUEST_FAILURE_MESSAGES
  >,
);
export type SecretRequestFailureReason = typeof SecretRequestFailureReason.Type;

/** Answering a request or using its ref failed; the message is shown to users and agents. */
export class SecretRequestError extends Schema.TaggedError<SecretRequestError>()(
  "SecretRequestError",
  {
    reason: SecretRequestFailureReason,
    cause: Schema.optionalKey(Schema.Defect()),
    /**
     * Set when only a person may give this answer (1550 AC-03); `reason` is
     * then `store_failed`, which 1.0 readers know, so they still decode the refusal.
     * Read through `personOnlyCardMessage`, which names the machine.
     */
    refusal: Schema.optionalKey(Schema.Literal("person_only")),
    /** For a `person_only` refusal: the machine that holds the card, as its owner knows it. */
    machineLabel: Schema.optionalKey(Schema.String),
  },
) {
  /** A refused accept: only a person may answer this card (1550 AC-03). */
  static personOnly(machineLabel: string | undefined): SecretRequestError {
    return new SecretRequestError({
      reason: "store_failed",
      refusal: "person_only",
      ...(machineLabel === undefined ? {} : { machineLabel }),
    });
  }

  override get message(): string {
    return this.refusal === "person_only"
      ? personOnlyCardMessage(this.machineLabel)
      : SECRET_REQUEST_FAILURE_MESSAGES[this.reason];
  }
}
