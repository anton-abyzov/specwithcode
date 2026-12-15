import { describe, expect, it } from "vite-plus/test";
import { checkDraftSnapshot, prepareDraftCopy, type LocalDraft } from "./personalContinuationDraft";

// A complete one-pixel PNG, so the copy exercises the binary path.
const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const png = Uint8Array.from(atob(pngBase64), (char) => char.charCodeAt(0));
const image = {
  type: "image" as const,
  id: "old",
  name: "paste.png",
  mimeType: "image/png",
  sizeBytes: png.length,
  file: new File([png], "paste.png", { type: "image/png" }),
  source: { accessibleText: "do not copy" },
};
const file = {
  type: "file" as const,
  id: "note",
  name: "note.txt",
  mimeType: "text/plain",
  sizeBytes: 2,
  file: new File(["hi"], "note.txt"),
  uploadedAttachmentId: "private",
  uploadEnvironmentId: "old",
};
const draft: LocalDraft = {
  prompt:
    "Check ![paste](studio-context://v1/image/image_old) and [note](studio-context://v1/file/file_note)",
  attachments: [image, file],
  pending: false,
  hasLocalReferences: false,
  missingImage: false,
};
const host = {
  key: "thread:source",
  prompt: draft.prompt,
  attachments: draft.attachments.map((a) => ({ ...a, dataBase64: "" })),
  revision: 2,
  editedAt: 11,
};

describe("portable personal composer drafts", () => {
  it("rewrites both attachment references and copies the bytes without capture or upload metadata", async () => {
    checkDraftSnapshot(draft, host);
    const copied = await prepareDraftCopy(draft);
    expect(copied?.attachments).toEqual([
      {
        id: expect.any(String),
        type: "image",
        name: "paste.png",
        mimeType: "image/png",
        sizeBytes: png.length,
        dataBase64: pngBase64,
      },
      {
        id: expect.any(String),
        type: "file",
        name: "note.txt",
        mimeType: "text/plain",
        sizeBytes: 2,
        dataBase64: "aGk=",
      },
    ]);
    expect(copied?.prompt).toContain("image_" + copied!.attachments[0]!.id);
    expect(copied?.prompt).toContain("file_" + copied!.attachments[1]!.id);
    expect(copied?.prompt).not.toBe(draft.prompt);
    expect(image.source.accessibleText).toBe("do not copy");
    expect(file.uploadedAttachmentId).toBe("private");
  });

  it("rejects an edit, a missing byte source, or a partially restored draft", () => {
    expect(() => checkDraftSnapshot(draft, null)).toThrow();
    expect(() => checkDraftSnapshot(draft, { ...host, prompt: "newer" })).toThrow();
    expect(() => checkDraftSnapshot(draft, host, { ...draft, prompt: "older" })).toThrow();
    expect(() => checkDraftSnapshot({ ...draft, pending: true }, host)).toThrow();
    expect(() => checkDraftSnapshot({ ...draft, missingImage: true }, host)).toThrow();
    expect(() =>
      checkDraftSnapshot({ ...draft, attachments: [image, { ...file, file: null }] }, host),
    ).toThrow();
    expect(() => checkDraftSnapshot({ ...draft, hasLocalReferences: true }, host)).toThrow();
    expect(() =>
      checkDraftSnapshot({ ...draft, attachments: Array.from({ length: 41 }, () => file) }, host),
    ).toThrow(/40/);
  });

  it.each([
    "Look at @docs/a.md",
    "Read /Users/example/plan",
    "Open file:///a",
    "[here](studio-context://v1/terminal/terminal_old)",
    "![lost](studio-context://v1/image/image_missing)",
  ])("rejects a source-only reference %s", async (prompt) => {
    await expect(prepareDraftCopy({ ...draft, prompt })).rejects.toThrow();
  });
  it.each([
    "Can you review `plan.pdf`?",
    "**Read `` plan.pdf ``**",
    "See `\\etc\\hosts` or `\\tmp\\map.png#day`",
    "`README`",
    "`{plan,notes}.pdf`",
    "```text\nplan.pdf\nnotes.md\n```",
    draft.prompt + " and `plan.pdf`",
  ])("rejects local file chips before preparing a draft for %s", async (prompt) => {
    await expect(prepareDraftCopy({ ...draft, prompt })).rejects.toThrow(/plain text.*attach/i);
  });

  it.each([
    "I mentioned plan.pdf in plain text.",
    "Try `/compact`, `gpt-6.3` or `run.ts`.",
    "`https://example.org/media/Travel%20photos/file.jpg`",
    "[Plan](https://example.org/Travel%20photos/plan.pdf?src=folder/img.png)",
  ])("keeps portable draft text intact for %s", async (prompt) => {
    const copied = await prepareDraftCopy({ ...draft, prompt, attachments: [] });
    expect(copied).toEqual({ prompt, attachments: [] });
  });

  it("keeps an attached document chip with the same name as a local document", async () => {
    const pdf = new File(["%PDF-1.5\n%%EOF"], "plan.pdf", { type: "application/pdf" });
    const copied = await prepareDraftCopy({
      ...draft,
      prompt: "Check [plan.pdf](studio-context://v1/file/file_note)",
      attachments: [
        { ...file, file: pdf, name: pdf.name, mimeType: pdf.type, sizeBytes: pdf.size },
      ],
    });
    expect(copied?.attachments[0]?.name).toBe("plan.pdf");
    expect(copied?.prompt).toBe(
      "Check [plan.pdf](studio-context://v1/file/file_" + copied!.attachments[0]!.id + ")",
    );
  });

  it("keeps credential-like draft text, names and file contents on the source", async () => {
    const value = "TOKEN=" + "a".repeat(18);
    await expect(prepareDraftCopy({ ...draft, prompt: value })).rejects.toThrow(/credentials/);
    await expect(
      prepareDraftCopy({ ...draft, attachments: [{ ...image, name: value }] }),
    ).rejects.toThrow(/credentials/);
    const data = new File([value], "example.txt");
    await expect(
      prepareDraftCopy({ ...draft, attachments: [{ ...file, file: data, sizeBytes: data.size }] }),
    ).rejects.toThrow(/credentials/);
    await expect(
      prepareDraftCopy({
        ...draft,
        attachments: [{ ...file, mimeType: "application/octet-stream" }],
      }),
    ).rejects.toThrow(/supported/);
  });
  it.each(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"])(
    "refuses credential text labeled as %s before a binary copy",
    async (mimeType) => {
      const label = mimeType === "application/pdf" ? file : image;
      const disguised = new File(["TOKEN=" + "a".repeat(18)], label.name, { type: mimeType });
      const attachment = { ...label, mimeType, file: disguised, sizeBytes: disguised.size };
      await expect(
        prepareDraftCopy({ ...draft, prompt: "Review", attachments: [attachment] }),
      ).rejects.toThrow(/supported/);
    },
  );

  it("refuses a valid image when its actual signature disagrees with its label", async () => {
    const mislabeled = { ...image, mimeType: "image/jpeg" };
    await expect(
      prepareDraftCopy({ ...draft, prompt: "Check", attachments: [mislabeled] }),
    ).rejects.toThrow(/supported/);
  });

  it("does not seed a composer without user content", async () => {
    expect(await prepareDraftCopy({ ...draft, attachments: [], prompt: "" })).toBeNull();
    expect(await prepareDraftCopy({ ...draft, attachments: [], prompt: "Hi" })).toEqual({
      prompt: "Hi",
      attachments: [],
    });
  });
});
