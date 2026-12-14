import { ThreadId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { classifyMarkdownImageSource } from "./markdownImages.ts";
import {
  draftWorkspaceFileResource,
  isAbsoluteHostPath,
  isWorkspaceRelativeMediaSource,
  markdownImageResource,
  parentDirectoryForAssetCwd,
  resolveMediaSource,
} from "./mediaSource.ts";

const threadId = ThreadId.make("thread-1");

describe("resolveMediaSource", () => {
  describe("direct URLs", () => {
    it("keeps the authored URL and decodes the display name once", () => {
      const href = "https://cdn.example.com/clip%20one%2520%2Emp4?signature=a%2fb#t=2";
      expect(resolveMediaSource(href, { threadId })).toEqual({
        kind: "video",
        mimeType: "video/mp4",
        name: "clip one%20.mp4",
        reference: { kind: "url", url: href },
        srcFragment: "#t=2",
        access: "direct",
        uri: href,
      });
    });

    it("keeps protocol-relative URLs as authored; clients add the scheme", () => {
      const href = "//cdn.example.com/clip.mp4?sig=1#t=2";
      expect(resolveMediaSource(href, { threadId })).toMatchObject({
        access: "direct",
        uri: href,
        reference: { kind: "url", url: href },
      });
    });

    it("accepts extensionless image embeds only when asked", () => {
      const href = "https://cdn.example.com/render?id=42";
      expect(resolveMediaSource(href, { threadId })).toBeNull();
      expect(resolveMediaSource(href, { threadId, imageEmbed: true })).toMatchObject({
        kind: "image",
        mimeType: "image/*",
        name: "render",
      });
    });

    it.each(["data:image/png;base64,AAAA", "blob:https://app.studio.invalid/id"])(
      "loads %s directly",
      (href) => {
        expect(resolveMediaSource(href, { threadId, imageEmbed: true })).toMatchObject({
          access: "direct",
          uri: href,
        });
      },
    );
  });

  describe("host paths", () => {
    // POSIX, Windows, UNC, and file URLs must all reach the same media-file resource.
    it.each([
      ["/tmp/frame%23one.png:12", "/tmp/frame#one.png"],
      ["/tmp/frame%2523one.png:12", "/tmp/frame%23one.png"],
      ["C:\\Users\\demo\\frame.png", "C:\\Users\\demo\\frame.png"],
      ["file://server/share/frame.png", "\\\\server\\share\\frame.png"],
    ])("resolves %s through the environment", (href, path) => {
      expect(resolveMediaSource(href, { threadId, workspaceRoot: "/repo" })).toEqual({
        kind: "image",
        mimeType: "image/png",
        name: path.split(/[\\/]/).at(-1),
        reference: { kind: "file", path },
        srcFragment: "",
        access: "environment",
        resource: { _tag: "media-file", threadId, path },
      });
    });

    it("joins relative paths to the workspace and records the relative reference", () => {
      expect(
        resolveMediaSource("screens/logo.svg?v=2#mark", { threadId, workspaceRoot: "/repo" }),
      ).toEqual({
        kind: "image",
        mimeType: "image/svg+xml",
        name: "logo.svg",
        reference: {
          kind: "file",
          path: "/repo/screens/logo.svg",
          relativePath: "screens/logo.svg",
        },
        srcFragment: "#mark",
        access: "environment",
        resource: { _tag: "media-file", threadId, path: "/repo/screens/logo.svg", hostOnly: true },
      });
    });

    it("prefers a caller-resolved path over classifying the source", () => {
      expect(
        resolveMediaSource("logo.svg", {
          threadId,
          workspaceRoot: "/repo",
          resolvedFilePath: "/repo/docs/logo.svg",
        }),
      ).toMatchObject({
        access: "environment",
        resource: { _tag: "media-file", path: "/repo/docs/logo.svg" },
        reference: { relativePath: "docs/logo.svg" },
      });
    });

    it("keeps a caller-resolved path host-only when its source was workspace-relative", () => {
      const resolve = (resolvedFileRelative: boolean) =>
        resolveMediaSource("/repo/docs/logo.svg", {
          threadId,
          workspaceRoot: "/repo",
          resolvedFilePath: "/repo/docs/logo.svg",
          resolvedFileRelative,
        });
      expect(resolve(true)).toMatchObject({
        resource: { _tag: "media-file", path: "/repo/docs/logo.svg", hostOnly: true },
      });
      expect(resolve(false)).toMatchObject({
        resource: { _tag: "media-file", path: "/repo/docs/logo.svg" },
      });
      expect(resolve(false)).not.toHaveProperty("resource.hostOnly");
    });

    it.each([
      ["docs/logo.svg", true],
      ["docs\\logo.svg", true],
      ["/repo/docs/logo.svg", false],
      ["C:\\repo\\logo.svg", false],
      ["~/logo.svg", false],
    ])("tells whether %s was written relative to the workspace", (source, relative) => {
      expect(isWorkspaceRelativeMediaSource(source)).toBe(relative);
    });

    it("builds an embedded image's resource host-only exactly when it was relative", () => {
      const resource = (source: string) => {
        const classified = classifyMarkdownImageSource(source, "/repo");
        if (classified._tag !== "WorkspaceFile") throw new Error(`${source} is not a host file`);
        return markdownImageResource(threadId, classified);
      };
      expect(resource("docs/logo.svg")).toEqual({
        _tag: "media-file",
        threadId,
        path: "/repo/docs/logo.svg",
        hostOnly: true,
      });
      expect(resource("/repo/docs/logo.svg")).toEqual({
        _tag: "media-file",
        threadId,
        path: "/repo/docs/logo.svg",
      });
    });

    it("separates a playback fragment from literal filename characters", () => {
      expect(resolveMediaSource("/tmp/clip%23one.mp4#t=2", { threadId })).toMatchObject({
        kind: "video",
        srcFragment: "#t=2",
        resource: { path: "/tmp/clip#one.mp4" },
      });
    });

    it("cannot be loaded without a thread to mint through", () => {
      expect(resolveMediaSource("/tmp/clip.mp4", { threadId: undefined })).toMatchObject({
        kind: "video",
        access: "unavailable",
      });
    });

    it.each(["notes.txt", "/repo/README"])("returns null for the non-media path %s", (href) => {
      expect(resolveMediaSource(href, { threadId, workspaceRoot: "/repo" })).toBeNull();
    });

    it("derives a non-empty parent directory for draft-workspace-file resources", () => {
      expect(parentDirectoryForAssetCwd("/tmp/videos/clip.mp4")).toBe("/tmp/videos");
      expect(parentDirectoryForAssetCwd("/clip.mp4")).toBe("/");
      expect(parentDirectoryForAssetCwd("C:\\Users\\demo\\clip.mov")).toBe("C:\\Users\\demo");
      expect(parentDirectoryForAssetCwd("C:\\clip.mov")).toBe("C:\\");
      expect(parentDirectoryForAssetCwd("")).toBe("/");
      expect(draftWorkspaceFileResource("/tmp/videos/clip.mp4")).toEqual({
        _tag: "draft-workspace-file",
        cwd: "/tmp/videos",
        path: "/tmp/videos/clip.mp4",
      });
      expect(draftWorkspaceFileResource("/tmp/videos/clip.mp4", "/repo")).toEqual({
        _tag: "draft-workspace-file",
        cwd: "/repo",
        path: "/tmp/videos/clip.mp4",
      });
      expect(draftWorkspaceFileResource("docs/clip.mp4", "/repo")).toEqual({
        _tag: "draft-workspace-file",
        cwd: "/repo",
        path: "docs/clip.mp4",
      });
      expect(draftWorkspaceFileResource("clip.mp4")).toBeNull();
      expect(draftWorkspaceFileResource("docs/clip.mp4", "")).toBeNull();
      expect(isAbsoluteHostPath("/tmp/clip.mp4")).toBe(true);
      expect(isAbsoluteHostPath("C:\\Users\\demo\\clip.mov")).toBe(true);
      expect(isAbsoluteHostPath("\\\\server\\share\\clip.mp4")).toBe(true);
      expect(isAbsoluteHostPath("docs/clip.mp4")).toBe(false);
    });
  });
});
