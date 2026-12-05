import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

/**
 * Broker link for app-created cloud VMs (1648). A VM has no Connect sign-in of
 * its own. Its user-data names the machine that created it (the broker) and a
 * single-use enrolment code. When this secret is present, the server's normal
 * startup link sends the relay challenge and link calls to the broker instead
 * of the relay. The VM still signs the proof with its own key; the broker adds
 * the owner's bearer and passes the relay's answer back unchanged, limit
 * refusals included. The secret is removed once the link is made.
 */
export const CLOUD_LINK_BROKER_SECRET = "cloud-link-broker";
export const CLOUD_ENVIRONMENT_BROKER_PATH = "/api/cloud-environments/v1/broker";

export const LinkBroker = Schema.Struct({
  url: Schema.String,
  code: Schema.String,
});
export type LinkBroker = typeof LinkBroker.Type;

const decodeBroker = Schema.decodeUnknownOption(Schema.fromJsonString(LinkBroker));
const encodeBroker = Schema.encodeSync(Schema.fromJsonString(LinkBroker));

/** Setting a VM up to link through its broker failed. */
export class LinkBrokerSetupError extends Schema.TaggedError<LinkBrokerSetupError>()(
  "LinkBrokerSetupError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export const BrokerStep = Schema.Literals(["challenge", "link", "fleet"]);
export type BrokerStep = typeof BrokerStep.Type;

export const BrokerRequestBody = Schema.Struct({
  code: Schema.String.check(Schema.isMaxLength(256)),
  step: BrokerStep,
  payload: Schema.optional(Schema.Unknown),
  line: Schema.optional(Schema.String.check(Schema.isMaxLength(8192))),
});
export type BrokerRequestBody = typeof BrokerRequestBody.Type;

/** Only an https broker, or loopback for tests, ever receives the code. */
export const isAllowedBrokerUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    if (url.username !== "" || url.password !== "") return false;
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
};

export const readLinkBroker = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const stored = yield* secrets.get(CLOUD_LINK_BROKER_SECRET);
  if (Option.isNone(stored)) return null;
  const decoded = decodeBroker(new TextDecoder().decode(stored.value));
  return Option.isSome(decoded) && isAllowedBrokerUrl(decoded.value.url) ? decoded.value : null;
});

export const writeLinkBroker = (broker: LinkBroker) =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* secrets.set(
      CLOUD_LINK_BROKER_SECRET,
      new TextEncoder().encode(encodeBroker({ url: broker.url, code: broker.code })),
    );
  });

export const clearLinkBroker = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.remove(CLOUD_LINK_BROKER_SECRET);
});

/** The request a broker step sends: no bearer, the code in the body. */
export const brokerRequest = (broker: LinkBroker, step: BrokerStep, payload: unknown) =>
  HttpClientRequest.post(new URL(CLOUD_ENVIRONMENT_BROKER_PATH, broker.url).toString()).pipe(
    HttpClientRequest.bodyJsonUnsafe({ code: broker.code, step, payload }),
  );
