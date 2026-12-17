import { includePrereleasesFromSettingsText } from "@specweave-studio/shared/releasePromotion";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

/**
 * This machine's "Include pre-releases" setting, read from its server settings
 * (`includePrereleases` in userdata/settings.json). That file is the one
 * store a window on another machine can change, and the service agent reads
 * it too, so the app and the service never disagree. Read before every check:
 * a change made anywhere applies at the next one. A missing or unreadable file
 * is Stable only.
 */
export const readIncludePrereleasesAt = (
  fileSystem: FileSystem.FileSystem,
  serverSettingsPath: string,
): Effect.Effect<boolean> =>
  fileSystem.readFileString(serverSettingsPath).pipe(
    Effect.option,
    Effect.map((raw) => includePrereleasesFromSettingsText(Option.getOrNull(raw))),
  );

export const readIncludePrereleases: Effect.Effect<
  boolean,
  never,
  FileSystem.FileSystem | DesktopEnvironment.DesktopEnvironment
> = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return yield* readIncludePrereleasesAt(fileSystem, environment.serverSettingsPath);
});
