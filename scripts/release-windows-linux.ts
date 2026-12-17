#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Runs from the workflow's own commit without the release tag's node_modules, so only Node built-ins.
/**
 * Release helpers for .github/workflows/release-windows-linux.yml, which adds the Windows and
 * Linux desktop installers (x64, plus arm64 when its build succeeded), their electron-updater
 * feeds and the Windows CLI zips to a release that scripts/release/release.sh already published.
 *
 * Only Node built-ins: the workflow runs this file from its own commit while it builds an older
 * release tag, so it must not depend on that tag's node_modules.
 *
 *   node release-windows-linux.ts collect --platform win|linux [--arch x64|arm64] --version X.Y.Z --from DIR... --out DIR
 *   node release-windows-linux.ts merge-feeds --dir DIR
 *   node release-windows-linux.ts check-feed --repo OWNER/REPO FILE...
 *   node release-windows-linux.ts sums --dir DIR
 *   node release-windows-linux.ts signed-names --version X.Y.Z --dir DIR
 *   node release-windows-linux.ts check-public [--rules FILE] --dir DIR
 *   node release-windows-linux.ts plan-upload --version X.Y.Z --dir DIR --existing FILE [--replace]
 *   node release-windows-linux.ts release-state --version X.Y.Z --repo OWNER/REPO [--allow-prerelease]
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export type Platform = "win" | "linux";
/**
 * Every upload carries both arches. Releases attached before arm64 hold x64 alone, so a published
 * release counts as complete with x64 and, per platform, all of its arm64 assets or none.
 */
export type Arch = "x64" | "arm64";

/** The public repository whose Latest release every desktop install polls (app-update.yml). */
export const FEED_REPOSITORY = "anton-abyzov/persi";
/**
 * Checksums of everything this workflow adds. release.sh owns SHA256SUMS: the fleet's update
 * plan and the next release's prev stage read it, so this workflow never rewrites it.
 */
export const WINDOWS_LINUX_SUMS = "SHA256SUMS-windows-linux";
/** Its detached GPG signature: it cannot list itself in the file it signs. */
export const WINDOWS_LINUX_SUMS_SIGNATURE = `${WINDOWS_LINUX_SUMS}.asc`;
/** The public half of the key that signs the Linux packages and the checksum file. */
export const RELEASE_KEY = "specwithcode-release-key.asc";

/**
 * The first word of every installer's name: Persi from the rename on (DESKTOP_ASSET_PREFIX in
 * scripts/desktop-naming.ts, which this file cannot import), SpecWithCode before it. This file
 * also runs against older release tags and published releases, so every check takes both; a
 * build or release is held to the names of the prefix its versioned installers carry.
 */
export const ASSET_PREFIX = "Persi";
/** The prefix before the rename. Its version-free copies stay on every release: links point at them. */
export const LEGACY_ASSET_PREFIX = "SpecWithCode";
export type AssetPrefix = typeof ASSET_PREFIX | typeof LEGACY_ASSET_PREFIX;
const ANY_PREFIX = `(?:${ASSET_PREFIX}|${LEGACY_ASSET_PREFIX})`;

/** A versioned installer of this version: Persi-X.Y.Z-x64.exe and the rest, under either prefix. */
function versionedInstaller(version: string): RegExp {
  return new RegExp(
    `^(${ANY_PREFIX})-${escapeRegExp(version)}-((?:x64|arm64)\\.exe|(?:x86_64|arm64)\\.AppImage|(?:amd64|arm64)\\.deb)$`,
  );
}

/**
 * The prefix of the versioned installers among these names: Persi when any carries it, else
 * SpecWithCode when any carries that (a release or tag from before the rename), else Persi.
 */
export function assetPrefixOf(names: ReadonlyArray<string>, version: string): AssetPrefix {
  const prefixes = new Set(names.map((name) => versionedInstaller(version).exec(name)?.[1]));
  return prefixes.has(LEGACY_ASSET_PREFIX) && !prefixes.has(ASSET_PREFIX)
    ? LEGACY_ASSET_PREFIX
    : ASSET_PREFIX;
}

/** Whether a name is one of the two checksum files, which no checksum file lists. */
function isSumsFile(name: string): boolean {
  return name === WINDOWS_LINUX_SUMS || name === WINDOWS_LINUX_SUMS_SIGNATURE;
}

/**
 * The Linux packages in a directory that get a detached `.asc` signature beside them: the
 * versioned ones and their version-free copies under either prefix, so
 * `gpg --verify SpecWithCode-amd64.deb.asc` works for a file downloaded from a latest link.
 */
export function linuxPackagesToSign(names: ReadonlyArray<string>, version: string): string[] {
  const v = escapeRegExp(version);
  const versioned = new RegExp(`^${ANY_PREFIX}-${v}-(?:x86_64|arm64|amd64)\\.(?:AppImage|deb)$`);
  const versionFree = new RegExp(
    `^${ANY_PREFIX}-(?:x86_64\\.AppImage|arm64\\.AppImage|amd64\\.deb|arm64\\.deb)$`,
  );
  return names.filter((name) => versioned.test(name) || versionFree.test(name)).sort();
}

export function isStableVersion(version: string): boolean {
  return /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version);
}

/**
 * electron-updater's channel file for the latest channel: latest.yml on Windows (one file for both
 * arches; the updater takes the entry whose name holds process.arch), latest-linux.yml on x64
 * Linux and latest-linux-arm64.yml on arm64 Linux.
 */
export function feedManifestName(platform: Platform, arch: Arch = "x64"): string {
  if (platform === "win") return "latest.yml";
  return arch === "arm64" ? "latest-linux-arm64.yml" : "latest-linux.yml";
}

/**
 * Where the Windows arm64 job leaves its latest.yml. The x64 job writes latest.yml itself, and
 * merge-feeds folds this one into it before the checksums, so it is never uploaded.
 */
export const STAGED_WIN_ARM64_FEED = "latest-win-arm64.staged.yml";

export function windowsCliArchiveName(version: string, arch: Arch = "x64"): string {
  return `studio-${version}-win32-${arch}.zip`;
}

/**
 * What each build must produce. electron-builder names files `Persi-${version}-${arch}`
 * (artifactName from scripts/desktop-naming.ts; `SpecWithCode-` for a tag before the rename),
 * with x64 written as x86_64 for AppImage and amd64 for deb; arm64 keeps its name in both.
 */
export function requiredAssetNames(
  platform: Platform,
  version: string,
  arch: Arch = "x64",
  prefix: AssetPrefix = ASSET_PREFIX,
): string[] {
  if (platform === "win") {
    return [
      `${prefix}-${version}-${arch}.exe`,
      `${prefix}-${version}-${arch}.exe.blockmap`,
      feedManifestName("win"),
      windowsCliArchiveName(version, arch),
    ];
  }
  return [
    `${prefix}-${version}-${arch === "arm64" ? "arm64" : "x86_64"}.AppImage`,
    `${prefix}-${version}-${arch === "arm64" ? "arm64" : "amd64"}.deb`,
    feedManifestName("linux", arch),
  ];
}

/**
 * Problems with the set of names a release (or an upload) holds: every x64 asset is required, and
 * a platform's arm64 build is all there or not there at all. latest.yml is shared by both Windows
 * arches, so it never counts as a sign of arm64.
 */
export function assetSetProblems(names: ReadonlyArray<string>, version: string): string[] {
  const have = new Set(names);
  const problems: string[] = [];
  const prefix = assetPrefixOf(names, version);
  const other = prefix === ASSET_PREFIX ? LEGACY_ASSET_PREFIX : ASSET_PREFIX;
  for (const name of names) {
    if (versionedInstaller(version).exec(name)?.[1] === other)
      problems.push(`${name} does not belong beside ${prefix}-${version}-* installers`);
  }
  for (const platform of ["win", "linux"] as const) {
    for (const name of requiredAssetNames(platform, version, "x64", prefix)) {
      if (!have.has(name)) problems.push(`${name} is missing`);
    }
    const arm64 = requiredAssetNames(platform, version, "arm64", prefix).filter(
      (name) => name !== feedManifestName("win"),
    );
    const present = arm64.filter((name) => have.has(name));
    if (present.length > 0) {
      for (const name of arm64) {
        if (!have.has(name))
          problems.push(`${name} is missing, though other ${platform} arm64 assets are there`);
      }
    }
  }
  return problems;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The prefixes a build's version-free copies carry: both for a Persi build, because links
 * shared before the rename point at `releases/latest/download/SpecWithCode-<arch>.<ext>`; only
 * SpecWithCode for a tag from before it.
 */
function versionFreePrefixes(prefix: AssetPrefix): AssetPrefix[] {
  return prefix === ASSET_PREFIX ? [ASSET_PREFIX, LEGACY_ASSET_PREFIX] : [LEGACY_ASSET_PREFIX];
}

/**
 * The installer under names without its version (`Persi-x64.exe` and `SpecWithCode-x64.exe`),
 * so a link to `releases/latest/download/<name>` always fetches the newest one, as the version-free
 * DMGs do for the Mac (scripts/desktop-naming.ts resolveStableDmgAssetNames). Only the version
 * is dropped; the arch words stay electron-builder's. Updaters never read these: the feeds list
 * the versioned files. Empty for any other file.
 */
export function versionFreeAssetCopies(name: string, version: string): string[] {
  const match = versionedInstaller(version).exec(name);
  if (match === null) return [];
  return versionFreePrefixes(match[1] as AssetPrefix).map((prefix) => `${prefix}-${match[2]}`);
}

/** The version-free installers of one build, as versionFreeAssetCopies names them. */
export function versionFreeAssetNames(
  platform: Platform,
  arch: Arch = "x64",
  prefix: AssetPrefix = ASSET_PREFIX,
): string[] {
  const words =
    platform === "win"
      ? [`${arch}.exe`]
      : arch === "arm64"
        ? ["arm64.AppImage", "arm64.deb"]
        : ["x86_64.AppImage", "amd64.deb"];
  return versionFreePrefixes(prefix).flatMap((free) => words.map((word) => `${free}-${word}`));
}

/** Every version-free installer a release of this prefix carries, both platforms and arches. */
export function versionFreeAssets(prefix: AssetPrefix = ASSET_PREFIX): string[] {
  return (["win", "linux"] as const).flatMap((platform) =>
    (["x64", "arm64"] as const).flatMap((arch) => versionFreeAssetNames(platform, arch, prefix)),
  );
}

/** Every version-free installer a release from the rename on carries. */
export const VERSION_FREE_ASSETS: ReadonlyArray<string> = versionFreeAssets();

/**
 * The Windows CLI installer, attached so `irm https://persi.dev/download/install.ps1 | iex` (which
 * serves the newest release that has it) and `irm .../releases/latest/download/install.ps1 | iex`
 * works. release.sh attaches install.sh the same way.
 */
export const INSTALL_PS1 = "install.ps1";

/**
 * The detached signature of release.sh's SHA256SUMS. This workflow makes it with the key that
 * signs SHA256SUMS-windows-linux and uploads it on its own, after the checks; SHA256SUMS itself
 * is never touched. No checksum file lists it.
 */
export const MAC_SUMS_SIGNATURE = "SHA256SUMS.asc";

/** Every name this workflow may put on a release. Anything else is left to release.sh. */
export function isWindowsLinuxAssetName(name: string, version: string): boolean {
  const v = escapeRegExp(version);
  return [
    new RegExp(`^${ANY_PREFIX}-${v}-(?:x64|arm64)\\.exe(?:\\.blockmap)?$`),
    new RegExp(`^${ANY_PREFIX}-${v}-(?:x86_64|arm64)\\.AppImage(?:\\.blockmap|\\.asc)?$`),
    new RegExp(`^${ANY_PREFIX}-${v}-(?:amd64|arm64)\\.deb(?:\\.asc)?$`),
    new RegExp(`^studio-${v}-win32-(?:x64|arm64)\\.zip$`),
    new RegExp(`^${ANY_PREFIX}-(?:x64|arm64)\\.exe$`),
    new RegExp(`^${ANY_PREFIX}-(?:x86_64|arm64)\\.AppImage(?:\\.asc)?$`),
    new RegExp(`^${ANY_PREFIX}-(?:amd64|arm64)\\.deb(?:\\.asc)?$`),
    /^install\.ps1$/,
    /^latest\.yml$/,
    /^latest-linux(?:-arm64)?\.yml$/,
    new RegExp(`^${escapeRegExp(WINDOWS_LINUX_SUMS)}(?:\\.asc)?$`),
    new RegExp(`^${escapeRegExp(RELEASE_KEY)}$`),
  ].some((pattern) => pattern.test(name));
}

/**
 * Names release.sh publishes (desktop_assets, linux_assets, installer_assets, release_assets),
 * the macOS feed first. A name matching here is never uploaded or replaced by this workflow.
 */
export function isReleaseShAssetName(name: string): boolean {
  return [
    /-mac\.yml$/,
    /\.dmg(?:\.blockmap)?$/,
    new RegExp(`^${ANY_PREFIX}-.*-arm64\\.zip(?:\\.blockmap)?$`),
    /^SHA256SUMS$/,
    /^studio-update\.json$/,
    /^deployment-helpers-manifest\.json$/,
    /^install\.sh$/,
    /^studio-.*\.tar\.gz$/,
  ].some((pattern) => pattern.test(name));
}

export interface FeedFile {
  readonly url: string;
  readonly sha512: string;
  readonly size: number | null;
}

export interface FeedManifest {
  readonly version: string;
  readonly path: string | null;
  readonly files: ReadonlyArray<FeedFile>;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Reads the flat YAML electron-builder writes for update feeds. File entries may carry more keys
 * than url, sha512 and size (blockMapSize on AppImage); those are skipped.
 */
export function parseFeedManifest(text: string): FeedManifest {
  let version: string | null = null;
  let path: string | null = null;
  const files: Array<{ url?: string; sha512?: string; size?: number }> = [];
  let inFiles = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const top = /^([A-Za-z][\w]*):\s*(.*)$/.exec(line);
    if (top) {
      const [, key, value = ""] = top;
      inFiles = key === "files" && value.trim() === "";
      if (key === "version") version = unquote(value);
      if (key === "path") path = unquote(value);
      continue;
    }
    if (!inFiles) throw new Error(`unexpected line in update feed: ${line}`);
    const entry = /^\s+-\s+([A-Za-z][\w]*):\s*(.*)$/.exec(line);
    const field = entry ?? /^\s+([A-Za-z][\w]*):\s*(.*)$/.exec(line);
    if (field === null) throw new Error(`unexpected line in update feed: ${line}`);
    if (entry) files.push({});
    const current = files.at(-1);
    if (current === undefined) throw new Error(`file field before the first file: ${line}`);
    const [, key, raw = ""] = field;
    const value = unquote(raw);
    if (key === "url") current.url = value;
    else if (key === "sha512") current.sha512 = value;
    else if (key === "size") current.size = Number.parseInt(value, 10);
  }
  if (version === null) throw new Error("update feed has no version");
  const complete: FeedFile[] = [];
  for (const file of files) {
    if (!file.url || !file.sha512)
      throw new Error("update feed lists a file without url or sha512");
    complete.push({
      url: file.url,
      sha512: file.sha512,
      size: Number.isFinite(file.size) ? (file.size as number) : null,
    });
  }
  if (complete.length === 0) throw new Error("update feed lists no files");
  return { version, path, files: complete };
}

export interface LocalFile {
  readonly sha512: string;
  readonly size: number;
}

/** Problems that would make electron-updater refuse or mis-install this feed; empty when it is sound. */
export function feedProblems(input: {
  readonly platform: Platform;
  readonly arch?: Arch;
  readonly version: string;
  readonly manifest: FeedManifest;
  readonly files: ReadonlyMap<string, LocalFile>;
}): string[] {
  const problems: string[] = [];
  const name = feedManifestName(input.platform, input.arch);
  if (input.manifest.version !== input.version) {
    problems.push(`${name} is for ${input.manifest.version}, not ${input.version}`);
  }
  const installer = input.platform === "win" ? /\.exe$/ : /\.AppImage$/;
  if (!input.manifest.files.some((file) => installer.test(file.url))) {
    problems.push(`${name} lists no ${input.platform === "win" ? ".exe" : ".AppImage"}`);
  }
  for (const file of input.manifest.files) {
    if (!isWindowsLinuxAssetName(file.url, input.version) || isReleaseShAssetName(file.url)) {
      problems.push(`${name} points at ${file.url}, which this workflow does not publish`);
      continue;
    }
    const local = input.files.get(file.url);
    if (local === undefined) {
      problems.push(`${name} lists ${file.url}, which the build did not produce`);
      continue;
    }
    if (local.sha512 !== file.sha512)
      problems.push(`${file.url} does not match its sha512 in ${name}`);
    if (file.size !== null && local.size !== file.size) {
      problems.push(`${file.url} is ${local.size} bytes; ${name} says ${file.size}`);
    }
  }
  return problems;
}

/**
 * latest.yml for both Windows arches: the x64 feed with the arm64 build's file entries added.
 * electron-updater (Provider.findFile) installs the entry whose name holds process.arch, so x64
 * installs keep the -x64.exe and arm64 installs take the -arm64.exe. The top-level path and sha512
 * stay the x64 installer's, for any updater that reads only those.
 */
export function mergeWindowsFeeds(x64Text: string, arm64Text: string): string {
  const x64 = parseFeedManifest(x64Text);
  const arm64 = parseFeedManifest(arm64Text);
  if (arm64.version !== x64.version)
    throw new Error(`the arm64 latest.yml is for ${arm64.version}, the x64 one for ${x64.version}`);
  for (const [label, manifest, arch] of [
    ["x64", x64, "x64"],
    ["arm64", arm64, "arm64"],
  ] as const) {
    for (const file of manifest.files) {
      if (!file.url.endsWith(`-${arch}.exe`))
        throw new Error(`the ${label} latest.yml lists ${file.url}, not a ${arch} installer`);
    }
  }
  const lines = x64Text.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^files:\s*$/.test(line));
  if (start === -1) throw new Error("the x64 latest.yml has no files list");
  let end = start + 1;
  while (end < lines.length && /^\s/.test(lines[end]!)) end += 1;
  const added = arm64.files.flatMap((file) => [
    `  - url: ${file.url}`,
    `    sha512: ${file.sha512}`,
    ...(file.size === null ? [] : [`    size: ${file.size}`]),
  ]);
  return [...lines.slice(0, end), ...added, ...lines.slice(end)].join("\n");
}

/** The feed with the .deb's detached signature, which the updater hands the root helper. */
export function feedWithDebSignature(feed: string, signature: Uint8Array): string {
  if (/^debSignature:/m.test(feed)) throw new Error("the feed already has a debSignature");
  if (signature.length === 0) throw new Error("the signature is empty");
  const base = feed.endsWith("\n") ? feed : `${feed}\n`;
  return `${base}debSignature: ${Buffer.from(signature).toString("base64")}\n`;
}

/** Problems with a packaged resources/app-update.yml: it must poll FEED_REPOSITORY's stable releases. */
export function appUpdateConfigProblems(text: string, repository = FEED_REPOSITORY): string[] {
  const entries: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^(\w+):\s*(.+)$/.exec(line);
    if (match?.[1] && match[2]) entries[match[1]] = unquote(match[2]);
  }
  const [owner, repo] = repository.split("/");
  const problems: string[] = [];
  if (entries.provider !== "github")
    problems.push(`provider is ${entries.provider ?? "missing"}, not github`);
  if (entries.owner !== owner || entries.repo !== repo) {
    problems.push(`feed is ${entries.owner ?? "?"}/${entries.repo ?? "?"}, not ${repository}`);
  }
  if (entries.channel !== undefined && entries.channel !== "latest") {
    problems.push(`channel is ${entries.channel}, not latest`);
  }
  if (entries.releaseType !== undefined && entries.releaseType !== "release") {
    problems.push(`releaseType is ${entries.releaseType}, not release`);
  }
  return problems;
}

/** `<sha256>  <name>` lines sorted by name, the format install.ps1 and `sha256sum -c` read. */
export function formatSums(
  entries: ReadonlyArray<{ readonly name: string; readonly sha256: string }>,
): string {
  return [...entries]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((entry) => `${entry.sha256}  ${entry.name}\n`)
    .join("");
}

export interface PublicRules {
  readonly replace?: ReadonlyArray<readonly [string, string]>;
  readonly deny?: ReadonlyArray<string>;
}

/**
 * Private values in text bound for the public release, the same rules publish.mjs applies to the
 * public snapshot. Findings name the rule, never the value.
 */
export function publicLeaks(text: string, rules: PublicRules): string[] {
  const found: string[] = [];
  if (text.includes("anton-abyzov/specwithcode-dev")) found.push("the private repository name");
  (rules.deny ?? []).forEach((value, index) => {
    if (value && text.includes(value)) found.push(`deny rule ${index + 1}`);
  });
  (rules.replace ?? []).forEach(([from], index) => {
    if (from && text.includes(from)) found.push(`replace rule ${index + 1}`);
  });
  if (/\/Users\/antonabyzov\b/.test(text)) found.push("a home folder path");
  return found;
}

/**
 * Which local assets to upload. Refuses names outside this workflow's set, anything release.sh
 * owns, and (without replace) a name the release already has.
 */
export function planUpload(input: {
  readonly version: string;
  readonly localNames: ReadonlyArray<string>;
  readonly existingNames: ReadonlyArray<string>;
  readonly replace: boolean;
}): { readonly upload: string[]; readonly problems: string[] } {
  const problems: string[] = [];
  const existing = new Set(input.existingNames);
  for (const name of input.localNames) {
    if (isReleaseShAssetName(name)) problems.push(`${name} belongs to release.sh`);
    else if (!isWindowsLinuxAssetName(name, input.version))
      problems.push(`${name} is not a Windows or Linux asset of ${input.version}`);
    else if (existing.has(name) && !input.replace) {
      problems.push(
        `${name} is already on the release; rerun with replace to overwrite this workflow's assets`,
      );
    }
  }
  problems.push(...assetSetProblems(input.localNames, input.version));
  const prefix = assetPrefixOf(input.localNames, input.version);
  // A new attach always carries arm64: a feed without it moves arm64 installs onto x64 for good.
  for (const platform of ["win", "linux"] as const) {
    for (const name of requiredAssetNames(platform, input.version, "arm64", prefix)) {
      if (!input.localNames.includes(name) && !problems.some((p) => p.startsWith(`${name} `)))
        problems.push(`${name} is missing`);
    }
  }
  // New attaches always carry the version-free installers and install.ps1, so the latest links
  // on the download page and in the docs never point at a release without them.
  for (const name of [...versionFreeAssets(prefix), INSTALL_PS1]) {
    if (!input.localNames.includes(name)) problems.push(`${name} is missing`);
  }
  if (!input.localNames.includes(WINDOWS_LINUX_SUMS))
    problems.push(`${WINDOWS_LINUX_SUMS} is missing`);
  return { upload: [...input.localNames].sort(), problems };
}

export interface PublishedAsset {
  readonly name: string;
  /** GitHub's `sha256:<hex>`; null when GitHub has not computed it. */
  readonly digest: string | null;
  /** GitHub's upload state: "uploaded" once the whole file is there. */
  readonly state: string;
}

export interface AttachState {
  /** "complete": every asset, consistent; "absent": none of this workflow's; "broken": anything else. */
  readonly state: "complete" | "absent" | "broken";
  readonly problems: ReadonlyArray<string>;
}

/** `<sha256>  <name>` lines as formatSums writes them. */
export function parseSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (match === null || sums.has(match[2]!))
      throw new Error(`malformed line in ${WINDOWS_LINUX_SUMS}: ${line}`);
    sums.set(match[2]!, match[1]!);
  }
  if (sums.size === 0) throw new Error(`${WINDOWS_LINUX_SUMS} is empty`);
  return sums;
}

/**
 * Whether a published release holds a finished, consistent attach of this workflow: every installer,
 * CLI archive, feed and the checksum file, fully uploaded, each one's GitHub digest the one the
 * release's own checksum file names, and each feed for this version listing only files on the
 * release. The checksum file and the feeds were written by one run that checked the feeds against
 * the installers (feedProblems), so digests matching the checksum file tie the feeds to the
 * installers on the release. A replace stopped after the payload and before the feeds leaves the
 * old feeds, whose digests then differ from the new checksum file. `texts` holds the published
 * checksum file and feeds, by name.
 */
export function attachState(input: {
  readonly version: string;
  readonly assets: ReadonlyArray<PublishedAsset>;
  readonly texts: ReadonlyMap<string, string>;
  readonly draft?: boolean;
  readonly prerelease?: boolean;
  /** A build not promoted to Latest yet is a prerelease (docs/studio/release-train.md). */
  readonly allowPrerelease?: boolean;
}): AttachState {
  if (input.draft === true || (input.prerelease === true && input.allowPrerelease !== true))
    return {
      state: "broken",
      problems: ["stable release must be published, not draft or prerelease"],
    };
  const ours = input.assets.filter(
    (asset) => isSumsFile(asset.name) || isWindowsLinuxAssetName(asset.name, input.version),
  );
  if (ours.length === 0) return { state: "absent", problems: [] };
  const byName = new Map(ours.map((asset) => [asset.name, asset]));
  const problems = assetSetProblems([...byName.keys()], input.version);
  if (!byName.has(WINDOWS_LINUX_SUMS)) problems.push(`${WINDOWS_LINUX_SUMS} is missing`);
  for (const asset of ours) {
    if (asset.state !== "uploaded") problems.push(`${asset.name} is ${asset.state}, not uploaded`);
  }
  const sumsText = input.texts.get(WINDOWS_LINUX_SUMS);
  if (byName.has(WINDOWS_LINUX_SUMS) && sumsText === undefined) {
    problems.push(`${WINDOWS_LINUX_SUMS} could not be read`);
  } else if (sumsText !== undefined) {
    let sums = new Map<string, string>();
    try {
      sums = parseSums(sumsText);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
    for (const asset of ours) {
      if (isSumsFile(asset.name)) continue;
      const want = sums.get(asset.name);
      if (want === undefined) problems.push(`${asset.name} is not in ${WINDOWS_LINUX_SUMS}`);
      else if (asset.digest !== `sha256:${want}`) {
        problems.push(
          `${asset.name} is ${asset.digest ?? "without a digest"} on the release; ${WINDOWS_LINUX_SUMS} says sha256:${want}`,
        );
      }
    }
    for (const name of sums.keys()) {
      if (!byName.has(name))
        problems.push(`${WINDOWS_LINUX_SUMS} lists ${name}, which the release lacks`);
    }
    // Releases attached before the version-free names existed lack them and stay complete; where
    // one is there it must be the same bytes as the versioned installer it copies.
    for (const [name, sha256] of sums) {
      for (const free of versionFreeAssetCopies(name, input.version)) {
        if (sums.has(free) && sums.get(free) !== sha256)
          problems.push(`${free} is not the same file as ${name} in ${WINDOWS_LINUX_SUMS}`);
      }
    }
  }
  for (const name of [
    feedManifestName("win"),
    feedManifestName("linux"),
    feedManifestName("linux", "arm64"),
  ]) {
    const text = input.texts.get(name);
    if (!byName.has(name)) continue;
    if (text === undefined) {
      problems.push(`${name} could not be read`);
      continue;
    }
    try {
      const manifest = parseFeedManifest(text);
      if (manifest.version !== input.version)
        problems.push(`${name} is for ${manifest.version}, not ${input.version}`);
      for (const file of manifest.files) {
        if (!byName.has(file.url))
          problems.push(`${name} lists ${file.url}, which the release lacks`);
      }
    } catch (error) {
      problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { state: problems.length === 0 ? "complete" : "broken", problems };
}

/** The release's assets and the text of its checksum file and feeds, through `gh`; none for no release. */
function readPublishedRelease(repo: string, version: string) {
  const gh = (args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync("gh", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  let body: string;
  try {
    body = gh(["api", `repos/${repo}/releases/tags/v${version}`]);
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? "");
    if (/HTTP 404|Not Found/.test(stderr)) return { assets: [], texts: new Map<string, string>() };
    throw new Error(
      `could not read v${version} on ${repo}: ${stderr.trim().split("\n").at(-1) ?? ""}`,
      { cause: error },
    );
  }
  const release = JSON.parse(body) as {
    draft: boolean;
    prerelease: boolean;
    assets?: Array<{ id: number; name: string; digest?: string | null; state: string }>;
  };
  if (typeof release.draft !== "boolean" || typeof release.prerelease !== "boolean")
    throw new Error(`v${version} on ${repo} has no release visibility/channel metadata`);
  const listed = release.assets ?? [];
  const assets = listed.map((asset) => ({
    name: asset.name,
    digest: asset.digest ?? null,
    state: asset.state,
  }));
  const texts = new Map<string, string>();
  for (const asset of listed) {
    if (asset.name !== WINDOWS_LINUX_SUMS && !asset.name.endsWith(".yml")) continue;
    if (asset.name === "latest-mac.yml") continue;
    texts.set(
      asset.name,
      gh([
        "api",
        "-H",
        "Accept: application/octet-stream",
        `repos/${repo}/releases/assets/${asset.id}`,
      ]),
    );
  }
  return { assets, texts, draft: release.draft, prerelease: release.prerelease };
}

// ---------------------------------------------------------------- command line

function hashFile(
  path: string,
  algorithm: "sha256" | "sha512",
  encoding: "hex" | "base64",
): string {
  return NodeCrypto.createHash(algorithm).update(NodeFS.readFileSync(path)).digest(encoding);
}

function listFiles(dir: string): string[] {
  return NodeFS.readdirSync(dir)
    .filter((name) => NodeFS.statSync(NodePath.join(dir, name)).isFile())
    .sort();
}

function parseArgs(argv: ReadonlyArray<string>) {
  const values = new Map<string, string[]>();
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--replace" || arg === "--allow-prerelease") {
      values.set(arg.slice(2), ["true"]);
    } else if (arg.startsWith("--")) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      values.set(arg.slice(2), [...(values.get(arg.slice(2)) ?? []), value]);
      index += 1;
    } else {
      positional.push(arg);
    }
  }
  const one = (name: string): string => {
    const value = values.get(name)?.[0];
    if (value === undefined) throw new Error(`--${name} is required`);
    return value;
  };
  return { values, positional, one };
}

function fail(problems: ReadonlyArray<string>): never {
  for (const problem of problems) console.error(`::error::${problem}`);
  process.exit(1);
}

function collect(args: ReturnType<typeof parseArgs>): void {
  const platform = args.one("platform");
  if (platform !== "win" && platform !== "linux")
    throw new Error("--platform must be win or linux");
  const arch = args.values.get("arch")?.[0] ?? "x64";
  if (arch !== "x64" && arch !== "arm64") throw new Error("--arch must be x64 or arm64");
  const version = args.one("version");
  if (!isStableVersion(version)) throw new Error(`${version} is not an X.Y.Z version`);
  const sources = args.values.get("from") ?? [];
  const out = args.one("out");
  const locate = (name: string): string | undefined =>
    sources.map((dir) => NodePath.join(dir, name)).find((path) => NodeFS.existsSync(path));

  const manifestName = feedManifestName(platform, arch);
  const manifestPath = locate(manifestName);
  if (manifestPath === undefined) fail([`the build wrote no ${manifestName}`]);
  const manifest = parseFeedManifest(NodeFS.readFileSync(manifestPath, "utf8"));
  const local = new Map<string, LocalFile>();
  for (const file of manifest.files) {
    const path = locate(file.url);
    if (path !== undefined) {
      local.set(file.url, {
        sha512: hashFile(path, "sha512", "base64"),
        size: NodeFS.statSync(path).size,
      });
    }
  }
  const problems = feedProblems({ platform, arch, version, manifest, files: local });
  const names = new Set([manifestName, ...manifest.files.map((file) => file.url)]);
  for (const file of manifest.files) {
    if (locate(`${file.url}.blockmap`) !== undefined) names.add(`${file.url}.blockmap`);
  }
  // Persi-<v>-* from the rename on; a tag from before it builds SpecWithCode-<v>-*.
  const prefix = assetPrefixOf([...names], version);
  for (const name of requiredAssetNames(platform, version, arch, prefix)) {
    if (locate(name) === undefined) problems.push(`the build did not produce ${name}`);
    names.add(name);
  }
  // Each installer again under its version-free name, a byte copy made here so the build output
  // and the feed stay exactly as electron-builder wrote them.
  const copies = new Map<string, string>();
  for (const name of names) {
    for (const free of versionFreeAssetCopies(name, version)) copies.set(free, name);
  }
  for (const free of versionFreeAssetNames(platform, arch, prefix)) {
    if (!copies.has(free)) problems.push(`the build has no installer to copy to ${free}`);
  }
  for (const name of names) {
    if (!isWindowsLinuxAssetName(name, version) || isReleaseShAssetName(name)) {
      problems.push(`${name} is not a ${platform} asset this workflow may publish`);
    }
  }
  if (problems.length > 0) fail(problems);
  NodeFS.mkdirSync(out, { recursive: true });
  // Both Windows builds write latest.yml; the arm64 one waits under its own name for merge-feeds.
  const outName = (name: string) =>
    platform === "win" && arch === "arm64" && name === manifestName ? STAGED_WIN_ARM64_FEED : name;
  for (const name of [...names].sort()) {
    NodeFS.copyFileSync(locate(name)!, NodePath.join(out, outName(name)));
    console.log(
      `${outName(name)}  ${NodeFS.statSync(NodePath.join(out, outName(name))).size} bytes`,
    );
  }
  for (const [free, name] of [...copies].sort()) {
    NodeFS.copyFileSync(locate(name)!, NodePath.join(out, free));
    console.log(`${free}  copy of ${name}`);
  }
}

/** Folds the Windows arm64 build's staged feed into latest.yml; nothing to do without one. */
function mergeFeeds(args: ReturnType<typeof parseArgs>): void {
  const dir = args.one("dir");
  const staged = NodePath.join(dir, STAGED_WIN_ARM64_FEED);
  const feed = NodePath.join(dir, feedManifestName("win"));
  if (!NodeFS.existsSync(staged)) {
    console.log("No Windows arm64 build in this run; latest.yml lists x64 only.");
    return;
  }
  if (!NodeFS.existsSync(feed))
    fail(["the Windows arm64 feed is here but the x64 latest.yml is not"]);
  NodeFS.writeFileSync(
    feed,
    mergeWindowsFeeds(NodeFS.readFileSync(feed, "utf8"), NodeFS.readFileSync(staged, "utf8")),
  );
  NodeFS.rmSync(staged);
  console.log("latest.yml lists the Windows x64 and arm64 installers.");
}

function main(argv: ReadonlyArray<string>): void {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  switch (command) {
    case "collect":
      return collect(args);
    case "merge-feeds":
      return mergeFeeds(args);
    case "add-deb-signature": {
      const feed = args.one("feed");
      const signature = NodeFS.readFileSync(args.one("signature"));
      NodeFS.writeFileSync(
        feed,
        feedWithDebSignature(NodeFS.readFileSync(feed, "utf8"), signature),
      );
      return;
    }
    case "check-feed": {
      const repository = args.values.get("repo")?.[0] ?? FEED_REPOSITORY;
      if (args.positional.length === 0) throw new Error("name at least one app-update.yml");
      const problems = args.positional.flatMap((file) =>
        appUpdateConfigProblems(NodeFS.readFileSync(file, "utf8"), repository).map(
          (problem) => `${file}: ${problem}`,
        ),
      );
      if (problems.length > 0) fail(problems);
      console.log(`app-update.yml polls ${repository}: ${args.positional.join(", ")}`);
      return;
    }
    case "sums": {
      const dir = args.one("dir");
      const entries = listFiles(dir)
        .filter((name) => !isSumsFile(name))
        .map((name) => ({ name, sha256: hashFile(NodePath.join(dir, name), "sha256", "hex") }));
      NodeFS.writeFileSync(NodePath.join(dir, WINDOWS_LINUX_SUMS), formatSums(entries));
      process.stdout.write(formatSums(entries));
      return;
    }
    case "signed-names": {
      const names = linuxPackagesToSign(listFiles(args.one("dir")), args.one("version"));
      if (names.length === 0) throw new Error("no Linux package to sign");
      process.stdout.write(names.map((name) => `${name}\n`).join(""));
      return;
    }
    case "check-public": {
      // Without --rules, the built-in patterns of publicLeaks only.
      const rulesFile = args.values.get("rules")?.[0];
      const rules = (
        rulesFile ? JSON.parse(NodeFS.readFileSync(rulesFile, "utf8")) : {}
      ) as PublicRules;
      const dir = args.one("dir");
      const problems = listFiles(dir)
        .filter((name) => /\.(?:yml|ps1)$/.test(name) || name === WINDOWS_LINUX_SUMS)
        .flatMap((name) =>
          publicLeaks(NodeFS.readFileSync(NodePath.join(dir, name), "utf8"), rules).map(
            (rule) => `${name} contains ${rule}`,
          ),
        );
      if (problems.length > 0) fail(problems);
      console.log("No private values in the text assets.");
      return;
    }
    case "plan-upload": {
      const dir = args.one("dir");
      const existing = JSON.parse(NodeFS.readFileSync(args.one("existing"), "utf8")) as unknown;
      if (!Array.isArray(existing) || !existing.every((name) => typeof name === "string")) {
        throw new Error("--existing must hold a JSON array of asset names");
      }
      const plan = planUpload({
        version: args.one("version"),
        localNames: listFiles(dir),
        existingNames: existing,
        replace: args.values.has("replace"),
      });
      if (plan.problems.length > 0) fail(plan.problems);
      process.stdout.write(plan.upload.map((name) => `${name}\n`).join(""));
      return;
    }
    // Exit 0 when the release holds a complete, consistent attach, 3 when it holds none of it,
    // 4 when it holds part of one or an inconsistent one (listed, with how to repair it).
    // --allow-prerelease accepts a build not promoted to Latest yet (release_train.py, catch-up).
    case "release-state": {
      const version = args.one("version");
      const repo = args.one("repo");
      const release = readPublishedRelease(repo, version);
      const result = attachState({
        version,
        ...release,
        allowPrerelease: args.values.has("allow-prerelease"),
      });
      if (result.state === "complete") {
        console.log(
          `v${version} on ${repo} has every Windows and Linux asset, matching ${WINDOWS_LINUX_SUMS}.`,
        );
        return;
      }
      if (result.state === "absent") {
        console.log(`v${version} on ${repo} has no Windows or Linux assets yet.`);
        process.exit(3);
      }
      for (const problem of result.problems)
        console.log(`::error::v${version} on ${repo}: ${problem}`);
      console.log(
        `::error::Repair it: run Release Windows and Linux by hand with version=${version}, dry_run=false and replace=true.`,
      );
      process.exit(4);
    }
    default:
      throw new Error(
        `unknown command ${command ?? "(none)"}; see the header of ${NodePath.basename(import.meta.filename)}`,
      );
  }
}

if (import.meta.url === NodeURL.pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    fail([error instanceof Error ? error.message : String(error)]);
  }
}
