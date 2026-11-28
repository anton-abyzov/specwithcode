/**
 * An installed page's own icon: drawn once when the page is installed, from the
 * icon its file declares or, without one, the first character of its name on a
 * colour of its own. macOS gets the icns for the launcher's bundle; Windows and
 * Linux get a file in the private icons folder that the shortcut, the desktop
 * entry and the page's window point at.
 *
 * A marker beside the icons records that an install has had its icon made, also
 * when drawing failed, so each install is drawn once and an older launcher gets
 * its icon at the next start.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { makeComponentLogger } from "../app/DesktopObservability.ts";
import {
  ARTIFACT_APP_ICONS_FOLDER,
  ARTIFACT_APP_ICON_SIZES,
  ARTIFACT_APP_LINUX_ICON_SIZE,
  artifactAppIconFile,
  artifactAppIconHue,
  artifactAppIconIdentity,
  artifactAppIconLetter,
  artifactAppIconShape,
  encodeIcns,
  encodeIco,
  readArtifactAppDeclaredIcon,
} from "./ArtifactAppIcons.ts";
import { ArtifactAppInstallerHost } from "./ArtifactAppInstallerHost.ts";
import { artifactAppPageFileName } from "./ArtifactAppPowers.ts";
import { ArtifactAppPowersHost } from "./ArtifactAppPowersHost.ts";
import { isArtifactAppInstallId } from "./ArtifactAppUrl.ts";

const { logInfo, logWarning } = makeComponentLogger("desktop-artifact-app-icons");

const MARKER_VERSION = 1;
// html_render publishes at most 25 MiB; only the head is searched for the icon.
const PAGE_MAX_BYTES = 32 * 1024 * 1024;
const PAGE_HEAD_BYTES = 2 * 1024 * 1024;

/** "kept": the launcher's icon was changed by hand and stays. */
export type ArtifactAppIconSource = "page" | "letter" | "none" | "kept";

export interface ArtifactAppIconPage {
  readonly installId: string;
  readonly name: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly attachmentId: string;
}

export interface ArtifactAppIcon {
  /** Where the icon came from; "none" when it could not be drawn and the app's own is used. */
  readonly source: ArtifactAppIconSource;
  /** macOS: the launcher bundle's icon. */
  readonly icns: Option.Option<Uint8Array>;
  /** Windows and Linux: the icon file, already written. */
  readonly iconPath: Option.Option<string>;
}

const NO_ICON: ArtifactAppIcon = {
  source: "none",
  icns: Option.none(),
  iconPath: Option.none(),
};

export class ArtifactAppIconFiles extends Context.Service<
  ArtifactAppIconFiles,
  {
    /** Draws the page's icon and writes its file. Never fails: a failure gives no icon. */
    readonly prepare: (page: ArtifactAppIconPage) => Effect.Effect<ArtifactAppIcon>;
    /** Whether the install has had its icon made (or tried). */
    readonly marked: (installId: string) => Effect.Effect<boolean>;
    readonly mark: (installId: string, source: ArtifactAppIconSource) => Effect.Effect<void>;
    /** Removes the install's icon files and marker. */
    readonly forget: (installId: string) => Effect.Effect<void>;
  }
>()("@specweave-studio/desktop/artifactApps/ArtifactAppIconFiles") {}

const make = Effect.fnUntraced(function* (stateDir: string, systemRelease: string) {
  const host = yield* ArtifactAppInstallerHost;
  const pages = yield* ArtifactAppPowersHost;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(stateDir, ARTIFACT_APP_ICONS_FOLDER);
  const markerPath = (installId: string) => path.join(folder, `${installId}.json`);

  // Written aside and renamed, so a reader never sees half a file.
  const writeFile = (target: string, bytes: Uint8Array, mode: number) =>
    Effect.gen(function* () {
      yield* fileSystem.makeDirectory(folder, { recursive: true, mode: 0o700 });
      const temporary = `${target}.tmp`;
      yield* fileSystem.writeFile(temporary, bytes, { mode }).pipe(
        Effect.andThen(fileSystem.chmod(temporary, mode)),
        Effect.andThen(fileSystem.rename(temporary, target)),
        Effect.tapError(() => fileSystem.remove(temporary, { force: true }).pipe(Effect.ignore)),
      );
    });

  // The installed version's file, when it is one of this machine's own pages.
  const declaredIcon = (page: ArtifactAppIconPage) =>
    Effect.gen(function* () {
      const fileName = artifactAppPageFileName(page.attachmentId);
      if (fileName === null) return Option.none<Uint8Array>();
      const local = yield* pages.localPages;
      if (Option.isNone(local) || local.value.environmentId !== page.environmentId) {
        return Option.none<Uint8Array>();
      }
      const filePath = path.join(local.value.attachmentsDir, fileName);
      const info = yield* fileSystem.stat(filePath);
      if (info.type !== "File" || !(Number(info.size) <= PAGE_MAX_BYTES)) {
        return Option.none<Uint8Array>();
      }
      const bytes = yield* fileSystem.readFile(filePath);
      const head = new TextDecoder("utf-8").decode(bytes.subarray(0, PAGE_HEAD_BYTES));
      return Option.fromNullishOr(readArtifactAppDeclaredIcon(head));
    }).pipe(Effect.catchCause(() => Effect.succeed(Option.none<Uint8Array>())));

  const prepare = Effect.fn("desktop.artifactApps.prepareIcon")(function* (
    page: ArtifactAppIconPage,
  ) {
    if (!isArtifactAppInstallId(page.installId)) return NO_ICON;
    const shape = artifactAppIconShape(host.platform, systemRelease);
    const sizes = ARTIFACT_APP_ICON_SIZES[shape];
    const declared = yield* declaredIcon(page);
    const draw = (image: string | null) =>
      host.renderIcon({
        letter: artifactAppIconLetter(page.name),
        hue: artifactAppIconHue(artifactAppIconIdentity(page)),
        image,
        shape,
        sizes,
      });
    let source: ArtifactAppIconSource = "letter";
    let pngs = Option.none<ReadonlyMap<number, Uint8Array>>();
    if (Option.isSome(declared)) {
      const image = `data:image/png;base64,${Buffer.from(declared.value).toString("base64")}`;
      pngs = yield* draw(image);
      if (Option.isSome(pngs)) source = "page";
    }
    // A declared image the renderer could not decode still leaves the letter.
    if (Option.isNone(pngs)) pngs = yield* draw(null);
    if (Option.isNone(pngs)) return NO_ICON;
    if (host.platform === "darwin") {
      return { source, icns: Option.some(encodeIcns(pngs.value)), iconPath: Option.none() };
    }
    const target = artifactAppIconFile(path, stateDir, page.installId, host.platform);
    if (target === null) return NO_ICON;
    const bytes =
      host.platform === "win32"
        ? encodeIco(pngs.value)
        : pngs.value.get(ARTIFACT_APP_LINUX_ICON_SIZE);
    if (bytes === undefined) return NO_ICON;
    yield* writeFile(target, bytes, 0o644);
    return { source, icns: Option.none(), iconPath: Option.some(target) } satisfies ArtifactAppIcon;
  });

  const marked = (installId: string) =>
    isArtifactAppInstallId(installId)
      ? fileSystem.exists(markerPath(installId)).pipe(Effect.orElseSucceed(() => false))
      : Effect.succeed(true);

  const mark = (installId: string, source: ArtifactAppIconSource) =>
    isArtifactAppInstallId(installId)
      ? writeFile(
          markerPath(installId),
          new TextEncoder().encode(`${JSON.stringify({ version: MARKER_VERSION, source })}\n`),
          0o600,
        ).pipe(
          Effect.tap(() => logInfo("installed page icon made", { installId, source })),
          Effect.catchCause(() =>
            logWarning("installed page icon marker was not written", { installId }),
          ),
        )
      : Effect.void;

  const forget = (installId: string) =>
    Effect.gen(function* () {
      if (!isArtifactAppInstallId(installId)) return;
      for (const extension of ["json", "ico", "png"]) {
        yield* fileSystem
          .remove(path.join(folder, `${installId}.${extension}`), { force: true })
          .pipe(Effect.ignore);
      }
    });

  return ArtifactAppIconFiles.of({
    prepare: (page) =>
      prepare(page).pipe(
        Effect.catchCause(() =>
          logWarning("installed page icon was not made", { installId: page.installId }).pipe(
            Effect.as(NO_ICON),
          ),
        ),
      ),
    marked,
    mark,
    forget,
  });
});

/** `systemRelease` is the kernel release (`os.release()`), which picks the macOS icon shape. */
export const layer = (stateDir: string, systemRelease: string) =>
  Layer.effect(ArtifactAppIconFiles, make(stateDir, systemRelease));
