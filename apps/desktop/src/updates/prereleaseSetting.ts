import { includePrereleasesFromSettingsText } from "@specweave-studio/shared/releasePromotion";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

/**
 * Where the settings of the server this app's windows talk to are kept. An app
 * attached to a Persi service on this computer shows and changes that
 * service's settings, which live in the service's own home, not the app's.
 * Null when no service is attached: the app's own server settings apply.
 */
export function attachedServerSettingsPath(
  service: { readonly baseDir: string; readonly stateDir?: string | undefined } | null,
  joinPath: (...segments: string[]) => string,
): string | null {
  if (service === null) return null;
  return joinPath(service.stateDir ?? joinPath(service.baseDir, "userdata"), "settings.json");
}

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
