// @effect-diagnostics nodeBuiltinImport:off -- independently verify the stored hash and CRC.
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSettings from "../serverSettings.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import {
  CLOUD_LINKED_USER_ID,
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  persistConnectOrigin,
} from "../cloud/config.ts";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import { makeStreamGate } from "./streamGate.ts";
import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { createAttachmentId } from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import {
  SensitivePaths,
  SensitivePathsHomeDirectory,
} from "../workspace/WorkspaceSensitivePaths.ts";
import * as BundleService from "./BundleService.ts";
import * as BundleStore from "./BundleStore.ts";

const projectId = ProjectId.make("synthetic");
const threadId = ThreadId.make("synthetic-thread");
const input = {
  projectId,
  title: "Example",
  items: [{ kind: "path", relativePath: "." }],
} as const;
const config = ServerConfig.layerTest(process.cwd(), { prefix: "bundle-service-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = yield* fs
    .makeTempDirectoryScoped({ prefix: "bundle-project-" })
    .pipe(Effect.flatMap(fs.realPath));
  const state = yield* ServerConfig.ServerConfig;
  const file = path.join(project, "index.html");
  yield* fs.writeFileString(file, "first");
  const store = yield* BundleStore.make({ maxBundles: 10, maxStoreBytes: 1024 * 1024 });
  const deleted = new Set<ThreadId>();
  const opened: string[] = [];
  const revoked: string[] = [];
  const exported: string[] = [];
  const service = yield* BundleService.make({
    identity: { homeDirs: ["/Users/synthetic"], userNames: ["synthetic"] },
    onExported: (id) =>
      Effect.sync(() => {
        exported.push(id);
      }),
    onOpened: async (name) => {
      opened.push(name);
    },
    revokeGrants: (id) =>
      store.list.pipe(
        Effect.map((rows) => {
          expect(rows.some((row) => row.id === id)).toBe(true);
          revoked.push(id);
        }),
      ),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        ServerSecretStore.layer,
        Layer.succeed(SensitivePathsHomeDirectory, project),
        Layer.succeed(BundleStore.BundleStore, store),
        Layer.succeed(
          ProjectStoreV2,
          ProjectStoreV2.of({
            get: (id: ProjectId) =>
              Effect.succeedSome({
                workspaceRoot: id === "personal-no-root" ? null : project,
                deletedAt: null,
                workspaceSettings: { kind: id === projectId ? "code" : "personal" },
              }),
          } as never),
        ),
        Layer.succeed(
          ProjectionStoreV2,
          ProjectionStoreV2.of({
            getThreadShell: (id: ThreadId) =>
              Effect.succeed({
                projectId: id === threadId ? projectId : "other",
                deletedAt: deleted.has(id) ? "deleted" : null,
              }),
          } as never),
        ),
        Layer.succeed(SensitivePaths, {
          isDenied: () => false,
          setProviderHomes: () => undefined,
          setWorktreesDirectories: () => undefined,
          matchesProtectedIdentity: async () => false,
          isProtectedFileIdentity: async () => false,
          isInsideDeniedFolder: () => false,
        }),
      ),
    ),
  );
  return { service, store, fs, file, path, project, state, opened, revoked, deleted, exported };
});

describe("BundleService", () => {
  it.effect("does not warn about a changed key after deleting an own predecessor", () =>
    Effect.gen(function* () {
      const { service } = yield* fixture;
      const { digest } = yield* service.preview(input);
      const first = yield* service.freeze({ ...input, digest });
      const replaces = first.manifest.id;
      const second = yield* service.freeze({ ...input, digest, replaces });
      const id = second.manifest.id;
      expect((yield* service.list).bundles.find((row) => row.id === id)).toMatchObject({
        replaces,
      });
      yield* service.delete({ id: replaces });
      const row = (yield* service.list).bundles.find((row) => row.id === id);
      expect(row).toMatchObject({ senderKeyChanged: false });
      expect(row).not.toHaveProperty("replaces");
      expect((yield* service.get({ id })).senderKeyChanged).toBe(false);
    }).pipe(Effect.provide(config)),
  );
  it.effect("exports, receives and re-exports identical bytes with non-ASCII paths", () =>
    Effect.gen(function* () {
      const { service, fs, path, project } = yield* fixture;
      yield* fs.writeFileString(path.join(project, "café-東京.txt"), "résumé");
      yield* fs.writeFileString(path.join(project, "résumé.md"), "notes");
      yield* fs.writeFileString(path.join(project, "empty.txt"), "");
      yield* fs.makeDirectory(path.join(project, "日本語"));
      yield* fs.writeFileString(path.join(project, "日本語", "file.txt"), "test");
      const preview = yield* service.preview(input);
      const { manifest } = yield* service.freeze({ ...input, digest: preview.digest });
      const alias = yield* fs.makeTempDirectoryScoped();
      const downloads = path.join(alias, "Downloads");
      yield* fs.symlink(project, downloads);
      const output = path.join(downloads, "book.zip");
      yield* service.exportZip({ id: manifest.id, path: output });
      const bytes = yield* fs.readFile(output);
      yield* service.delete({ id: manifest.id });
      const received = yield* service.importZip({ path: output });
      expect(received.manifest).toEqual(manifest);
      expect(received.local.origin).toBe("received");
      yield* service.exportZip({ id: manifest.id, path: output });
      expect(yield* fs.readFile(output)).toEqual(bytes);
      const copy = { id: manifest.id, projectId, folder: "copy", settings: [], dryRun: false };
      expect(
        (yield* service
          .addToProject({ ...copy, projectId: ProjectId.make("personal") })
          .pipe(Effect.flip)).code,
      ).toBe("personal_project");
      yield* service.addToProject(copy);
      expect(yield* fs.readFileString(path.join(project, "copy", "empty.txt"))).toBe("");
      expect(yield* fs.readFileString(path.join(project, "copy", "résumé.md"))).toBe("notes");
      expect(yield* fs.readFileString(path.join(project, "copy", "日本語", "file.txt"))).toBe(
        "test",
      );
      expect(yield* fs.readFileString(path.join(project, "copy", "café-東京.txt"))).toBe("résumé");
    }).pipe(Effect.provide(config)),
  );
  it.effect("scrubs only generated text and exports the exact freeze-time signature twice", () =>
    Effect.gen(function* () {
      const { service, store, fs, path, file, project, state } = yield* fixture;
      yield* fs.remove(file);
      const source =
        '{"title":"/Users/synthetic/Sheet","tabs":[{"name":"Tab","cells":{"A1":"<script>"}}]}';
      yield* fs.writeFileString(path.join(project, "a.sheet.json"), source);
      yield* fs.writeFileString(path.join(project, "b.excalidraw"), "{}");
      const request = {
        ...input,
        title: "/Users/synthetic/Title",
        whiteboards: [
          {
            path: "b.excalidraw",
            pngBase64: "iVBORw0KGgo=",
            svgBase64: Buffer.from(
              "<svg><text>/Users/synthetic/art</text><script>bad</script></svg>",
            ).toString("base64"),
          },
        ],
      };
      const seen = yield* service.preview(request);
      for (const change of [
        { title: "Changed" },
        { whiteboards: [] },
        {
          whiteboards: [
            { ...request.whiteboards[0]!, svgBase64: Buffer.from("<svg/>").toString("base64") },
          ],
        },
      ]) {
        expect(
          (yield* service.freeze({ ...request, ...change, digest: seen.digest }).pipe(Effect.flip))
            .code,
        ).toBe("preview_mismatch");
      }
      const initial = yield* service.preview({ ...input, title: request.title });
      expect(
        (yield* service.freeze({ ...request, digest: initial.digest }).pipe(Effect.flip)).code,
      ).toBe("preview_mismatch");
      const blobs = path.join(state.shareBundlesDir, "blobs");
      for (const shard of yield* fs.readDirectory(blobs)) {
        expect(shard).not.toContain(".staging-");
        expect(yield* fs.readDirectory(path.join(blobs, shard))).toEqual([]);
      }
      expect(yield* fs.readDirectory(path.join(state.shareBundlesDir, "bundles"))).toEqual([]);
      const { manifest } = yield* service.freeze({ ...request, digest: seen.digest });
      expect(manifest.startPage).toBe("index.html");
      expect(manifest.entries).toHaveLength(6);
      expect(manifest.entries.reduce((sum, e) => sum + e.size, 0)).toBe(seen.totalBytes);
      for (const entry of manifest.entries) {
        const bytes = yield* fs.readFile(store.blobPath(entry.sha256)!);
        expect(NodeCrypto.createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
        expect(NodeZlib.crc32(bytes).toString(16).padStart(8, "0")).toBe(entry.crc32);
        const content = new TextDecoder().decode(bytes);
        if (entry.type === "sheet") expect(content).toBe(source);
        if (entry.role === "view" || entry.role === "index" || entry.path.endsWith(".svg")) {
          expect(content).not.toMatch(/<script|Users\/synthetic/);
          expect(content).toContain("~/");
        }
      }
      const signed = yield* fs.readFile(
        path.join(state.shareBundlesDir, "bundles", manifest.id, "persi-share.json"),
      );
      const output = path.join(project, "output.zip");
      const save = service.exportZip({ id: manifest.id, path: output });
      yield* save;
      const first = yield* fs.readFile(output);
      expect(Buffer.from(first).includes(Buffer.from(signed))).toBe(true);
      yield* save;
      expect(yield* fs.readFile(output)).toEqual(first);
    }).pipe(Effect.provide(config)),
  );

  it.effect(
    "previews without storing, freezes one stream per file, lists, reads and revokes before delete",
    () =>
      Effect.gen(function* () {
        const { service, store, fs, path, project, opened, revoked } = yield* fixture;
        yield* fs.writeFileString(path.join(project, ".Env"), "excluded");
        yield* fs.writeFileString(path.join(project, "flagged.txt"), "ghp_" + "a1".repeat(18));
        const preview = yield* service.preview(input);
        expect(preview).toMatchObject({
          count: 1,
          totalBytes: 5,
          files: [{ path: "index.html", type: "page", scan: "checked" }],
        });
        expect((yield* service.list).bundles).toEqual([]);
        expect(opened).toEqual(["flagged.txt", "index.html"]);
        opened.length = 0;
        const detail = yield* service.freeze({
          ...input,
          digest: preview.digest,
          title: "Example",
        });
        expect(opened).toEqual(["flagged.txt", "index.html"]);
        expect(detail.local).toMatchObject({
          origin: "own",
          source: { projectId, items: input.items },
          exclusions: { "secret-name": 1, token: 1 },
          findings: { token: 1 },
          scan: { checked: 1 },
        });
        const { id, entries, startPage } = detail.manifest;
        expect(startPage).toBe("index.html");
        expect(entries).toHaveLength(1);
        expect(yield* fs.readFileString(store.blobPath(entries[0]!.sha256)!)).toBe("first");
        expect(yield* service.get({ id })).toEqual(detail);
        expect((yield* service.list).bundles).toMatchObject([
          { id, projectId, entryCount: 1, totalBytes: 5 },
        ]);
        expect(yield* service.delete({ id })).toEqual({ id });
        expect(revoked).toEqual([id]);
        expect((yield* service.get({ id }).pipe(Effect.flip)).code).toBe("not_found");
      }).pipe(Effect.provide(config)),
  );

  it.effect(
    "refuses a same-size replacement and a new token after confirmation, leaving no blobs",
    () =>
      Effect.gen(function* () {
        const { service, fs, file, state, path } = yield* fixture;
        const { digest } = yield* service.preview(input);
        const replacement = file + ".new";
        yield* fs.writeFileString(replacement, "other");
        yield* fs.rename(replacement, file);
        const freeze = service.freeze({ ...input, title: "Example", digest });
        expect((yield* freeze.pipe(Effect.flip)).code).toBe("preview_mismatch");
        yield* fs.writeFileString(file, "ghp_" + "a1".repeat(18));
        expect((yield* freeze.pipe(Effect.flip)).code).toBe("preview_mismatch");
        expect((yield* service.list).bundles).toEqual([]);
        const blobs = path.join(state.shareBundlesDir, "blobs");
        for (const shard of yield* fs.readDirectory(blobs))
          expect(yield* fs.readDirectory(path.join(blobs, shard))).toEqual([]);
      }).pipe(Effect.provide(config)),
  );

  it.effect.each(["truncated manifest", "version 2", "id mismatch", "truncated local"])(
    "lists and deletes a damaged bundle without blocking another freeze: %s",
    (damage) =>
      Effect.gen(function* () {
        const { service, fs, state, path, store, file, revoked } = yield* fixture;
        const freeze = Effect.gen(function* () {
          const { digest } = yield* service.preview(input);
          return yield* service.freeze({ ...input, digest, title: "Example" });
        });
        const { manifest } = yield* freeze;
        const { id } = manifest;
        const folder = path.join(state.shareBundlesDir, "bundles", id);
        const oldBlob = store.blobPath(manifest.entries[0]!.sha256)!;
        const record = damage === "truncated local" ? "local.json" : "manifest.json";
        const replacement =
          damage === "version 2"
            ? JSON.stringify({ ...manifest, version: 2 })
            : damage === "id mismatch"
              ? JSON.stringify({ ...manifest, id: "a".repeat(32) })
              : "{";
        yield* fs.writeFileString(path.join(folder, record), replacement);
        const totalBytes =
          Number((yield* fs.stat(path.join(folder, "persi-share.json"))).size) +
          Number((yield* fs.stat(path.join(folder, "local.json"))).size) +
          Number((yield* fs.stat(path.join(folder, "manifest.json"))).size);
        expect((yield* service.list).bundles).toEqual([{ id, damaged: true, totalBytes }]);
        expect((yield* service.get({ id }).pipe(Effect.flip)).code).toBe("not_found");
        yield* fs.writeFileString(file, "second");
        const next = yield* freeze;
        expect((yield* service.list).bundles).toHaveLength(2);
        expect(yield* fs.exists(oldBlob)).toBe(true);
        yield* service.delete({ id });
        expect(revoked).toEqual([id]);
        expect(yield* fs.exists(folder)).toBe(false);
        expect(yield* fs.exists(oldBlob)).toBe(false);
        expect(yield* service.get({ id: next.manifest.id })).toEqual(next);
      }).pipe(Effect.provide(config)),
  );

  it.effect.each(["personal", "personal-no-root"])("refuses %s for preview and freeze", (id) =>
    Effect.gen(function* () {
      const { service, opened } = yield* fixture;
      const personal = { ...input, projectId: ProjectId.make(id) };
      expect((yield* service.preview(personal).pipe(Effect.flip)).code).toBe("personal_project");
      expect(
        (yield* service
          .freeze({ ...personal, digest: "0".repeat(64), title: "Example" })
          .pipe(Effect.flip)).code,
      ).toBe("personal_project");
      expect(opened).toEqual([]);
    }).pipe(Effect.provide(config)),
  );

  it.effect("previews a mixed selection with a page from this project and freezes it", () =>
    Effect.gen(function* () {
      const { service, fs, path, state, deleted } = yield* fixture;
      const attachmentId = createAttachmentId(threadId, "html")!;
      yield* fs.makeDirectory(state.attachmentsDir, { recursive: true });
      yield* fs.writeFileString(path.join(state.attachmentsDir, attachmentId + ".html"), "page");
      const page = { kind: "html-render", threadId, attachmentId } as const;
      const mixed = { projectId, title: "Example", items: [...input.items, page] };
      const preview = yield* service.preview(mixed);
      expect(preview).toMatchObject({
        count: 2,
        totalBytes: 9,
        pages: [{ threadId, attachmentId, size: 4 }],
      });
      const frozen = yield* service.freeze({ ...mixed, title: "Example", digest: preview.digest });
      expect(frozen.manifest.entries).toContainEqual(
        expect.objectContaining({ role: "view", path: "page-1.html", size: 4 }),
      );
      yield* fs.writeFileString(path.join(state.attachmentsDir, attachmentId + ".html"), "edit");
      expect(
        (yield* service
          .freeze({ ...mixed, title: "Example", digest: preview.digest })
          .pipe(Effect.flip)).code,
      ).toBe("preview_mismatch");
      expect(
        (yield* service
          .preview({ projectId, items: [page, { ...page, threadId: ThreadId.make("other") }] })
          .pipe(Effect.flip)).code,
      ).toBe("not_found");
      const foreign = { ...mixed, items: [{ ...page, threadId: ThreadId.make("other") }] };
      expect(
        (yield* service.freeze({ ...foreign, digest: preview.digest }).pipe(Effect.flip)).code,
      ).toBe("not_found");
      deleted.add(threadId);
      expect((yield* service.preview(mixed).pipe(Effect.flip)).code).toBe("not_found");
    }).pipe(Effect.provide(config)),
  );
});

it.effect(
  "scans generated pages, preserves owner names, rejects new findings and refuses attachment links",
  () =>
    Effect.gen(function* () {
      const { service, fs, path, state, project } = yield* fixture;
      const attachmentId = createAttachmentId(threadId, "html")!;
      const target = path.join(state.attachmentsDir, attachmentId + ".html");
      yield* fs.makeDirectory(state.attachmentsDir, { recursive: true });
      yield* fs.writeFileString(path.join(project, "PAGE-1.html"), "mine");
      yield* fs.writeFileString(target, "hello");
      const request = {
        ...input,
        items: [...input.items, { kind: "html-render" as const, threadId, attachmentId }],
      };
      const before = yield* service.preview(request);
      expect(before.generated).toMatchObject([{ path: "page-2.html", scan: "checked" }]);
      expect(before.skippedGenerated).toEqual([]);
      expect(before.scan.checked).toBe(3);
      yield* fs.writeFileString(target, "ghp_" + "a1".repeat(18));
      const seen = yield* service.preview(request);
      expect(seen.findings).toMatchObject([
        { path: "page-2.html", finding: "token", included: false },
      ]);
      expect(seen.excluded).toContainEqual({
        path: "page-2.html",
        reason: "token",
        override: "type-name",
      });
      expect(seen.pages).toHaveLength(0);
      expect(
        (yield* service.freeze({ ...request, digest: before.digest }).pipe(Effect.flip)).code,
      ).toBe("preview_mismatch");
      const clean = yield* service.freeze({ ...request, digest: seen.digest });
      expect(clean.manifest.entries.map((e) => e.path)).toEqual(["PAGE-1.html", "index.html"]);
      const allowed = {
        ...request,
        choices: { addBack: [], remove: [], includeFlagged: ["page-2.html"] },
      };
      const preview = yield* service.preview(allowed);
      expect(preview.findings[0]?.included).toBe(true);
      expect(
        (yield* service.freeze({ ...allowed, digest: preview.digest })).manifest.entries,
      ).toHaveLength(3);
      yield* fs.link(target, target + ".other");
      expect((yield* service.preview(request).pipe(Effect.flip)).code).toBe("not_found");
      yield* fs.remove(target);
      yield* fs.symlink(target + ".other", target);
      expect((yield* service.preview(request).pipe(Effect.flip)).code).toBe("not_found");
    }).pipe(Effect.provide(config)),
);
it.effect("abandons staged originals when a generated PNG exceeds the blob quota", () =>
  Effect.gen(function* () {
    const { service, fs, path, state, project, file, opened } = yield* fixture;
    yield* fs.remove(file);
    const name = "board.excalidraw";
    yield* fs.writeFileString(path.join(project, name), "{}");
    const png = Buffer.alloc(1024 * 1024);
    png.write("89504e470d0a1a0a", "hex");
    const request = {
      ...input,
      whiteboards: [
        {
          path: name,
          pngBase64: png.toString("base64"),
          svgBase64: Buffer.from("<svg/>").toString("base64"),
        },
      ],
    };
    const preview = yield* service.preview(request);
    expect(preview.generated?.find((e) => e.path === name + ".png")?.size).toBe(png.length);
    expect(
      (yield* service.freeze({ ...request, digest: preview.digest }).pipe(Effect.flip)).code,
    ).toBe("quota");
    expect(opened).toEqual([name, name]);
    const blobs = path.join(state.shareBundlesDir, "blobs");
    const shards = yield* fs.readDirectory(blobs);
    expect(shards.length).toBeGreaterThan(0);
    for (const shard of shards) {
      expect(shard).toMatch(/^[0-9a-f]{2}$/);
      expect(yield* fs.readDirectory(path.join(blobs, shard))).toEqual([]);
    }
    expect(yield* fs.readDirectory(path.join(state.shareBundlesDir, "bundles"))).toEqual([]);
  }).pipe(Effect.provide(config)),
);
it.effect("uses the configured home and emits exported only on success", () =>
  Effect.gen(function* () {
    const { service, fs, path, project, exported } = yield* fixture;
    const { digest } = yield* service.preview(input);
    const {
      manifest: { id },
    } = yield* service.freeze({ ...input, digest });
    yield* fs.makeDirectory(path.join(project, ".ssh"));
    const error = yield* Effect.flip(
      service.exportZip({ id, path: path.join(project, ".ssh", "book.zip") }),
    );
    expect(error.code).toBe("invalid");
    expect(exported).toEqual([]);
    yield* service.exportZip({ id, path: path.join(project, "book.zip") });
    expect(exported).toEqual([id]);
  }).pipe(Effect.provide(config)),
);
it.effect.skipIf(NodeOS.userInfo().uid <= 0)(
  "distinguishes missing and unreadable rendered pages",
  () =>
    Effect.gen(function* () {
      const { service, fs, path, state } = yield* fixture;
      const attachmentId = createAttachmentId(threadId, "html")!;
      const file = path.join(state.attachmentsDir, attachmentId + ".html");
      const request = {
        ...input,
        items: [{ kind: "html-render" as const, threadId, attachmentId }],
      };
      yield* fs.makeDirectory(state.attachmentsDir, { recursive: true });
      expect((yield* Effect.flip(service.preview(request))).code).toBe("not_found");
      yield* fs.writeFileString(file, "hello");
      yield* fs.chmod(file, 0);
      expect(yield* Effect.flip(service.preview(request))).toMatchObject({
        code: "failed",
        message: "That page could not be read.",
      });
    }).pipe(Effect.provide(config)),
);

it.effect.each([
  ["Docs/a.txt", "docs/b.txt"],
  ["café/a.txt", "cafe\u0301/b.txt"],
  [".CLAUDE/a.json", ".claude/b.json"],
] as const)(
  "reports both folder spellings at preview and freeze for %s and %s",
  ([first, second]) =>
    Effect.gen(function* () {
      const { fs, project, path, service } = yield* fixture;
      const names = [first, second];
      for (const name of names) {
        const target = path.join(project, name);
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* fs.writeFileString(target, "safe");
      }
      const request = {
        ...input,
        items: names.map((relativePath) => ({ kind: "path" as const, relativePath })),
        choices: { addBack: names, remove: [], includeFlagged: [] },
      };
      const { conflict, digest } = yield* service.preview(request);
      expect(conflict?.kind).toBe("folder-spelling");
      expect([conflict?.first, conflict?.second].sort()).toEqual(names.toSorted());
      const error = yield* service.freeze({ ...request, digest }).pipe(Effect.flip);
      expect(error.code).toBe("path_conflict");
      for (const name of names) expect(error.message).toContain(name);
      expect((yield* service.list).bundles).toEqual([]);
    }).pipe(Effect.provide(config)),
);

it.effect.each([
  ".git",
  ".GIT",
  ".gıt",
  "AGENTſ.md",
  ".vſcode",
  "CLAUDE\u200b.md",
  "AGENTS.md",
  ".claude",
  ".codex",
  ".cursor",
  ".CODEX",
  ".Cursor",
  ".agents",
  ".vscode",
  ".VSCode",
])("round trips a signed bundle with title %s through a safe top folder", (title) =>
  Effect.gen(function* () {
    const { service, fs, path, project } = yield* fixture;
    yield* fs.makeDirectory(path.join(project, "Docs"));
    for (const name of ["a.txt", "b.txt"])
      yield* fs.writeFileString(path.join(project, "Docs", name), name);
    yield* fs.writeFileString(path.join(project, "settings.json"), "{}");
    const request = { ...input, title };
    const { digest, conflict } = yield* service.preview(request);
    expect(conflict).toBeNull();
    const { manifest } = yield* service.freeze({ ...request, digest });
    const output = path.join(project, "book.zip");
    yield* service.exportZip({ id: manifest.id, path: output });
    const bytes = yield* fs.readFile(output);
    const archive = Buffer.from(bytes);
    const memberName = archive.toString("utf8", 30, 30 + archive.readUInt16LE(26));
    expect(memberName.split("/")[0]!.toLowerCase()).not.toBe(title.toLowerCase());
    yield* service.delete({ id: manifest.id });
    const received = yield* service.importZip({ path: output });
    expect(received.manifest).toEqual(manifest);
    expect(received.manifest.title).toBe(title);
    yield* service.exportZip({ id: manifest.id, path: output });
    expect(yield* fs.readFile(output)).toEqual(bytes);
  }).pipe(Effect.provide(config)),
);

it.effect("retains a missing-record rollback at startup without following links", () =>
  Effect.gen(function* () {
    const { fs, path, state, project, file } = yield* fixture;
    const root = state.stateDir;
    const old = path.join(root, "share-rollback-aBc123");
    const copy = path.join(old, "copy");
    yield* fs.makeDirectory(copy, { recursive: true });
    yield* fs.writeFileString(path.join(copy, "partial"), "incomplete");
    yield* fs.symlink(project, path.join(copy, "link"));
    const link = path.join(root, "share-rollback-link");
    yield* fs.symlink(project, link);
    const retained = [
      path.join(root, "share-rollback-file"),
      path.join(root, "share-rollback", "keep"),
      path.join(root, "sibling", "share-rollback-nested", "keep"),
    ];
    for (const name of retained) {
      yield* fs.makeDirectory(path.dirname(name), { recursive: true });
      yield* fs.writeFileString(name, "safe");
    }
    const store = yield* BundleStore.make({ maxBundles: 10, maxStoreBytes: 1024 });
    expect(yield* store.list).toEqual([]);
    expect(yield* fs.exists(old)).toBe(false);
    const saved = (yield* fs.readDirectory(root)).filter((name) =>
      name.startsWith("share-retained-"),
    );
    expect(saved).toHaveLength(1);
    const kept = path.join(root, saved[0]!, "copy");
    expect(yield* fs.readFileString(path.join(kept, "partial"))).toBe("incomplete");
    expect(yield* fs.exists(path.join(kept, "link"))).toBe(true);
    expect(yield* fs.readFileString(file)).toBe("first");
    expect(yield* fs.exists(link)).toBe(true);
    for (const name of retained) expect(yield* fs.readFileString(name)).toBe("safe");
  }).pipe(Effect.provide(config)),
);

it.effect("starts the store even when the rollback directory cannot be listed", () =>
  Effect.gen(function* () {
    const { state, file } = yield* fixture;
    const store = yield* BundleStore.make({ maxBundles: 10, maxStoreBytes: 1024 }).pipe(
      Effect.provideService(ServerConfig.ServerConfig, { ...state, stateDir: file }),
    );
    expect(yield* store.list).toEqual([]);
  }).pipe(Effect.provide(config)),
);

it.effect(
  "shares the settings gate, refreshes generations and isolates a failed Connect read",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* migrate;
      yield* sql`INSERT INTO share_events(kind,outcome,at) VALUES ('web_links_toggled','on',0)`;
      const settings = yield* ServerSettings.ServerSettingsService;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const env = yield* ServerEnvironment;
      const first = "https://prod-0123456789abcdef.spec-weave.com",
        second = "https://prod-fedcba9876543210.spec-weave.com";
      yield* secrets.set(CLOUD_LINKED_USER_ID, Buffer.from("fixture"));
      yield* secrets.set(
        CLOUD_ENDPOINT_RUNTIME_CONFIG,
        Buffer.from('{"providerKind":"cloudflare_tunnel","connectorToken":"fixture"}'),
      );
      yield* persistConnectOrigin(first, "link");
      const gate = makeStreamGate();
      let approval = 1;
      let fail = false;
      let reads = 0;
      let unrelated = false,
        slow = false;
      const links = BundleService.linkAccess(
        { ...settings, shareStreamGate: gate, approvedWebLinksEvent: Effect.sync(() => approval) },
        {
          ...secrets,
          get: (name) => {
            reads++;
            if (slow) return TestClock.adjust(2100).pipe(Effect.andThen(secrets.get(name)));
            if (unrelated) {
              unrelated = false;
              return secrets
                .set("fixture-other", Buffer.from("fixture"))
                .pipe(Effect.orDie, Effect.andThen(secrets.get(name)));
            }
            return fail
              ? Effect.fail(
                  new ServerSecretStore.SecretStoreReadError({
                    resource: "fixture",
                    cause: "unavailable",
                  }),
                )
              : secrets.get(name);
          },
        },
        env,
        sql,
      );
      expect(links.gate).toBe(gate);
      expect(yield* links.origin).toBe(first);
      const count = reads;
      expect(count).toBeGreaterThan(0);
      expect(yield* links.origin).toBe(first);
      expect(reads).toBe(count);
      const ticket = yield* gate.register("peer");
      yield* secrets.set(CLOUD_LINKED_USER_ID, Buffer.from("fixture"));
      fail = true;
      expect(yield* links.origin).toBeNull();
      expect(ticket.stopped).toBe(false);
      fail = false;
      expect(yield* links.origin).toBe(first);
      yield* persistConnectOrigin(second, "link");
      expect(yield* links.origin).toBe(second);
      expect(ticket.stopped).toBe(true);
      const peer = yield* gate.register("external");
      unrelated = true;
      yield* TestClock.adjust("2 seconds");
      const before = reads;
      expect(yield* links.origin).toBe(second);
      expect(reads - before).toBeGreaterThan(count);
      yield* TestClock.adjust(2000);
      slow = true;
      expect(yield* links.origin).toBe(second);
      expect(peer.stopped).toBe(false);
      slow = false;
      const afterSlow = reads;
      expect(yield* links.origin).toBe(second);
      expect(reads).toBeGreaterThan(afterSlow);
      const independent = yield* ServerSecretStore.make;
      yield* independent.remove(CLOUD_LINKED_USER_ID);
      yield* TestClock.adjust("2 seconds");
      expect(yield* links.origin).toBeNull();
      expect(peer.stopped).toBe(true);
      yield* secrets.set(CLOUD_LINKED_USER_ID, Buffer.from("fixture"));
      expect(yield* links.origin).toBe(second);
      approval = 2;
      expect(yield* links.origin).toBeNull();
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          ServerSettings.layerTest({ shareWebLinks: true }),
          Layer.mock(ServerEnvironment)({}),
          NodeSqliteClient.layer({ filename: ":memory:" }),
          ServerSecretStore.layer,
        ).pipe(Layer.provideMerge(config)),
      ),
    ),
);
