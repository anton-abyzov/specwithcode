// @effect-diagnostics nodeBuiltinImport:off -- create-only writes and descriptor identity checks.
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
  shareBundlePath,
  shareBundlePathKey,
  shareBundlePathConflict,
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
const settingsFolders = new Set([".claude", ".codex", ".cursor", ".agents", ".vscode"]);
const settingsFiles = new Set([".mcp.json", "agents.md", "claude.md"]);
function risk(name: string) {
  const folded = shareBundlePathKey(name);
  const parts = folded.split("/");
  const leaf = parts.pop()!;
  if (settingsFiles.has(leaf) || parts.some((p) => settingsFolders.has(p))) return "settings";
  if (/\.html?$/.test(leaf)) return "html";
  if (/\.(js|mjs|sh|command|bat|ps1|py)$/.test(leaf)) return "script";
  return null;
}

type Identity = NodeFS.BigIntStats;
const stat = (file: string) => NodeFSP.lstat(file, { bigint: true });
const same = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;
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

type Guard = Pick<SensitivePathGuard, "isDenied" | "matchesProtectedIdentity">;
async function copy(
  platform: NodeJS.Platform,
  input: ShareAddToProjectInput,
  projectPath: string,
  { manifest, local }: ShareBundleDetail,
  read: BlobReader,
  guard: Guard,
  signal: AbortSignal,
): Promise<ShareAddToProjectResult> {
  const { folder } = input;
  const safe = (name: string) =>
    shareBundlePath(name).ok && !shareBundlePathKey(name).split("/").includes(".git");
  if (
    !NodePath.isAbsolute(projectPath) ||
    projectPath.split(/[\\/]/).includes("..") ||
    !safe(folder) ||
    folder.includes("/") ||
    settingsFolders.has(shareBundlePathKey(folder))
  )
    throw refuse("Choose a new folder name outside .git and tool settings.");
  if (manifest.entries.some((entry) => !safe(entry.path)))
    throw refuse("A bundle path is unsafe or contains .git.");
  if (shareBundlePathConflict(manifest.entries.map((e) => e.path)))
    throw refuse("The bundle has conflicting paths.");
  const risks: Array<ShareAddToProjectResult["risks"][number]> = [];
  const consent = new Set(input.settings);
  const files = manifest.entries.filter((entry) => {
    if (
      occupiesShareManifestPath(entry.path) ||
      (entry.role !== "original" && entry.role !== "export")
    )
      return false;
    const kind = risk(entry.path);
    if (kind) risks.push({ path: entry.path, kind });
    return kind !== "settings" || consent.has(entry.path);
  });
  const written: string[] = [];
  const result = { folder, title: manifest.title, origin: local.origin, risks, written };
  const identities = new Map<string, Identity>();
  const root = NodePath.resolve(projectPath);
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
  const check = async (path: string) => {
    signal.throwIfAborted();
    for (const dir of ancestors(path)) {
      const expected = identities.get(dir);
      if (!expected || !same(expected, await stat(dir))) throw changed();
    }
  };
  const canonical = await realpathNative(root);
  if (!same(identities.get(root)!, await stat(canonical))) throw changed();
  const denied = (relative: string) =>
    guard.isDenied(NodePath.join(destination, relative), "write") ||
    guard.isDenied(NodePath.join(canonical, folder, relative), "write");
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
  const createFolder = async (path: string) => {
    const parent = NodePath.dirname(path);
    await check(parent);
    const dir = await pin(platform, parent, identities.get(parent)!);
    try {
      const name = NodePath.join(dir.path, NodePath.basename(path));
      await NodeFSP.mkdir(name, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST" && path === destination)
          throw refuse("That folder already exists.");
        throw error;
      });
      const created = await stat(name);
      if (!created.isDirectory()) throw changed();
      identities.set(path, created);
      await check(path);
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
        const handle = await NodeFSP.open(
          name,
          NodeFS.constants.O_WRONLY | NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | noFollow,
          0o600,
        );
        try {
          const identity = await handle.stat({ bigint: true });
          const assertFile = async () => {
            await check(parent);
            const current = await stat(name);
            if (!current.isFile() || current.nlink !== 1n || !same(identity, current))
              throw changed();
          };
          await assertFile();
          let size = 0;
          for await (const chunk of read(entry.sha256, 0, entry.size, entry.size)) {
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
          await assertFile();
          written.push(entry.path);
        } finally {
          await handle.close();
        }
      } finally {
        await dir.close();
      }
    }
    await check(destination);
    return result;
  } catch (error) {
    // Never recursively remove a replacement at the requested name.
    try {
      const original = identities.get(destination);
      if (original) {
        if (!same(identities.get(root)!, await NodeFSP.stat(project.path, { bigint: true })))
          throw changed();
        const removeOriginal = async (name: string) => {
          const candidate = NodePath.join(project.path, name);
          const current = await stat(candidate).catch(() => null);
          if (!current?.isDirectory() || !same(current, original)) return false;
          await NodeFSP.rm(candidate, { recursive: true, force: true });
          return true;
        };
        if (!(await removeOriginal(folder))) {
          // Search siblings only when the folder was renamed mid-copy.
          for (const name of await NodeFSP.readdir(project.path)) {
            if (await removeOriginal(name)) break;
          }
        }
      }
    } catch {
      const reason = isBundleError(error) ? error.message : "Persi could not copy the bundle.";
      throw refuse(reason + " The new folder may still contain files.");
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
) =>
  Effect.flatMap(HostProcessPlatform, (platform) =>
    Effect.callback<ShareAddToProjectResult, ShareBundleError>((resume, signal) => {
      const pending = copy(platform, input, root, bundle, read, guard, signal).then(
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
