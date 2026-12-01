/* Host listings, per machine, read from the fixture's files. */
import { AsyncResult } from "effect/reactivity";

import { listFolder } from "../hostFiles";

export async function executeAtomQuery(
  _registry: unknown,
  request: {
    readonly search?: true;
    readonly environmentId: string;
    readonly input: { readonly cwd: string };
  },
) {
  const entries = request.search ? [] : listFolder(request.environmentId, request.input.cwd);
  return entries === null
    ? { _tag: "Failure" as const }
    : AsyncResult.success({ truncated: false, entries });
}
