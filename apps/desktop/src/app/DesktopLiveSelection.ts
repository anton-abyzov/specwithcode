// @effect-diagnostics globalFetch:off -- A single authenticated request to the desktop's own service.
import {
  type LiveSelection,
  LIVE_SELECTION_PATH,
  offeredID,
  liveRecord,
} from "@specweave-studio/shared/liveSelection";
import { DESKTOP_OWNER_PROOF_HEADER } from "@specweave-studio/shared/httpObservability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { isThisMachineServiceUrl } from "../backend/desktopServiceCredential.ts";
import { DesktopLocalEnvironmentAuth } from "../backend/DesktopLocalEnvironmentAuth.ts";
import { makeLocalPlace, type LocalServerPlace } from "./DesktopLooseFileGrant.ts";
import type { SelectControl } from "../window/LiveSelectionPipe.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export async function sendSelection(
  place: LocalServerPlace,
  token: string,
  question: LiveSelection,
  signal: AbortSignal,
  send: typeof fetch = fetch,
) {
  const base = place.httpBaseUrl;
  if (
    signal.aborted ||
    !isThisMachineServiceUrl(base) ||
    base.username ||
    base.password ||
    (base.protocol !== "http:" && base.protocol !== "https:") ||
    !place.proof ||
    !token
  )
    return null;
  const response = await send(new URL(LIVE_SELECTION_PATH, base), {
    method: "POST",
    redirect: "error",
    signal,
    credentials: "omit",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
      [DESKTOP_OWNER_PROOF_HEADER]: place.proof,
    },
    body: JSON.stringify(question),
  });
  if (!response.ok || signal.aborted) {
    await response.body?.cancel();
    return null;
  }
  // A valid answer is just {"id":"0123456789AB"} or {"id":null}.
  const reader = response.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(128);
  let length = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (signal.aborted || part.value.length > bytes.length - length) {
      await reader.cancel();
      return null;
    }
    bytes.set(part.value, length);
    length += part.value.length;
  }
  if (signal.aborted) return null;
  const json = Option.getOrNull(decode(new TextDecoder().decode(bytes.subarray(0, length))));
  return liveRecord(json) && Object.keys(json).length === 1 ? offeredID(question, json.id) : null;
}

export class DesktopLiveSelection extends Context.Service<
  DesktopLiveSelection,
  {
    readonly ask: SelectControl;
  }
>()("@specweave-studio/desktop/app/DesktopLiveSelection") {}

export const layer = Layer.effect(
  DesktopLiveSelection,
  Effect.gen(function* () {
    const place = yield* makeLocalPlace;
    const local = yield* DesktopLocalEnvironmentAuth;
    return DesktopLiveSelection.of({
      ask: (q, signal) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const host = yield* place;
            if (!host || signal.aborted || !isThisMachineServiceUrl(host.httpBaseUrl)) return null;
            const token = yield* local.getBearerToken;
            return yield* Effect.tryPromise(() => sendSelection(host, token, q, signal));
          }).pipe(Effect.orElseSucceed(() => null)),
          { signal },
        ),
    });
  }),
);
