import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import type * as ArtifactAppIconFiles from "./ArtifactAppIconFiles.ts";
import type * as ArtifactAppInstaller from "./ArtifactAppInstaller.ts";
import { harness, input, withHome } from "./artifactAppInstallerTestHarness.ts";

const STOCK = new TextEncoder().encode("icns-stock-icon-of-the-app");
const OWN = new TextEncoder().encode("icns-the-page-s-own-icon");

const shimConfig = (
  loaderPath: string,
  hostAppPath = "/Applications/SpecWithCode.app",
): ArtifactAppInstaller.ArtifactAppShimConfig => ({
  loaderPath,
  hostAppPath,
  hostBundleId: "com.specweave.studio",
  serverName: "com.specweave.studio.artifact-apps",
  minimumSystemVersion: "13.0",
});

// Windows paths do not exist on the test host: a path in `onDisk` counts as on disk and
// none as a link; everything else is the real private test home.
const windowsDisk = (real: FileSystem.FileSystem, onDisk: ReadonlySet<string>) => {
  const windows = (path: string) => path.startsWith("C:\\");
  return FileSystem.makeNoop({
    ...real,
    exists: (path) => (windows(path) ? Effect.succeed(onDisk.has(path)) : real.exists(path)),
    readLink: (path) =>
      windows(path)
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method: "readLink",
              pathOrDescriptor: path,
            }),
          )
        : real.readLink(path),
    makeDirectory: (path, options) =>
      windows(path) ? Effect.void : real.makeDirectory(path, options),
    chmod: (path, mode) => (windows(path) ? Effect.void : real.chmod(path, mode)),
  });
};

const ownIcon = (iconPath?: string): ArtifactAppIconFiles.ArtifactAppIcon => ({
  source: "letter",
  icns: iconPath === undefined ? Option.some(OWN) : Option.none(),
  iconPath: Option.fromNullishOr(iconPath),
});

const macSetup = (fileSystem: FileSystem.FileSystem, path: Path.Path, home: string) =>
  Effect.gen(function* () {
    const loaderPath = path.join(home, "app_shim_loader");
    yield* fileSystem.writeFileString(loaderPath, "MACH-O LOADER");
    const icns = path.join(home, "stock.icns");
    yield* fileSystem.writeFile(icns, STOCK);
    const bundle = path.join(home, "Applications", "SpecWithCode Apps", "Morning dashboard.app");
    const bundleIcon = path.join(bundle, "Contents", "Resources", "AppIcon.icns");
    return { appShim: shimConfig(loaderPath), icns, bundleIcon, loaderPath };
  });

describe("ArtifactAppInstaller page icons", () => {
  it.effect("puts the page's own icon in a new macOS bundle before it is signed", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const mac = yield* macSetup(fileSystem, path, home);
        const h = yield* harness(
          { platform: "darwin", appShim: mac.appShim, icns: mac.icns, fileSystem, icon: ownIcon() },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        assert.deepEqual(yield* fileSystem.readFile(mac.bundleIcon), OWN);
        assert.equal(h.calls.bundlesNoted.length, 1);
        assert.deepEqual(h.icons.prepared, [result.app.installId]);
        assert.deepEqual(h.icons.marks, [{ installId: result.app.installId, source: "letter" }]);
        assert.equal(h.calls.codesigned.length, 1);
        assert.isTrue(Option.isSome(yield* h.shimRecords.get(result.app.installId)));
      }),
    ),
  );

  it.effect("keeps the app's icon when the page's could not be drawn", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const mac = yield* macSetup(fileSystem, path, home);
        const h = yield* harness(
          { platform: "darwin", appShim: mac.appShim, icns: mac.icns, fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        assert.deepEqual(yield* fileSystem.readFile(mac.bundleIcon), STOCK);
        // Marked all the same, so the next start does not try again and again.
        assert.deepEqual(h.icons.marks, [{ installId: result.app.installId, source: "none" }]);
      }),
    ),
  );

  it.effect("leaves no icon behind when the install fails, and none after uninstall", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const mac = yield* macSetup(fileSystem, path, home);
        const failing = yield* harness(
          {
            platform: "darwin",
            appShim: mac.appShim,
            fileSystem,
            icon: ownIcon(),
            cdHashFails: true,
          },
          home,
          recordsPath,
        );
        assert.equal((yield* failing.installer.install(input)).status, "failed");
        assert.deepEqual(failing.icons.marks, []);
        assert.deepEqual(failing.icons.forgotten, failing.icons.prepared);

        const h = yield* harness(
          { platform: "darwin", appShim: mac.appShim, fileSystem, icon: ownIcon() },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(h.icons.forgotten, [result.app.installId]);
      }),
    ),
  );

  it.effect("gives an older macOS launcher its own icon once, at the next start", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const mac = yield* macSetup(fileSystem, path, home);
        // Installed by a build whose launchers all carried the app's icon.
        const before = yield* harness(
          { platform: "darwin", appShim: mac.appShim, icns: mac.icns, fileSystem },
          home,
          recordsPath,
        );
        const result = yield* before.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        const oldHash = Option.getOrThrow(
          yield* before.shimRecords.get(result.app.installId),
        ).cdHash;

        const after = yield* harness(
          {
            platform: "darwin",
            appShim: mac.appShim,
            icns: mac.icns,
            fileSystem,
            icon: ownIcon(),
            iconsUnmarked: true,
          },
          home,
          recordsPath,
        );
        const replaced = yield* after.installer.upgradeLaunchers;
        assert.deepEqual(yield* fileSystem.readFile(mac.bundleIcon), OWN);
        assert.deepEqual(after.icons.marks, [
          { installId: result.app.installId, source: "letter" },
        ]);
        // Finder and the Dock are told the bundle at that path changed.
        assert.equal(after.calls.bundlesNoted.length, 1);
        // Re-signed and its hash recorded again; a shim already running keeps the old one.
        assert.equal(after.calls.codesigned.length, 1);
        assert.deepEqual(after.calls.cdHashReads.slice(0, 1), after.calls.codesigned);
        assert.isTrue(Option.isSome(yield* after.shimRecords.get(result.app.installId)));
        assert.deepEqual([...replaced], [[result.app.installId, oldHash]]);
        // The ownership check never looked at the icon: the install still opens.
        assert.isTrue(yield* after.installer.launch(result.app.installId));

        // Once is enough.
        yield* after.installer.upgradeLaunchers;
        assert.equal(after.calls.codesigned.length, 1);
        assert.deepEqual(after.icons.prepared, [result.app.installId]);
      }),
    ),
  );

  it.effect("carries the page's icon over when a launcher is rebuilt for a moved app", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const mac = yield* macSetup(fileSystem, path, home);
        const before = yield* harness(
          { platform: "darwin", appShim: mac.appShim, icns: mac.icns, fileSystem, icon: ownIcon() },
          home,
          recordsPath,
        );
        const result = yield* before.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);

        const after = yield* harness(
          {
            platform: "darwin",
            appShim: shimConfig(mac.loaderPath, "/Applications/Moved/SpecWithCode.app"),
            icns: mac.icns,
            fileSystem,
          },
          home,
          recordsPath,
        );
        yield* after.installer.upgradeLaunchers;
        assert.equal(after.calls.codesigned.length, 1);
        assert.deepEqual(yield* fileSystem.readFile(mac.bundleIcon), OWN);
        assert.deepEqual(after.icons.prepared, []);
      }),
    ),
  );

  it.effect("points a Windows shortcut at the page's own icon", () =>
    withHome(({ home, recordsPath }) =>
      Effect.gen(function* () {
        const iconPath = "C:\\Users\\alice\\AppData\\Roaming\\SpecWithCode\\icons\\page.ico";
        const h = yield* harness({ platform: "win32", icon: ownIcon(iconPath) }, home, recordsPath);
        const result = yield* h.installer.install(input);
        assert.equal(result.status, "installed");
        assert.isAbove(h.calls.shortcuts.length, 0);
        for (const shortcut of h.calls.shortcuts) {
          assert.equal(shortcut.options.icon, iconPath);
        }
      }),
    ),
  );

  it.effect("gives an older Windows shortcut its icon at the next start", () =>
    withHome(({ home, recordsPath, fileSystem }) =>
      Effect.gen(function* () {
        const iconPath = "C:\\Users\\alice\\AppData\\Roaming\\SpecWithCode\\icons\\page.ico";
        const onDisk = new Set<string>();
        const h = yield* harness(
          {
            platform: "win32",
            icon: ownIcon(iconPath),
            iconsUnmarked: true,
            fileSystem: windowsDisk(fileSystem, onDisk),
          },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        for (const shortcut of h.calls.shortcuts) onDisk.add(shortcut.path);
        // As if installed before pages had icons of their own.
        h.icons.marks.splice(0);
        const written = h.calls.shortcuts.length;
        yield* h.installer.upgradeLaunchers;
        const rewritten = h.calls.shortcuts.slice(written);
        assert.isAbove(rewritten.length, 0);
        for (const shortcut of rewritten) assert.equal(shortcut.options.icon, iconPath);
        assert.deepEqual(h.icons.marks, [{ installId: result.app.installId, source: "letter" }]);
        yield* h.installer.upgradeLaunchers;
        assert.equal(h.calls.shortcuts.length, written + rewritten.length);
      }),
    ),
  );

  it.effect("tries an older Windows shortcut again at the next start when Windows refused it", () =>
    withHome(({ home, recordsPath, fileSystem }) =>
      Effect.gen(function* () {
        const iconPath = "C:\\Users\\alice\\AppData\\Roaming\\SpecWithCode\\icons\\page.ico";
        const onDisk = new Set<string>();
        const h = yield* harness(
          {
            platform: "win32",
            icon: ownIcon(iconPath),
            iconsUnmarked: true,
            fileSystem: windowsDisk(fileSystem, onDisk),
          },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        for (const shortcut of h.calls.shortcuts) onDisk.add(shortcut.path);
        h.icons.marks.splice(0);
        h.calls.shortcutsFail = true;
        yield* h.installer.upgradeLaunchers;
        assert.deepEqual(h.icons.marks, []);
        h.calls.shortcutsFail = false;
        const written = h.calls.shortcuts.length;
        yield* h.installer.upgradeLaunchers;
        assert.isAbove(h.calls.shortcuts.length, written);
        assert.deepEqual(h.icons.marks, [{ installId: result.app.installId, source: "letter" }]);
      }),
    ),
  );

  it.effect("keeps an icon changed in Finder on an older macOS launcher", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const mac = yield* macSetup(fileSystem, path, home);
        const before = yield* harness(
          { platform: "darwin", appShim: mac.appShim, icns: mac.icns, fileSystem },
          home,
          recordsPath,
        );
        const result = yield* before.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        const bundle = path.join(
          home,
          "Applications",
          "SpecWithCode Apps",
          "Morning dashboard.app",
        );
        // What Finder writes when someone pastes an icon in Get Info.
        yield* fileSystem.writeFileString(path.join(bundle, "Icon\r"), "");
        const after = yield* harness(
          {
            platform: "darwin",
            appShim: mac.appShim,
            icns: mac.icns,
            fileSystem,
            icon: ownIcon(),
            iconsUnmarked: true,
          },
          home,
          recordsPath,
        );
        yield* after.installer.upgradeLaunchers;
        assert.equal(after.calls.codesigned.length, 0);
        assert.deepEqual(after.icons.prepared, []);
        assert.deepEqual(after.icons.marks, [{ installId: result.app.installId, source: "kept" }]);
        assert.deepEqual(yield* fileSystem.readFile(mac.bundleIcon), STOCK);
      }),
    ),
  );

  it.effect("rewrites an older Linux entry's Icon line and keeps it this install's", () =>
    withHome(({ home, recordsPath, fileSystem }) =>
      Effect.gen(function* () {
        const before = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* before.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        const entryPath = `${home}/.local/share/applications/specwithcode-app-${result.app.installId}.desktop`;
        assert.include(
          yield* fileSystem.readFileString(entryPath),
          "Icon=/opt/SpecWithCode/icon.png",
        );

        const iconPath = `${home}/state/artifact-app-icons/${result.app.installId}.png`;
        const after = yield* harness(
          { platform: "linux", fileSystem, icon: ownIcon(iconPath), iconsUnmarked: true },
          home,
          recordsPath,
        );
        yield* after.installer.upgradeLaunchers;
        const entry = yield* fileSystem.readFileString(entryPath);
        assert.include(entry, `Icon=${iconPath}`);
        assert.notInclude(entry, "/opt/SpecWithCode/icon.png");
        assert.isAbove(after.calls.refreshed.length, 0);
        assert.deepEqual(after.icons.marks, [
          { installId: result.app.installId, source: "letter" },
        ]);
        assert.isTrue(yield* after.installer.launch(result.app.installId));
      }),
    ),
  );

  it.effect("leaves a Linux entry changed by hand alone", () =>
    withHome(({ home, recordsPath, fileSystem }) =>
      Effect.gen(function* () {
        const before = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* before.installer.install(input);
        if (result.status !== "installed") return assert.fail(result.status);
        const entryPath = `${home}/.local/share/applications/specwithcode-app-${result.app.installId}.desktop`;
        const changed = (yield* fileSystem.readFileString(entryPath)).replace(
          /^Exec=.*$/m,
          "Exec=/usr/bin/something-else",
        );
        yield* fileSystem.writeFileString(entryPath, changed);
        const after = yield* harness(
          { platform: "linux", fileSystem, icon: ownIcon(`${home}/x.png`), iconsUnmarked: true },
          home,
          recordsPath,
        );
        yield* after.installer.upgradeLaunchers;
        assert.equal(yield* fileSystem.readFileString(entryPath), changed);
        assert.deepEqual(after.icons.prepared, []);
        assert.deepEqual(after.icons.marks, []);
      }),
    ),
  );
});
