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

type Identity = NodeFS.BigIntStats;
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
        if (!original || !same(identity, original)) {
          if (!identity.isDirectory()) throw changed();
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

// Only direct children created for private rollback are sweep roots. Inside
// one, unlink a link itself and never descend into its target.
export const sweepShareRollbacks = (stateDir: string) => {
  const remove = async (path: string, root: boolean): Promise<void> => {
    const info = await stat(path);
    if (!info.isDirectory()) {
      if (!root) await NodeFSP.unlink(path);
      return;
    }
    for (const name of await NodeFSP.readdir(path)) await remove(NodePath.join(path, name), false);
    await NodeFSP.rmdir(path);
  };
  const warn = (cause: unknown) =>
    Effect.logWarning("shareBundles.rollbackSweep.failed", { cause });
  return Effect.tryPromise(() => NodeFSP.readdir(stateDir)).pipe(
    Effect.flatMap((names) =>
      Effect.forEach(
        names.filter(
          (name) => name.startsWith(rollbackPrefix) && name.length > rollbackPrefix.length,
        ),
        (name) =>
          Effect.tryPromise(() => remove(NodePath.join(stateDir, name), true)).pipe(
            Effect.catch(warn),
          ),
        { discard: true },
      ),
    ),
    Effect.catch(warn),
    Effect.uninterruptible,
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
  try {
    const state = await realpathNative(stateDir);
    if ((await stat(state)).dev !== first.identity.dev) throw changed();
    privateDir = await NodeFSP.mkdtemp(NodePath.join(state, rollbackPrefix));
    const parent = await stat(privateDir);
    const target = NodePath.join(privateDir, "copy");
    await checkSource();
    await NodeFSP.rename(destination, target);
    moved = target;
    if (!same(first.identity, await stat(target))) return target;
    await cleanRecorded(platform, privateDir, parent, [
      { ...first, path: target, parent },
      ...created.slice(1),
    ]);
    return null;
  } catch {
    if (moved) return moved;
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
    if (privateDir) await NodeFSP.rmdir(privateDir).catch(() => undefined);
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
      } else remaining = await quarantine(platform, stateDir, expected, createdEntries);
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
  Effect.flatMap(HostProcessPlatform, (platform) =>
    Effect.callback<ShareAddToProjectResult, ShareBundleError>((resume, signal) => {
      const pending = copy(
        platform,
        input,
        root,
        bundle,
        read,
        guard,
        stateDir,
        signal,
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
    }),
  );
