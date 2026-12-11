// @effect-diagnostics nodeBuiltinImport:off -- bounded lstat walks (folder sizes, ignored folders, nested repositories) that never follow symlinks.
/**
 * The bounded file walks of the chat worktree sweep (worktreeCleanupSweep.ts).
 * None follows a symbolic link, and each stops at an entry limit and reports
 * that it did, so a huge folder is kept instead of half read.
 *
 * @module worktreeCleanupWalks
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  isBuildOutputSecretFile,
  isDependencySecretEntry,
  isEvidenceFile,
  mayHoldSecret,
} from "./finishedWorktrees.ts";
import { onlyDependencyIgnores } from "./orphanWorktrees.ts";
import {
  generatedOutputDir,
  generatedOutputHoldsMedia,
  isGeneratedInfoPlist,
} from "./worktreeGeneratedOutput.ts";

/** Maximum byte size for a known package fixture file (covers bundled wordlists). */
const MAX_KNOWN_DEPENDENCY_FIXTURE_BYTES = 1024 * 1024;
/** Maximum byte size for an enclosing package.json manifest read during fixture checks. */
const MAX_PACKAGE_MANIFEST_BYTES = 128 * 1024;

/**
 * Exact relative paths and SHA-256 digests of unmodified fixtures bundled by
 * published packages (`expo-updates` certificate fixtures and
 * `@zxcvbn-ts/language-common` password-strength dictionary). Any other
 * credential-named file (added locally, modified in place, or symlinked) fails
 * closed.
 */
const KNOWN_DEPENDENCY_FIXTURES: ReadonlyMap<string, string> = new Map([
  [
    "@zxcvbn-ts/language-common/src/passwords.json",
    "f422773d94d630f27e08b26d7017e847bb1feb2a84809340e9c0b0c47b33e3f1",
  ],
  [
    "expo-updates/android/src/main/certificates/expo-root.pem",
    "901e7b0da287ca154fc09d982d37769b09ee291255b239265b5b0a8b75165baa",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainExpoProjectInformationViolationIntermediate.pem",
    "a8d14d5c86260bd9b33a51433f295fd8b8f528037bb05e9dfda0fd4e9f0c138d",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainExpoProjectInformationViolationLeaf.pem",
    "28d19a7e4fa9f59c1ef07a03e8828b3103b09280ff7906c9c12c4a16f8446ff1",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainExpoProjectInformationViolationRoot.pem",
    "b6f6c678ce85e7d1b27eba0f3ddd21d3512224da680a955b10ec0ee29dc5dc7f",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainIntermediate.pem",
    "84a4e2edb17a0b0ffd6d74589aea0e1e4c2009fd844fa08f4b8977818c83593f",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainLeaf.pem",
    "aa8cc4844217c15ada42f564292e8e057cf0dd0f01d6108aef79b0e2538b4426",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainNotCAIntermediate.pem",
    "b6df7bb5951a0ef2e135a6124aa1ec8f4933d21432dee927232b69540d0f8c75",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainNotCALeaf.pem",
    "229af1952378fdb8790bc2b8d363f84a3a3e4acd50eda3ed072fd8b8c3fbe12d",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainNotCARoot.pem",
    "cee3e6e47d4b283d6faeb394198fde0929b93dc71b36432a5f133b4910dedac3",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainPathLenViolationIntermediate.pem",
    "cbd09646a1eb9ec77f003ee3da70b5fe3acd53317aa20a048b85ef20a9626f50",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainPathLenViolationLeaf.pem",
    "aa274cf9c9392fdabe7598e4baabceb6d2b61674e944fcbdd2ad7d727ee969f6",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainPathLenViolationRoot.pem",
    "be07ff92b648b17a154eeac5b5bcd826232b6c23b0964d6c08ee36a7fc2a5292",
  ],
  [
    "expo-updates/android/src/shared/certificates/chainRoot.pem",
    "3173cddfcaedef5a70f2ebb72c174db144b19d97eed95d0952f7b68a652b5aba",
  ],
  [
    "expo-updates/android/src/shared/certificates/invalidSignatureChainLeaf.pem",
    "02b594d1e6b979115df6fd8f71046e26dfda24ea9e8f043ffb836c8df7524ebd",
  ],
  [
    "expo-updates/android/src/shared/certificates/noCodeSigningExtendedUsage.pem",
    "f58edc9f28d58e1f4899f737594da4b43408853340669839078eecdb3ce762a1",
  ],
  [
    "expo-updates/android/src/shared/certificates/noKeyUsage.pem",
    "59fbc07145f093a184475081e874cdc5e5c34266dbe30101b0d23dc7aac08d07",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainExpoProjectInformationViolationIntermediate-privateKey.pem",
    "818e55a9be56199df0300c002ca2aa4b6d882a4166e48fb5444fda0e16761a2b",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainExpoProjectInformationViolationLeaf-privateKey.pem",
    "e5a9803b1b729bb478a69c269a0f89d1e99991cadc2a28f54af445fd8de0fd98",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainExpoProjectInformationViolationRoot-privateKey.pem",
    "6381f338b16a9c04d7de82134a82ae3c7caa900cd11a4cf023f2adb5f3305d8d",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainIntermediate-privateKey.pem",
    "435668c69501058b7eead1934847ebfaa7ffe1e42956ef32fe59421dc38f90cf",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainLeaf-privateKey.pem",
    "26e11a08cb2fdb68c3d7cac43dbd8c1b98a56d40fededc4e0c43d850996f537e",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainNotCAIntermediate-privateKey.pem",
    "f5ff984d61322ea7bb66864ec0c8ab56adf16dbcda3025a2be62ae6d2c916993",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainNotCALeaf-privateKey.pem",
    "1da1ce2d1ced1eb3573db15cca8f097fe8a4b0f456838bab87a95e44066c691c",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainNotCARoot-privateKey.pem",
    "3c98d8bdaf35b5d6e4c32e5c4c9a29d1cbf7e8746c873fb826ac96a88287f2a9",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainPathLenViolationIntermediate-privateKey.pem",
    "90a8fe7eb267602b2890e9a2ad302f4249a4bbb30f90be237906637566321fad",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainPathLenViolationLeaf-privateKey.pem",
    "0af3b334e2f09a526cef3165762f1fda59af896a97ce25cf684448a154ddc301",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainPathLenViolationRoot-privateKey.pem",
    "6b47e6642dd680c8eab8652e170fcc0b073922d480d07bc0c22caef1d79ee412",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/chainRoot-privateKey.pem",
    "2a534ca9c2fced28c4fb31562e46ce53857c8397e7a798986fcb3f07ee54478d",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/noCodeSigningExtendedUsage-privateKey.pem",
    "3449421d51a7f85f22495c73fd386d0b62b00f3dcb3ed25cc4608ae9858d6e78",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/noKeyUsage-privateKey.pem",
    "44f113ee3d8e866d62db3a33cbd64c3d850d2ee3d3215bd2086c54e5b9512976",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/test-privateKey.pem",
    "3fca68287a709bc88aabf7437517e7f1b713c9d36df565a7c6e21f6172d86a28",
  ],
  [
    "expo-updates/android/src/shared/certificates/privatekeys/validityExpired-privateKey.pem",
    "2c8c8410b9ffd96b9c3adaad43d6ba2ca9e83c3ac9bf983b33b6adeb30bec33b",
  ],
  [
    "expo-updates/android/src/shared/certificates/signatureInvalid.pem",
    "2120fe3bfde64bfa56e7b0ea02bb3a1a9aebed389e71f5eb79d7fce613421fde",
  ],
  [
    "expo-updates/android/src/shared/certificates/test.pem",
    "ff0950caeaafa3272042636cb9a747b5d75c614419fc1ebdb452355aeca68351",
  ],
  [
    "expo-updates/android/src/shared/certificates/validityExpired.pem",
    "159daa83d1b2ca691812c24654257e2a19e27b2ad7c02babfc64671285a22fdf",
  ],
]);

const KNOWN_DEPENDENCY_FIXTURE_SUFFIX =
  /(?:^|\/)((expo-updates)\/android\/src\/(?:main|shared)\/certificates\/.+|(@zxcvbn-ts\/language-common)\/src\/passwords\.json)$/;

/** Recorded directory or file stat identity for post-probe mutation checks. */
export interface TreeStatEntry {
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly isDirectory: boolean;
  readonly entriesDigest?: string;
  readonly entryCount?: number;
  readonly contentSha256?: string;
}

const READ_VERIFIED_CHUNK_BYTES = 16 * 1024;

function hashDirectoryEntries(names: Array<string>): string {
  names.sort();
  const hash = NodeCrypto.createHash("sha256");
  for (const name of names) {
    hash.update(name);
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** Stable directory device/inode identity used before and after moves. */
export interface DirectoryIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
}

export async function readDirectoryIdentity(dirPath: string): Promise<DirectoryIdentity | null> {
  try {
    const stat = await NodeFSP.lstat(dirPath, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    return { dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
}

export async function isSameDirectoryIdentity(
  dirPath: string,
  expected: DirectoryIdentity,
): Promise<boolean> {
  const actual = await readDirectoryIdentity(dirPath);
  return actual !== null && actual.dev === expected.dev && actual.ino === expected.ino;
}

function toTreeStatEntry(
  targetPath: string,
  stat: NodeFS.BigIntStats,
  extra?: {
    readonly entriesDigest?: string;
    readonly entryCount?: number;
    readonly contentSha256?: string;
  },
): TreeStatEntry {
  return {
    path: targetPath,
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    isDirectory: stat.isDirectory(),
    ...(extra?.entriesDigest !== undefined ? { entriesDigest: extra.entriesDigest } : {}),
    ...(extra?.entryCount !== undefined ? { entryCount: extra.entryCount } : {}),
    ...(extra?.contentSha256 !== undefined ? { contentSha256: extra.contentSha256 } : {}),
  };
}

/**
 * Re-stat every recorded directory and fixture file in a snapshot, failing
 * closed if any entry disappeared, changed identity, had its nanosecond
 * mtime/ctime (or file size/digest) altered, or had a directory's entry listing
 * change after verification. Directory listings stream through `opendir` and
 * abort immediately on cancellation or as soon as more than `entryCount` names
 * are encountered.
 */
export async function verifyTreeSnapshotUnchanged(
  entries: ReadonlyArray<TreeStatEntry>,
  signal?: AbortSignal,
  openDir: typeof NodeFSP.opendir = NodeFSP.opendir,
): Promise<boolean> {
  for (const entry of entries) {
    if (signal?.aborted) return false;
    try {
      const stat = await NodeFSP.lstat(entry.path, { bigint: true });
      if (stat.isSymbolicLink()) return false;
      if (stat.isDirectory() !== entry.isDirectory) return false;
      if (stat.dev !== entry.dev || stat.ino !== entry.ino) return false;
      if (stat.mtimeNs !== entry.mtimeNs || stat.ctimeNs !== entry.ctimeNs) return false;
      if (!entry.isDirectory && stat.size !== entry.size) return false;
      if (!entry.isDirectory && entry.contentSha256 !== undefined) {
        const read = await readVerifiedRegularFile(entry.path, Number(entry.size), signal);
        if (
          read === null ||
          read.stat.dev !== entry.dev ||
          read.stat.ino !== entry.ino ||
          read.stat.size !== entry.size ||
          read.stat.mtimeNs !== entry.mtimeNs ||
          read.stat.ctimeNs !== entry.ctimeNs
        ) {
          return false;
        }
        const digest = NodeCrypto.createHash("sha256").update(read.content).digest("hex");
        if (digest !== entry.contentSha256) return false;
      }
      if (entry.isDirectory && entry.entriesDigest !== undefined) {
        const maxNames = entry.entryCount ?? NESTED_WALK_MAX_ENTRIES;
        const bufferSize = Math.max(1, Math.min(32, maxNames + 1));
        const dir = await openDir(entry.path, { bufferSize });
        const names: Array<string> = [];
        try {
          while (true) {
            if (signal?.aborted) return false;
            const dirent = await dir.read();
            if (signal?.aborted) return false;
            if (dirent === null) break;
            if (names.length >= maxNames) return false;
            names.push(dirent.name);
          }
        } finally {
          await dir.close().catch(() => undefined);
        }
        if (signal?.aborted) return false;
        if (entry.entryCount !== undefined && names.length !== entry.entryCount) return false;
        if (hashDirectoryEntries(names) !== entry.entriesDigest) return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Open and read a regular non-symlink file with bounded chunked reads capped
 * at `maxBytes + 1` bytes, checking cancellation before and after each read
 * and requiring unchanged `(dev, ino, size, mtimeNs, ctimeNs)` before and
 * after the read so a concurrent or same-size rewrite fails closed.
 */
export async function readVerifiedRegularFile(
  filePath: string,
  maxBytes: number,
  signal?: AbortSignal,
  openFile: typeof NodeFSP.open = NodeFSP.open,
): Promise<{ readonly stat: NodeFS.BigIntStats; readonly content: Buffer } | null> {
  if (signal?.aborted) return null;
  let preStat: NodeFS.BigIntStats;
  try {
    preStat = await NodeFSP.lstat(filePath, { bigint: true });
    if (!preStat.isFile() || preStat.isSymbolicLink() || preStat.size > BigInt(maxBytes)) {
      return null;
    }
  } catch {
    return null;
  }
  if (signal?.aborted) return null;
  let handle: NodeFSP.FileHandle | null = null;
  try {
    const flags =
      NodeFS.constants.O_RDONLY |
      (NodeFS.constants.O_NOFOLLOW ?? 0) |
      (NodeFS.constants.O_NONBLOCK ?? 0);
    handle = await openFile(filePath, flags);
    if (signal?.aborted) return null;
    const stat = await handle.stat({ bigint: true });
    if (
      !stat.isFile() ||
      stat.dev !== preStat.dev ||
      stat.ino !== preStat.ino ||
      stat.size !== preStat.size ||
      stat.mtimeNs !== preStat.mtimeNs ||
      stat.ctimeNs !== preStat.ctimeNs ||
      stat.size > BigInt(maxBytes)
    ) {
      return null;
    }
    const readLimit = maxBytes + 1;
    const chunkSize = Math.min(READ_VERIFIED_CHUNK_BYTES, readLimit);
    const chunk = Buffer.allocUnsafe(chunkSize);
    const chunks: Array<Buffer> = [];
    let totalBytes = 0;
    while (totalBytes < readLimit) {
      if (signal?.aborted) return null;
      const remaining = readLimit - totalBytes;
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunkSize, remaining), null);
      if (signal?.aborted) return null;
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) return null;
      chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));
    }
    const endStat = await handle.stat({ bigint: true });
    if (
      signal?.aborted ||
      !endStat.isFile() ||
      endStat.dev !== stat.dev ||
      endStat.ino !== stat.ino ||
      endStat.size !== stat.size ||
      endStat.size !== BigInt(totalBytes) ||
      endStat.mtimeNs !== stat.mtimeNs ||
      endStat.ctimeNs !== stat.ctimeNs
    ) {
      return null;
    }
    const content = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, totalBytes);
    return { stat, content };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function isVerifiedDependencyPackage(
  packageDir: string,
  expectedPackageName: string,
  cache: Map<string, boolean>,
  signal?: AbortSignal,
): Promise<boolean> {
  const cacheKey = `${expectedPackageName}\0${packageDir}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  let ok = false;
  const manifestPath = NodePath.join(packageDir, "package.json");
  const read = await readVerifiedRegularFile(manifestPath, MAX_PACKAGE_MANIFEST_BYTES, signal);
  if (read !== null) {
    try {
      const parsed: unknown = JSON.parse(read.content.toString("utf8"));
      ok =
        typeof parsed === "object" &&
        parsed !== null &&
        "name" in parsed &&
        parsed.name === expectedPackageName;
    } catch {
      ok = false;
    }
  }
  cache.set(cacheKey, ok);
  return ok;
}

async function verifyKnownDependencyFixture(
  rootDir: string,
  childPath: string,
  packageCache: Map<string, boolean>,
  signal?: AbortSignal,
): Promise<TreeStatEntry | null> {
  if (signal?.aborted) return null;
  const relPath = NodePath.relative(rootDir, childPath).replaceAll("\\", "/");
  const match = KNOWN_DEPENDENCY_FIXTURE_SUFFIX.exec(relPath);
  if (match === null) return null;
  const fixtureKey = match[1]!;
  const expectedPackageName = (match[2] ?? match[3])!;
  const expectedSha = KNOWN_DEPENDENCY_FIXTURES.get(fixtureKey);
  if (expectedSha === undefined) return null;
  const packagePrefixLen = relPath.length - fixtureKey.length + expectedPackageName.length;
  const packageRel = relPath.slice(0, packagePrefixLen);
  const packageDir = NodePath.join(rootDir, packageRel);
  if (!(await isVerifiedDependencyPackage(packageDir, expectedPackageName, packageCache, signal))) {
    return null;
  }

  const read = await readVerifiedRegularFile(childPath, MAX_KNOWN_DEPENDENCY_FIXTURE_BYTES, signal);
  if (read === null) return null;
  const digest = NodeCrypto.createHash("sha256").update(read.content).digest("hex");
  if (digest !== expectedSha) return null;
  return toTreeStatEntry(childPath, read.stat, { contentSha256: expectedSha });
}

/** Maximum time for bounded dependency walks when no caller AbortSignal is supplied. */
const DEFAULT_DEPENDENCY_WALK_TIMEOUT_MS = 30_000;

/** Directory-level `node_modules/` entry emitted by Git `--directory` listings. */
const DEPENDENCY_DIR_ENTRY = /(^|\/)node_modules\/$/;

/** Ignored media to copy to evidence before its folder goes. */
export interface MediaFile {
  /** Relative to its member's folder. */
  readonly relative: string;
  readonly bytes: number;
  /** A file rewritten at the same size still counts as changed. */
  readonly modifiedMs: number;
}

/**
 * The plan's size walk of one folder stops at this many entries or after this
 * long, and the walks of one plan stop after `SIZE_WALK_BUDGET_MS` together.
 * A folder past any of them has no size ("size unknown"); the plan itself is
 * still complete, since no decision depends on a size.
 */
const SIZE_WALK_MAX_ENTRIES = 1_000_000;
export const SIZE_WALK_TIMEOUT_MS = 20_000;
export const SIZE_WALK_BUDGET_MS = 180_000;
/** Ignored folders are walked for media; one this large keeps the folder instead. */
export const IGNORED_WALK_MAX_ENTRIES = 20_000;
/**
 * Allowlisted build-output folders (`dist/`, `dist-electron/`, `.astro/`, `.build/`,
 * `.generated/`, `plugins/<name>/lib/`) are walked fail-closed up to this many entries
 * per worktree; real monorepo builds (`apps/web/dist` + `apps/server/dist`) hold ~11k+.
 */
export const BUILD_OUTPUT_WALK_MAX_ENTRIES = 100_000;
const NESTED_WALK_MAX_ENTRIES = 2_000_000;
export const NESTED_WALK_TIMEOUT = "30 seconds";

const REBUILDABLE_BUILD_OUTPUT_DIR = /(^|\/)(dist|dist-electron|\.astro|\.build|\.generated)\/$/;
const REBUILDABLE_PLUGIN_LIB_DIR = /(^|\/)plugins\/[^/]+\/lib\/$/;
const TSBUILDINFO_FILE = /(^|\/)[^/]+\.tsbuildinfo$/;
const PROTECTED_PATH_SEGMENTS = new Set([".artifacts", "reports", ".specweave", ".git"]);

function isProtectedSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  return PROTECTED_PATH_SEGMENTS.has(lower) || lower.startsWith(".env");
}

function hasProtectedPathSegment(relative: string): boolean {
  return relative
    .replaceAll("\\", "/")
    .split("/")
    .some((segment) => segment !== "" && isProtectedSegment(segment));
}

function isInsideRealDir(baseReal: string, candidateReal: string): boolean {
  const rel = NodePath.relative(baseReal, candidateReal);
  return rel !== "" && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
}

function isWithinOrEqualRealDir(baseReal: string, candidateReal: string): boolean {
  return candidateReal === baseReal || isInsideRealDir(baseReal, candidateReal);
}

/**
 * Strictly gitignored build-output directory names eligible for fail-closed
 * content verification. Protected subtrees (`.artifacts/`, `reports/`,
 * `.specweave/`, `.git/`, `.env*`), `build/`, and arbitrary `lib/` never match.
 */
export function isRebuildableBuildOutputDir(entry: string): boolean {
  // Git ls-files emits POSIX '/' separators on every platform; reject literal
  // backslashes so a POSIX directory named `notes\dist/` is never aliased to `notes/dist/`.
  if (entry.includes("\\")) return false;
  if (hasProtectedPathSegment(entry)) return false;
  return REBUILDABLE_BUILD_OUTPUT_DIR.test(entry) || REBUILDABLE_PLUGIN_LIB_DIR.test(entry);
}

/**
 * Verify a gitignored `*.tsbuildinfo` entry is a non-secret, non-protected real
 * regular file inside `root`, returning its stat snapshot on success.
 */
async function verifyTsBuildInfoFileSnapshot(
  root: string,
  relative: string,
): Promise<TreeStatEntry | null> {
  if (relative.includes("\\")) return null;
  if (!TSBUILDINFO_FILE.test(relative) || NodePath.isAbsolute(relative)) return null;
  if (relative.split("/").includes("..")) return null;
  if (hasProtectedPathSegment(relative)) return null;
  if (mayHoldSecret(NodePath.posix.basename(relative))) return null;
  try {
    const rootReal = await NodeFSP.realpath(root);
    const target = NodePath.join(root, relative);
    const stat = await NodeFSP.lstat(target, { bigint: true });
    if (!stat.isFile()) return null;
    const parentReal = await NodeFSP.realpath(NodePath.dirname(target));
    if (!isWithinOrEqualRealDir(rootReal, parentReal)) return null;
    return toTreeStatEntry(NodePath.join(parentReal, NodePath.basename(target)), stat);
  } catch {
    return null;
  }
}

async function isVerifiedTsBuildInfoFile(root: string, relative: string): Promise<boolean> {
  return (await verifyTsBuildInfoFileSnapshot(root, relative)) !== null;
}

/**
 * Bounded, fail-closed verification of a strictly gitignored build-output
 * directory (`dist/`, `dist-electron/`, `.astro/`, `.build/`, `.generated/`,
 * `plugins/<name>/lib/`). Streams directory entries with `opendir` so a huge
 * flat directory stops immediately when the shared budget runs out. Returns
 * false on any secret/env/key file, nested repository, protected directory
 * (`.artifacts`, `reports`, `.specweave`, `.git`, `.env*`), absolute/escaping/
 * self-pointing/broken symlink, special file, budget exhaustion, or filesystem
 * error. When `snapshot` is provided, every visited directory's bigint stat is
 * appended for post-probe mutation checks.
 */
export async function verifyRebuildableBuildOutput(
  root: string,
  relativeDir: string,
  budget: { remaining: number } = { remaining: BUILD_OUTPUT_WALK_MAX_ENTRIES },
  snapshot?: Array<TreeStatEntry>,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!isRebuildableBuildOutputDir(relativeDir)) return false;
  return walkBuildOutput(root, relativeDir, budget, snapshot, signal);
}

/**
 * A generated-output folder (worktreeGeneratedOutput.ts) through the same walk;
 * "media" when a "checked" one holds media or a test result bundle.
 */
export async function verifyGeneratedOutput(
  root: string,
  relativeDir: string,
  budget: { remaining: number },
  signal: AbortSignal,
): Promise<"generated" | "media" | "blocked"> {
  const kind = generatedOutputDir(relativeDir);
  if (kind === null) return "blocked";
  const found = { media: false };
  const clean = await walkBuildOutput(root, relativeDir, budget, undefined, signal, (rel, dir) => {
    found.media = kind === "checked" && generatedOutputHoldsMedia(relativeDir, rel, dir);
    return !found.media;
  });
  return found.media ? "media" : clean ? "generated" : "blocked";
}

async function walkBuildOutput(
  root: string,
  relativeDir: string,
  budget: { remaining: number },
  snapshot: Array<TreeStatEntry> | undefined,
  signal: AbortSignal | undefined,
  /** Sees each directory and file by its path inside the walked folder; false stops the walk. */
  visit?: (relative: string, isDirectory: boolean) => boolean,
): Promise<boolean> {
  if (signal?.aborted) return false;
  const normalized = relativeDir.replace(/\/$/, "");
  if (normalized === "" || NodePath.isAbsolute(normalized) || normalized.split("/").includes(".."))
    return false;
  let rootReal: string;
  let dirReal: string;
  try {
    rootReal = await NodeFSP.realpath(root);
    const target = NodePath.join(root, normalized);
    const topStat = await NodeFSP.lstat(target);
    if (!topStat.isDirectory()) return false;
    dirReal = await NodeFSP.realpath(target);
  } catch {
    return false;
  }
  if (!isInsideRealDir(rootReal, dirReal)) return false;

  const pending: Array<string> = [dirReal];
  while (pending.length > 0) {
    if (signal?.aborted) return false;
    const current = pending.pop()!;
    let currentStat: NodeFS.BigIntStats | undefined;
    if (snapshot !== undefined) {
      try {
        currentStat = await NodeFSP.lstat(current, { bigint: true });
        if (!currentStat.isDirectory() || currentStat.isSymbolicLink()) return false;
      } catch {
        return false;
      }
    }
    let dir;
    try {
      dir = await NodeFSP.opendir(current);
    } catch {
      return false;
    }
    let hasHead = false;
    let hasObjects = false;
    let hasRefs = false;
    const names: Array<string> | undefined = snapshot !== undefined ? [] : undefined;
    try {
      for await (const dirent of dir) {
        if (signal?.aborted) return false;
        budget.remaining -= 1;
        if (budget.remaining < 0) return false;
        names?.push(dirent.name);
        const lowerName = dirent.name.toLowerCase();
        if (lowerName === ".git") return false;
        if (lowerName === "head") hasHead = true;
        else if (lowerName === "objects") hasObjects = true;
        else if (lowerName === "refs") hasRefs = true;
        if (hasHead && hasObjects && hasRefs) return false;

        const childPath = NodePath.join(current, dirent.name);
        let isDir = dirent.isDirectory();
        let isSymlink = dirent.isSymbolicLink();
        let isFile = dirent.isFile();
        if (
          !isDir &&
          !isSymlink &&
          !isFile &&
          !dirent.isFIFO() &&
          !dirent.isSocket() &&
          !dirent.isBlockDevice() &&
          !dirent.isCharacterDevice()
        ) {
          try {
            const stat = await NodeFSP.lstat(childPath);
            isDir = stat.isDirectory();
            isSymlink = stat.isSymbolicLink();
            isFile = stat.isFile();
          } catch {
            return false;
          }
        }
        const inWalk = () => NodePath.relative(dirReal, childPath).split(NodePath.sep).join("/");
        if (isDir) {
          if (isProtectedSegment(dirent.name)) return false;
          if (visit !== undefined && !visit(inWalk(), true)) return false;
          pending.push(childPath);
          continue;
        }
        if (isSymlink) {
          if (isProtectedSegment(dirent.name) || isBuildOutputSecretFile(dirent.name)) return false;
          try {
            const linkTarget = await NodeFSP.readlink(childPath);
            if (NodePath.isAbsolute(linkTarget)) return false;
            const resolved = await NodeFSP.realpath(childPath);
            if (!isInsideRealDir(dirReal, resolved)) return false;
          } catch {
            return false;
          }
          // Valid relative symlink staying strictly inside `dirReal` (e.g. SwiftPM `.build/debug`).
          // Do not descend into it; its target is visited directly by real path.
          continue;
        }
        if (isFile) {
          if (isBuildOutputSecretFile(dirent.name)) return false;
          if (visit !== undefined && !visit(inWalk(), false)) return false;
          continue;
        }
        return false;
      }
    } catch {
      return false;
    } finally {
      await dir.close().catch(() => undefined);
    }
    if (snapshot !== undefined && currentStat !== undefined && names !== undefined) {
      snapshot.push(
        toTreeStatEntry(current, currentStat, {
          entriesDigest: hashDirectoryEntries(names),
          entryCount: names.length,
        }),
      );
    }
  }
  return true;
}

/**
 * Bounded, fail-closed verification of a gitignored dependency directory
 * (`node_modules`) before pruning it from a kept worktree. Walks with
 * `opendir` without following symlinks and returns `null` on any nested
 * repository (`.git` or bare repo), hard secret/credential file or symlink
 * (`.env*`, private keys, keystores, `.npmrc`, `.netrc`, `.pypirc`,
 * `token.txt`, `secret.txt`, `private.pem` — allowing only unmodified
 * SHA-256-verified `expo-updates` certificate fixtures), unreadable directory,
 * entry limit, or abort. On success, returns a snapshot of visited directories
 * and verified `.pem` fixture files for post-probe mutation checks.
 */
export async function verifyPrunableDependencyDirWithSnapshot(
  rootDir: string,
  signal: AbortSignal,
): Promise<ReadonlyArray<TreeStatEntry> | null> {
  if (signal.aborted) return null;
  let rootStat;
  try {
    rootStat = await NodeFSP.lstat(rootDir, { bigint: true });
  } catch {
    return null;
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return null;

  const snapshot: Array<TreeStatEntry> = [];
  const packageCache = new Map<string, boolean>();
  const pending: Array<string> = [rootDir];
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return null;
    const current = pending.pop()!;
    let currentStat;
    try {
      currentStat = await NodeFSP.lstat(current, { bigint: true });
    } catch {
      return null;
    }
    if (!currentStat.isDirectory() || currentStat.isSymbolicLink()) return null;

    let dir;
    try {
      dir = await NodeFSP.opendir(current);
    } catch {
      return null;
    }
    let hasHead = false;
    let hasObjects = false;
    let hasRefs = false;
    const names: Array<string> = [];
    try {
      for await (const dirent of dir) {
        if (signal.aborted) return null;
        seen += 1;
        if (seen > NESTED_WALK_MAX_ENTRIES) return null;
        names.push(dirent.name);
        const lowerName = dirent.name.toLowerCase();
        if (lowerName === ".git") return null;
        if (lowerName === "head") hasHead = true;
        else if (lowerName === "objects") hasObjects = true;
        else if (lowerName === "refs") hasRefs = true;
        if (hasHead && hasObjects && hasRefs) return null;

        const childPath = NodePath.join(current, dirent.name);
        let isDir = dirent.isDirectory();
        let isSymlink = dirent.isSymbolicLink();
        let isFile = dirent.isFile();
        if (
          !isDir &&
          !isSymlink &&
          !isFile &&
          !dirent.isFIFO() &&
          !dirent.isSocket() &&
          !dirent.isBlockDevice() &&
          !dirent.isCharacterDevice()
        ) {
          try {
            const stat = await NodeFSP.lstat(childPath);
            isDir = stat.isDirectory();
            isSymlink = stat.isSymbolicLink();
            isFile = stat.isFile();
          } catch {
            return null;
          }
        }
        if (isDependencySecretEntry(dirent.name, isDir)) {
          if (!isDir && !isSymlink && isFile) {
            const fixture = await verifyKnownDependencyFixture(
              rootDir,
              childPath,
              packageCache,
              signal,
            );
            if (fixture !== null) {
              snapshot.push(fixture);
              continue;
            }
          }
          return null;
        }
        if (isDir) {
          if (lowerName.startsWith(".env")) return null;
          pending.push(childPath);
        }
      }
    } catch {
      return null;
    } finally {
      await dir.close().catch(() => undefined);
    }
    snapshot.push(
      toTreeStatEntry(current, currentStat, {
        entriesDigest: hashDirectoryEntries(names),
        entryCount: names.length,
      }),
    );
  }
  return snapshot;
}

export async function verifyPrunableDependencyDir(
  rootDir: string,
  signal: AbortSignal,
): Promise<boolean> {
  return (await verifyPrunableDependencyDirWithSnapshot(rootDir, signal)) !== null;
}

/**
 * Snapshot every real directory in `rootReal` outside already-walked ignored
 * subtrees (`skipRoots`), recording both bigint stats and an entry-name digest
 * so any late file created in an existing source directory (e.g. `src/.env`)
 * during post-Git holder scans invalidates the snapshot before removal.
 */
async function snapshotWorktreeDirectories(
  rootReal: string,
  skipRoots: ReadonlySet<string>,
  snapshotByPath: Map<string, TreeStatEntry>,
  signal: AbortSignal,
): Promise<boolean> {
  const pending: Array<string> = [rootReal];
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return false;
    const current = pending.pop()!;
    let currentStat: NodeFS.BigIntStats;
    try {
      currentStat = await NodeFSP.lstat(current, { bigint: true });
    } catch {
      return false;
    }
    if (!currentStat.isDirectory() || currentStat.isSymbolicLink()) return false;

    let dir;
    try {
      dir = await NodeFSP.opendir(current);
    } catch {
      return false;
    }
    const names: Array<string> = [];
    try {
      for await (const dirent of dir) {
        if (signal.aborted) return false;
        seen += 1;
        if (seen > NESTED_WALK_MAX_ENTRIES) return false;
        names.push(dirent.name);
        const lowerName = dirent.name.toLowerCase();
        if (lowerName === ".git") {
          // Top-level `.git` belongs to the worktree itself; nested `.git` fails closed.
          if (current !== rootReal) return false;
          continue;
        }
        const childPath = NodePath.join(current, dirent.name);
        if (skipRoots.has(childPath)) continue;
        let isDir = dirent.isDirectory();
        let isSymlink = dirent.isSymbolicLink();
        const isFile = dirent.isFile();
        if (
          !isDir &&
          !isSymlink &&
          !isFile &&
          !dirent.isFIFO() &&
          !dirent.isSocket() &&
          !dirent.isBlockDevice() &&
          !dirent.isCharacterDevice()
        ) {
          try {
            const stat = await NodeFSP.lstat(childPath);
            isDir = stat.isDirectory();
            isSymlink = stat.isSymbolicLink();
          } catch {
            return false;
          }
        }
        if (isDir && !isSymlink) {
          pending.push(childPath);
        }
      }
    } catch {
      return false;
    } finally {
      await dir.close().catch(() => undefined);
    }
    snapshotByPath.set(
      current,
      toTreeStatEntry(current, currentStat, {
        entriesDigest: hashDirectoryEntries(names),
        entryCount: names.length,
      }),
    );
  }
  return true;
}

/**
 * Fail-closed check for `git ls-files --others --ignored --exclude-standard --directory -z`
 * output in orphan worktrees, returning a stat + entry-digest snapshot of the
 * worktree root, every directory in the worktree (including tracked source
 * directories outside the verified outputs), and every verified ignored
 * directory/fixture on success, or `null` when blocked.
 */
export async function onlyRebuildableIgnoresWithSnapshot(
  root: string,
  stdout: string,
  maxEntries: number = BUILD_OUTPUT_WALK_MAX_ENTRIES,
  signal?: AbortSignal,
): Promise<ReadonlyArray<TreeStatEntry> | null> {
  const activeSignal = signal ?? AbortSignal.timeout(DEFAULT_DEPENDENCY_WALK_TIMEOUT_MS);
  let rootReal: string;
  let rootStat: NodeFS.BigIntStats;
  try {
    rootReal = await NodeFSP.realpath(root);
    rootStat = await NodeFSP.lstat(rootReal, { bigint: true });
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return null;
  } catch {
    return null;
  }
  const snapshotByPath = new Map<string, TreeStatEntry>([
    [rootReal, toTreeStatEntry(rootReal, rootStat)],
  ]);
  const verifiedIgnoredRoots = new Set<string>();
  const buildBudget = { remaining: maxEntries };
  for (const entry of stdout.split("\0")) {
    if (entry === "") continue;
    if (activeSignal.aborted || entry.includes("\\")) return null;
    if (DEPENDENCY_DIR_ENTRY.test(entry)) {
      const target = NodePath.join(rootReal, entry.replace(/\/$/, ""));
      const depSnapshot = await verifyPrunableDependencyDirWithSnapshot(target, activeSignal);
      if (depSnapshot === null) return null;
      verifiedIgnoredRoots.add(target);
      for (const item of depSnapshot) {
        snapshotByPath.set(item.path, item);
      }
      continue;
    }
    if (TSBUILDINFO_FILE.test(entry)) {
      const fileStat = await verifyTsBuildInfoFileSnapshot(rootReal, entry);
      if (fileStat === null) return null;
      snapshotByPath.set(fileStat.path, fileStat);
      continue;
    }
    if (onlyDependencyIgnores(entry)) {
      const target = NodePath.join(rootReal, entry.replace(/\/$/, ""));
      try {
        const stat = await NodeFSP.lstat(target, { bigint: true });
        if (stat.isSymbolicLink()) return null;
        snapshotByPath.set(target, toTreeStatEntry(target, stat));
      } catch {
        return null;
      }
      continue;
    }
    if (isRebuildableBuildOutputDir(entry)) {
      const target = NodePath.join(rootReal, entry.replace(/\/$/, ""));
      const buildSnapshot: Array<TreeStatEntry> = [];
      if (
        !(await verifyRebuildableBuildOutput(
          rootReal,
          entry,
          buildBudget,
          buildSnapshot,
          activeSignal,
        ))
      )
        return null;
      verifiedIgnoredRoots.add(target);
      for (const item of buildSnapshot) {
        snapshotByPath.set(item.path, item);
      }
      continue;
    }
    return null;
  }
  if (
    !(await snapshotWorktreeDirectories(
      rootReal,
      verifiedIgnoredRoots,
      snapshotByPath,
      activeSignal,
    ))
  ) {
    return null;
  }
  return Array.from(snapshotByPath.values());
}

/**
 * Fail-closed check for `git ls-files --others --ignored --exclude-standard --directory -z`
 * output in orphan worktrees: verifies `node_modules/` directories with
 * `verifyPrunableDependencyDir`, verifies `*.tsbuildinfo` is a real regular file,
 * accepts other dependency/cache ignores, and accepts allowlisted build-output
 * directories verified by `verifyRebuildableBuildOutput`.
 */
export async function onlyRebuildableIgnores(
  root: string,
  stdout: string,
  maxEntries: number = BUILD_OUTPUT_WALK_MAX_ENTRIES,
  signal?: AbortSignal,
): Promise<boolean> {
  return (await onlyRebuildableIgnoresWithSnapshot(root, stdout, maxEntries, signal)) !== null;
}

/**
 * Untracked or ignored entries of a member (Git's `--directory` listing),
 * without the members nested in it: a folder on the way to one is opened and
 * its other entries listed instead. Directories keep their trailing slash.
 */
export async function entriesOutsideMembers(
  root: string,
  entries: ReadonlyArray<string>,
  inside: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const kept: Array<string> = [];
  const pending = [...entries];
  while (pending.length > 0) {
    const entry = pending.pop()!;
    const relative = entry.replace(/\/$/, "");
    if (relative === "") continue;
    if (inside.some((member) => relative === member || relative.startsWith(`${member}/`))) continue;
    if (!inside.some((member) => member.startsWith(`${relative}/`))) {
      kept.push(entry);
      continue;
    }
    for (const dirent of await NodeFSP.readdir(NodePath.join(root, relative), {
      withFileTypes: true,
    }))
      pending.push(`${relative}/${dirent.name}${dirent.isDirectory() ? "/" : ""}`);
  }
  return kept.toSorted();
}

/**
 * Ignored entries that are neither rebuildable nor evidence, by name, and the
 * evidence files to copy (`isEvidenceFile`). An ignored folder is opened
 * (without following links) so a screenshot or reports folder can go once its
 * files are copied; a folder too large to list counts as data.
 */
export async function classifyIgnored(
  root: string,
  entries: ReadonlyArray<string>,
  buildMaxEntries: number = BUILD_OUTPUT_WALK_MAX_ENTRIES,
  signal?: AbortSignal,
): Promise<{
  readonly other: ReadonlyArray<string>;
  readonly media: ReadonlyArray<MediaFile>;
  /** Generated output folders holding media; present only when there is one. */
  readonly generatedWithMedia?: ReadonlyArray<string>;
}> {
  const activeSignal = signal ?? AbortSignal.timeout(DEFAULT_DEPENDENCY_WALK_TIMEOUT_MS);
  const other: Array<string> = [];
  const media: Array<MediaFile> = [];
  const generatedWithMedia: Array<string> = [];
  const done = () =>
    generatedWithMedia.length > 0 ? { other, media, generatedWithMedia } : { other, media };
  const buildBudget = { remaining: buildMaxEntries };
  let seen = 0;
  const file = async (relative: string) => {
    const normalized = relative.split(NodePath.sep).join("/");
    const base = NodePath.basename(relative);
    if (mayHoldSecret(base)) {
      other.push(base);
      return;
    }
    const target = NodePath.join(root, relative);
    const stat = await NodeFSP.lstat(target);
    if (stat.isFile() && isEvidenceFile(normalized)) {
      media.push({
        relative: NodePath.normalize(relative),
        bytes: stat.size,
        modifiedMs: stat.mtimeMs,
      });
      return;
    }
    if (TSBUILDINFO_FILE.test(normalized)) {
      if (await isVerifiedTsBuildInfoFile(root, normalized)) return;
      other.push(base);
      return;
    }
    if (!normalized.includes("\\") && onlyDependencyIgnores(normalized)) return;
    if (stat.isFile() && isGeneratedInfoPlist(normalized, entries)) return;
    other.push(base);
  };
  for (const entry of entries) {
    if (activeSignal.aborted) {
      other.push(NodePath.basename(entry.replace(/\/$/, "")) || "ignored");
      return done();
    }
    if (!entry.endsWith("/")) {
      await file(entry);
      continue;
    }
    if (!entry.includes("\\") && DEPENDENCY_DIR_ENTRY.test(entry)) {
      const dirPath = NodePath.join(root, entry.replace(/\/$/, ""));
      if (await verifyPrunableDependencyDir(dirPath, activeSignal)) continue;
      other.push("node_modules");
      continue;
    }
    if (!entry.includes("\\") && onlyDependencyIgnores(entry)) continue;
    if (isRebuildableBuildOutputDir(entry)) {
      if (await verifyRebuildableBuildOutput(root, entry, buildBudget)) continue;
      other.push(NodePath.basename(entry.replace(/\/$/, "")));
      continue;
    }
    if (generatedOutputDir(entry) !== null) {
      const held = await verifyGeneratedOutput(root, entry, buildBudget, activeSignal);
      if (held === "media") generatedWithMedia.push(entry);
      else if (held === "blocked") other.push(NodePath.basename(entry.replace(/\/$/, "")));
      continue;
    }
    const pending = [entry.replace(/\/$/, "")];
    while (pending.length > 0) {
      if (activeSignal.aborted) {
        other.push(NodePath.basename(entry.replace(/\/$/, "")));
        return done();
      }
      const folder = pending.pop()!;
      const dirents = await NodeFSP.readdir(NodePath.join(root, folder), { withFileTypes: true });
      seen += dirents.length;
      if (seen > IGNORED_WALK_MAX_ENTRIES) {
        other.push(NodePath.basename(entry.replace(/\/$/, "")));
        return done();
      }
      for (const dirent of dirents) {
        const relative = `${folder}/${dirent.name}`;
        if (dirent.isDirectory()) {
          if (dirent.name === "node_modules") {
            if (!(await verifyPrunableDependencyDir(NodePath.join(root, relative), activeSignal))) {
              other.push("node_modules");
            }
          } else {
            pending.push(relative);
          }
        } else await file(relative);
      }
    }
  }
  return done();
}

/** A `.git` entry, or the HEAD, objects and refs of a bare repository. */
function holdsRepository(names: ReadonlyArray<string>): boolean {
  const markers = new Set(names.map((name) => name.toLowerCase()));
  return (
    markers.has(".git") || (markers.has("head") && markers.has("objects") && markers.has("refs"))
  );
}

/** A repository in the given untracked or ignored entries; null when the walk ran out. */
export async function findRepository(
  root: string,
  entries: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<boolean | null> {
  const pending: Array<string> = [];
  for (const entry of entries) {
    const relative = entry.replace(/\/$/, "");
    if (NodePath.basename(relative).toLowerCase() === ".git") return true;
    pending.push(NodePath.join(root, relative));
  }
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return null;
    const target = pending.pop()!;
    const stat = await NodeFSP.lstat(target);
    if (!stat.isDirectory()) continue;
    const dirents = await NodeFSP.readdir(target, { withFileTypes: true });
    seen += dirents.length;
    if (seen > NESTED_WALK_MAX_ENTRIES) return null;
    if (holdsRepository(dirents.map((dirent) => dirent.name))) return true;
    for (const dirent of dirents)
      if (dirent.isDirectory()) pending.push(NodePath.join(target, dirent.name));
  }
  return false;
}

/**
 * Bytes on disk outside dependency installs, without following links; null
 * when the walk passes its entry limit or is aborted. With `dependencies` it
 * measures an install itself, leaving out files another hard link (a package
 * store) also holds, since removing this link frees nothing. A copy-on-write
 * clone (pnpm on APFS) reads as a plain file, so its blocks count in full.
 */
export async function folderBytes(
  root: string,
  signal: AbortSignal,
  dependencies = false,
): Promise<number | null> {
  const pending = [root];
  let bytes = 0;
  let seen = 0;
  while (pending.length > 0) {
    if (signal.aborted) return null;
    const folder = pending.pop()!;
    const dirents = await NodeFSP.readdir(folder, { withFileTypes: true });
    for (const dirent of dirents) {
      seen += 1;
      if (seen > SIZE_WALK_MAX_ENTRIES) return null;
      const target = NodePath.join(folder, dirent.name);
      if (dirent.isDirectory()) {
        if (dependencies || dirent.name !== "node_modules") pending.push(target);
        continue;
      }
      const stat = await NodeFSP.lstat(target).catch(() => null);
      if (stat === null) continue;
      // A file hard-linked from a package store too frees nothing when this link goes.
      if (dependencies && stat.nlink > 1) continue;
      bytes += stat.blocks > 0 ? stat.blocks * 512 : stat.size;
    }
  }
  return bytes;
}
