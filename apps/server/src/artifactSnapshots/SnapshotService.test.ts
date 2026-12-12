// @effect-diagnostics nodeBuiltinImport:off -- the stored page's hash is checked with node:crypto.
import * as NodeCrypto from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId } from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import { createAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as SnapshotService from "./SnapshotService.ts";
import * as SnapshotStore from "./SnapshotStore.ts";

const PROJECT = ProjectId.make("project-snapshots");
const THREAD = ThreadId.make("thread-snapshots");
// A made-up home: the stored page must never carry the real one.
const HOME = "/Users/ann";

const layerConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "snapshot-service-test-",
}).pipe(Layer.provideMerge(NodeServices.layer));

const layerFiles = WorkspaceFileSystem.layer.pipe(
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer))),
);

/** The service over a fresh state folder and one project folder; the browser-backed renderer is not needed. */
const withService = <A, E>(
  body: (
    service: SnapshotService.SnapshotService["Service"],
    folders: { readonly project: string; readonly state: ServerConfig.ServerConfig["Service"] },
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const project = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "snap-proj-" }));
    const service = yield* SnapshotService.make({ homeDirs: [HOME] }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.effect(
            SnapshotStore.SnapshotStore,
            SnapshotStore.make({ maxSnapshots: 10, maxTotalBytes: 64 * 1024 * 1024 }),
          ),
          HtmlRender.layer.pipe(
            Layer.provide(
              Layer.succeed(
                PreviewBrowser.PreviewBrowser,
                PreviewBrowser.PreviewBrowser.of({
                  executable: Effect.die("Snapshot creation must never launch a browser."),
                  installed: Effect.succeed(Option.none()),
                }),
              ),
            ),
          ),
          Layer.succeed(
            ProjectStore.ProjectStoreV2,
            ProjectStore.ProjectStoreV2.of({
              get: (projectId: ProjectId) =>
                Effect.succeed(
                  projectId === PROJECT
                    ? Option.some({ workspaceRoot: project, deletedAt: null })
                    : Option.none(),
                ),
            } as never),
          ),
          layerFiles,
        ),
      ),
    );
    return yield* body(service, { project, state: yield* ServerConfig.ServerConfig });
  }).pipe(Effect.scoped, Effect.provide(layerConfig));

const writeFile = (file: string, contents: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  });

/** A page an agent showed with html_render, stored as the thread's attachment. */
const publishPage = (state: ServerConfig.ServerConfig["Service"], html: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const attachmentId = createAttachmentId(THREAD, "html")!;
    const file = path.join(state.attachmentsDir, `${attachmentId}.html`);
    yield* writeFile(file, html);
    return { attachmentId, file };
  });

const storedPage = (state: ServerConfig.ServerConfig["Service"], id: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    return yield* (yield* FileSystem.FileSystem).readFileString(
      path.join(state.artifactSnapshotsDir, id, "page.html"),
    );
  });

describe("SnapshotService", () => {
  it("removes fully encoded home paths and Windows drive variants", () => {
    expect(
      SnapshotService.replaceHomePaths(
        "%2FUsers%2FAnn%20Lee%2Fpic c:\\Users\\Ann\\pic c%3a%5cUsers%5cAnn%5cpic",
        ["/Users/Ann Lee", "C:\\Users\\Ann"],
      ),
    ).toEqual({ html: "~%2Fpic ~\\pic ~%5cpic", replaced: 3 });
  });

  it("scrubs encoded and forward-slash home paths before storage", () => {
    expect(
      SnapshotService.replaceHomePaths("file:///Users/Ann%20Lee/a file:///C:/Users/Ann%20Lee/b", [
        "/Users/Ann Lee",
        "C:\\Users\\Ann Lee",
      ]),
    ).toEqual({ html: "file://~/a file:///~/b", replaced: 2 });
  });

  it.effect("reads beyond the preview cap and only inlines images from the project", () =>
    withService((service, { project, state }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const image = path.join(project, "image.png");
        const other = yield* fs.makeTempDirectoryScoped({ prefix: "outside-project-" });
        const external = path.join(other, "private.png");
        const alias = path.join(project, "alias.png");
        const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
        yield* fs.writeFile(image, png);
        yield* fs.writeFile(external, png);
        yield* fs.symlink(external, alias);
        const file = path.join(project, "page.html");
        const create = () =>
          service.create({
            source: { kind: "project-file", projectId: PROJECT, path: "page.html" },
          });
        for (const src of [external, alias]) {
          yield* writeFile(file, `<img src="${src}">`);
          expect((yield* create().pipe(Effect.flip)).code).toBe("invalid");
        }
        yield* writeFile(file, `<img src="${image}">${"x".repeat(1024 * 1024)}<p>end</p>`);
        const manifest = yield* create();
        const html = yield* storedPage(state, manifest.id);
        expect(html).toContain("data:image/png;base64,");
        expect(html).toContain("<p>end</p>");
        const { excerpt } = yield* service.read({ id: manifest.id });
        expect(Buffer.byteLength(excerpt)).toBe(256 * 1024);
        expect(html.startsWith(excerpt)).toBe(true);
      }),
    ),
  );

  it.effect(
    "freezes an html_render page with home paths replaced and network references counted",
    () =>
      withService((service, { state }) =>
        Effect.gen(function* () {
          const html = [
            `<svg xmlns="http://www.w3.org/2000/svg"></svg>`,
            `<a href="${HOME}/run/login.png">login</a> <a href="${HOME}">home</a>`,
            `<p>/Users/anna/notes.txt</p>`,
            `<script src="https://cdn.example.com/chart.js"></script>`,
            `<img src="//images.example.com/a.png">`,
          ].join("\n");
          const { attachmentId, file } = yield* publishPage(state, html);

          const manifest = yield* service.create({
            source: { kind: "html-render", threadId: THREAD, attachmentId },
            title: "Login run",
          });
          const stored = yield* storedPage(state, manifest.id);

          expect(stored).toContain(`<a href="~/run/login.png">login</a> <a href="~">home</a>`);
          expect(stored).toContain("/Users/anna/notes.txt");
          expect(stored).not.toContain(`${HOME}/`);
          expect(manifest).toMatchObject({
            kind: "page",
            title: "Login run",
            origin: "own",
            source: { threadId: THREAD },
            homePathsReplaced: 2,
            networkReferences: 2,
            byteSize: Buffer.byteLength(stored),
            sha256: NodeCrypto.createHash("sha256").update(stored).digest("hex"),
          });

          // The thread and its page can go; the snapshot stays.
          yield* (yield* FileSystem.FileSystem).remove(file);
          expect((yield* service.read({ id: manifest.id })).manifest).toEqual(manifest);
        }),
      ),
  );

  it.effect("refuses another thread's page and a page over 25 MiB", () =>
    withService((service, { state }) =>
      Effect.gen(function* () {
        const { attachmentId } = yield* publishPage(state, "<p>mine</p>");
        const elsewhere = yield* service
          .create({
            source: { kind: "html-render", threadId: ThreadId.make("thread-other"), attachmentId },
          })
          .pipe(Effect.flip);
        expect(elsewhere.code).toBe("not_found");

        const large = yield* publishPage(state, "x".repeat(25 * 1024 * 1024 + 1));
        const refused = yield* service
          .create({
            source: { kind: "html-render", threadId: THREAD, attachmentId: large.attachmentId },
          })
          .pipe(Effect.flip);
        expect(refused.code).toBe("too_large");
        expect((yield* service.list).snapshots).toEqual([]);
      }),
    ),
  );

  it.effect("freezes a project sheet as its standalone page, without scripts", () =>
    withService((service, { project, state }) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* writeFile(
          path.join(project, ".specweave/artifacts/q3-budget.sheet.json"),
          JSON.stringify({
            title: "Q3 budget",
            tabs: [{ name: "Summary", cells: { A1: "Item" } }],
          }),
        );

        const manifest = yield* service.create({
          source: {
            kind: "project-file",
            projectId: PROJECT,
            path: ".specweave/artifacts/q3-budget.sheet.json",
          },
        });

        expect(manifest).toMatchObject({
          kind: "sheet",
          title: "q3-budget.sheet.json",
          source: { projectId: PROJECT, path: ".specweave/artifacts/q3-budget.sheet.json" },
        });
        const stored = yield* storedPage(state, manifest.id);
        expect(stored).toContain("Q3 budget");
        expect(stored).not.toMatch(/<script/i);
      }),
    ),
  );

  it.effect.each([
    { name: "an absolute path", path: "/etc/page.html", code: "outside_project" },
    { name: "a path that climbs out", path: "../outside.html", code: "outside_project" },
    { name: "a link to the app's own state", path: "state.html", code: "protected" },
  ])("refuses $name", ({ path: relativePath, code }) =>
    withService((service, { project, state }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const secret = path.join(state.stateDir, "leak.html");
        yield* writeFile(secret, "<p>app state</p>");
        yield* fs.symlink(secret, path.join(project, "state.html"));

        const refused = yield* service
          .create({ source: { kind: "project-file", projectId: PROJECT, path: relativePath } })
          .pipe(Effect.flip);

        expect(refused.code).toBe(code);
        expect((yield* service.list).snapshots).toEqual([]);
      }),
    ),
  );

  it.effect("copies a snapshot into the project under a new name, never over a file", () =>
    withService((service, { project, state }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { attachmentId } = yield* publishPage(state, "<h1>Plan</h1>");
        const manifest = yield* service.create({
          source: { kind: "html-render", threadId: THREAD, attachmentId },
          title: "Launch Plan",
        });
        const artifacts = path.join(project, ".specweave/artifacts");
        yield* writeFile(path.join(artifacts, "launch-plan.html"), "<p>the owner's own page</p>");

        const copied = yield* service.copyToProject({ id: manifest.id, projectId: PROJECT });

        expect(copied).toEqual({
          projectId: PROJECT,
          relativePath: ".specweave/artifacts/launch-plan-2.html",
          title: "Launch Plan",
          origin: "own",
        });
        expect(yield* fs.readFileString(path.join(artifacts, "launch-plan.html"))).toBe(
          "<p>the owner's own page</p>",
        );
        expect(yield* fs.readFileString(path.join(project, copied.relativePath))).toBe(
          "<h1>Plan</h1>",
        );
        expect((yield* service.read({ id: manifest.id })).manifest).toEqual(manifest);
      }),
    ),
  );

  it.effect("writes nothing through a linked artifacts folder", () =>
    withService((service, { project, state }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { attachmentId } = yield* publishPage(state, "<h1>Plan</h1>");
        const manifest = yield* service.create({
          source: { kind: "html-render", threadId: THREAD, attachmentId },
        });
        const elsewhere = yield* fs.makeTempDirectoryScoped({ prefix: "snap-elsewhere-" });
        yield* fs.makeDirectory(path.join(project, ".specweave"));
        yield* fs.symlink(elsewhere, path.join(project, ".specweave/artifacts"));

        const refused = yield* service
          .copyToProject({ id: manifest.id, projectId: PROJECT })
          .pipe(Effect.flip);

        expect(refused.code).toBe("outside_project");
        expect(yield* fs.readDirectory(elsewhere)).toEqual([]);
      }),
    ),
  );
});
