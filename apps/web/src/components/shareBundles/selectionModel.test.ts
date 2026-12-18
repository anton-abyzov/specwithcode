import { expect, it } from "vite-plus/test";
import { emptySelection, pathRow, selectedItems, toggleSelection } from "./selectionModel";
const rows = ["guide.md", "cover.png", "slides"].flatMap((path) => pathRow(path, path, path));
for (const [label, picks] of [
  ["one file", [0]],
  ["several files", [0, 1]],
  ["a folder", [2]],
  ["mixed", [0, 2]],
] as const) {
  it("selects " + label, () => {
    const selection = picks.reduce(
      (s, i) => toggleSelection(s, rows, rows[i]!.id, false),
      emptySelection,
    );
    expect(selectedItems(selection, rows)).toEqual(picks.map((i) => rows[i]!.item));
  });
}
it("extends a run backwards in visible order and ignores hidden picks", () => {
  const first = toggleSelection(emptySelection, rows, "slides", false);
  const all = toggleSelection(first, rows, "guide.md", true);
  expect(selectedItems(all, rows)).toHaveLength(3);
  expect(selectedItems(all, rows.slice(1))).toHaveLength(2);
});
