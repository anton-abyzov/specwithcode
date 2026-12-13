import type { EnvironmentId } from "@specweave-studio/contracts";
import { useMemo } from "react";

import { useThreadSearch } from "../state/queries";
import { type FinderThread, finderContentLookupQuery, finderThreadKeys } from "./finderSearch";

/**
 * The threads a list's find field keeps (`finderThreadKeys`), with message
 * matches from the server for phrases only: one typed word stays an exact
 * title search and asks the server nothing. Lookups are debounced by
 * `useThreadSearch`.
 */
export function useFinderThreadKeys<T extends FinderThread & { environmentId: EnvironmentId }>(
  threads: ReadonlyArray<T>,
  query: string,
): ReadonlySet<string> | null {
  const environmentIds = useMemo(
    () => [...new Set(threads.map((thread) => thread.environmentId))],
    [threads],
  );
  const content = useThreadSearch(
    environmentIds,
    finderContentLookupQuery(query, { phrasesOnly: true }),
  );
  return useMemo(
    () => finderThreadKeys({ threads, query, contentMatches: content.matches }),
    [threads, query, content.matches],
  );
}
