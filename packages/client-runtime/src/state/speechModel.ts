import { WS_METHODS } from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentGuardedRpcQueryAtomFamily,
  createEnvironmentRpcCommand,
} from "./runtime.ts";

/**
 * Persi Jarvis's local speech model (1923): what a client asks a host about
 * the downloaded model; spread into the server environment's atoms. The page
 * polls the status while a download runs.
 */
export function createSpeechModelEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const perEnvironment = {
    mode: "singleFlight",
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  } as const;
  return {
    /** State, bytes, folder and the last error on this host; a guarded read. */
    speechModelStatus: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "environment-data:speech-model:status",
      tag: WS_METHODS.speechModelStatus,
    }),
    /** Starts the download on the host and answers at once. */
    downloadSpeechModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech-model:download",
      tag: WS_METHODS.speechModelDownload,
      concurrency: perEnvironment,
    }),
    /** Stops the download; the next one resumes. */
    cancelSpeechModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech-model:cancel",
      tag: WS_METHODS.speechModelCancel,
    }),
    /** Re-hashes the installed files. */
    verifySpeechModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech-model:verify",
      tag: WS_METHODS.speechModelVerify,
      concurrency: perEnvironment,
    }),
    /** Deletes the model folder on the host. */
    removeSpeechModel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech-model:remove",
      tag: WS_METHODS.speechModelRemove,
    }),
  };
}
