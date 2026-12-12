import { createContext, useContext, useInsertionEffect, useLayoutEffect, useState } from "react";

// Only keys, never projections. Several components can read the same thread.
type Readers = Map<symbol, string>;
export const PageReaders = createContext<Readers | null>(null);
const hiddenPages = new Set<Readers>();

// The owner sits outside Activity so it observes hide, show and final eviction.
export function usePageReaders(hidden: boolean) {
  const [readers] = useState<Readers>(() => new Map());
  useLayoutEffect(() => {
    if (!hidden) return;
    hiddenPages.add(readers);
    return () => {
      hiddenPages.delete(readers);
    };
  }, [hidden, readers]);
  return readers;
}

export function useProjectionReader(key: string | null) {
  const readers = useContext(PageReaders);
  // Activity disconnects layout and passive effects while hidden. Insertion
  // effects stay attached to the mounted reader until its actual removal.
  useInsertionEffect(() => {
    if (readers === null || key === null) return;
    const token = Symbol();
    readers.set(token, key);
    return () => {
      readers.delete(token);
    };
  }, [key, readers]);
}

export function hiddenPageCounts() {
  const keys = new Set<string>();
  for (const page of hiddenPages) {
    for (const key of page.values()) keys.add(key);
  }
  return { hiddenPages: hiddenPages.size, hiddenThreads: keys.size };
}
