// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import {
  COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES,
  ThreadId,
  type PersonalContinuationDraft,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { makeComposerDrafts } from "../composerDrafts/ComposerDrafts.ts";
import { draftFolder, listDrafts } from "../composerDrafts/draftFiles.ts";
import { refused } from "./personalContinuationAccess.ts";
import {
  savePersonalContinuationDraft as save,
  validatePersonalContinuationDraft as validate,
} from "./personalContinuationDraft.ts";

const threadId = ThreadId.make("new-topic");
const key = "thread:" + threadId;
const imageId = "a662407d-8f68-47ca-8819-0864165e9a39";
const fileId = "ef281369-170a-492a-ac73-ee94a4d4888e";
const content = (data: Buffer) => ({ sizeBytes: data.length, dataBase64: data.toString("base64") });
const image = {
  id: imageId,
  type: "image" as const,
  name: "trip.png",
  mimeType: "image/png",
  ...content(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOmb9ZkAAAAASUVORK5CYII=",
      "base64",
    ),
  ),
};
const text = {
  id: fileId,
  type: "file" as const,
  name: "note.txt",
  mimeType: "text/plain",
  ...content(Buffer.from("Sunday")),
};
const prompt =
  "Check ![trip](studio-context://v1/image/image_" +
  imageId +
  ") and [note](studio-context://v1/file/file_" +
  fileId +
  ").";
const draft = { prompt, attachments: [image, text] };
const normal = { threadId, draft, guard: Effect.void, beforePublish: Effect.void };
const temp = Effect.acquireRelease(
  Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "persi-portable-draft-"))),
  (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
);
const files = (dir: string) => Effect.promise(() => NodeFSP.readdir(dir));

it.effect("publishes one editable draft with fresh context IDs after both checks", () =>
  Effect.gen(function* () {
    const dir = yield* temp;
    const drafts = makeComposerDrafts(dir);
    const sourceKey = "thread:untouched";
    yield* drafts.put({ ...draft, key: sourceKey, editedAt: 50 });
    const original = yield* drafts.get({ key: sourceKey });
    const calls: string[] = [];
    const check = (name: string) =>
      Effect.gen(function* () {
        calls.push(name);
        expect((yield* drafts.get({ key })).draft).toBeNull();
        expect((yield* Effect.promise(() => listDrafts(dir))).map((d) => d.key)).toEqual([
          sourceKey,
        ]);
        expect((yield* files(dir)).some((file) => file.startsWith(".incoming-"))).toBe(true);
      }).pipe(Effect.orDie);
    const copied = yield* save({
      ...normal,
      dir,
      beforePublish: check("source"),
      guard: check("destination"),
    });
    expect(copied).toBe(true);
    expect(calls).toEqual(["source", "destination"]);
    expect(yield* drafts.get({ key: sourceKey })).toEqual(original);
    const actual = (yield* drafts.get({ key })).draft!;
    expect(actual.key).toBe(key);
    expect(actual.revision).toBe(1);
    expect(actual.attachments).toHaveLength(2);
    const [photo, note] = actual.attachments;
    expect(photo!.id).not.toBe(imageId);
    expect(note!.id).not.toBe(fileId);
    expect(photo!.id).not.toBe(note!.id);
    expect(actual.prompt).toBe(prompt.replace(imageId, photo!.id).replace(fileId, note!.id));
    expect(actual.attachments).toEqual([
      { ...image, id: photo!.id },
      { ...text, id: note!.id },
    ]);
    expect(yield* save({ ...normal, dir })).toBe(false);
    expect((yield* drafts.get({ key })).draft).toEqual(actual);
    expect((yield* files(dir)).some((file) => file.startsWith(".incoming-"))).toBe(false);
    yield* drafts.put({ ...draft, key, prompt: "Edited locally", editedAt: 100 });
    expect((yield* drafts.get({ key })).draft?.prompt).toBe("Edited locally");
  }),
);

it.effect(
  "preserves a local edit made while awaiting source confirmation outside the draft lease",
  () =>
    Effect.gen(function* () {
      const dir = yield* temp;
      const drafts = makeComposerDrafts(dir);
      const beforePublish = drafts
        .put({ key, prompt: "new local edit", editedAt: 42, attachments: [] })
        .pipe(Effect.asVoid, Effect.orDie);
      const copied = yield* save({
        ...normal,
        dir,
        beforePublish,
        guard: Effect.die("Protected draft passed through"),
      });
      expect(copied).toBe(false);
      expect((yield* drafts.get({ key })).draft?.prompt).toBe("new local edit");
      expect(yield* files(dir)).toHaveLength(1);
    }),
);

it.effect(
  "drops all staged files on source or destination refusal and releases the composer lease",
  () =>
    Effect.gen(function* () {
      const dir = yield* temp;
      const revoke = refused("Access changed", "approval_required");
      for (const denied of [
        { beforePublish: Effect.fail(revoke) },
        { guard: Effect.fail(revoke) },
      ]) {
        const error = yield* Effect.flip(save({ ...normal, dir, ...denied }));
        expect(error.code).toBe("approval_required");
        expect(yield* files(dir)).toEqual([]);
      }
      expect(yield* save({ ...normal, dir, draft: { prompt: "", attachments: [image] } })).toBe(
        true,
      );
      expect((yield* makeComposerDrafts(dir).get({ key })).draft?.attachments[0]?.dataBase64).toBe(
        image.dataBase64,
      );
    }),
);

it.effect(
  "never replaces unreadable work and treats an unwritable destination as no draft saved",
  () =>
    Effect.gen(function* () {
      const dir = yield* temp;
      const folder = draftFolder(dir, key);
      const broken = NodePath.join(folder, "draft.json");
      yield* Effect.promise(() => NodeFSP.mkdir(folder));
      yield* Effect.promise(() => NodeFSP.writeFile(broken, "invalid"));
      expect(yield* save({ ...normal, dir })).toBe(false);
      expect(yield* save({ ...normal, dir: broken })).toBe(false);
      expect(yield* Effect.promise(() => NodeFSP.readFile(broken, "utf8"))).toBe("invalid");
      expect(yield* files(dir)).toHaveLength(1);
    }),
);

it.effect(
  "rejects source-only fields, local references, secrets, malformed bytes and forged MIME labels on both sides",
  () =>
    Effect.gen(function* () {
      const dir = yield* temp;
      const secret = "API_KEY=" + "abc123".repeat(4);
      const credentials = content(Buffer.from(secret));
      const withSource = { ...image, source: { path: "/Users/owner/private" } };
      const invalid: PersonalContinuationDraft[] = [
        { prompt: " ", attachments: [] },
        ...[
          "file:///tmp/private",
          "~/note.txt",
          "/Users/owner/private",
          "@dir/private.txt",
          "$localSkill",
          "![Trip](./itinerary.png)",
          "~~/tmp/itinerary.png~~",
          "[link](https://persi.dev)/tmp/after.png",
          "[x](https://example.org)~~/tmp/a.png~~",
          "~~%2Ftmp%2Fhotel.png~~",
          "~~`photo.png`~~",
          "`\\tmp\\itinerary.png#map`",
          "`\\etc\\hosts`",
          "`\\etc\\hosts?color=blue`",
          "See `\\var/log\\today:3–5`",
          "```text\n\\tmp\\itinerary.png#map\n\\etc\\hosts\n```",
          "~~~plain\n\\etc\\ho\u200Bsts\n~~~",
          "`{README,LICENSE}`",
          "`{dist,output}/`",
          "`trip-{01..03}.pdf`",
          "`docs/` and `plans-?.png`",
          "`plan.pdf:10 – 15`",
          "`CODEOWNERS`",
          "[link](https://example.org/Travel%20photos/file.jpg)`\\etc\\hosts`",
          "[link](https://example.org/Travel%20photos/file.jpg)/tmp/after.png",
          "[~~/tmp/label.png~~](https://example.org/Travel%20photos/file.jpg)",
          "https://example.org/Travel%20photos/file.jpg ![local](./trip.png)",
          "https://example.org@localhost/photos/a%20b/c.jpg",
          "https://[::1]/photos/a%20b/c.jpg",
          "http://127.1/photos/a%20b/c.jpg",
          "//cdn.example.org/Travel%20photos/file.jpg(/tmp/after.png)",
          "//cdn.example.org/Travel%20photos/file.jpg~~C:\\+photos\\@today.png~~",
          "http://2130706433/photos/a%20b/c.jpg",
          "https://%31%32%37.0.0.1/photos/a%20b/c.jpg",
          "https://example.org![trip](studio-context://v1/image/image_" +
            imageId +
            ")/tmp/separate.png",
          "![~~/tmp/label.png~~](studio-context://v1/image/image_" + imageId + ")",
          "[notes](file%3A%2F%2F%2FUsers%2Fme%2Fnotes.txt)",
          "[Assistant quote](studio-citation://v1/abc)",
          secret,
          "[link](studio-context://v1/image/image_" + imageId + ")",
          "![image](studio-context://v1/image/image_" + fileId + ")",
          "studio-context://v1/image/missing",
        ].map((value) => ({ ...draft, prompt: value })),
        { prompt: "Photo", attachments: [withSource] },
        { prompt: "Photo", attachments: [image, { ...text, id: imageId }] },
        ...[
          { ...image, id: "../source" },
          { ...image, id: "old-handle" },
          { ...image, name: "/Users/owner/secret.png" },
          { ...image, name: secret },
          { ...image, mimeType: "image/jpeg" },
          { ...image, dataBase64: image.dataBase64 + "=" },
          { ...image, sizeBytes: image.sizeBytes + 1 },
          { ...image, ...credentials },
          { ...text, ...credentials },
          { ...text, mimeType: "application/pdf", ...credentials },
          { ...text, ...content(Buffer.from([255, 254, 0])) },
          { ...text, sizeBytes: COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES + 1 },
        ].map((attachment) => ({ prompt: "Review this", attachments: [attachment] })),
      ];
      for (const entry of invalid) {
        expect((yield* Effect.flip(validate(entry))).code).toBe("invalid");
        expect((yield* Effect.flip(save({ ...normal, dir, draft: entry }))).code).toBe("invalid");
      }
      expect(yield* files(dir)).toEqual([]);
    }),
);

it.effect("keeps external URLs, encoded path segments and queries editable on the target", () =>
  Effect.gen(function* () {
    const dir = yield* temp;
    const prompt = [
      "https://example.org/media/Travel%20photos/file.jpg",
      "[Map](https://example.org/media/Travel%20photos/file.jpg?src=one/two.png&q=two%20words)",
      "![Photo](https://example.org/%2e%2e/x.png)",
      "https://example.org/trip?next=%2Fphotos%2Fnew.jpg&room=102",
      "`/compact` or `run.ts`",
    ].join("\n");
    const portable = { prompt, attachments: [] };
    yield* validate(portable);
    expect(yield* save({ ...normal, dir, draft: portable })).toBe(true);
    const restored = yield* makeComposerDrafts(dir).get({ key });
    expect(restored.draft?.prompt).toBe(prompt);
  }),
);

it.effect("allows plain text and actual portable documents with no embedded context link", () =>
  Effect.gen(function* () {
    const dir = yield* temp;
    yield* validate({
      ...draft,
      prompt: prompt + " ~~Maybe~~ [Sunday](https://example.org/map.png)",
    });
    const simple = { prompt: "How much would $20 buy?", attachments: [] };
    yield* validate(simple);
    expect(yield* save({ ...normal, dir, draft: simple })).toBe(true);
    const { draft: restored } = yield* makeComposerDrafts(dir).get({ key });
    expect(restored?.prompt).toBe(simple.prompt);
    yield* validate({
      prompt: "See the book",
      attachments: [
        {
          ...text,
          name: "book.pdf",
          mimeType: "application/pdf",
          ...content(Buffer.from("%PDF-1.5\n%%EOF")),
        },
      ],
    });
  }),
);

it.effect("limits raw attachment bytes across the entire draft before decoding", () =>
  Effect.gen(function* () {
    const oversized = {
      prompt: "Photos",
      attachments: [{ ...image, sizeBytes: COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES }, text],
    };
    const issue = yield* Effect.flip(validate(oversized));
    expect(issue.message).toContain("25 MiB in total");
  }),
);
