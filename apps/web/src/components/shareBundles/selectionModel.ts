import type { ShareSelectionItem } from "@specweave-studio/contracts";
export type PickRow = { id: string; name: string; item: ShareSelectionItem };
export type Selection = { anchor: string | null; ids: ReadonlySet<string> };
export const emptySelection: Selection = { anchor: null, ids: new Set() };
export function toggleSelection(
  state: Selection,
  rows: readonly PickRow[],
  id: string,
  shift: boolean,
): Selection {
  const end = rows.findIndex((r) => r.id === id);
  if (end < 0) return state;
  const start = shift ? rows.findIndex((r) => r.id === state.anchor) : -1;
  const ids = new Set(state.ids);
  const checked = !ids.has(id);
  for (const row of start < 0
    ? [rows[end]!]
    : rows.slice(Math.min(start, end), Math.max(start, end) + 1)) {
    if (checked) ids.add(row.id);
    else ids.delete(row.id);
  }
  return { ids, anchor: start < 0 ? id : state.anchor };
}
export function selectedItems(state: Selection, rows: readonly PickRow[]) {
  return rows.filter((row) => state.ids.has(row.id)).map((row) => row.item);
}
export function pathRow(id: string, name: string, relativePath: string | null): PickRow[] {
  return relativePath &&
    !/^(?:[/\\]|[a-z]:)/i.test(relativePath) &&
    !relativePath.split(/[/\\]/).includes("..")
    ? [{ id, name, item: { kind: "path", relativePath } }]
    : [];
}
