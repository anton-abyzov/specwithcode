import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as ArtifactAppInstaller from "./ArtifactAppInstaller.ts";
import { assertMode, harness, input, withHome } from "./artifactAppInstallerTestHarness.ts";

describe("ArtifactAppInstaller on macOS", () => {
  it.effect("writes a bundle with the plist, an executable launcher and the app icon", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const icns = path.join(home, "source.icns");
        yield* fileSystem.writeFileString(icns, "ICNS");
        const h = yield* harness({ platform: "darwin", icns }, home, recordsPath);

        const result = yield* h.installer.install(input);
        assert.equal(result.status, "installed");
        if (result.status !== "installed") return;
        const { app } = result;
        assert.match(app.installId, /^[0-9a-f]{32}$/);
        assert.equal(app.name, "Morning dashboard");
        assert.equal(app.title, input.title);
        assert.equal(app.attachmentId, input.attachmentId);
        assert.isFalse(Number.isNaN(Date.parse(app.installedAt)));

        const folder = path.join(home, "Applications", "SpecWithCode Apps");
        const bundle = path.join(folder, "Morning dashboard.app");
        assert.deepEqual((yield* fileSystem.readDirectory(folder)).sort(), [
          "Morning dashboard.app",
        ]);
        yield* assertMode(fileSystem, folder, 0o755);
        const plist = yield* fileSystem.readFileString(path.join(bundle, "Contents/Info.plist"));
        assert.include(plist, `com.specweave.studio.artifactapp.${app.installId}`);
        assert.include(plist, "<string>Morning dashboard</string>");
        const launcher = path.join(bundle, "Contents/MacOS/launcher");
        assert.include(
          yield* fileSystem.readFileString(launcher),
          `exec /usr/bin/open 'studio://app/artifact-app/${app.installId}'`,
        );
        yield* assertMode(fileSystem, launcher, 0o755);
        yield* assertMode(fileSystem, path.join(bundle, "Contents/Info.plist"), 0o644);
        const icon = path.join(bundle, "Contents/Resources/AppIcon.icns");
        assert.equal(yield* fileSystem.readFileString(icon), "ICNS");
        yield* assertMode(fileSystem, icon, 0o644);
        assert.equal(
          yield* fileSystem.readFileString(path.join(bundle, "Contents/PkgInfo")),
          "APPL????",
        );

        // Signed while staged, then moved in; the staging folder is gone.
        assert.equal(h.calls.codesigned.length, 1);
        assert.include(h.calls.codesigned[0]!, "staging");
        assert.deepEqual(
          (yield* fileSystem.readDirectory(path.join(home, "Applications"))).sort(),
          ["SpecWithCode Apps"],
        );

        assert.deepEqual(h.calls.dialogs, [
          ArtifactAppInstaller.artifactAppInstallConfirmation("Morning dashboard"),
        ]);
        assert.deepEqual(h.opened, [app.installId]);
        assert.deepEqual(yield* h.records.list, [app]);
      }),
    ),
  );

  it.effect("asks with Cancel as the default and writes nothing when cancelled", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", answer: 1 }, home, recordsPath);
        const result = yield* h.installer.install(input);
        assert.deepEqual(result, { status: "cancelled" });
        const [dialog] = h.calls.dialogs;
        assert.equal(dialog?.message, "Install Morning dashboard as an app?");
        assert.equal(
          dialog?.detail,
          "It gets its own icon and window and always shows the newest version of this page. It can't reach your files or run programs.",
        );
        assert.deepEqual(dialog?.buttons, ["Install", "Cancel"]);
        assert.equal(dialog?.defaultId, 1);
        assert.equal(dialog?.cancelId, 1);
        assert.isFalse(yield* fileSystem.exists(path.join(home, "Applications")));
        assert.deepEqual(yield* h.records.list, []);
        assert.deepEqual(h.opened, []);
      }),
    ),
  );

  it.effect("says already installed for the same page and focuses its window", () =>
    withHome(({ home, recordsPath }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin" }, home, recordsPath);
        const first = yield* h.installer.install(input);
        assert.equal(first.status, "installed");
        if (first.status !== "installed") return;

        const again = yield* h.installer.install({ ...input, attachmentId: "attachment-2" });
        assert.deepEqual(again, { status: "already-installed", app: first.app });
        assert.equal(h.calls.dialogs.length, 1);
        assert.deepEqual(h.opened, [first.app.installId, first.app.installId]);
      }),
    ),
  );

  it.effect("installs again when the launcher was deleted by hand", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin" }, home, recordsPath);
        const first = yield* h.installer.install(input);
        if (first.status !== "installed") return assert.fail("not installed");
        yield* fileSystem.remove(
          path.join(home, "Applications", "SpecWithCode Apps", "Morning dashboard.app"),
          { recursive: true },
        );
        const second = yield* h.installer.install(input);
        assert.equal(second.status, "installed");
        if (second.status !== "installed") return;
        assert.notEqual(second.app.installId, first.app.installId);
        assert.deepEqual(
          (yield* h.records.list).map((app) => app.installId),
          [second.app.installId],
        );
      }),
    ),
  );

  it.effect("never replaces an app already in the folder", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const folder = path.join(home, "Applications", "SpecWithCode Apps");
        yield* fileSystem.makeDirectory(path.join(folder, "Morning dashboard.app"), {
          recursive: true,
        });
        const h = yield* harness({ platform: "darwin" }, home, recordsPath);
        const result = yield* h.installer.install(input);
        assert.equal(result.status, "installed");
        if (result.status === "installed") assert.equal(result.app.name, "Morning dashboard 2");
      }),
    ),
  );

  it.effect("refuses an apps folder that is a symbolic link or a file", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const applications = path.join(home, "Applications");
        const elsewhere = path.join(home, "elsewhere");
        yield* fileSystem.makeDirectory(applications);
        yield* fileSystem.makeDirectory(elsewhere);
        yield* fileSystem.symlink(elsewhere, path.join(applications, "SpecWithCode Apps"));
        const h = yield* harness({ platform: "darwin" }, home, recordsPath);

        const linked = yield* h.installer.install(input);
        assert.deepEqual(linked, {
          status: "failed",
          message:
            "The SpecWithCode Apps folder is a link or a file, so the page was not installed.",
        });
        assert.deepEqual(yield* fileSystem.readDirectory(elsewhere), []);
        assert.deepEqual(yield* h.records.list, []);
        assert.deepEqual(h.opened, []);

        yield* fileSystem.remove(path.join(applications, "SpecWithCode Apps"));
        yield* fileSystem.writeFileString(path.join(applications, "SpecWithCode Apps"), "");
        const file = yield* h.installer.install(input);
        assert.equal(file.status, "failed");
        assert.deepEqual(yield* h.records.list, []);
      }),
    ),
  );

  it.effect("uninstall moves the bundle to the Trash, forgets it and closes its window", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const bundle = path.join(
          home,
          "Applications",
          "SpecWithCode Apps",
          "Morning dashboard.app",
        );

        assert.isTrue(yield* h.installer.reveal(result.app.installId));
        assert.deepEqual(h.calls.revealed, [bundle]);

        // The person allowed this install some powers, and another install too.
        const version = "thread-1-0f8fad5b-d9cb-469f-a165-70867728950e-html";
        const otherInstall = "f".repeat(32);
        const grant = {
          installId: result.app.installId,
          attachmentId: version,
          sha256: "1".repeat(64),
          powers: ["notifications" as const],
          answeredAt: "2026-11-25T12:00:00.000Z",
        };
        yield* h.grants.record(grant);
        yield* h.grants.record({ ...grant, installId: otherInstall });

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        // Uninstalling forgets this install's grants and nobody else's.
        assert.isTrue(Option.isNone(yield* h.grants.find(result.app.installId, version)));
        assert.isTrue(Option.isSome(yield* h.grants.find(otherInstall, version)));
        // Moved to a random private name and checked there before it goes to the Trash.
        assert.equal(h.calls.trashed.length, 1);
        assert.equal(path.dirname(h.calls.trashed[0]!), path.dirname(bundle));
        assert.match(
          path.basename(h.calls.trashed[0]!),
          new RegExp(
            `^\\.Morning dashboard\\.app\\.removing-${result.app.installId}\\.[0-9a-f]{32}$`,
          ),
        );
        assert.isFalse(yield* fileSystem.exists(bundle));
        assert.deepEqual(yield* h.records.list, []);
        assert.deepEqual(h.closed, [result.app.installId]);

        assert.isFalse(yield* h.installer.uninstall(result.app.installId));
        assert.isFalse(yield* h.installer.reveal(result.app.installId));
        assert.isFalse(yield* h.installer.uninstall("not-an-id"));
      }),
    ),
  );
});

describe("ArtifactAppInstaller with the same title from another thread", () => {
  const folderOf = (home: string, path: { join: (...parts: Array<string>) => string }) =>
    path.join(home, "Applications", "SpecWithCode Apps");
  const ALREADY = "Morning dashboard is already installed.";

  it.effect("offers the installed app first and opens it without writing a launcher", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin" }, home, recordsPath);
        const first = yield* h.installer.install(input);
        if (first.status !== "installed") return assert.fail("not installed");

        // The person keeps the default, Open.
        const other = yield* h.installer.install({ ...input, threadId: "thread-2" });
        assert.deepEqual(other, { status: "already-installed", app: first.app });
        assert.equal(h.calls.dialogs.length, 2);
        assert.deepEqual(
          h.calls.dialogs[1],
          ArtifactAppInstaller.artifactAppAlreadyInstalledChoice("Morning dashboard"),
        );
        assert.equal(h.calls.dialogs[1]!.message, ALREADY);
        assert.deepEqual(h.calls.dialogs[1]!.buttons, [
          "Open Morning dashboard",
          "Install another copy",
          "Cancel",
        ]);
        assert.equal(h.calls.dialogs[1]!.defaultId, 0);
        assert.equal(h.calls.dialogs[1]!.cancelId, 2);
        assert.deepEqual(h.opened, [first.app.installId, first.app.installId]);
        assert.deepEqual(yield* fileSystem.readDirectory(folderOf(home, path)), [
          "Morning dashboard.app",
        ]);
        assert.deepEqual(yield* h.records.list, [first.app]);
      }),
    ),
  );

  it.effect("installs a second copy without asking again, and opens the newest after", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", answers: [0, 1] }, home, recordsPath);
        const first = yield* h.installer.install(input);
        if (first.status !== "installed") return assert.fail("not installed");

        const copy = yield* h.installer.install({ ...input, threadId: "thread-2" });
        if (copy.status !== "installed") return assert.fail("no second copy");
        assert.equal(copy.app.name, "Morning dashboard 2");
        assert.equal(copy.app.threadId, "thread-2");
        assert.deepEqual(
          h.calls.dialogs.map((dialog) => dialog.message),
          ["Install Morning dashboard as an app?", ALREADY],
        );
        assert.deepEqual(h.opened, [first.app.installId, copy.app.installId]);
        assert.deepEqual((yield* fileSystem.readDirectory(folderOf(home, path))).sort(), [
          "Morning dashboard 2.app",
          "Morning dashboard.app",
        ]);
        assert.deepEqual(yield* h.records.list, [first.app, copy.app]);

        // The copy's own page is the exact same page: no dialog, its own window.
        const again = yield* h.installer.install({ ...input, threadId: "thread-2" });
        assert.deepEqual(again, { status: "already-installed", app: copy.app });
        assert.equal(h.calls.dialogs.length, 2);

        // A third thread is offered the most recent of the two; on a tie, the later record.
        const third = yield* h.installer.install({ ...input, threadId: "thread-3" });
        assert.deepEqual(third, { status: "already-installed", app: copy.app });
        assert.equal(h.calls.dialogs.length, 3);
        assert.equal(h.calls.dialogs[2]!.message, "Morning dashboard 2 is already installed.");

        // The install time decides, not the order of the records.
        const later = DateTime.formatIso(
          DateTime.add(DateTime.makeUnsafe(copy.app.installedAt), { minutes: 1 }),
        );
        const newerFirst = { ...first.app, installedAt: later };
        yield* h.records.add(newerFirst);
        assert.deepEqual(yield* h.records.list, [newerFirst, copy.app]);
        const fourth = yield* h.installer.install({ ...input, threadId: "thread-4" });
        assert.deepEqual(fourth, { status: "already-installed", app: newerFirst });
        assert.equal(h.calls.dialogs[3]!.message, ALREADY);
      }),
    ),
  );

  it.effect("writes nothing when the person cancels", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", answers: [0, 2] }, home, recordsPath);
        const first = yield* h.installer.install(input);
        if (first.status !== "installed") return assert.fail("not installed");

        const other = yield* h.installer.install({ ...input, threadId: "thread-2" });
        assert.deepEqual(other, { status: "cancelled" });
        assert.equal(h.calls.dialogs.length, 2);
        // Cancel answered the already-installed choice, not the install confirm.
        assert.deepEqual(
          h.calls.dialogs[1],
          ArtifactAppInstaller.artifactAppAlreadyInstalledChoice("Morning dashboard"),
        );
        assert.deepEqual(h.opened, [first.app.installId]);
        assert.deepEqual(yield* fileSystem.readDirectory(folderOf(home, path)), [
          "Morning dashboard.app",
        ]);
        assert.deepEqual(yield* h.records.list, [first.app]);
      }),
    ),
  );

  it.effect("matches a title that differs only in case or compatibility characters", () =>
    withHome(({ home, recordsPath }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin" }, home, recordsPath);
        const first = yield* h.installer.install(input);
        if (first.status !== "installed") return assert.fail("not installed");

        // A fullwidth M, capitals and doubled spaces name the same app.
        for (const title of ["MORNING  DASHBOARD", "\uFF2Dorning dashboard"]) {
          const other = yield* h.installer.install({ ...input, threadId: "thread-2", title });
          assert.deepEqual(other, { status: "already-installed", app: first.app });
        }
        assert.deepEqual(
          h.calls.dialogs.map((dialog) => dialog.message),
          ["Install Morning dashboard as an app?", ALREADY, ALREADY],
        );
        // Another title is its own app.
        const different = yield* h.installer.install({
          ...input,
          threadId: "thread-2",
          title: "Evening dashboard",
        });
        assert.equal(different.status, "installed");
        assert.equal(h.calls.dialogs.at(-1)!.message, "Install Evening dashboard as an app?");
      }),
    ),
  );

  it.effect("ignores, and keeps, another install whose launcher is no longer its own", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const first = yield* h.installer.install(input);
        if (first.status !== "installed") return assert.fail("not installed");
        const macOS = path.join(folderOf(home, path), "Morning dashboard.app", "Contents", "MacOS");
        for (const entry of yield* fileSystem.readDirectory(macOS)) {
          yield* fileSystem.writeFileString(path.join(macOS, entry), "#!/bin/sh\necho other\n");
        }

        const other = yield* h.installer.install({ ...input, threadId: "thread-2" });
        if (other.status !== "installed") return assert.fail("not installed");
        assert.equal(other.app.name, "Morning dashboard 2");
        assert.deepEqual(
          h.calls.dialogs.map((dialog) => dialog.message),
          ["Install Morning dashboard as an app?", "Install Morning dashboard 2 as an app?"],
        );
        assert.deepEqual(yield* h.records.list, [first.app, other.app]);
        assert.deepEqual(h.calls.trashed, []);
        assert.deepEqual(h.closed, []);
      }),
    ),
  );
});

describe("ArtifactAppInstaller uninstall leaves files that are not its launcher", () => {
  it.effect("keeps an app that took the launcher's place and forgets the install", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const folder = path.join(home, "Applications", "SpecWithCode Apps");
        const bundle = path.join(folder, "Morning dashboard.app");

        // The launcher is moved away and another app is put at its path.
        yield* fileSystem.rename(bundle, path.join(home, "moved.app"));
        const macOS = path.join(bundle, "Contents", "MacOS");
        yield* fileSystem.makeDirectory(macOS, { recursive: true });
        yield* fileSystem.writeFileString(path.join(macOS, "Morning dashboard"), "#!/bin/sh\n");

        assert.isFalse(yield* h.installer.reveal(result.app.installId));
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(h.calls.trashed, []);
        assert.isTrue(yield* fileSystem.exists(bundle));
        assert.deepEqual(yield* h.records.list, []);
      }),
    ),
  );

  it.effect("keeps a bundle whose launcher script was swapped, even with its plist kept", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const bundle = path.join(
          home,
          "Applications",
          "SpecWithCode Apps",
          "Morning dashboard.app",
        );
        const macOS = path.join(bundle, "Contents", "MacOS");
        for (const entry of yield* fileSystem.readDirectory(macOS)) {
          yield* fileSystem.writeFileString(path.join(macOS, entry), "#!/bin/sh\necho other\n");
        }

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(h.calls.trashed, []);
        assert.isTrue(yield* fileSystem.exists(bundle));
      }),
    ),
  );

  it.effect("keeps a bundle pointed at another program or through a linked folder", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const bundle = path.join(
          home,
          "Applications",
          "SpecWithCode Apps",
          "Morning dashboard.app",
        );
        const plist = path.join(bundle, "Contents", "Info.plist");
        const original = yield* fileSystem.readFileString(plist);

        // The plist now runs another program; the launcher script is untouched.
        yield* fileSystem.writeFileString(
          plist,
          original.replace("<string>launcher</string>", "<string>other</string>"),
        );
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(h.calls.trashed, []);

        // A bundle whose Contents is a link to an exact copy is not removed either.
        const h2 = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const second = yield* h2.installer.install({ ...input, title: "Evening dashboard" });
        if (second.status !== "installed") return assert.fail("not installed");
        const secondBundle = path.join(
          home,
          "Applications",
          "SpecWithCode Apps",
          "Evening dashboard.app",
        );
        const copy = path.join(home, "Contents copy");
        yield* fileSystem.rename(path.join(secondBundle, "Contents"), copy);
        yield* fileSystem.symlink(copy, path.join(secondBundle, "Contents"));
        assert.isTrue(yield* h2.installer.uninstall(second.app.installId));
        assert.deepEqual(h2.calls.trashed, []);
      }),
    ),
  );

  it.effect("keeps the install when the Trash fails and finishes on the next uninstall", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness(
          { platform: "darwin", fileSystem, trashFails: true },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const folder = path.join(home, "Applications", "SpecWithCode Apps");

        assert.isFalse(yield* h.installer.uninstall(result.app.installId));
        const [left] = yield* fileSystem.readDirectory(folder);
        assert.match(
          left!,
          new RegExp(
            `^\\.Morning dashboard\\.app\\.removing-${result.app.installId}\\.[0-9a-f]{32}$`,
          ),
        );
        assert.equal((yield* h.records.list).length, 1);

        // Something new at the old path is never touched.
        yield* fileSystem.makeDirectory(path.join(folder, "Morning dashboard.app"));
        const retry = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        assert.isTrue(yield* retry.installer.uninstall(result.app.installId));
        assert.deepEqual(retry.calls.trashed, [path.join(folder, left!)]);
        assert.deepEqual(yield* fileSystem.readDirectory(folder), ["Morning dashboard.app"]);
        assert.deepEqual(yield* retry.records.list, []);
      }),
    ),
  );

  it.effect("finishes a pending removal before installing again, or keeps the install", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const failing = yield* harness(
          { platform: "darwin", fileSystem, trashFails: true },
          home,
          recordsPath,
        );
        const result = yield* failing.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const folder = path.join(home, "Applications", "SpecWithCode Apps");
        assert.isFalse(yield* failing.installer.uninstall(result.app.installId));

        // The Trash still fails: installing again neither forgets nor asks.
        const again = yield* failing.installer.install(input);
        assert.equal(again.status, "failed");
        assert.equal((yield* failing.records.list).length, 1);

        // An exact copy kept under another hidden name is not a pending removal.
        const [pending] = yield* fileSystem.readDirectory(folder);
        const backup = path.join(folder, ".Morning dashboard.app.removing-backup");
        yield* fileSystem.copy(path.join(folder, pending!), backup);

        const working = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const reinstalled = yield* working.installer.install(input);
        assert.equal(reinstalled.status, "installed");
        assert.deepEqual(working.calls.trashed, [path.join(folder, pending!)]);
        assert.isTrue(yield* fileSystem.exists(backup));
      }),
    ),
  );

  // Folder modes do not stop Windows or root from listing it.
  it.effect.skipIf(HostProcessPlatform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "keeps the install when its apps folder cannot be listed",
    () =>
      withHome(({ home, recordsPath, fileSystem, path }) =>
        Effect.gen(function* () {
          const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
          const result = yield* h.installer.install(input);
          if (result.status !== "installed") return assert.fail("not installed");
          const folder = path.join(home, "Applications", "SpecWithCode Apps");
          yield* fileSystem.chmod(folder, 0o000);
          const uninstalled = yield* h.installer
            .uninstall(result.app.installId)
            .pipe(Effect.ensuring(fileSystem.chmod(folder, 0o755).pipe(Effect.orDie)));
          assert.isFalse(uninstalled);
          assert.equal((yield* h.records.list).length, 1);
        }),
      ),
  );

  // File modes do not stop Windows or root from reading.
  it.effect.skipIf(HostProcessPlatform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "keeps the install while a pending copy cannot be read",
    () =>
      withHome(({ home, recordsPath, fileSystem, path }) =>
        Effect.gen(function* () {
          const failing = yield* harness(
            { platform: "darwin", fileSystem, trashFails: true },
            home,
            recordsPath,
          );
          const result = yield* failing.installer.install(input);
          if (result.status !== "installed") return assert.fail("not installed");
          assert.isFalse(yield* failing.installer.uninstall(result.app.installId));
          const folder = path.join(home, "Applications", "SpecWithCode Apps");
          const [pending] = yield* fileSystem.readDirectory(folder);
          const plist = path.join(folder, pending!, "Contents", "Info.plist");
          yield* fileSystem.chmod(plist, 0o000);

          const retry = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
          const uninstalled = yield* retry.installer
            .uninstall(result.app.installId)
            .pipe(Effect.ensuring(fileSystem.chmod(plist, 0o644).pipe(Effect.orDie)));
          assert.isFalse(uninstalled);
          assert.deepEqual(retry.calls.trashed, []);
          assert.equal((yield* retry.records.list).length, 1);
        }),
      ),
  );

  // File modes do not stop Windows or root from reading.
  it.effect.skipIf(HostProcessPlatform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "keeps the install while its own bundle cannot be read",
    () =>
      withHome(({ home, recordsPath, fileSystem, path }) =>
        Effect.gen(function* () {
          const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
          const result = yield* h.installer.install(input);
          if (result.status !== "installed") return assert.fail("not installed");
          const bundle = path.join(
            home,
            "Applications",
            "SpecWithCode Apps",
            "Morning dashboard.app",
          );
          const plist = path.join(bundle, "Contents", "Info.plist");
          yield* fileSystem.chmod(plist, 0o000);
          const uninstalled = yield* h.installer
            .uninstall(result.app.installId)
            .pipe(Effect.ensuring(fileSystem.chmod(plist, 0o644).pipe(Effect.orDie)));
          assert.isFalse(uninstalled);
          assert.deepEqual(h.calls.trashed, []);
          assert.isTrue(yield* fileSystem.exists(bundle));
          assert.equal((yield* h.records.list).length, 1);
        }),
      ),
  );

  it.effect("ignores another install's pending removal copy", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const folder = path.join(home, "Applications", "SpecWithCode Apps");
        const bundle = path.join(folder, "Morning dashboard.app");
        const other = path.join(
          folder,
          `.Morning dashboard.app.removing-${"a".repeat(32)}.${"b".repeat(32)}`,
        );
        yield* fileSystem.copy(bundle, other);

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.equal(h.calls.trashed.length, 1);
        assert.notEqual(h.calls.trashed[0], other);
        assert.isTrue(yield* fileSystem.exists(other));
        assert.deepEqual(yield* h.records.list, []);
      }),
    ),
  );

  it.effect("never removes through an apps folder that became a link", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "darwin", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const folder = path.join(home, "Applications", "SpecWithCode Apps");
        const elsewhere = path.join(home, "Elsewhere");

        // The folder is moved and a link to it takes its place.
        yield* fileSystem.rename(folder, elsewhere);
        yield* fileSystem.symlink(elsewhere, folder);

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(h.calls.trashed, []);
        assert.isTrue(yield* fileSystem.exists(path.join(elsewhere, "Morning dashboard.app")));
      }),
    ),
  );
});

describe("ArtifactAppInstaller names", () => {
  it.effect("marks a page that imitates an app on the computer, case folded", () =>
    withHome(({ home, recordsPath }) =>
      Effect.gen(function* () {
        const h = yield* harness(
          { platform: "linux", installedAppNames: ["Morning Dashboard"] },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        assert.equal(result.status, "installed");
        if (result.status !== "installed") return;
        assert.equal(result.app.name, "Morning dashboard (Page)");
      }),
    ),
  );
});

describe("ArtifactAppInstaller on Linux", () => {
  it.effect("writes a 0644 desktop entry that opens the launch URL", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const directory = path.join(home, ".local/share/applications");
        const entryPath = path.join(directory, `specwithcode-app-${result.app.installId}.desktop`);
        assert.deepEqual(yield* fileSystem.readDirectory(directory), [
          `specwithcode-app-${result.app.installId}.desktop`,
        ]);
        const entry = yield* fileSystem.readFileString(entryPath);
        assert.include(entry, "Name=Morning dashboard");
        assert.include(entry, `Exec=xdg-open "studio://app/artifact-app/${result.app.installId}"`);
        assert.include(entry, "Icon=/opt/SpecWithCode/icon.png");
        assert.include(entry, `StartupWMClass=specwithcode-app-${result.app.installId}`);
        yield* assertMode(fileSystem, entryPath, 0o644);
        assert.deepEqual(h.calls.refreshed, [directory]);
        assert.deepEqual(h.calls.codesigned, []);

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.isFalse(yield* fileSystem.exists(entryPath));
        assert.deepEqual(yield* h.records.list, []);
      }),
    ),
  );

  // Folder modes do not stop Windows or root from searching it.
  it.effect.skipIf(HostProcessPlatform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "keeps the install while its applications folder cannot be searched",
    () =>
      withHome(({ home, recordsPath, fileSystem, path }) =>
        Effect.gen(function* () {
          const h = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
          const result = yield* h.installer.install(input);
          if (result.status !== "installed") return assert.fail("not installed");
          const directory = path.join(home, ".local/share/applications");
          const entryPath = path.join(
            directory,
            `specwithcode-app-${result.app.installId}.desktop`,
          );
          yield* fileSystem.chmod(directory, 0o600);
          const uninstalled = yield* h.installer
            .uninstall(result.app.installId)
            .pipe(Effect.ensuring(fileSystem.chmod(directory, 0o755).pipe(Effect.orDie)));
          assert.isFalse(uninstalled);
          assert.isTrue(yield* fileSystem.exists(entryPath));
          assert.equal((yield* h.records.list).length, 1);
        }),
      ),
  );

  it.effect("still removes its own entry after the app's icon moved", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const entryPath = path.join(
          home,
          ".local/share/applications",
          `specwithcode-app-${result.app.installId}.desktop`,
        );
        const entry = yield* fileSystem.readFileString(entryPath);
        yield* fileSystem.writeFileString(
          entryPath,
          entry.replace(/^Icon=.*$/m, "Icon=/tmp/old-icon.png"),
        );

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.isFalse(yield* fileSystem.exists(entryPath));
      }),
    ),
  );

  it.effect("still removes an entry written before it named a StartupWMClass", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const entryPath = path.join(
          home,
          ".local/share/applications",
          `specwithcode-app-${result.app.installId}.desktop`,
        );
        const entry = yield* fileSystem.readFileString(entryPath);
        yield* fileSystem.writeFileString(entryPath, entry.replace(/^StartupWMClass=.*\n/m, ""));

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.isFalse(yield* fileSystem.exists(entryPath));
      }),
    ),
  );

  it.effect("still removes an entry whose comment names the app as older builds did", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const entryPath = path.join(
          home,
          ".local/share/applications",
          `specwithcode-app-${result.app.installId}.desktop`,
        );
        const entry = yield* fileSystem.readFileString(entryPath);
        yield* fileSystem.writeFileString(
          entryPath,
          entry.replace(/^Comment=.*$/m, "Comment=A page installed from an older build"),
        );

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.isFalse(yield* fileSystem.exists(entryPath));
      }),
    ),
  );

  it.effect("leaves an entry whose Exec was pointed at another program", () =>
    withHome(({ home, recordsPath, fileSystem, path }) =>
      Effect.gen(function* () {
        const h = yield* harness({ platform: "linux", fileSystem }, home, recordsPath);
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail("not installed");
        const entryPath = path.join(
          home,
          ".local/share/applications",
          `specwithcode-app-${result.app.installId}.desktop`,
        );
        const entry = yield* fileSystem.readFileString(entryPath);
        yield* fileSystem.writeFileString(
          entryPath,
          entry.replace(/^Exec=.*$/m, "Exec=/usr/bin/other"),
        );

        assert.isFalse(yield* h.installer.reveal(result.app.installId));
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.isTrue(yield* fileSystem.exists(entryPath));
      }),
    ),
  );
});

describe("ArtifactAppInstaller on Windows", () => {
  // Windows paths on a POSIX test host: a recording file system, so nothing lands on disk.
  const recordingFileSystem = (real: FileSystem.FileSystem, recordsPath: string) => {
    const directories: Array<string> = [];
    const removed: Array<string> = [];
    const existing = new Set<string>();
    // Paths that are links (a junction on Windows).
    const links = new Set<string>();
    const contents = new Map<string, Uint8Array>();
    const unreadable = new Set<string>();
    // Paths that are folders.
    const folders = new Set<string>();
    const recordsDirectory = recordsPath.slice(
      0,
      Math.max(recordsPath.lastIndexOf("/"), recordsPath.lastIndexOf("\\")),
    );
    const isRecords = (path: string) => path.startsWith(recordsDirectory);
    const notFound = (path: string, method: string) =>
      PlatformError.systemError({
        _tag: "NotFound",
        module: "FileSystem",
        method,
        pathOrDescriptor: path,
      });
    const fileSystem = FileSystem.makeNoop({
      ...real,
      exists: (path) => (isRecords(path) ? real.exists(path) : Effect.succeed(existing.has(path))),
      readLink: (path) =>
        isRecords(path)
          ? real.readLink(path)
          : links.has(path)
            ? Effect.succeed("D:\\Elsewhere")
            : Effect.fail(notFound(path, "readLink")),
      readDirectory: (path) =>
        isRecords(path) ? real.readDirectory(path) : Effect.fail(notFound(path, "readDirectory")),
      makeDirectory: (path, options) =>
        isRecords(path)
          ? real.makeDirectory(path, options)
          : Effect.sync(() => {
              directories.push(path);
            }),
      stat: (path) =>
        isRecords(path)
          ? real.stat(path)
          : folders.has(path)
            ? real.stat(recordsDirectory)
            : contents.has(path) || unreadable.has(path)
              ? real.stat(recordsPath)
              : Effect.fail(notFound(path, "stat")),
      readFile: (path) => {
        if (isRecords(path)) return real.readFile(path);
        if (unreadable.has(path)) {
          return Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "readFile",
              pathOrDescriptor: path,
            }),
          );
        }
        const bytes = contents.get(path);
        return bytes === undefined
          ? Effect.fail(notFound(path, "readFile"))
          : Effect.succeed(bytes);
      },
      chmod: (path, mode) => (isRecords(path) ? real.chmod(path, mode) : Effect.void),
      remove: (path, options) =>
        isRecords(path)
          ? real.remove(path, options)
          : Effect.sync(() => {
              removed.push(path);
              existing.delete(path);
            }),
    });
    return { fileSystem, directories, removed, existing, links, contents, unreadable, folders };
  };

  it.effect("creates Start menu and Desktop shortcuts with a per-install identity", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(JSON.stringify(result));
        const startMenu =
          "C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\SpecWithCode Apps";
        assert.deepEqual(recording.directories, [startMenu]);
        const options: Electron.ShortcutDetails = {
          target: "C:\\Program Files\\SpecWithCode\\SpecWithCode.exe",
          args: `"studio://app/artifact-app/${result.app.installId}"`,
          description: "Morning dashboard, a page installed from Persi",
          icon: "C:\\Program Files\\SpecWithCode\\SpecWithCode.exe",
          iconIndex: 0,
          appUserModelId: `com.specweave.studio.artifactapp.${result.app.installId}`,
        };
        assert.deepEqual(h.calls.shortcuts, [
          { path: `${startMenu}\\Morning dashboard.lnk`, options },
          { path: "C:\\Users\\alice\\Desktop\\Morning dashboard.lnk", options },
        ]);

        for (const shortcut of h.calls.shortcuts) recording.existing.add(shortcut.path);
        // Someone replaced the Desktop shortcut with one of their own: it stays.
        h.calls.shortcuts.push({
          path: "C:\\Users\\alice\\Desktop\\Morning dashboard.lnk",
          options: { target: "C:\\Tools\\other.exe", args: "--other" },
        });
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(recording.removed, [`${startMenu}\\Morning dashboard.lnk`]);
        assert.deepEqual(yield* h.records.list, []);
      }),
    ),
  );
  it.effect("leaves the Desktop shortcut when the Desktop folder became a link", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(JSON.stringify(result));
        for (const shortcut of h.calls.shortcuts) recording.existing.add(shortcut.path);
        recording.links.add("C:\\Users\\alice\\Desktop");

        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(recording.removed, [
          "C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\SpecWithCode Apps\\Morning dashboard.lnk",
        ]);
      }),
    ),
  );
  it.effect("leaves a shortcut that was pointed at another program", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(JSON.stringify(result));
        for (const shortcut of h.calls.shortcuts) recording.existing.add(shortcut.path);
        // Both shortcuts keep the URL argument but now start another program.
        // A copy: the loop adds to the list it reads.
        const written = h.calls.shortcuts.slice();
        for (const shortcut of written) {
          h.calls.shortcuts.push({
            path: shortcut.path,
            options: { ...shortcut.options, target: "C:\\Tools\\other.exe" },
          });
        }

        assert.isFalse(yield* h.installer.reveal(result.app.installId));
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(recording.removed, []);
      }),
    ),
  );

  const START_LINK =
    "C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\SpecWithCode Apps\\Morning dashboard.lnk";
  const DESKTOP_LINK = "C:\\Users\\alice\\Desktop\\Morning dashboard.lnk";

  it.effect("says the Desktop shortcut is missing and adds it when installed again", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        h.calls.refusedShortcuts.add(DESKTOP_LINK);
        const first = yield* h.installer.install(input);
        assert.deepEqual(first, {
          status: "failed",
          message: ArtifactAppInstaller.artifactAppDesktopShortcutFailure("Morning dashboard"),
        });
        assert.equal((yield* h.records.list).length, 1);
        assert.equal(h.opened.length, 1);
        recording.existing.add(START_LINK);

        assert.deepEqual(yield* h.installer.install(input), first);
        h.calls.refusedShortcuts.clear();
        const again = yield* h.installer.install(input);
        assert.equal(again.status, "already-installed");
        assert.deepEqual(
          h.calls.shortcuts.map((shortcut) => shortcut.path),
          [START_LINK, DESKTOP_LINK],
        );
        assert.equal(h.calls.shortcuts[1]?.options.args, h.calls.shortcuts[0]?.options.args);
        recording.existing.add(DESKTOP_LINK);
        yield* h.installer.install(input);
        assert.equal(h.calls.shortcuts.length, 2);
      }),
    ),
  );

  it.effect.each<readonly [string, string, boolean]>([
    ["Start menu shortcut", START_LINK, false],
    ["Desktop shortcut", DESKTOP_LINK, false],
    ["Start menu shortcut's file", START_LINK, true],
  ])("keeps the record while its own %s cannot be read", ([_label, path, locked]) =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(JSON.stringify(result));
        for (const shortcut of h.calls.shortcuts) recording.existing.add(shortcut.path);
        h.calls.unreadableShortcuts.add(path);
        if (locked) recording.unreadable.add(path);
        else {
          recording.contents.set(
            path,
            Uint8Array.from([
              0x4c, 0, 0, 0, 1, 0x14, 2, 0, 0, 0, 0, 0, 0xc0, 0, 0, 0, 0, 0, 0, 0x46, 9, 9,
            ]),
          );
        }
        assert.isFalse(yield* h.installer.uninstall(result.app.installId));
        assert.equal((yield* h.records.list).length, 1);
        assert.deepEqual(recording.removed, []);
        // Installing again meanwhile keeps the one record, whichever shortcut is missing.
        if (path === DESKTOP_LINK) {
          recording.existing.delete(START_LINK);
          assert.equal((yield* h.installer.install(input)).status, "failed");
          assert.deepEqual(yield* h.records.list, [result.app]);
          recording.existing.add(START_LINK);
        }

        h.calls.unreadableShortcuts.clear();
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual([...recording.removed].toSorted(), [START_LINK, DESKTOP_LINK].toSorted());
        assert.deepEqual(yield* h.records.list, []);
      }),
    ),
  );

  it.effect("writes no Desktop shortcut through a linked folder", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        recording.links.add("C:\\Users\\alice\\Desktop");
        const missing = {
          status: "failed",
          message: ArtifactAppInstaller.artifactAppDesktopShortcutFailure("Morning dashboard"),
        } as const;
        assert.deepEqual(yield* h.installer.install(input), missing);
        recording.existing.add(START_LINK);
        assert.deepEqual(yield* h.installer.install(input), missing);
        assert.deepEqual(
          h.calls.shortcuts.map((shortcut) => shortcut.path),
          [START_LINK],
        );
      }),
    ),
  );

  it.effect("takes its Desktop shortcut along when its Start menu one is gone", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(JSON.stringify(result));
        recording.existing.add(DESKTOP_LINK);
        const again = yield* h.installer.install(input);
        assert.equal(again.status, "installed");
        assert.deepEqual(recording.removed, [DESKTOP_LINK]);
        assert.equal((yield* h.records.list).length, 1);
      }),
    ),
  );

  it.effect.each<readonly [string, boolean]>([
    ["file that is not a shortcut", false],
    ["folder", true],
  ])("leaves a %s where its own shortcut was", ([_label, folder]) =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        const result = yield* h.installer.install(input);
        if (result.status !== "installed") return assert.fail(JSON.stringify(result));
        for (const shortcut of h.calls.shortcuts) recording.existing.add(shortcut.path);
        h.calls.unreadableShortcuts.add(DESKTOP_LINK);
        if (folder) recording.folders.add(DESKTOP_LINK);
        else recording.contents.set(DESKTOP_LINK, new TextEncoder().encode("my notes"));
        assert.isTrue(yield* h.installer.uninstall(result.app.installId));
        assert.deepEqual(recording.removed, [START_LINK]);
      }),
    ),
  );

  it.effect("says so when the window does not open, and opens it on the next install", () =>
    withHome(({ home, recordsPath, fileSystem: real }) =>
      Effect.gen(function* () {
        const recording = recordingFileSystem(real, recordsPath);
        const h = yield* harness(
          { platform: "win32", fileSystem: recording.fileSystem },
          home,
          recordsPath,
        );
        h.calls.opensFail = true;
        const notOpened = {
          status: "failed",
          message: ArtifactAppInstaller.artifactAppNotOpenedFailure("Morning dashboard"),
        } as const;
        assert.deepEqual(yield* h.installer.install(input), notOpened);
        for (const shortcut of h.calls.shortcuts) recording.existing.add(shortcut.path);
        assert.deepEqual(yield* h.installer.install(input), notOpened);
        const [app] = yield* h.records.list;
        assert.isFalse(yield* h.installer.launch(app!.installId));

        h.calls.opensFail = false;
        assert.equal((yield* h.installer.install(input)).status, "already-installed");
        assert.deepEqual(h.opened, [app!.installId]);
      }),
    ),
  );
});
