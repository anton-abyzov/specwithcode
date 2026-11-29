// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/hooks/useHtmlRenderTheme", () => ({
  useHtmlRenderTheme: () => ({ appearance: "dark", variables: { "--background": "#111" } }),
}));

const { HtmlRenderDocument } = await import("./BrowserDocumentFrame");

const SRC = "https://host.test/api/assets/page.html";
const SIZE = { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 640 } };

let root: Root;
let container: HTMLDivElement;

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function mount(onPageReady: () => void) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(<HtmlRenderDocument src={SRC} title="Page" onPageReady={onPageReady} />),
  );
  return container.querySelector("iframe")!;
}

const post = (data: unknown, source: unknown) =>
  window.dispatchEvent(
    new MessageEvent("message", { data, origin: "null", source: source as Window }),
  );

describe("HtmlRenderDocument page ready", () => {
  it("says the page is on screen only when the page itself reports, not on the frame's load", async () => {
    const onPageReady = vi.fn();
    const frame = await mount(onPageReady);
    // An error response, or a load that failed, still fires load: that is not the page.
    await act(async () => frame.dispatchEvent(new Event("load")));
    expect(onPageReady).not.toHaveBeenCalled();
    // Another window's report, or a message that is not a size, does not count either.
    post(SIZE, window);
    post({ jsonrpc: "2.0", method: "ui/notifications/report-escape" }, frame.contentWindow);
    expect(onPageReady).not.toHaveBeenCalled();
    // The served page's bootstrap reports its size from inside the frame.
    post(SIZE, frame.contentWindow);
    expect(onPageReady).toHaveBeenCalledTimes(1);
  });

  it("counts a zero-height report: a page drawn only with fixed-position content is on screen", async () => {
    const onPageReady = vi.fn();
    const frame = await mount(onPageReady);
    post({ ...SIZE, params: { height: 0 } }, frame.contentWindow);
    expect(onPageReady).toHaveBeenCalledTimes(1);
  });
});
