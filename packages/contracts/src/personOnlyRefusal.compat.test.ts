/**
 * Wire compatibility of the person-only refusal on secret Save and access
 * Allow (1550 AC-03, AC-08; review round 1, finding 4).
 *
 * A 1.0 web client decodes the refusal with the error schemas it shipped
 * with, which know only their own `reason` literals. The refusal therefore
 * travels under a reason 1.0 knows (`store_failed`, `grant_failed`: true, as
 * nothing was stored or granted), and the person-only marker rides in an
 * optional field that 1.0 drops. A tagged error's `message` is a getter, so
 * it never crosses the wire: 1.0 shows its own text for that reason, and 1.1
 * shows the person-only sentence.
 *
 * The 1.0 classes below are copied from `packages/contracts/src/
 * accessRequest.ts` and `secretRequest.ts` at `9fb61c06a`, and joined with
 * `EnvironmentAuthorizationError` as the RPCs in `rpc.ts` join them.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { AccessRequestError } from "./accessRequest.ts";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { personOnlyCardMessage } from "./cardAnswerProvenance.ts";
import { SecretRequestError } from "./secretRequest.ts";

// ---------------------------------------------------------------------------
// 1.0 shapes, frozen at 9fb61c06a.

const ACCESS_REQUEST_FAILURE_MESSAGES_10 = {
  load_failed: "Could not load the access request.",
  not_found: "This access request no longer exists.",
  already_answered: "This access request was already answered.",
  agent_stopped: "The agent that asked has stopped, so there is nothing to allow.",
  grant_failed: "Could not save the access.",
  record_failed: "Saved the access, but could not update the request.",
  system_settings_only:
    "Only System Settings can allow this. Turn it on there; the card closes by itself once it is on.",
} as const;

const AccessRequestFailureReason10 = Schema.Literals(
  Object.keys(ACCESS_REQUEST_FAILURE_MESSAGES_10) as Array<
    keyof typeof ACCESS_REQUEST_FAILURE_MESSAGES_10
  >,
);

class AccessRequestError10 extends Schema.TaggedError<AccessRequestError10>()(
  "AccessRequestError",
  {
    reason: AccessRequestFailureReason10,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return ACCESS_REQUEST_FAILURE_MESSAGES_10[this.reason];
  }
}

const SECRET_REQUEST_FAILURE_MESSAGES_10 = {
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

const SecretRequestFailureReason10 = Schema.Literals(
  Object.keys(SECRET_REQUEST_FAILURE_MESSAGES_10) as Array<
    keyof typeof SECRET_REQUEST_FAILURE_MESSAGES_10
  >,
);

class SecretRequestError10 extends Schema.TaggedError<SecretRequestError10>()(
  "SecretRequestError",
  {
    reason: SecretRequestFailureReason10,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return SECRET_REQUEST_FAILURE_MESSAGES_10[this.reason];
  }
}

// ---------------------------------------------------------------------------
// The RPC error unions on each version.

const accessErrors10 = Schema.Union([AccessRequestError10, EnvironmentAuthorizationError]);
const secretErrors10 = Schema.Union([SecretRequestError10, EnvironmentAuthorizationError]);
const accessErrors11 = Schema.Union([AccessRequestError, EnvironmentAuthorizationError]);
const secretErrors11 = Schema.Union([SecretRequestError, EnvironmentAuthorizationError]);

/** What 1.1 puts on the wire for an error: its encoding, through JSON. */
const wireOf = <S extends Schema.Top>(schema: S, error: S["Type"]) =>
  JSON.parse(JSON.stringify(Schema.encodeUnknownSync(schema as never)(error))) as Record<
    string,
    unknown
  >;
const decodeWith = <S extends Schema.Top>(schema: S, wire: unknown) =>
  Schema.decodeUnknownSync(schema as unknown as Schema.Codec<unknown>)(wire) as {
    readonly _tag: string;
    readonly reason: string;
    readonly message: string;
  };

const MACHINE = "Desk";

describe("a person-only refusal as a 1.0 web client decodes it", () => {
  it("decodes the access Allow refusal and shows its own text for the reason", () => {
    const wire = wireOf(accessErrors11, AccessRequestError.personOnly(MACHINE));
    expect(wire).toMatchObject({
      _tag: "AccessRequestError",
      reason: "grant_failed",
      refusal: "person_only",
      machineLabel: MACHINE,
    });
    const old = decodeWith(accessErrors10, wire);
    expect(old).toBeInstanceOf(AccessRequestError10);
    expect(old.reason).toBe("grant_failed");
    expect(old.message).toBe("Could not save the access.");
    expect("refusal" in old).toBe(false);
  });

  it("decodes the secret Save refusal and shows its own text for the reason", () => {
    const wire = wireOf(secretErrors11, SecretRequestError.personOnly(MACHINE));
    expect(wire).toMatchObject({
      _tag: "SecretRequestError",
      reason: "store_failed",
      refusal: "person_only",
      machineLabel: MACHINE,
    });
    const old = decodeWith(secretErrors10, wire);
    expect(old).toBeInstanceOf(SecretRequestError10);
    expect(old.reason).toBe("store_failed");
    expect(old.message).toBe("Could not store the secret.");
  });

  it("would reject the round-1 shape, a new reason literal (negative control)", () => {
    const roundOne = { _tag: "AccessRequestError", reason: "person_only", machineLabel: MACHINE };
    expect(() => decodeWith(accessErrors10, roundOne)).toThrow();
    expect(() => decodeWith(secretErrors10, { ...roundOne, _tag: "SecretRequestError" })).toThrow();
  });

  it("decodes a refusal with no machine name too", () => {
    expect(
      decodeWith(accessErrors10, wireOf(accessErrors11, AccessRequestError.personOnly(undefined)))
        .reason,
    ).toBe("grant_failed");
    expect(
      decodeWith(secretErrors10, wireOf(secretErrors11, SecretRequestError.personOnly(undefined)))
        .reason,
    ).toBe("store_failed");
  });
});

describe("a person-only refusal as a 1.1 web client decodes it", () => {
  it("shows the person-only sentence, naming the machine that holds the card", () => {
    const access = decodeWith(
      accessErrors11,
      wireOf(accessErrors11, AccessRequestError.personOnly(MACHINE)),
    );
    expect(access.message).toBe(personOnlyCardMessage(MACHINE));
    const secret = decodeWith(
      secretErrors11,
      wireOf(secretErrors11, SecretRequestError.personOnly(undefined)),
    );
    expect(secret.message).toBe(personOnlyCardMessage(undefined));
  });

  it("keeps every other failure's own text, and reads a 1.0 machine's errors", () => {
    const fromOld = wireOf(accessErrors10, new AccessRequestError10({ reason: "grant_failed" }));
    expect(decodeWith(accessErrors11, fromOld).message).toBe("Could not save the access.");
    const secret = wireOf(secretErrors10, new SecretRequestError10({ reason: "not_found" }));
    expect(decodeWith(secretErrors11, secret).message).toBe(
      "This secret request no longer exists.",
    );
  });
});
