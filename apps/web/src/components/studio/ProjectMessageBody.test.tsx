// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ProjectMessageBody } from "./ProjectMessageBody";

const copy = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ copyToClipboard: copy, isCopied: false }),
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  copy.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(text: string, collapsible = true) {
  await act(async () =>
    root.render(
      <ProjectMessageBody text={text} collapsible={collapsible}>
        <div data-full-message>
          <a href="https://example.com">Source</a>
          <pre>{text}</pre>
        </div>
      </ProjectMessageBody>,
    ),
  );
}

describe("coordinator message disclosure", () => {

  it("copies the full original request while collapsed, including source dates and JSON", async () => {
    const text = '2026-10-13T06:00:00Z\n{"maxResults":1}\n' + "detail ".repeat(120);
    await render(text);
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Copy full message"]')!.click(),
    );
    expect(copy).toHaveBeenCalledExactlyOnceWith(text, undefined);
  });

});
