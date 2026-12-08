import { useEffect, useReducer } from "react";
import { boardFilterSearch, type BoardFilterSearch } from "../../../studio/boardFilterSearch";

export interface BoardFilterRoute {
  readonly filters: BoardFilterSearch;
  readonly replaceFilters: (next: BoardFilterSearch) => void;
}

export function useBoardFilters(environment: string, project: string, route?: BoardFilterRoute) {
  const key = "studio.board.filters." + JSON.stringify([environment, project]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const query =
    typeof window === "undefined"
      ? {}
      : Object.fromEntries(new URLSearchParams(window.location.search));
  let filters = route?.filters ?? boardFilterSearch(query);
  if (!filters.kind && !filters.status) {
    try {
      filters = boardFilterSearch(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      /* Storage unavailable. */
    }
  }
  useEffect(() => {
    if (route) return;
    window.addEventListener("popstate", refresh);
    return () => window.removeEventListener("popstate", refresh);
  }, [route]);
  function change(patch: BoardFilterSearch) {
    const selected = { ...filters, ...patch };
    const next = {
      ...(selected.kind && selected.kind !== "all" && { kind: selected.kind }),
      ...(selected.status && selected.status !== "all" && { status: selected.status }),
    };
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Storage unavailable. */
    }
    if (route) route.replaceFilters(next);
    else {
      const url = new URL(window.location.href);
      url.searchParams.delete("kind");
      url.searchParams.delete("status");
      for (const [name, value] of Object.entries(next)) url.searchParams.set(name, value);
      window.history.replaceState(window.history.state, "", url);
      refresh();
    }
  }
  return { kind: filters.kind ?? "all", status: filters.status ?? "all", change };
}
