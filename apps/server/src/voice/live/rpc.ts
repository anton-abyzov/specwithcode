/**
 * The voice-for-Persi handlers (1690): decode, call one bridge method, return.
 * Scopes are checked by the group middleware (`VOICE_RPC_SCOPES`, and the
 * `voice:converse` rule in `auth/RpcAuthorization.ts`). The key is write-only,
 * so no handler returns it. Registered apart from ws.ts (see
 * `WsVoiceTalkRpcGroup`).
 *
 * A locked phone's voice login may talk only while the owner's locked-phone
 * switch is on, checked on each call: turning it off stops a login minted
 * earlier at once, not when its 7 days run out. Ending a session and reading
 * the status still work, so the phone can stop cleanly and learn why.
 */
import {
  authScopeRequiredResponse,
  AuthVoiceConverseScope,
  EnvironmentAuthorizationError,
  VOICE_RPC_METHODS as M,
  WsVoiceTalkRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { VoiceOnlyCaller } from "../../auth/voiceOnlyCaller.ts";
import * as ConnectDeviceTrust from "../../fleet/ConnectDeviceTrust.ts";
import { RpcInstrumentation } from "../../observability/RpcInstrumentation.ts";
import { VoiceBridge } from "./VoiceBridge.ts";
import { VoiceLiveSync } from "./VoiceLiveSync.ts";

/** The approved device behind the call; a window on this machine has none. */
const callerDevice = Effect.map(ConnectDeviceTrust.RequestDevice, (key) => key ?? "local");

export const LOCKED_PHONE_VOICE_OFF_MESSAGE =
  "Locked-phone voice is turned off on this machine. Unlock your phone to talk to Persi.";

export const layerRpcHandlers = WsVoiceTalkRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const bridge = yield* VoiceBridge;
    // Key and preference edits are stamped and shared with paired machines (1719).
    const sync = yield* VoiceLiveSync;
    /** Refuses a voice-only caller while the owner's locked-phone switch is off, on every call. */
    const lockedPhoneAllowed = Effect.gen(function* () {
      if ((yield* VoiceOnlyCaller) && !(yield* bridge.lockedPhoneVoice)) {
        return yield* new EnvironmentAuthorizationError({
          message: LOCKED_PHONE_VOICE_OFF_MESSAGE,
          ...authScopeRequiredResponse(AuthVoiceConverseScope),
        });
      }
    });
    /** The calling device, once a voice-only caller is cleared by the switch. */
    const talkingDevice = Effect.andThen(lockedPhoneAllowed, callerDevice);
    return {
      [M.ask]: (input) => Effect.flatMap(talkingDevice, (device) => bridge.ask(device, input)),
      [M.reply]: (input) => Effect.flatMap(talkingDevice, (device) => bridge.reply(device, input)),
      // A locked phone's start the switch cancelled says so, not "unavailable".
      [M.liveStart]: (input) =>
        Effect.flatMap(talkingDevice, (device) =>
          bridge
            .liveStart(device, input)
            .pipe(Effect.catch((error) => Effect.andThen(lockedPhoneAllowed, Effect.fail(error)))),
        ),
      // Refused because the switch went off as it attached: says so, as a start does.
      [M.liveStream]: ({ sessionId }) =>
        Stream.unwrap(
          Effect.map(talkingDevice, (device) =>
            bridge
              .liveStream(device, sessionId)
              .pipe(
                Stream.catch((error) =>
                  Stream.fromEffect(Effect.andThen(lockedPhoneAllowed, Effect.fail(error))),
                ),
              ),
          ),
        ),
      [M.liveSend]: (input) =>
        Effect.flatMap(talkingDevice, (device) => bridge.liveSend(device, input)),
      [M.liveEnd]: ({ sessionId }) =>
        Effect.flatMap(talkingDevice, (device) => bridge.liveEnd(device, sessionId)),
      [M.status]: () => Effect.andThen(lockedPhoneAllowed, bridge.status),
      [M.setLiveKey]: ({ key }) => sync.edit("key", bridge.setLiveKey(key)),
      [M.clearLiveKey]: () => sync.edit("clear", bridge.clearLiveKey),
      [M.updatePreferences]: (patch) => sync.edit("preferences", bridge.updatePreferences(patch)),
    };
  }),
);
