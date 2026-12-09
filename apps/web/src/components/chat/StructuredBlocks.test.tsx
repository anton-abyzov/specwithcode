// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { chatMarkdownClipboardPayload } from "../../markdown-clipboard";
import { structuredFenceView } from "./StructuredBlocks";

const SPEC_PATH = "/Users/example/Projects/specweave-umb/.specweave/increments/1049-files/spec.md";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.getSelection()?.removeAllRanges();
});

function renderFence(language: string, code: string) {
  const view = structuredFenceView(language, code);
  expect(view).not.toBeNull();
  act(() => root.render(<>{view}</>));
}

function valueCell(key: string): HTMLElement {
  const dt = [...host.querySelectorAll("dt")].find((node) => node.textContent === key);
  expect(dt).toBeDefined();
  const dd = dt!.nextElementSibling as HTMLElement;
  expect(dd.tagName).toBe("DD");
  return dd;
}

function select(range: Range): Selection {
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

describe("property card values", () => {

  it("copy exactly when selected whole or in part", () => {
    renderFence("kv", `Spec: ${SPEC_PATH}`);
    const spec = valueCell("Spec");

    const whole = document.createRange();
    whole.selectNodeContents(spec);
    const selection = select(whole);
    expect(selection.toString()).toBe(SPEC_PATH);
    expect(chatMarkdownClipboardPayload(selection)?.text).toBe(SPEC_PATH);

    const texts = [...spec.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);
    const part = document.createRange();
    part.setStart(texts[1]!, 3);
    part.setEnd(texts[8]!, 2);
    const partial = select(part);
    const expected = SPEC_PATH.slice(
      SPEC_PATH.indexOf("example/") + 3,
      SPEC_PATH.indexOf("files/") + 2,
    );
    expect(partial.toString()).toBe(expected);
    expect(chatMarkdownClipboardPayload(partial)?.text).toBe(expected);
  });

});

