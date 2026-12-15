// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { ComposerDraftKeyInput } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { it } from "@effect/vitest";
import { afterEach, beforeEach, describe, expect } from "vite-plus/test";

import { makeComposerDrafts } from "./ComposerDrafts.ts";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "composer-drafts-"));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const key = "coordinator:project-1" as ComposerDraftKeyInput["key"];

it.effect("forwards create-only writes without allowing a retry to erase a draft", () =>
  Effect.gen(function* () {
    const drafts = makeComposerDrafts(dir);
    const input = { key, prompt: "edit", editedAt: 1, attachments: [], createOnly: true } as const;
    yield* drafts.put(input);
    const failure = yield* Effect.flip(drafts.put({ ...input, prompt: "" }));
    expect(failure.detail).toBe("Could not save the draft.");
    expect((yield* drafts.get({ key })).draft?.prompt).toBe("edit");
  }),
);

describe("composerDrafts.get with metadataOnly", () => {
  it("answers without attachment bytes, and with them otherwise", async () => {
    const drafts = makeComposerDrafts(dir);
    await Effect.runPromise(
      drafts.put({
        key,
        prompt: "Use M5",
        editedAt: 10,
        attachments: [
          {
            id: "shot",
            type: "image",
            name: "shot.png",
            mimeType: "image/png",
            sizeBytes: 3,
            dataBase64: Buffer.from([1, 2, 3]).toString("base64"),
          },
        ],
      }),
    );
    const light = await Effect.runPromise(drafts.get({ key, metadataOnly: true }));
    expect(light.draft?.prompt).toBe("Use M5");
    expect(light.draft?.attachments.map((attachment) => attachment.dataBase64)).toEqual([""]);
    const full = await Effect.runPromise(drafts.get({ key }));
    expect(full.draft?.attachments[0]?.dataBase64).toBe("AQID");
  });
});
