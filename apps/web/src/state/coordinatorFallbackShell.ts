import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey, threadKey } from "@specweave-studio/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { OrchestrationV2ThreadShell, type ScopedThreadRef } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useContext, useMemo } from "react";

import { SelectedThreadShell, resolveSelectedThreadShell } from "./selectedThreadShell";
import { environmentThreadShells } from "./threads";

/** What a worker's pre-turn fallback reads from its coordinator (provenFallbackSelection). */
export type CoordinatorFallbackShell = {
  readonly id: EnvironmentThreadShell["id"];
  readonly providerInstanceId: EnvironmentThreadShell["providerInstanceId"];
  readonly modelSelection: EnvironmentThreadShell["modelSelection"];
  readonly status: NonNullable<EnvironmentThreadShell["runtime"]>["status"] | "idle";
  readonly lastErrorClass: NonNullable<EnvironmentThreadShell["runtime"]>["lastErrorClass"] | null;
};

const sameModelSelection = Schema.toEquivalence(OrchestrationV2ThreadShell.fields.modelSelection);

export function pickCoordinatorFallbackShell(
  shell: EnvironmentThreadShell,
): CoordinatorFallbackShell {
  return {
    id: shell.id,
    providerInstanceId: shell.providerInstanceId,
    modelSelection: shell.modelSelection,
    status: shell.runtime?.status ?? "idle",
    lastErrorClass: shell.runtime?.lastErrorClass ?? null,
  };
}

export function sameCoordinatorFallbackShell(
  left: CoordinatorFallbackShell,
  right: CoordinatorFallbackShell,
): boolean {
  return (
    left.id === right.id &&
    left.providerInstanceId === right.providerInstanceId &&
    left.status === right.status &&
    left.lastErrorClass === right.lastErrorClass &&
    (left.modelSelection === right.modelSelection ||
      sameModelSelection(left.modelSelection, right.modelSelection))
  );
}

// The coordinator streams several shell updates a second. Its worker's view
// reads five fields of it, so it keeps the same value until one changes and
// does not render again for each streamed update.
const coordinatorFallbackShellAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  let previous: CoordinatorFallbackShell | null = null;
  return Atom.make((get): CoordinatorFallbackShell | null => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    const next = shell === null ? null : pickCoordinatorFallbackShell(shell);
    if (previous !== null && next !== null && sameCoordinatorFallbackShell(previous, next)) {
      return previous;
    }
    previous = next;
    return next;
  }).pipe(Atom.withLabel(`web-coordinator-fallback-shell:${key}`));
});
const EMPTY_COORDINATOR_FALLBACK_SHELL_ATOM = Atom.make<CoordinatorFallbackShell | null>(null).pipe(
  Atom.withLabel("web-coordinator-fallback-shell:empty"),
);

/** The coordinator fields a worker's fallback reads; a history selection stands in like useThreadShell. */
export function useCoordinatorFallbackShell(
  ref: ScopedThreadRef | null,
): CoordinatorFallbackShell | null {
  const selected = useContext(SelectedThreadShell);
  const live = useAtomValue(
    ref === null
      ? EMPTY_COORDINATOR_FALLBACK_SHELL_ATOM
      : coordinatorFallbackShellAtom(threadKey(ref)),
  );
  const fromSelection = live === null ? resolveSelectedThreadShell(ref, null, selected) : null;
  return useMemo(
    () => live ?? (fromSelection === null ? null : pickCoordinatorFallbackShell(fromSelection)),
    [live, fromSelection],
  );
}
