import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";

const NO_ENVIRONMENT = Atom.make(0);

/** Counts a machine's sessions: one-shot reads that may have failed while it was away ask again. */
export function useSessionGeneration(environmentId: EnvironmentId | null): number {
  return useAtomValue(
    environmentId === null
      ? NO_ENVIRONMENT
      : environmentCatalog.sessionGenerationAtom(environmentId),
  );
}
