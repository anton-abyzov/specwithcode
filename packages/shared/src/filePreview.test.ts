import { describe, expect, it } from "vite-plus/test";

import {
  attachmentPreviewKind,
  filePreviewKind,
  decodeFilePreviewText,
  FILE_TEXT_PREVIEW_MAX_BYTES,
  hostPreviewMimeTypeFromExtension,
  hostTextPreviewMimeTypeFromExtension,
  isWorkspaceAudioPreviewPath,
  isWorkspaceBrowserPreviewPath,
  isWorkspaceImagePreviewPath,
  isWorkspacePreviewEntryPath,
  isWorkspaceVideoPreviewPath,
  mediaKindFromPath,
} from "./filePreview.ts";

describe("workspace file previews", () => {
  it.each(["report.html", "reports?old/document.pdf"])(
    "recognizes browser preview path %s",
    (path) => {
      expect(isWorkspaceBrowserPreviewPath(path)).toBe(true);
      expect(isWorkspacePreviewEntryPath(path)).toBe(true);
    },
  );

  it.each(["icon.png", "photo.JPEG", "image.avif"])("recognizes image preview path %s", (path) => {
    expect(isWorkspaceImagePreviewPath(path)).toBe(true);
    expect(isWorkspacePreviewEntryPath(path)).toBe(true);
  });

  it.each(["image.png.ts", "image%2Epng"])("rejects non-preview path %s", (path) => {
    expect(isWorkspacePreviewEntryPath(path)).toBe(false);
  });

  it("serves audio in place from the host like video and browser documents", () => {
    expect(isWorkspaceAudioPreviewPath("notes/recording.WAV")).toBe(true);
    expect(isWorkspaceAudioPreviewPath("recording.wav.ts")).toBe(false);
    expect(hostPreviewMimeTypeFromExtension(".m4a")).toBe("audio/mp4");
    expect(hostPreviewMimeTypeFromExtension(".mp4")).toBe("video/mp4");
    expect(hostPreviewMimeTypeFromExtension(".txt")).toBeNull();
  });
});

describe("media path parsing", () => {
  it.each([
    ["https://cdn.example/clip.webm?download=1#t=2", "video"],
    ["images%2Fresult%2Epng", "image"],
    ["images/result.png%23secret.txt", null],
    ["/tmp/100%.png", "image"],
  ])("classifies the decoded pathname of %s", (source, kind) => {
    expect(mediaKindFromPath(source)).toBe(kind);
  });

  it.each([
    ["recording.mp4#t=2", "video", false],
    ["recording#take2.mp4", null, true],
  ])("distinguishes authored URLs from literal filenames in %s", (source, kind, literalVideo) => {
    expect(mediaKindFromPath(source)).toBe(kind);
    expect(isWorkspaceVideoPreviewPath(source)).toBe(literalVideo);
  });
});

describe("attachment preview classification", () => {
  it.each([
    ["example.json", "application/octet-stream", "text"],
    ["README.md", "text/plain", "markdown"],
    ["page.HTML", "", "html"],
    ["data", "application/csv", "text"],
    ["src/go.mod", "audio/x-mod", "text"],
    ["music.mod", "audio/x-mod", "audio"],
    ["recording.mp3", "", "audio"],
    ["payload", "application/problem+json", "text"],
    ["misleading.json", "application/pdf", "pdf"],
    ["misleading.pdf", "application/zip", "unsupported"],
  ])("classifies %s (%s) as %s", (name, mimeType, expected) => {
    expect(filePreviewKind({ name, mimeType })).toBe(expected);
  });
  it.each([
    "",
    "application/octet-stream",
    "binary/octet-stream",
    "application/unknown",
    "text/plain",
    "image/apng",
  ])("previews captured APNG with %s", (mimeType) => {
    expect(attachmentPreviewKind({ name: "loading.APNG", mimeType })).toBe("image");
  });
  it("respects a specific content type on an APNG attachment", () => {
    expect(attachmentPreviewKind({ name: "loading.apng", mimeType: "application/pdf" })).toBe(
      "pdf",
    );
  });
  it("keeps unfamiliar attachments and workspace images outside host file permissions", () => {
    expect(attachmentPreviewKind({ name: "query.bicep", mimeType: "application/x-bicep" })).toBe(
      "text",
    );
    expect(attachmentPreviewKind({ name: "payload", mimeType: "application/zip" })).toBe(
      "unsupported",
    );
    expect(attachmentPreviewKind({ name: "data.XLSX" })).toBe("unsupported");
    expect(attachmentPreviewKind({ name: "data.html", mimeType: "application/unknown" })).toBe(
      "text",
    );
    expect(filePreviewKind({ name: "query.bicep" })).toBe("unsupported");
    expect(isWorkspaceImagePreviewPath("loading.APNG")).toBe(false);
    expect(filePreviewKind({ name: "loading.apng" })).toBe("unsupported");
    expect(mediaKindFromPath("/tmp/loading.apng")).toBeNull();
    expect(hostPreviewMimeTypeFromExtension(".APNG")).toBeNull();
    expect(hostTextPreviewMimeTypeFromExtension(".bicep")).toBeNull();
  });
  it("checks only the bounded prefix for binary bytes", () => {
    const bytes = new Uint8Array(FILE_TEXT_PREVIEW_MAX_BYTES + 1).fill(97);
    bytes[FILE_TEXT_PREVIEW_MAX_BYTES] = 0;
    expect(decodeFilePreviewText(bytes).truncated).toBe(true);
    bytes[FILE_TEXT_PREVIEW_MAX_BYTES - 1] = 0;
    expect(() => decodeFilePreviewText(bytes)).toThrow("binary");
  });
  it("rejects binary and invalid UTF-8 data", () => {
    expect(() => decodeFilePreviewText(new Uint8Array([65, 0, 66]))).toThrow("binary");
    expect(() => decodeFilePreviewText(new Uint8Array([255]))).toThrow("UTF-8");
  });
  it("does not corrupt a multi-byte character at the preview boundary", () => {
    const bytes = new Uint8Array(FILE_TEXT_PREVIEW_MAX_BYTES + 1).fill(97);
    bytes[FILE_TEXT_PREVIEW_MAX_BYTES - 1] = 0xe2;
    bytes[FILE_TEXT_PREVIEW_MAX_BYTES] = 0x82;
    const preview = decodeFilePreviewText(bytes);
    expect(preview.truncated).toBe(true);
    expect(preview.text.endsWith("�")).toBe(false);
    expect(preview.text.length).toBe(FILE_TEXT_PREVIEW_MAX_BYTES - 1);
  });
});

describe("host text previews", () => {
  it.each([".md", ".EXCALIDRAW"])("serves %s as plain text", (extension) => {
    expect(hostTextPreviewMimeTypeFromExtension(extension)).toBe("text/plain");
  });

  it.each([".env", ".exca lidraw"])("refuses %s", (extension) => {
    expect(hostTextPreviewMimeTypeFromExtension(extension)).toBeNull();
  });
});
