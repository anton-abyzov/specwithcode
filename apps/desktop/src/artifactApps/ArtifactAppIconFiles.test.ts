import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ArtifactAppIconFiles from "./ArtifactAppIconFiles.ts";
import {
  ARTIFACT_APP_ICONS_FOLDER,
  type ArtifactAppIconDrawing,
  artifactAppIconFile,
  pngDimensions,
} from "./ArtifactAppIcons.ts";
import { ArtifactAppInstallerHost } from "./ArtifactAppInstallerHost.ts";
import { ArtifactAppPowersHost } from "./ArtifactAppPowersHost.ts";

const INSTALL_ID = "0123456789abcdef0123456789abcdef";
const ATTACHMENT_ID = "page-11111111-2222-4333-8444-555555555555-html";

function fakePng(size: number): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, size);
  view.setUint32(20, size);
  return bytes;
}

const declaringPage = (icon: Uint8Array) =>
  `<!doctype html><html><head><link rel="apple-touch-icon" data-artifact-icon href="data:image/png;base64,${Buffer.from(icon).toString("base64")}"></head><body>Timer</body></html>`;

interface Setup {
  readonly platform: NodeJS.Platform;
  /** The page file's contents; none means the page is not on this machine. */
  readonly page?: string;
  readonly pageEnvironment?: string;
  /** The kernel release; macOS 26 is Darwin 25. */
  readonly release?: string;
  /** Drawings that fail: "image" fails only a declared image, "all" every drawing. */
  readonly failing?: "image" | "all";
}

const withService = <A, E>(
  setup: Setup,
  body: (input: {
    readonly service: ArtifactAppIconFiles.ArtifactAppIconFiles["Service"];
    readonly drawings: Array<ArtifactAppIconDrawing>;
    readonly stateDir: string;
    readonly fileSystem: FileSystem.FileSystem;
    readonly path: Path.Path;
  }) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "studio-desktop-artifact-app-icons-test-",
    });
    const stateDir = path.join(directory, "state");
    const attachmentsDir = path.join(directory, "attachments");
    yield* fileSystem.makeDirectory(attachmentsDir, { recursive: true });
    if (setup.page !== undefined) {
      yield* fileSystem.writeFileString(
        path.join(attachmentsDir, `${ATTACHMENT_ID}.html`),
        setup.page,
      );
    }
    const drawings: Array<ArtifactAppIconDrawing> = [];
    const layer = ArtifactAppIconFiles.layer(stateDir, setup.release ?? "24.6.0").pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(ArtifactAppInstallerHost)({
            platform: setup.platform,
            displayName: "SpecWithCode",
            scheme: "studio",
            bundleIdPrefix: "com.specweave.studio",
            appUserModelId: "com.specweave.studio",
            linuxApplicationsDir: "/nowhere/applications",
            windowsExecutable: { path: "C:\\SpecWithCode.exe", leadingArgs: [] },
            appShim: Option.none(),
            renderIcon: (drawing) =>
              Effect.sync(() => {
                drawings.push(drawing);
                const fails =
                  setup.failing === "all" || (setup.failing === "image" && drawing.image !== null);
                return fails
                  ? Option.none()
                  : Option.some(new Map(drawing.sizes.map((size) => [size, fakePng(size)])));
              }),
          }),
          Layer.mock(ArtifactAppPowersHost)({
            platform: setup.platform,
            localPages: Effect.succeed(
              Option.some({
                environmentId: setup.pageEnvironment ?? "environment-1",
                attachmentsDir,
              }),
            ),
          }),
        ),
      ),
    );
    const service = Context.get(
      yield* Layer.build(layer),
      ArtifactAppIconFiles.ArtifactAppIconFiles,
    );
    return yield* body({ service, drawings, stateDir, fileSystem, path });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const page = {
  installId: INSTALL_ID,
  name: "pomodoro timer",
  environmentId: "environment-1",
  threadId: "thread-1",
  title: "Pomodoro timer",
  attachmentId: ATTACHMENT_ID,
};

describe("ArtifactAppIconFiles", () => {
  it.effect("draws the letter on macOS and returns an icns, writing no file", () =>
    withService({ platform: "darwin", page: "<html><head></head></html>" }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare(page);
        assert.equal(icon.source, "letter");
        assert.equal(input.drawings.length, 1);
        assert.equal(input.drawings[0]?.letter, "P");
        assert.isNull(input.drawings[0]?.image ?? null);
        assert.equal(input.drawings[0]?.shape, "squircle");
        assert.isTrue(Option.isSome(icon.icns));
        const icns = Option.getOrThrow(icon.icns);
        assert.equal(String.fromCharCode(...icns.subarray(0, 4)), "icns");
        assert.isTrue(Option.isNone(icon.iconPath));
        assert.isFalse(
          yield* input.fileSystem.exists(
            input.path.join(input.stateDir, ARTIFACT_APP_ICONS_FOLDER),
          ),
        );
      }),
    ),
  );

  it.effect("draws a full square the system masks on macOS 26 and later", () =>
    withService({ platform: "darwin", release: "25.1.0" }, (input) =>
      Effect.gen(function* () {
        yield* input.service.prepare(page);
        assert.equal(input.drawings[0]?.shape, "full");
      }),
    ),
  );

  it.effect("draws the icon the page declares", () =>
    withService({ platform: "darwin", page: declaringPage(fakePng(180)) }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare(page);
        assert.equal(icon.source, "page");
        assert.match(input.drawings[0]?.image ?? "", /^data:image\/png;base64,/);
      }),
    ),
  );

  it.effect("falls back to the letter when the declared image cannot be drawn", () =>
    withService(
      { platform: "darwin", page: declaringPage(fakePng(180)), failing: "image" },
      (input) =>
        Effect.gen(function* () {
          const icon = yield* input.service.prepare(page);
          assert.equal(icon.source, "letter");
          assert.equal(input.drawings.length, 2);
          assert.isNull(input.drawings[1]?.image ?? null);
        }),
    ),
  );

  it.effect("never reads a page that belongs to another machine", () =>
    withService(
      { platform: "darwin", page: declaringPage(fakePng(180)), pageEnvironment: "elsewhere" },
      (input) =>
        Effect.gen(function* () {
          const icon = yield* input.service.prepare(page);
          assert.equal(icon.source, "letter");
        }),
    ),
  );

  it.effect("gives no icon when nothing can be drawn", () =>
    withService({ platform: "win32", failing: "all" }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare(page);
        assert.deepStrictEqual(icon, {
          source: "none",
          icns: Option.none(),
          iconPath: Option.none(),
        });
      }),
    ),
  );

  it.effect("writes a Windows ico in the private icons folder", () =>
    withService({ platform: "win32" }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare(page);
        const expected = artifactAppIconFile(input.path, input.stateDir, INSTALL_ID, "win32");
        assert.equal(Option.getOrNull(icon.iconPath), expected);
        assert.equal(input.drawings[0]?.shape, "rounded");
        const ico = yield* input.fileSystem.readFile(expected ?? "");
        const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
        assert.equal(view.getUint16(2, true), 1);
        assert.isAbove(view.getUint16(4, true), 0);
      }),
    ),
  );

  it.effect("writes a 512 px Linux png in the private icons folder", () =>
    withService({ platform: "linux" }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare(page);
        const png = yield* input.fileSystem.readFile(Option.getOrThrow(icon.iconPath));
        assert.deepStrictEqual(pngDimensions(png), { width: 512, height: 512 });
      }),
    ),
  );

  it.effect("marks an install once and forgets every file on uninstall", () =>
    withService({ platform: "linux" }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare(page);
        assert.isFalse(yield* input.service.marked(INSTALL_ID));
        yield* input.service.mark(INSTALL_ID, icon.source);
        assert.isTrue(yield* input.service.marked(INSTALL_ID));
        const marker = yield* input.fileSystem.readFileString(
          input.path.join(input.stateDir, ARTIFACT_APP_ICONS_FOLDER, `${INSTALL_ID}.json`),
        );
        assert.deepStrictEqual(JSON.parse(marker), { version: 1, source: "letter" });
        yield* input.service.forget(INSTALL_ID);
        assert.isFalse(yield* input.service.marked(INSTALL_ID));
        assert.isFalse(yield* input.fileSystem.exists(Option.getOrThrow(icon.iconPath)));
      }),
    ),
  );

  it.effect("refuses an install id that is not one", () =>
    withService({ platform: "linux" }, (input) =>
      Effect.gen(function* () {
        const icon = yield* input.service.prepare({ ...page, installId: "../../escape" });
        assert.equal(icon.source, "none");
        assert.equal(input.drawings.length, 0);
        // Never migrated, never written: a bad id counts as done.
        assert.isTrue(yield* input.service.marked("../../escape"));
      }),
    ),
  );
});
