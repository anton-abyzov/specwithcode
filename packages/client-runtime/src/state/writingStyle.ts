import { WS_METHODS } from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentGuardedRpcQueryAtomFamily,
  createEnvironmentRpcCommand,
} from "./runtime.ts";

/**
 * Reference my writing style (1903): what a client asks a host about the
 * owner's learned writing style; spread into the server environment's atoms.
 * Every call is owner-only on the host, so the page asks only with
 * `settings:write`.
 */
export function createWritingStyleEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** The switch, the sources and the profile learned on this host; a guarded read. */
    writingStyleStatus: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "environment-data:writing-style:status",
      tag: WS_METHODS.writingStyleStatus,
    }),
    /** Reads sent Gmail and own Slack messages on the host and rebuilds the profile. */
    learnWritingStyle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:writing-style:learn",
      tag: WS_METHODS.writingStyleLearn,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
    /** Saves an edited guide or removes one example. */
    updateWritingStyle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:writing-style:update",
      tag: WS_METHODS.writingStyleUpdate,
    }),
    /** Deletes one register, or the whole profile. */
    deleteWritingStyle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:writing-style:delete",
      tag: WS_METHODS.writingStyleDelete,
    }),
  };
}
