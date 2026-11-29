import { AsyncResult } from "effect/reactivity";

import { fixture } from "./store";

/** The fixture's machines answer a config read with what they show. */
export function useAtomCommand() {
  return async ({ environmentId }: { environmentId: string }) => {
    const machine = (
      fixture as unknown as {
        environments: Array<{ environmentId: string; serverConfig: unknown }>;
      }
    ).environments.find((environment) => environment.environmentId === environmentId);
    return AsyncResult.success(machine?.serverConfig);
  };
}
