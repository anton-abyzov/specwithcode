import { whiteboardExports } from "./whiteboardExports";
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

it("attempts at most twenty boards and omits failed drawings", async () => {
  const files = Array.from({ length: 21 }, (_, i) => ({
    path: i + ".excalidraw",
    sourcePath: "docs/" + i + ".excalidraw",
    size: 1,
    type: "whiteboard" as const,
    scan: "checked" as const,
  }));
  const reads: string[] = [];
  const pairs = await whiteboardExports(
    files,
    async (path) => {
      reads.push(path);
      return "invalid";
    },
    new AbortController().signal,
  );
  expect(reads).toEqual(files.slice(0, 20).map((file) => file.sourcePath));
  expect(pairs).toEqual([]);
});
