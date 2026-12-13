import { useEffect, useReducer } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import {
  WORK_KINDS,
  STATUSES,
  boardFilterSearch,
  type BoardFilterSearch,
} from "../../../studio/boardFilterSearch";

const storedFilters = Schema.Struct({
  kind: Schema.optional(Schema.Literals(WORK_KINDS)),
  status: Schema.optional(Schema.Literals(STATUSES)),
});
const defaults: typeof storedFilters.Type = {};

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
  const [saved, save] = useLocalStorage(key, defaults, storedFilters);
  const shared = route?.filters ?? boardFilterSearch(query);
  const filters = shared.kind || shared.status ? shared : saved;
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
    save(next);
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
