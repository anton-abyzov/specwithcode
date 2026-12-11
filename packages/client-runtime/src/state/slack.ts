import { WS_METHODS } from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/**
 * What a client asks a host about its Slack workspace; spread into the server
 * environment's atoms. The token never comes back, only the Client ID, the
 * workspace, the signed-in user and the granted scopes.
 */
export function createSlackEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** The Slack workspace on this host. */
    slackStatus: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:slack:status",
      tag: WS_METHODS.slackStatus,
    }),
    configureSlackClient: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:configure-client",
      tag: WS_METHODS.slackConfigureClient,
    }),
    startSlackSignIn: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:start-sign-in",
      tag: WS_METHODS.slackStartSignIn,
    }),
    completeSlackSignIn: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:complete-sign-in",
      tag: WS_METHODS.slackCompleteSignIn,
    }),
    setSlackProjectAccess: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:set-project-access",
      tag: WS_METHODS.slackSetProjectAccess,
    }),
    disconnectSlack: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:disconnect",
      tag: WS_METHODS.slackDisconnect,
    }),
    removeSlack: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:remove",
      tag: WS_METHODS.slackRemove,
    }),
  };
}
