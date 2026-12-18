/**
 * Local speech model for Persi Jarvis (1923): NVIDIA Parakeet TDT 0.6b v3,
 * downloaded to this Mac only when the owner clicks Download. Progress is read
 * by polling `speechModel.status`; the download itself runs on the server.
 *
 * @module speechModel
 */
import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt } from "./baseSchemas.ts";

export const SpeechModelId = Schema.Literals(["parakeet-v3"]);
export type SpeechModelId = typeof SpeechModelId.Type;

export const SpeechModelState = Schema.Literals([
  "absent",
  "downloading",
  "verifying",
  "ready",
  "failed",
]);
export type SpeechModelState = typeof SpeechModelState.Type;

/** Each code has its own plain sentence in `message`. */
export const SpeechModelErrorCode = Schema.Literals([
  "not_published",
  "changed",
  "stalled",
  "no_space",
  "disk_full",
  "corrupt",
  "http",
  "offline",
  "cancelled",
  "failed",
  /** Local speech is not offered on this host (feature off, or not a Mac with Apple silicon). */
  "unavailable",
]);
export type SpeechModelErrorCode = typeof SpeechModelErrorCode.Type;

export const SpeechModelStatusError = Schema.Struct({
  code: SpeechModelErrorCode,
  message: Schema.String,
});
export type SpeechModelStatusError = typeof SpeechModelStatusError.Type;

export const SpeechModelStatus = Schema.Struct({
  model: SpeechModelId,
  state: SpeechModelState,
  /** Bytes in place or partly downloaded; a cancelled download resumes from here. */
  receivedBytes: NonNegativeInt,
  /** The four files' sum. */
  totalBytes: NonNegativeInt,
  /** Absolute folder on the host, so the desktop app and the page can show it. */
  directory: Schema.String,
  error: Schema.NullOr(SpeechModelStatusError),
});
export type SpeechModelStatus = typeof SpeechModelStatus.Type;

export const SpeechModelInput = Schema.Struct({});
export type SpeechModelInput = typeof SpeechModelInput.Type;

export const SPEECH_MODEL_RPC_METHODS = {
  speechModelStatus: "speechModel.status",
  /** Starts the download and answers with the status at once. */
  speechModelDownload: "speechModel.download",
  /** Stops it and keeps the partial files, so the next download resumes. */
  speechModelCancel: "speechModel.cancel",
  /** Re-hashes the installed files. */
  speechModelVerify: "speechModel.verify",
  /** Deletes the model folder. */
  speechModelRemove: "speechModel.remove",
} as const;

const rpc = <const Tag extends string>(tag: Tag) =>
  Rpc.make(tag, {
    payload: SpeechModelInput,
    success: SpeechModelStatus,
    error: EnvironmentAuthorizationError,
  });

export const speechModelRpcs = [
  rpc(SPEECH_MODEL_RPC_METHODS.speechModelStatus),
  rpc(SPEECH_MODEL_RPC_METHODS.speechModelDownload),
  rpc(SPEECH_MODEL_RPC_METHODS.speechModelCancel),
  rpc(SPEECH_MODEL_RPC_METHODS.speechModelVerify),
  rpc(SPEECH_MODEL_RPC_METHODS.speechModelRemove),
] as const;
