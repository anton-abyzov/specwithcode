// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { activate, files, remote } = vi.hoisted(() => {
  const activate = vi.fn(async () => {});
  return {
    activate,
    files: { capabilities: { canOpenDefault: true }, activate },
    remote: { current: null as { name: string } | null },
  };
});
vi.mock("~/hooks/useHtmlRenderTheme", () => ({
  useHtmlRenderTheme: () => ({ appearance: "light", variables: {} }),
}));
vi.mock("~/fileContextMenu", () => ({ useFileContextMenu: () => files }));
vi.mock("~/components/chat/fileMachines", () => ({
  useRemoteFileMachine: () => remote.current,
}));

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const { BrowserDocumentFrame } = await import("./BrowserDocumentFrame");

const PAGE = "/Users/someone/Movies/review/Touch review.html";
const fileLinks = {
  environmentId: "env-A",
  threadRef: null,
  cwd: "/Users/someone/Movies/review",
  filePath: PAGE,
} as never;
const REPORT = { jsonrpc: "2.0", method: "specwithcode/notifications/page-scripts" };

let root: Root;
let container: HTMLDivElement;

async function mount(props: { fileLinks?: never; src?: string } = { fileLinks }) {
  await act(async () =>
    root.render(
      <BrowserDocumentFrame
        src={props.src ?? "https://host.test/api/assets/t/review.html"}
        title="Review"
        pdf={false}
        lockedFile
        fileLinks={props.fileLinks}
      />,
    ),
  );
  return container.querySelector("iframe")!;
}

async function post(
  frame: HTMLIFrameElement,
  data: unknown,
  source: unknown = frame.contentWindow,
) {
  await act(async () =>
    window.dispatchEvent(
      new MessageEvent("message", { data, origin: "null", source: source as Window }),
    ),
  );
}

const notice = () => container.querySelector("[data-html-scripts-notice]");
const button = () => notice()?.querySelector("button") ?? null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  activate.mockClear();
  files.capabilities.canOpenDefault = true;
  remote.current = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("the restricted preview notice (1849)", () => {
  it("stays hidden until the page reports blocked scripts, then opens the file only on a click", async () => {
    const frame = await mount();
    expect(notice()).toBeNull();
    await post(frame, REPORT);
    expect(notice()?.textContent).toContain("Preview only: this page's scripts don't run here.");
    expect(button()?.textContent).toBe("Open in browser");
    expect(activate).not.toHaveBeenCalled();
    // The page keeps its frame: the notice does not reload it.
    expect(container.querySelector("iframe")).toBe(frame);
    await act(async () => button()!.click());
    expect(activate).toHaveBeenCalledWith("open", { environmentId: "env-A", hostPath: PAGE });
  });

  it("ignores a report from anywhere but the frame, and one carrying an id", async () => {
    const frame = await mount();
    await post(frame, REPORT, window);
    await act(async () =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: REPORT,
          origin: "https://host.test",
          source: frame.contentWindow,
        }),
      ),
    );
    await post(frame, { ...REPORT, id: "studio-file-link-1" });
    await post(frame, { jsonrpc: "2.0", method: "ui/notifications/report-escape" });
    expect(notice()).toBeNull();
  });

  it("names the machine when the file is on another one", async () => {
    remote.current = { name: "m4" };
    const frame = await mount();
    await post(frame, REPORT);
    expect(button()?.textContent).toBe("Open in browser on m4");
  });

  it("keeps the notice but offers no button when the file cannot be opened there", async () => {
    files.capabilities.canOpenDefault = false;
    let frame = await mount();
    await post(frame, REPORT);
    expect(notice()).not.toBeNull();
    expect(button()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    files.capabilities.canOpenDefault = true;
    frame = await mount({});
    await post(frame, REPORT);
    expect(notice()).not.toBeNull();
    expect(button()).toBeNull();
  });

  it("offers no button for a file the default app would not open as a page", async () => {
    const frame = await mount({
      fileLinks: { ...(fileLinks as object), filePath: "/x/page.php" } as never,
    });
    await post(frame, REPORT);
    expect(notice()).not.toBeNull();
    expect(button()).toBeNull();
  });

  it("clears the notice when the frame shows another page", async () => {
    const frame = await mount();
    await post(frame, REPORT);
    expect(notice()).not.toBeNull();
    await mount({ fileLinks, src: "https://host.test/api/assets/t/other.html" });
    expect(notice()).toBeNull();
  });
});
