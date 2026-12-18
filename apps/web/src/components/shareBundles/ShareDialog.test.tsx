import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import type { SharePreview } from "@specweave-studio/contracts";
import { PreviewDetails } from "./ShareDialog";
it("shows the exact inventory, omissions, findings and four scan counts", () => {
  const preview: SharePreview = {
    digest: "a".repeat(64),
    base: "",
    conflict: null,
    pages: [],
    files: [
      { path: "notes.md", sourcePath: "notes.md", type: "markdown", size: 37, scan: "checked" },
    ],
    count: 1,
    totalBytes: 37,
    noImage: ["board.excalidraw"],
    generated: [],
    excluded: [
      { path: "private.md", reason: "token", override: "type-name" },
      { path: "secret.env", reason: "secret-name", override: "never" },
    ],
    findings: [
      { path: "private.md", finding: "token", scan: "checked", included: false, detail: "API key" },
    ],
    scan: { checked: 2, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 },
  };
  const html = renderToStaticMarkup(
    <PreviewDetails preview={preview} remove={() => {}} restore={() => {}} />,
  );
  for (const label of [
    "notes.md",
    "37 B",
    "markdown",
    "private.md",
    "API key",
    "Sensitive name",
    "Checked",
    "Partly checked",
    "Not checked (binary)",
    "Not checked (limit)",
    "No image",
  ])
    expect(html).toContain(label);
  expect(html).not.toMatch(/clean/i);
  expect(html.match(/>Include</g)).toHaveLength(1);
});
