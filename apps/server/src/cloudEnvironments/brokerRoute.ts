/**
 * `POST /api/cloud-environments/v1/broker`: a cloud VM this machine created
 * links and joins the fleet through it (1648). No session: the single-use
 * enrolment code in the body is the only key (256 random bits, 30 minutes,
 * stored hashed). The challenge and link steps return the relay's own answer
 * unchanged, so the VM's normal link code reads them, limit refusals included.
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { gateRequest, recordRequestFailure } from "../auth/CredentialFailureLimiter.ts";
import { BrokerRequestBody, CLOUD_ENVIRONMENT_BROKER_PATH } from "../cloud/linkBroker.ts";
import { CloudEnvironments } from "./CloudEnvironments.ts";

const MAX_BODY_BYTES = 64 * 1024;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(BrokerRequestBody));

const answer = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

export const routeLayer = HttpRouter.add(
  "POST",
  CLOUD_ENVIRONMENT_BROKER_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const service = yield* CloudEnvironments;
    // Wrong codes count like any other credential guess on a public route.
    const blocked = yield* gateRequest(request).pipe(
      Effect.as(false),
      Effect.catch(() => Effect.succeed(true)),
    );
    if (blocked) return answer(429, { error: "too_many_attempts" });
    const contentLength = Number(request.headers["content-length"] ?? "0");
    if (!Number.isFinite(contentLength) || contentLength > MAX_BODY_BYTES) {
      return answer(413, { error: "too_large" });
    }
    const text = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
      return answer(413, { error: "too_large" });
    }
    const body = decode(text);
    if (Option.isNone(body)) return answer(400, { error: "bad_request" });
    const { code, step, payload, line } = body.value;
    const result =
      step === "challenge"
        ? yield* service.brokerChallenge(code, payload ?? {})
        : step === "link"
          ? yield* service.brokerLink(code, payload ?? {})
          : yield* service.brokerFleet(code, line ?? "");
    if (result.status === 401) yield* recordRequestFailure(request);
    return answer(result.status, result.body);
  }),
);
