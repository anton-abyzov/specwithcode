// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const PAGE_ID = "thread-a-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d-html";
const URL_ = "https://host.test/api/assets/page.html?sig=abc";

// The app's connection to the page's server, and what the asset hooks answer.
const env = {
  connected: true,
  // The cached link: Loading until asked, then a link or a failure.
  cached: "loading" as "loading" | "link" | "failure",
  // What a fresh ask answers: a link, or an error to throw.
  ask: (): Promise<string | null> => Promise.resolve(URL_),
  asks: 0,
};

vi.mock("~/hooks/useHtmlRenderTheme", () => ({
  useHtmlRenderTheme: () => ({ appearance: "light", variables: {} }),
}));
vi.mock("~/state/session", () => ({
  usePreparedConnection: () =>
    env.connected
      ? { _tag: "Some", value: { httpBaseUrl: "https://host.test" } }
      : { _tag: "None" },
}));
vi.mock("~/assets/assetUrls", () => ({
  useAssetUrlState: (environmentId: string | null) =>
    environmentId === null || env.cached === "loading"
      ? { _tag: "Loading" }
      : env.cached === "failure"
        ? { _tag: "Failure" }
        : { _tag: "Success", url: URL_, expiresAt: Date.now() + 3_600_000 },
  // As the real hook does: no connection yet means no request and a null answer.
  useAssetUrlRefresh: () => async () => {
    if (!env.connected) return null;
    env.asks += 1;
    return env.ask();
  },
}));
vi.mock("~/state/filesystem", () => ({ useFilesystemReadAccess: () => ({ canReadFiles: false }) }));
vi.mock("../artifactApps/InstallAsAppButton", () => ({ InstallAsAppButton: () => null }));
vi.mock("~/viewerOverlayStore", () => ({
  useViewerOverlay: () => null,
  useViewerOverlayStore: { getState: () => ({ setThreadCollapsed: () => undefined }) },
}));

const { PinnedPageTab } = await import("./PinnedPageTab");
const { pageSurface } = await import("../../pinnedPages");

let root: Root;
let container: HTMLDivElement;
const threadRef = { environmentId: "env-A", threadId: "thread-A" } as never;
const surface = pageSurface("thread-A", { attachmentId: PAGE_ID, title: "Report", height: 600 })!;
const onClose = vi.fn();

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
});

beforeEach(() => {
  env.connected = true;
  env.cached = "loading";
  env.ask = () => Promise.resolve(URL_);
  env.asks = 0;
  onClose.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () =>
    root.render(
      <PinnedPageTab
        environmentId={"env-A" as never}
        surface={surface}
        threadRef={threadRef}
        onClose={onClose}
      />,
    ),
  );
}

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const notFound = () => Promise.reject({ _tag: "AssetAttachmentNotFoundError" });

describe("PinnedPageTab", () => {
  it("shows Loading page while neither the link nor the check has answered", async () => {
    env.ask = () => new Promise(() => {});
    await render();
    expect(container.textContent).toContain("Loading page");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("shows the page in the transcript's sandboxed frame", async () => {
    env.cached = "link";
    await render();
    await flush();
    const frame = container.querySelector<HTMLIFrameElement>("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(frame?.hasAttribute("allow")).toBe(false);
    expect(container.querySelector(`[data-pinned-page="${PAGE_ID}"]`)).not.toBeNull();
  });

  it("says the page is no longer available, with Close, when its attachment is gone", async () => {
    env.cached = "link";
    env.ask = notFound;
    await render();
    await flush();
    expect(container.textContent).toContain("This page is no longer available");
    expect(container.querySelector("iframe")).toBeNull();
    const close = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Close",
    );
    await act(async () => close?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says Unable to load, with Try again, when the server cannot be reached", async () => {
    env.cached = "failure";
    env.ask = () => Promise.reject({ _tag: "EnvironmentConnectionError" });
    await render();
    await flush();
    expect(container.textContent).toContain("Unable to load Report");
    expect(container.textContent).not.toContain("no longer available");
    expect(
      Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Try again"),
    ).toBe(true);
  });

  // Review 6 finding 1: right after a restart the tab opens before the connection is ready.
  it("checks the page once the connection comes up after a restart", async () => {
    env.connected = false;
    env.ask = notFound;
    await render();
    await flush();
    expect(env.asks).toBe(0);
    expect(container.textContent).toContain("Loading page");

    env.connected = true;
    await render();
    await flush();
    expect(env.asks).toBe(1);
    expect(container.textContent).toContain("This page is no longer available");
  });

  it("shows a good page once the connection comes up after a restart", async () => {
    env.connected = false;
    await render();
    await flush();
    env.connected = true;
    await render();
    await flush();
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});
