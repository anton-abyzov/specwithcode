import { WS_METHODS } from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** The Add open model dialog's requests; spread into the server environment's atoms. */
export function createOpenModelEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /**
     * A vendor's models, listed on the host with the typed key. A command, not
     * a query atom family, so the key is never a cache key.
     */
    listOpenModels: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:list-open-models",
      tag: WS_METHODS.serverListOpenModels,
    }),
  };
}
