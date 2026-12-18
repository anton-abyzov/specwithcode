// @effect-diagnostics nodeBuiltinImport:off -- create-only writes and descriptor identity checks.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  type ShareAddToProjectInput,
  type ShareAddToProjectResult,
  type ShareBundleDetail,
  ShareBundleError,
} from "@specweave-studio/contracts";
import {
  SHARE_BUNDLE_MAX_SEGMENT_BYTES,
  shareBundlePath,
  shareBundlePathKey,
  sharePathPolicy,
  isShareSettingsFolder,
  shareBundlePathConflict,
  shareBundleConflictMessage,
  occupiesShareManifestPath,
} from "@specweave-studio/shared/shareBundlePath";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { realpathNative, type SensitivePathGuard } from "../workspace/WorkspaceSensitivePaths.ts";
import type { BlobReader } from "./ZipWriter.ts";

const isBundleError = Schema.is(ShareBundleError);
const refuse = (message: string) => new ShareBundleError({ code: "invalid", message });
const changed = () => refuse("A destination folder or file changed or is a link.");
function risk(name: string) {
  const { key: folded, settings } = sharePathPolicy(name);
  if (settings) return "settings";
  const leaf = folded.split("/").at(-1)!;
  if (/\.(html?|xhtml|xht)$/.test(leaf)) return "html";
  if (leaf.endsWith(".svg")) return "script";
  if (/\.(js|mjs|sh|command|bat|ps1|py)$/.test(leaf)) return "script";
  return null;
}

type Identity = Pick<NodeFS.BigIntStats, "dev" | "ino" | "isDirectory">;
const stat = (file: string) => NodeFSP.lstat(file, { bigint: true });
const same = (a: Identity, b: Identity) => a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
const noFollow = NodeFS.constants.O_NOFOLLOW ?? 0;
const pin = async (platform: NodeJS.Platform, folder: string, expected: Identity) => {
  if (platform !== "linux") return { path: folder, close: async () => {} };
  const handle = await NodeFSP.open(
    folder,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | noFollow,
  );
  try {
    if (!same(expected, await handle.stat({ bigint: true }))) throw changed();
    return { path: "/proc/self/fd/" + handle.fd, close: () => handle.close() };
  } catch (error) {
    await handle.close();
    throw error;
  }
};

type BeforeCreate = (path: string) => Promise<void>;
interface CreatedEntry {
  readonly path: string;
  readonly identity: Identity;
  readonly parent: Identity;
}
const inspect = (path: string) =>
  stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });

// Only a held Linux parent makes the name safe to remove after a swap.
// A path outside that handle might already point at somebody else's file.
async function removePinnedEmpty(path: string, identity: Identity) {
  const current = await stat(path);
  if (!same(identity, current)) throw changed();
  if (current.isDirectory()) await NodeFSP.rmdir(path);
  else if (current.isFile() && current.size === 0n) await NodeFSP.unlink(path);
  else throw changed();
}

// Remove children first and preserve unrelated entries. A renamed directory
// can still be identified among siblings under its original parent.
async function cleanRecorded(
  platform: NodeJS.Platform,
  project: string,
  root: Identity,
  created: CreatedEntry[],
  recovering = false,
) {
  const key = (id: Identity) => id.dev.toString() + ":" + id.ino.toString();
  const children = new Map<string, CreatedEntry[]>();
  for (const entry of created) {
    const list = children.get(key(entry.parent)) ?? [];
    list.push(entry);
    children.set(key(entry.parent), list);
  }
  let incomplete = false;
  const clean = async (parent: string, expected: Identity): Promise<void> => {
    for (const { path, identity } of (children.get(key(expected)) ?? []).toReversed()) {
      try {
        const actual =
          platform === "linux" ? await NodeFSP.stat(parent, { bigint: true }) : await stat(parent);
        if (!same(expected, actual)) throw changed();
        let candidate = NodePath.join(parent, NodePath.basename(path));
        const original = await inspect(candidate);
        // On restart only the exact recorded path is eligible. A previous
        // cleanup may already have removed some of the recorded entries.
        if (recovering && !original) continue;
        if (!original || !same(identity, original)) {
          if (recovering || !identity.isDirectory()) throw changed();
          for (const sibling of await NodeFSP.readdir(parent)) {
            const alternative = NodePath.join(parent, sibling);
            const other = await inspect(alternative);
            if (other && same(identity, other)) {
              candidate = alternative;
              break;
            }
          }
        }
        const current = await inspect(candidate);
        if (!current || !same(identity, current)) throw changed();
        if (identity.isDirectory() !== current.isDirectory() || current.isSymbolicLink())
          throw changed();
        if (identity.isDirectory()) {
          const dir = await pin(platform, candidate, identity);
          try {
            await clean(dir.path, identity);
          } finally {
            await dir.close();
          }
          if (!same(identity, await stat(candidate))) throw changed();
          await NodeFSP.rmdir(candidate);
        } else if (current.isFile()) await NodeFSP.unlink(candidate);
      } catch {
        // Keep cleaning siblings even when a replacement prevents rmdir.
        incomplete = true;
      }
    }
  };
  await clean(project, root);
  if (incomplete) throw changed();
}

const rollbackPrefix = "share-rollback-";
const recordName = "created.json";
const isRecord = Schema.is(
  Schema.Struct({
    version: Schema.Literal(1),
    entries: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        dev: Schema.String,
        ino: Schema.String,
        directory: Schema.Boolean,
      }),
    ),
  }),
);

async function writeRecord(folder: string, created: CreatedEntry[]) {
  const root = created[0]!.path;
  const rows = created.map(({ path, identity }) => ({
    path: NodePath.relative(root, path).split(NodePath.sep).join("/"),
    dev: identity.dev.toString(),
    ino: identity.ino.toString(),
    directory: identity.isDirectory(),
  }));
  const name = NodePath.join(folder, recordName);
  const file = await NodeFSP.open(name, "wx", 0o600);
  let identity: Identity | undefined;
  try {
    try {
      identity = await file.stat({ bigint: true });
      await file.writeFile(JSON.stringify({ version: 1, entries: rows }));
      await file.sync();
    } finally {
      await file.close();
    }
    return identity;
  } catch (error) {
    // The source has not moved yet. Remove only our own partial record,
    // after closing its handle so this also works on Windows.
    const current = await inspect(name).catch(() => null);
    if (identity && current && same(identity, current))
      await NodeFSP.unlink(name).catch(() => undefined);
    throw error;
  }
}

// Decode every row before removing anything. Parents must precede their
// children and all names are relative to copy, never to the state directory.
async function readRecord(folder: string, root: Identity) {
  const name = NodePath.join(folder, recordName);
  const info = await stat(name);
  if (!info.isFile() || info.nlink !== 1n || info.size > 64n * 1024n * 1024n) throw changed();
  const handle = await NodeFSP.open(
    name,
    NodeFS.constants.O_RDONLY | noFollow | (NodeFS.constants.O_NONBLOCK ?? 0),
  );
  let rows: unknown;
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || opened.nlink !== 1n || opened.size !== info.size || !same(info, opened))
      throw changed();
    rows = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await handle.readFile()));
  } finally {
    await handle.close();
  }
  if (!isRecord(rows) || !rows.entries.length) throw changed();
  const entries: CreatedEntry[] = [];
  const seen = new Map<string, Identity>();
  const ids = new Set<string>([root.dev + ":" + root.ino]);
  for (const { path, dev, ino, directory } of rows.entries) {
    const first = entries.length === 0;
    if (
      (first ? path !== "" || !directory : !shareBundlePath(path).ok) ||
      seen.has(path) ||
      dev !== root.dev.toString() ||
      !/^[1-9][0-9]{0,19}$/.test(ino) ||
      ids.has(dev + ":" + ino)
    )
      throw changed();
    const parent = first ? root : seen.get(path.substring(0, path.lastIndexOf("/")));
    if (!parent?.isDirectory()) throw changed();
    const identity = { dev: BigInt(dev), ino: BigInt(ino), isDirectory: () => directory };
    seen.set(path, identity);
    ids.add(dev + ":" + ino);
    entries.push({ path: first ? "copy" : path, identity, parent });
  }
  return { info, entries };
}

async function finishRollback(folder: string, record: Identity) {
  const name = NodePath.join(folder, recordName);
  if (!same(record, await stat(name))) throw changed();
  await NodeFSP.unlink(name);
  await NodeFSP.rmdir(folder);
}

async function retainedPath(folder: string) {
  const copy = NodePath.join(folder, "copy");
  return (await inspect(copy).catch(() => null)) ? copy : folder;
}

async function retain(folder: string) {
  const saved = NodePath.join(
    NodePath.dirname(folder),
    "share-retained-" + NodeCrypto.randomUUID(),
  );
  if (await inspect(saved)) throw changed();
  await NodeFSP.rename(folder, saved);
  return retainedPath(saved);
}

async function recoverRollback(folder: string, platform: NodeJS.Platform) {
  const root = await stat(folder);
  if (!root.isDirectory()) return null;
  try {
    const dir = await pin(platform, folder, root);
    try {
      const { info, entries } = await readRecord(dir.path, root);
      await cleanRecorded(platform, dir.path, root, entries, true);
      if (!same(root, await stat(folder))) throw changed();
      await finishRollback(folder, info);
    } finally {
      await dir.close().catch(() => undefined);
    }
    return null;
  } catch {
    // Missing, damaged or incomplete records never justify deleting a tree.
    return retain(folder);
  }
}

const logRetained = (path: string) => Effect.logWarning("shareBundles.rollback.retained", { path });
export const sweepShareRollbacks = (stateDir: string) => {
  const warn = (cause: unknown) =>
    Effect.logWarning("shareBundles.rollbackSweep.failed", { cause });
  return Effect.flatMap(HostProcessPlatform, (platform) =>
    Effect.tryPromise(() => NodeFSP.readdir(stateDir)).pipe(
      Effect.flatMap((names) =>
        Effect.forEach(
          names.filter(
            (name) => name.startsWith(rollbackPrefix) && name.length > rollbackPrefix.length,
          ),
          (name) =>
            Effect.tryPromise(() => recoverRollback(NodePath.join(stateDir, name), platform)).pipe(
              Effect.flatMap((path) => (path ? logRetained(path) : Effect.void)),
              Effect.catch(warn),
            ),
          { discard: true },
        ),
      ),
      Effect.catch(warn),
      Effect.uninterruptible,
    ),
  );
};

function incompletePath(destination: string) {
  const suffix = ".persi-incomplete-" + NodeCrypto.randomUUID().slice(0, 8);
  let remaining = SHARE_BUNDLE_MAX_SEGMENT_BYTES - Buffer.byteLength(suffix);
  let stem = "";
  for (const char of NodePath.basename(destination)) {
    remaining -= Buffer.byteLength(char);
    if (remaining < 0) break;
    stem += char;
  }
  return NodePath.join(NodePath.dirname(destination), stem + suffix);
}

// Without descriptor-relative paths, never unlink through a mutable project
// parent. Atomically move the tree into a private directory on the same volume
// and check its identity again before removing any recorded children.
async function quarantine(
  platform: NodeJS.Platform,
  stateDir: string,
  root: Identity,
  created: CreatedEntry[],
): Promise<string | null> {
  const first = created[0]!;
  const destination = first.path;
  const checkSource = async () => {
    if (
      !same(root, await stat(NodePath.dirname(destination))) ||
      !same(first.identity, await stat(destination))
    )
      throw changed();
  };
  let privateDir: string | undefined;
  let moved: string | undefined;
  let record: Identity | undefined;
  try {
    const state = await realpathNative(stateDir);
    if ((await stat(state)).dev !== first.identity.dev) throw changed();
    privateDir = await NodeFSP.mkdtemp(NodePath.join(state, rollbackPrefix));
    const parent = await stat(privateDir);
    const target = NodePath.join(privateDir, "copy");
    record = await writeRecord(privateDir, created);
    await checkSource();
    await NodeFSP.rename(destination, target);
    moved = target;
    if (!same(first.identity, await stat(target))) throw changed();
    await cleanRecorded(platform, privateDir, parent, [
      { ...first, path: target, parent },
      ...created.slice(1),
    ]);
    await finishRollback(privateDir, record);
    return null;
  } catch {
    if (moved && privateDir) return await retain(privateDir).catch(() => retainedPath(privateDir!));
    if (privateDir && record) await finishRollback(privateDir, record).catch(() => undefined);
    // Never copy across devices or recursively remove a tree in the project.
    const incomplete = incompletePath(destination);
    try {
      await checkSource();
      if (await inspect(incomplete)) return destination;
      await NodeFSP.rename(destination, incomplete);
      return incomplete;
    } catch {
      return destination;
    }
  } finally {
    if (privateDir && !record) await NodeFSP.rmdir(privateDir).catch(() => undefined);
  }
}

type Guard = Pick<SensitivePathGuard, "isDenied" | "matchesProtectedIdentity">;
async function copy(
  platform: NodeJS.Platform,
  input: ShareAddToProjectInput,
  projectPath: string,
  { manifest, local }: ShareBundleDetail,
  read: BlobReader,
  guard: Guard,
  stateDir: string,
  signal: AbortSignal,
  onRetained: (path: string) => void,
  beforeCreate?: BeforeCreate,
): Promise<ShareAddToProjectResult> {
  const { folder } = input;
  const safe = (name: string) => {
    const policy = sharePathPolicy(name);
    return shareBundlePath(name).ok && !policy.git && !policy.imitates;
  };
  if (
    !NodePath.isAbsolute(projectPath) ||
    projectPath.split(/[\\/]/).includes("..") ||
    !safe(folder) ||
    folder.includes("/") ||
    isShareSettingsFolder(folder)
  )
    throw refuse("Choose a new folder name outside .git and tool settings.");
  if (manifest.entries.some((entry) => !safe(entry.path)))
    throw refuse("A bundle path is unsafe or contains .git.");
  const conflict = shareBundlePathConflict(manifest.entries.map((e) => e.path));
  if (conflict) throw refuse(shareBundleConflictMessage(conflict));
  const risks: Array<ShareAddToProjectResult["risks"][number]> = [];
  // Keep exact names within each folded key. An alias must neither grant
  // consent nor overwrite a separate, exact tick.
  const consent = new Map<string, Set<string>>();
  for (const path of input.settings) {
    const key = shareBundlePathKey(path);
    const names = consent.get(key) ?? new Set<string>();
    names.add(path);
    consent.set(key, names);
  }
  const files = manifest.entries.filter((entry) => {
    if (
      occupiesShareManifestPath(entry.path) ||
      (entry.role !== "original" && entry.role !== "export")
    )
      return false;
    const kind = risk(entry.path);
    if (kind) risks.push({ path: entry.path, kind });
    return kind !== "settings" || consent.get(shareBundlePathKey(entry.path))?.has(entry.path);
  });
  const written: string[] = [];
  const result = { folder, title: manifest.title, origin: local.origin, risks, written };
  const identities = new Map<string, Identity>();
  const createdEntries: CreatedEntry[] = [];
  const root = await realpathNative(projectPath);
  const destination = NodePath.join(root, folder);
  const ancestors = (path: string) => {
    const chain = [path];
    while (NodePath.dirname(path) !== path) {
      path = NodePath.dirname(path);
      chain.push(path);
    }
    return chain.toReversed();
  };
  for (const path of ancestors(root)) {
    const identity = await stat(path);
    if (!identity.isDirectory()) throw changed();
    identities.set(path, identity);
  }
  const verifyChain = async (path: string) => {
    for (const dir of ancestors(path)) {
      const expected = identities.get(dir);
      if (!expected || !same(expected, await stat(dir))) throw changed();
    }
  };

  const check = async (path: string) => {
    signal.throwIfAborted();
    await verifyChain(path);
  };

  const denied = (relative: string) =>
    guard.isDenied(NodePath.join(destination, relative), "write") ||
    guard.isDenied(NodePath.join(projectPath, folder, relative), "write");
  if (denied("") || (await guard.matchesProtectedIdentity(root, new Map(), "write")))
    throw refuse("Choose a project outside protected folders.");
  for (const entry of files) if (denied(entry.path)) throw refuse("A destination is protected.");
  const exists = await stat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (exists) throw refuse("That folder already exists.");
  if (input.dryRun) return result;
  const project = await pin(platform, root, identities.get(root)!);
  let stray: string | undefined;
  const failedCreate = async (name: string, path: string, identity: Identity) => {
    if (platform === "linux") {
      try {
        await removePinnedEmpty(name, identity);
        return;
      } catch {
        // Resolve through the held parent before its descriptor closes.
        stray = await realpathNative(name).catch(() => path);
        return;
      }
    }
    // Cancellation and file-level failures can happen before registration.
    // With the original parents intact, quarantine owns this entry too.
    const parent = NodePath.dirname(path);
    try {
      await verifyChain(parent);
      createdEntries.push({ path, identity, parent: identities.get(parent)! });
    } catch {
      stray = await realpathNative(path).catch(() => path);
    }
  };
  const createFolder = async (path: string) => {
    const parent = NodePath.dirname(path);
    await check(parent);
    const dir = await pin(platform, parent, identities.get(parent)!);
    try {
      const name = NodePath.join(dir.path, NodePath.basename(path));
      await beforeCreate?.(path);
      await NodeFSP.mkdir(name, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST" && path === destination)
          throw refuse("That folder already exists.");
        throw error;
      });
      const created = await stat(name);
      if (!created.isDirectory()) throw changed();
      identities.set(path, created);
      try {
        await check(path);
      } catch (error) {
        await failedCreate(name, path, created);
        throw error;
      }
      createdEntries.push({ path, identity: created, parent: identities.get(parent)! });
    } finally {
      await dir.close();
    }
  };
  try {
    await createFolder(destination);
    for (const entry of files) {
      const target = NodePath.join(destination, entry.path);
      if (denied(entry.path)) throw refuse("A destination is protected.");
      const parent = NodePath.dirname(target);
      for (const path of ancestors(parent)) if (!identities.has(path)) await createFolder(path);
      await check(parent);
      const dir = await pin(platform, parent, identities.get(parent)!);
      try {
        const name = NodePath.join(dir.path, NodePath.basename(target));
        await beforeCreate?.(target);
        const handle = await NodeFSP.open(
          name,
          NodeFS.constants.O_WRONLY | NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | noFollow,
          0o600,
        );
        let closed = false;
        try {
          const identity = await handle.stat({ bigint: true });
          const assertFile = async () => {
            await check(parent);
            const current = await stat(name);
            if (!current.isFile() || current.nlink !== 1n || !same(identity, current))
              throw changed();
          };
          try {
            await assertFile();
          } catch (error) {
            await handle.close();
            closed = true;
            await failedCreate(name, target, identity);
            throw error;
          }
          createdEntries.push({ path: target, identity, parent: identities.get(parent)! });
          const hash = NodeCrypto.createHash("sha256");
          let size = 0;
          for await (const chunk of read(entry.sha256, 0, entry.size, entry.size)) {
            hash.update(chunk);
            size += chunk.length;
            if (size > entry.size) throw changed();
            let offset = 0;
            while (offset < chunk.length) {
              await assertFile();
              const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
              if (!bytesWritten) throw changed();
              offset += bytesWritten;
            }
          }
          if (size !== entry.size) throw changed();
          if (hash.digest("hex") !== entry.sha256)
            throw new ShareBundleError({
              code: "integrity",
              message: "A copied file does not match its SHA-256.",
            });
          await assertFile();
          written.push(entry.path);
        } finally {
          if (!closed) await handle.close();
        }
      } finally {
        await dir.close();
      }
    }
    await check(destination);
    return result;
  } catch (error) {
    let remaining: string | null = null;
    if (createdEntries.length) {
      const expected = identities.get(root)!;
      if (platform === "linux") {
        try {
          await cleanRecorded(platform, project.path, expected, createdEntries);
        } catch {
          remaining = destination;
        }
      } else {
        remaining = await quarantine(platform, stateDir, expected, createdEntries);
        if (remaining) onRetained(remaining);
      }
    }
    if (remaining || stray) {
      const original = isBundleError(error) ? error : refuse("Persi could not copy the bundle.");
      throw new ShareBundleError({
        code: original.code,
        message:
          original.message +
          (remaining ? " The new folder may still contain files at " + remaining + "." : "") +
          (stray ? " An empty entry may remain at " + stray + "." : ""),
      });
    }
    throw error;
  } finally {
    await project.close().catch(() => undefined);
  }
}

export const addToProject = (
  input: ShareAddToProjectInput,
  root: string,
  bundle: ShareBundleDetail,
  read: BlobReader,
  guard: Guard,
  stateDir: string,
  beforeCreate?: BeforeCreate,
) =>
  Effect.flatMap(HostProcessPlatform, (platform) => {
    let retained: string | null = null;
    return Effect.callback<ShareAddToProjectResult, ShareBundleError>((resume, signal) => {
      const pending = copy(
        platform,
        input,
        root,
        bundle,
        read,
        guard,
        stateDir,
        signal,
        (path) => {
          retained = path;
        },
        beforeCreate,
      ).then(
        (value) => resume(Effect.succeed(value)),
        (cause: unknown) =>
          resume(
            Effect.fail(
              isBundleError(cause)
                ? cause
                : refuse("Persi could not copy the bundle into a new folder."),
            ),
          ),
      );
      // On interruption wait for the active write and rollback before returning.
      return Effect.promise(() => pending);
    }).pipe(
      Effect.ensuring(Effect.suspend(() => (retained ? logRetained(retained) : Effect.void))),
    );
  });
