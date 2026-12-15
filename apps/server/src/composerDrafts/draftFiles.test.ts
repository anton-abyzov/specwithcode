// @effect-diagnostics nodeBuiltinImport:off
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  acquireDraftLease,
  hasProtectedDraft,
  draftFolder,
  listDrafts,
  putDraft,
  readDraftWithData,
  removeDraft,
} from "./draftFiles.ts";

const png = (seed: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, seed, seed + 1, seed + 2]);
const image = (id: string, data?: Uint8Array) => ({
  id,
  type: "image" as const,
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 7,
  ...(data ? { data } : {}),
});

const snapshotSource = {
  kind: "snap-shot" as const,
  capturedAt: "2026-10-27T00:42:15.142Z",
  appName: "Persi",
  windowTitle: "Settings",
  accessibleText: "Snapshot settings",
  accessibility: {
    format: "element-tree" as const,
    coordinateSpace: "captured-image" as const,
    imageSize: { width: 4096, height: 2420 },
    truncated: false,
    root: {
      role: "button",
      name: "Done",
      bounds: { x: 2456, y: 1500, width: 118, height: 64 },
      children: [],
    },
  },
};

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "composer-drafts-"));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("composer draft files", () => {
  it("serializes a copy behind a concurrent edit without touching its text or bytes", async () => {
    const key = "thread:continued";
    const original = { key, prompt: "new edit", attachments: [image("a", png(1))], editedAt: 1 };
    const release = await acquireDraftLease(dir, key);
    const edit = putDraft(dir, original, 1);
    const copy = putDraft(
      dir,
      {
        ...original,
        prompt: "copied",
        attachments: [image("a", png(3))],
        createOnly: true,
      },
      2,
    );
    release();
    await edit;
    await expect(copy).rejects.toThrow("already has a draft");
    const saved = await readDraftWithData(dir, key);
    expect(saved?.prompt).toBe(original.prompt);
    expect(saved?.revision).toBe(1);
    expect([...(saved?.data.get("a") ?? [])]).toEqual([...png(1)]);
  });

  it("rejects a partial copy and lets exactly one complete copy initialize the destination", async () => {
    const key = "thread:fresh";
    const input = { key, prompt: "copy", editedAt: 1, createOnly: true } as const;
    await expect(putDraft(dir, { ...input, attachments: [image("a")] }, 1)).rejects.toThrow(
      "in full",
    );
    expect(await readDraftWithData(dir, key)).toBeNull();
    const copy = () => putDraft(dir, { ...input, attachments: [image("a", png(2))] }, 2);
    const outcomes = await Promise.allSettled([copy(), copy()]);
    expect(outcomes.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    await putDraft(dir, { key, prompt: "edit", attachments: [], editedAt: 2 }, 3);
    expect((await readDraftWithData(dir, key))?.prompt).toBe("edit");
  });

  it("preserves snapshot context and coordinates across disk saves without resending bytes", async () => {
    const attachment = { ...image("snapshot", png(1)), source: snapshotSource };
    await putDraft(
      dir,
      { key: "coordinator:p1", prompt: "User words", attachments: [attachment], editedAt: 1 },
      1,
    );
    const first = await readDraftWithData(dir, "coordinator:p1");
    expect(first?.attachments[0]?.source).toEqual(snapshotSource);
    await putDraft(
      dir,
      {
        key: "coordinator:p1",
        prompt: "User words",
        attachments: [{ ...image("snapshot"), source: snapshotSource }],
        editedAt: 2,
      },
      2,
    );
    const restored = await readDraftWithData(dir, "coordinator:p1");
    expect(restored?.prompt).toBe("User words");
    expect(restored?.attachments[0]?.source).toEqual(snapshotSource);
    expect([...restored!.data.get("snapshot")!]).toEqual([...png(1)]);
  });

  it("keeps text and attachment bytes, and bumps the revision on every save", async () => {
    const first = await putDraft(
      dir,
      { key: "thread:t1", prompt: "hello", attachments: [image("a", png(1))], editedAt: 10 },
      100,
    );
    expect(first).toEqual({ revision: 1, missingAttachmentIds: [] });
    // The second save names the stored image without resending its bytes.
    const second = await putDraft(
      dir,
      { key: "thread:t1", prompt: "hello world", attachments: [image("a")], editedAt: 20 },
      200,
    );
    expect(second).toEqual({ revision: 2, missingAttachmentIds: [] });

    const draft = await readDraftWithData(dir, "thread:t1");
    expect(draft?.prompt).toBe("hello world");
    expect(draft?.editedAt).toBe(20);
    expect(draft?.attachments.map((attachment) => attachment.id)).toEqual(["a"]);
    expect([...draft!.data.get("a")!]).toEqual([...png(1)]);
  });

  it("reports attachments it does not hold and prunes removed ones", async () => {
    await putDraft(
      dir,
      {
        key: "coordinator:p1",
        prompt: "x",
        attachments: [image("a", png(1)), image("b", png(2))],
        editedAt: 1,
      },
      1,
    );
    const result = await putDraft(
      dir,
      { key: "coordinator:p1", prompt: "x", attachments: [image("b"), image("c")], editedAt: 2 },
      2,
    );
    expect(result.missingAttachmentIds).toEqual(["c"]);
    const files = await fs.readdir(draftFolder(dir, "coordinator:p1"));
    expect(files.sort()).toEqual(["b.bin", "draft.json"]);
  });

  it("removes the draft when it is saved empty or deleted", async () => {
    await putDraft(dir, { key: "draft:d1", prompt: "a", attachments: [], editedAt: 1 }, 1);
    await putDraft(dir, { key: "draft:d2", prompt: "b", attachments: [], editedAt: 1 }, 1);
    await putDraft(dir, { key: "draft:d1", prompt: "  ", attachments: [], editedAt: 2 }, 2);
    await removeDraft(dir, "draft:d2");
    expect(await listDrafts(dir)).toEqual([]);
  });

  it("serializes concurrent saves of one draft", async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        putDraft(
          dir,
          {
            key: "thread:t2",
            prompt: `v${index}`,
            attachments: [image(`i${index}`, png(index))],
            editedAt: index,
          },
          index,
        ),
      ),
    );
    const draft = await readDraftWithData(dir, "thread:t2");
    expect(draft?.revision).toBe(10);
    expect(draft?.prompt).toBe("v9");
    expect(await fs.readdir(draftFolder(dir, "thread:t2"))).toEqual(["draft.json", "i9.bin"]);
  });

  it("survives kill -9 of the process right after a save returns", async () => {
    const moduleUrl = new URL("./draftFiles.ts", import.meta.url).href;
    const script = `
      import { putDraft } from ${JSON.stringify(moduleUrl)};
      const bytes = new Uint8Array(512 * 1024).map((_, i) => i % 251);
      await putDraft(${JSON.stringify(dir)}, {
        key: "thread:killed",
        prompt: "typed before the crash",
        attachments: [{ id: "shot", type: "image", name: "shot.png", mimeType: "image/png", sizeBytes: bytes.length, data: bytes }],
        editedAt: 42,
      }, 42);
      process.stdout.write("saved\\n");
      setInterval(() => {}, 1000);
    `;
    const child = spawn(process.execPath, ["--input-type=module", "--eval", script], {
      cwd: path.dirname(fileURLToPath(import.meta.url)),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (chunk) => {
        if (String(chunk).includes("saved")) resolve();
      });
      child.on("exit", (code) => reject(new Error(`child exited ${code}: ${stderr}`)));
    });
    const exited = new Promise((resolve) => child.on("exit", (_code, signal) => resolve(signal)));
    // Stop exactly the process this test started. Killing through the handle makes
    // Windows report the signal too; process.kill(pid) there only yields exit code 1.
    child.kill("SIGKILL");
    expect(await exited).toBe("SIGKILL");

    const draft = await readDraftWithData(dir, "thread:killed");
    expect(draft?.prompt).toBe("typed before the crash");
    expect(draft?.data.get("shot")?.byteLength).toBe(512 * 1024);
    expect(draft?.data.get("shot")?.[300]).toBe(300 % 251);
  }, 20_000);
});

it("serializes archive decisions with existing draft saves and removals", async () => {
  const key = "thread:archive-race";
  const release = await acquireDraftLease(dir, key);
  const saved = putDraft(
    dir,
    { key, prompt: "Retain this unsent draft", attachments: [], editedAt: 1 },
    1,
  );
  expect(await hasProtectedDraft(dir, key)).toBe(false);
  release();
  await saved;
  const releaseAgain = await acquireDraftLease(dir, key);
  const removed = removeDraft(dir, key);
  expect(await hasProtectedDraft(dir, key)).toBe(true);
  releaseAgain();
  await removed;
  expect(await hasProtectedDraft(dir, key)).toBe(false);
});
it("fails closed on malformed draft metadata and attachment-only drafts", async () => {
  const key = "thread:unreadable";
  await fs.mkdir(draftFolder(dir, key), { recursive: true });
  await fs.writeFile(path.join(draftFolder(dir, key), "draft.json"), "{broken");
  expect(await hasProtectedDraft(dir, key)).toBe(true);
  await putDraft(dir, { key, prompt: "", attachments: [image("pending", png(1))], editedAt: 1 }, 1);
  expect(await hasProtectedDraft(dir, key)).toBe(true);
});
