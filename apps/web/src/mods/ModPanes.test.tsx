import { renderToStaticMarkup } from "react-dom/server";
import { assert, describe, it } from "vite-plus/test";

import { ModTree } from "./ModPanes";
import { parseModTree } from "./protocol";

describe("ModTree: Table", () => {
  const markup = renderToStaticMarkup(
    <ModTree
      node={parseModTree({
        type: "Table",
        props: { columns: ["Name"], rows: [{ cells: ["Pressable"], onPress: 1 }, ["Plain"]] },
        children: [],
      })!}
      onPress={() => {}}
    />,
  );
  const rows = [...markup.matchAll(/<tr[^>]*>/gu)].map((match) => match[0]);

  it("shows where keyboard focus is on a row that can be pressed", () => {
    const pressable = rows.find((row) => row.includes('role="button"'));
    assert.isDefined(pressable);
    assert.include(pressable, 'tabindex="0"');
    assert.include(pressable, "focus-visible:ring-2");
    assert.include(pressable, "focus-visible:ring-ring");
  });

  it("leaves a plain row out of the tab order", () => {
    const plain = rows.filter((row) => !row.includes('role="button"'));
    assert.equal(plain.length, 2);
    for (const row of plain) assert.notInclude(row, "tabindex");
  });
});
