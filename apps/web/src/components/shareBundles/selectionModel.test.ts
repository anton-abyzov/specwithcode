import { expect, it } from "vite-plus/test";
import { emptySelection, pathRow, selectedItems, toggleSelection } from "./selectionModel";
const rows = ["guide.md", "cover.png", "slides"].flatMap((path) => pathRow(path, path, path));
it.each([
  ["one file", [0]],
  ["several files", [0, 1]],
  ["a folder", [2]],
  ["mixed", [0, 2]],
])("selects %s", (_label, picks) => {
  const selection = picks.reduce(
    (s, i) => toggleSelection(s, rows, rows[i]!.id, false),
    emptySelection,
  );
  expect(selectedItems(selection, rows)).toEqual(picks.map((i) => rows[i]!.item));
});
it("extends a run backwards in visible order and ignores hidden picks", () => {
  const first = toggleSelection(emptySelection, rows, "slides", false);
  const all = toggleSelection(first, rows, "guide.md", true);
  expect(selectedItems(all, rows)).toHaveLength(3);
  expect(selectedItems(all, rows.slice(1))).toHaveLength(2);
});
it.each([
  [1, 3],
  [3, 1],
])("selects the middle run from %i through %i and unchecks it", (a, b) => {
  const list = ["a", "b", "c", "d", "e"].flatMap((id) => pathRow(id, id, id));
  const start = toggleSelection(emptySelection, list, list[a]!.id, false);
  const run = toggleSelection(start, list, list[b]!.id, true);
  expect(selectedItems(run, list)).toEqual(list.slice(1, 4).map((row) => row.item));
  expect(selectedItems(toggleSelection(run, list, list[b]!.id, true), list)).toEqual([]);
});

it.each([
  "/etc/file",
  "\\\\host\\file",
  "C:/doc",
  "d:doc",
  "..",
  "../doc",
  "folder/../doc",
  "folder\\..\\file",
  "a/b/..",
])("refuses unsafe paths %s", (path) => {
  expect(pathRow("id", "doc", path)).toEqual([]);
});
