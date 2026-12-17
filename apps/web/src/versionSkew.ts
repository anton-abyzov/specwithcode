import type {
  EnvironmentId,
  ServerConfig,
  ServerSelfUpdateCapability,
} from "@specweave-studio/contracts";
import type { ServerUpdateState } from "@specweave-studio/client-runtime/state/server";
import { compareSemverVersions, parseSemver } from "@specweave-studio/shared/semver";
import * as Schema from "effect/Schema";

import { APP_VERSION } from "./branding";
import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";

export interface VersionMismatch {
  readonly clientVersion: string;
  readonly serverVersion: string;
  /**
   * The version an update there should install: the newest release this app's
   * update feed has seen when it is newer than the app itself, else the app's.
   */
  readonly targetVersion: string;
  readonly hint: string;
}

const VERSION_MISMATCH_DISMISSALS_STORAGE_KEY = "studio:version-mismatch-dismissals:v1";

// Runtime failures retain their identity until the next attempt. Dismiss only
// that attempt, across chat remounts, without clearing the error in Settings.
const dismissedServerUpdateFailures = new WeakSet<ServerUpdateState>();

export function isServerUpdateFailureDismissed(state: ServerUpdateState): boolean {
  return state.status === "failed" && dismissedServerUpdateFailures.has(state);
}

export function dismissServerUpdateFailure(state: ServerUpdateState): void {
  if (state.status === "failed") dismissedServerUpdateFailures.add(state);
}

const VersionMismatchDismissalsSchema = Schema.Struct({
  keys: Schema.Array(Schema.String),
});

type VersionMismatchDismissals = typeof VersionMismatchDismissalsSchema.Type;

function normalizeVersion(version: string | null | undefined): string | null {
  const trimmed = version?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

/** Core `major.minor.patch`, dropping any prerelease or build suffix. */
function versionCore(version: string): string {
  return version.replace(/[-+].*$/, "");
}

/** The commit a local desktop build came from (`<x.y.z>-dev.<date>.g<sha>`), or null. */
export function localBuildCommit(version: string | null | undefined): string | null {
  const match = /-dev\.\d{8}\.g([0-9a-f]{7,40})$/i.exec(version?.trim() ?? "");
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * The skew a user can act on: the connected server runs an older Persi than
 * this client, so the server is the side that needs updating.
 *
 * Two nightly builds compare their full versions, including the date and run.
 * Other combinations compare their core `major.minor.patch` only, so a stable
 * build and a nightly build with the same core do not cause an update warning.
 * A server ahead of the client does not need an update. Versions that do not
 * parse as semver fall back to plain string inequality.
 *
 * A local desktop build stamps the next patch plus its commit, while the
 * service bundled from that same commit keeps the plain package version. When
 * the server reports the commit the client was built from, they are the same
 * code and nothing needs updating.
 */
export function resolveVersionMismatch(
  serverVersion: string | null | undefined,
  serverSourceCommit?: string | null,
  newestRelease?: string | null,
  offer?: ReleaseOfferRule,
): VersionMismatch | null {
  const normalizedClientVersion = normalizeVersion(APP_VERSION);
  const normalizedServerVersion = normalizeVersion(serverVersion);
  if (!normalizedClientVersion || !normalizedServerVersion) {
    return null;
  }
  const newer = newerRelease(
    normalizedClientVersion,
    offer ? offerableRelease(newestRelease, offer) : newestRelease,
  );
  if (newer !== null) {
    // A machine behind the newest release is offered that release, not this
    // app's older one (an M4 on 1.0.279 offered the M5 1.0.279 while 1.0.284 was out).
    const serverCore = versionCore(normalizedServerVersion);
    if (parseSemver(serverCore) && compareSemverVersions(serverCore, newer) >= 0) return null;
    return {
      clientVersion: normalizedClientVersion,
      serverVersion: normalizedServerVersion,
      targetVersion: newer,
      hint: "Version mismatch. Try syncing the client and server to the same Persi version.",
    };
  }
  // This app runs a pre-release the target has not opted into: being below it
  // is not being behind, and Update there must not install it. The target is
  // still behind a promoted release the caller knows of, even one below this app:
  // the newest one passed in, or the newest the feed lists as promoted.
  if (offer && offerableRelease(normalizedClientVersion, offer) === null) {
    const promoted = newestPlainRelease([
      offerableRelease(newestRelease, offer),
      offer.latestPromotedVersion,
    ]);
    const parsedPromoted = promoted ? parseSemver(promoted) : null;
    const serverCore = versionCore(normalizedServerVersion);
    if (
      !promoted ||
      !parsedPromoted ||
      parsedPromoted.prerelease.length > 0 ||
      !parseSemver(serverCore) ||
      compareSemverVersions(serverCore, promoted) >= 0
    ) {
      return null;
    }
    return {
      clientVersion: normalizedClientVersion,
      serverVersion: normalizedServerVersion,
      targetVersion: promoted,
      hint: "Version mismatch. Try syncing the client and server to the same Persi version.",
    };
  }
  const clientCommit = localBuildCommit(normalizedClientVersion);
  const serverCommit = normalizeVersion(serverSourceCommit)?.toLowerCase();
  if (clientCommit && serverCommit?.startsWith(clientCommit)) {
    return null;
  }

  const clientCore = versionCore(normalizedClientVersion);
  const serverCore = versionCore(normalizedServerVersion);
  const compareNightlyBuilds =
    parseSemver(normalizedClientVersion)?.prerelease[0] === "nightly" &&
    parseSemver(normalizedServerVersion)?.prerelease[0] === "nightly";
  const serverIsBehind =
    parseSemver(clientCore) && parseSemver(serverCore)
      ? compareSemverVersions(
          compareNightlyBuilds ? normalizedServerVersion : serverCore,
          compareNightlyBuilds ? normalizedClientVersion : clientCore,
        ) < 0
      : normalizedServerVersion !== normalizedClientVersion;
  if (!serverIsBehind) {
    return null;
  }

  return {
    clientVersion: normalizedClientVersion,
    serverVersion: normalizedServerVersion,
    targetVersion: normalizedClientVersion,
    hint: "Version mismatch. Try syncing the client and server to the same Persi version.",
  };
}

/**
 * Resolves the mismatch for a machine from its config. With
 * `prereleaseVersions` (this app's update state), a version GitHub lists as a
 * pre-release counts only for a machine whose "Include pre-releases" is on.
 * `latestPromotedVersion` (also from the update state) is what such a machine
 * is offered while this app runs a pre-release.
 */
export function resolveServerConfigVersionMismatch(
  serverConfig:
    | (Pick<ServerConfig, "environment"> & {
        readonly settings?: { readonly includePrereleases?: boolean };
      })
    | null
    | undefined,
  newestRelease?: string | null,
  prereleaseVersions?: ReadonlyArray<string> | null,
  latestPromotedVersion?: string | null,
): VersionMismatch | null {
  return resolveVersionMismatch(
    serverConfig?.environment.serverVersion,
    serverConfig?.environment.serverSourceCommit,
    newestRelease,
    prereleaseVersions
      ? {
          prereleaseVersions,
          targetIncludesPrereleases: serverConfig?.settings?.includePrereleases === true,
          latestPromotedVersion: latestPromotedVersion ?? null,
        }
      : undefined,
  );
}

export interface ReleaseOfferRule {
  /** Versions this app's release feed lists as published but not promoted to Latest. */
  readonly prereleaseVersions: ReadonlyArray<string>;
  /** The target machine's own "Include pre-releases" setting. */
  readonly targetIncludesPrereleases: boolean;
  /**
   * The newest release the feed lists as promoted (DesktopUpdateState). While
   * this app runs a pre-release, a target that has not opted in is offered it.
   */
  readonly latestPromotedVersion?: string | null | undefined;
}

/**
 * `version` when it may be offered to the target machine, else null. A plain
 * `1.2.6` looks released by its string alone; only the feed knows it is still a
 * pre-release, and a machine that has not opted in is never handed one.
 */
export function offerableRelease(
  version: string | null | undefined,
  rule: ReleaseOfferRule,
): string | null {
  const release = normalizeVersion(version);
  if (!release) return null;
  if (rule.targetIncludesPrereleases) return release;
  return rule.prereleaseVersions.includes(release) ? null : release;
}

/**
 * The release a machine too old to connect is asked to install: this app's own
 * version, unless the feed lists it as a pre-release the target has not opted
 * into. Then the newest promoted release, when one is known and above the
 * target's version; else null, and no version is offered.
 */
export function outdatedServerTargetVersion(
  appVersion: string,
  targetVersion: string | null | undefined,
  rule: ReleaseOfferRule,
): string | null {
  const own = offerableRelease(appVersion, rule);
  if (own !== null) return own;
  const promoted = normalizeVersion(rule.latestPromotedVersion);
  const target = normalizeVersion(targetVersion);
  if (promoted === null || target === null) return null;
  if (!parseSemver(promoted) || !parseSemver(target)) return null;
  return compareSemverVersions(promoted, target) > 0 ? promoted : null;
}

/**
 * `candidate` when it is a plain release newer than this app's own version;
 * null otherwise (unknown, a prerelease, or not newer).
 */
export function newerRelease(
  clientVersion: string,
  candidate: string | null | undefined,
): string | null {
  const release = normalizeVersion(candidate);
  const parsed = release ? parseSemver(release) : null;
  if (!release || !parsed || parsed.prerelease.length > 0) return null;
  const clientCore = versionCore(clientVersion);
  if (!parseSemver(clientCore)) return null;
  return compareSemverVersions(release, clientCore) > 0 ? release : null;
}

/**
 * The highest plain release among `versions`, or null when none is one. The
 * machines a window reaches tell it of a release its own updater has not heard
 * of yet: with an M1 on 1.0.306, an M4 on 1.0.304 is behind whatever this app runs.
 */
export function newestPlainRelease(versions: Iterable<string | null | undefined>): string | null {
  let newest: string | null = null;
  for (const version of versions) {
    const release = normalizeVersion(version);
    const parsed = release ? parseSemver(release) : null;
    if (!release || !parsed || parsed.prerelease.length > 0) continue;
    if (newest === null || compareSemverVersions(release, newest) > 0) newest = release;
  }
  return newest;
}

/** The update path the connected server offers, or null when it only
    supports a manual relaunch (older servers, dev checkouts, Windows). */
export function resolveServerSelfUpdateCapability(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): ServerSelfUpdateCapability | null {
  return serverConfig?.environment.capabilities.serverSelfUpdate ?? null;
}

/** True when the desktop app supervising this server can be told to update
    itself over RPC. Older desktop servers only get the manual instruction. */
export function supportsDesktopAppUpdate(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): boolean {
  return serverConfig?.environment.capabilities.desktopAppUpdate === true;
}

/** True when the connected server can recover opted-in running turns after
    its self-update restart. */
export function supportsServerUpdateThreadContinuation(
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): boolean {
  return serverConfig?.environment.capabilities.serverUpdateThreadContinuation === true;
}

export function serverUpdateGuidance(capability: ServerSelfUpdateCapability): string {
  return capability === "desktop-managed" ? "Update the desktop app" : "Update to stay in sync";
}

export function buildVersionMismatchDismissalKey(
  environmentId: EnvironmentId,
  mismatch: Pick<VersionMismatch, "clientVersion" | "serverVersion"> &
    Partial<Pick<VersionMismatch, "targetVersion">>,
): string {
  // Keyed by what Update installs, so a newer release brings a dismissed row back.
  return `${environmentId}:${mismatch.targetVersion ?? mismatch.clientVersion}:${mismatch.serverVersion}`;
}

function readVersionMismatchDismissals(): VersionMismatchDismissals {
  try {
    return (
      getLocalStorageItem(
        VERSION_MISMATCH_DISMISSALS_STORAGE_KEY,
        VersionMismatchDismissalsSchema,
      ) ?? { keys: [] }
    );
  } catch (error) {
    console.error("Could not read version-mismatch dismissals.", error);
    return { keys: [] };
  }
}

function writeVersionMismatchDismissals(document: VersionMismatchDismissals): void {
  try {
    setLocalStorageItem(
      VERSION_MISMATCH_DISMISSALS_STORAGE_KEY,
      document,
      VersionMismatchDismissalsSchema,
    );
  } catch (error) {
    console.error("Could not persist version-mismatch dismissals.", error);
  }
}

export function isVersionMismatchDismissed(dismissalKey: string | null | undefined): boolean {
  if (!dismissalKey) {
    return false;
  }
  return readVersionMismatchDismissals().keys.includes(dismissalKey);
}

export function dismissVersionMismatch(dismissalKey: string | null | undefined): void {
  if (!dismissalKey) {
    return;
  }
  const document = readVersionMismatchDismissals();
  if (document.keys.includes(dismissalKey)) {
    return;
  }
  writeVersionMismatchDismissals({
    keys: [...document.keys, dismissalKey],
  });
}

export function appendVersionMismatchHint(
  message: string | null | undefined,
  mismatch: VersionMismatch | null | undefined,
): string | null {
  const normalizedMessage = normalizeVersion(message);
  if (!normalizedMessage) {
    return mismatch?.hint ?? null;
  }
  if (!mismatch) {
    return normalizedMessage;
  }
  return `${normalizedMessage} Hint: ${mismatch.hint}`;
}
