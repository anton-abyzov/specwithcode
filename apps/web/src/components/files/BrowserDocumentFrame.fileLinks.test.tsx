import { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { openFileInFront, toast } = vi.hoisted(() => ({
  openFileInFront: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("~/lib/openInFront", () => ({ openFileInFront }));
vi.mock("~/components/ui/toast", () => ({ toastManager: { add: toast } }));
vi.mock("~/hooks/useHtmlRenderTheme", () => ({
  useHtmlRenderTheme: () => ({ appearance: "light", variables: {} }),
}));

import { openHtmlFileLink, type HtmlFileLinkContext } from "./BrowserDocumentFrame";

const reports = "/Users/me/umb/.specweave/increments/1581-video-factory/reports";
const context: HtmlFileLinkContext = {
  environmentId: EnvironmentId.make("env-local"),
  threadRef: { environmentId: EnvironmentId.make("env-local"), threadId: ThreadId.make("t-1") },
  cwd: "/Users/me/umb",
  filePath: `${reports}/gallery/index.html`,
};

describe("openHtmlFileLink", () => {
  beforeEach(() => {
    openFileInFront.mockReset();
    toast.mockReset();
  });

  it("opens a gallery's script, post and clip links in the viewer", () => {
    for (const [href, path] of [
      ["../scripts/b1a/edl.json", `${reports}/scripts/b1a/edl.json`],
      ["../scripts/b1a/narration.md", `${reports}/scripts/b1a/narration.md`],
      ["../posts/b1/posts.md", `${reports}/posts/b1/posts.md`],
      ["../out/b1a/b1a_9x16.mp4", `${reports}/out/b1a/b1a_9x16.mp4`],
      ["publish.html", `${reports}/gallery/publish.html`],
    ] as const) {
      expect(openHtmlFileLink(href, context)).toBe("opened");
      expect(openFileInFront).toHaveBeenLastCalledWith({
        environmentId: context.environmentId,
        threadRef: context.threadRef,
        cwd: context.cwd,
        path,
        line: undefined,
      });
    }
    expect(toast).not.toHaveBeenCalled();
  });

  it("says why a link outside the page's scope is not opened, naming the path", () => {
    expect(openHtmlFileLink("../../spec.md", context)).toBe("outside");
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "warning",
        title: "Not opened: the link leads outside this page's folder",
        description: "/Users/me/umb/.specweave/increments/1581-video-factory/spec.md",
      }),
    );
    expect(openHtmlFileLink("~/secrets.md", context)).toBe("invalid");
    expect(openHtmlFileLink("../x.md", undefined)).toBe("no-context");
    expect(openFileInFront).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(3);
  });
});
