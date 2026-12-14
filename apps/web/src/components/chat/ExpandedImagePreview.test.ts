import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  type AssetCreateUrlResult,
  type AssetResource,
  EnvironmentId,
  ThreadId,
} from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { AsyncResult } from "effect/reactivity";

import type { ComposerFileAttachment } from "../../composerDraftStore";
import {
  wrapExpandedImageIndex,
  attachVideoThumbnail,
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  resolveMarkdownMediaPreview,
} from "./ExpandedImagePreview";

describe("resolveMarkdownMediaPreview", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["studio:", "https:"],
    ["http:", "http:"],
  ])(
    "resolves protocol-relative media on %s without changing its source",
    async (pageProtocol, mediaProtocol) => {
      vi.stubGlobal("window", { location: { protocol: pageProtocol } });
      const source = "//cdn.example.com/recording.mp4?token=a%2FB&v=1#t=2";
      const preview = await resolveMarkdownMediaPreview({
        source,
        createAssetUrl: async () => {
          throw new Error("Remote media must not request a local asset URL.");
        },
      });

      expect(preview?.images[0]).toMatchObject({
        src: `${mediaProtocol}${source}`,
        originalUrl: source,
        actionsSource: {
          src: `${mediaProtocol}${source}`,
          reference: { kind: "url", url: source },
        },
      });
    },
  );

  it("asks only the thread's machine for a media link written relative to its workspace", async () => {
    const environmentId = EnvironmentId.make("remote");
    const resources: AssetResource[] = [];
    await resolveMarkdownMediaPreview({
      source: "/srv/repo/screens/logo.png",
      resolvedFilePath: "/srv/repo/screens/logo.png",
      resolvedFileRelative: true,
      cwd: "/srv/repo",
      threadRef: scopeThreadRef(environmentId, ThreadId.make("remote-thread")),
      httpBaseUrl: "https://remote.test",
      createAssetUrl: async ({ input }) => {
        resources.push(input.resource);
        return AsyncResult.success<AssetCreateUrlResult, unknown>({
          relativeUrl: "/api/assets/logo",
          expiresAt: 1,
        });
      },
    });

    expect(resources).toEqual([
      {
        _tag: "media-file",
        threadId: "remote-thread",
        path: "/srv/repo/screens/logo.png",
        hostOnly: true,
      },
    ]);
  });

  it("resolves local file:// videos via draft-workspace-file when opened with environmentId and no thread", async () => {
    const environmentId = EnvironmentId.make("remote");
    const resources: AssetResource[] = [];
    const preview = await resolveMarkdownMediaPreview({
      source: "file:///srv/media/demo-v10.mp4",
      resolvedFilePath: "/srv/media/demo-v10.mp4",
      environmentId,
      httpBaseUrl: "https://remote.test",
      createAssetUrl: async ({ input }) => {
        resources.push(input.resource);
        return AsyncResult.success<AssetCreateUrlResult, unknown>({
          relativeUrl: "/api/assets/demo-v10",
          expiresAt: 1,
        });
      },
    });

    expect(resources).toEqual([
      {
        _tag: "draft-workspace-file",
        cwd: "/srv/media",
        path: "/srv/media/demo-v10.mp4",
      },
    ]);
    expect(preview?.images[0]).toMatchObject({
      type: "video",
      name: "demo-v10.mp4",
      src: "https://remote.test/api/assets/demo-v10",
      actionsSource: {
        kind: "video",
        asset: {
          environmentId,
          resource: {
            _tag: "draft-workspace-file",
            cwd: "/srv/media",
            path: "/srv/media/demo-v10.mp4",
          },
        },
      },
    });
  });
});

describe("buildAttachmentVideoPreview", () => {
  it("uses the owning machine for a saved video and skips unavailable downloads", () => {
    const environmentId = EnvironmentId.make("remote");
    const video = {
      type: "file" as const,
      id: "video-1",
      name: "demo.mp4",
      mimeType: "video/mp4",
      sizeBytes: 42,
    };

    expect(buildAttachmentVideoPreview(environmentId, video)?.images[0]).toMatchObject({
      src: null,
      type: "video",
      actionsSource: {
        asset: {
          environmentId,
          resource: { _tag: "attachment", attachmentId: video.id, fileName: video.name },
        },
      },
    });
    expect(
      buildAttachmentVideoPreview(environmentId, { ...video, downloadable: false }),
    ).toBeNull();
  });
});

describe("buildExpandedImagePreview", () => {
  it("builds a video preview for a local video attachment", () => {
    const file = new File([new Uint8Array([1, 2, 3])], "demo.mp4", { type: "video/mp4" });
    const attachment: ComposerFileAttachment = {
      type: "file",
      id: "video-1",
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      file,
    };

    const preview = buildExpandedImagePreview([attachment], attachment.id);

    expect(preview).toMatchObject({
      images: [{ name: "demo.mp4", type: "video" }],
      index: 0,
    });
    expect(preview?.images[0]?.src).toMatch(/^blob:/);
    URL.revokeObjectURL(preview?.images[0]?.src ?? "");
  });

  it("releases a video thumbnail URL when detached", async () => {
    const video = { src: "" } as HTMLVideoElement;
    const file = new File([new Uint8Array([1, 2, 3])], "demo.mp4", { type: "video/mp4" });

    const detach = attachVideoThumbnail(video, file);
    const url = video.src;

    expect((await fetch(url)).ok).toBe(true);
    detach();
    await expect(fetch(url)).rejects.toThrow();
  });
});

it("keeps backward media navigation visible beyond a complete cycle", () => {
  const images = ["first", "second"];
  expect(
    Array.from({ length: 7 }, (_, step) => images[wrapExpandedImageIndex(-step, images.length)]),
  ).toEqual(["first", "second", "first", "second", "first", "second", "first"]);
  let index = 0;
  for (let step = 1; step <= 7; step++) {
    index = wrapExpandedImageIndex(index - 1, images.length);
    expect(images[index]).toBe(step % 2 === 1 ? "second" : "first");
  }
});
