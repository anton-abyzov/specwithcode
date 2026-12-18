// @effect-diagnostics nodeBuiltinImport:off -- create-only writes and descriptor identity checks.
import * as FS from "node:fs";
import * as FSP from "node:fs/promises";
import * as Path from "node:path";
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
import * as Effect from "effect/Effect";
import type { SensitivePathGuard } from "../workspace/WorkspaceSensitivePaths.ts";
import type { BlobReader } from "./ZipWriter.ts";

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

type Identity = FS.BigIntStats;
const stat = (file: string) => FSP.lstat(file, { bigint: true });
const same = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;
const noFollow = FS.constants.O_NOFOLLOW ?? 0;
const pin = async (folder: string, expected: Identity) => {
  if (process.platform !== "linux") return { path: folder, close: async () => {} };
  const handle = await FSP.open(
    folder,
    FS.constants.O_RDONLY | FS.constants.O_DIRECTORY | noFollow,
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
  input: ShareAddToProjectInput,
  root: string,
  { manifest, local }: ShareBundleDetail,
  read: BlobReader,
  guard: Guard,
  signal: AbortSignal,
): Promise<ShareAddToProjectResult> {
  const { folder } = input;
  const safe = (name: string) =>
    shareBundlePath(name).ok && !shareBundlePathKey(name).split("/").includes(".git");
  if (
    !Path.isAbsolute(root) ||
    !safe(folder) ||
    folder.includes("/") ||
    settingsFolders.has(shareBundlePathKey(folder))
  )
    throw refuse("Choose a new folder name outside .git and tool settings.");
  if (shareBundlePathConflict(manifest.entries.map((e) => e.path)))
    throw refuse("The bundle has conflicting paths.");
  const risks: Array<ShareAddToProjectResult["risks"][number]> = [];
  const consent = new Set(input.settings);
  const files = manifest.entries.filter((entry) => {
    if (!safe(entry.path)) throw refuse("A bundle path is unsafe or contains .git.");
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
  const destination = Path.join(root, folder);
  const ancestors = (path: string) => {
    const chain = [path];
    while (Path.dirname(path) !== path) {
      path = Path.dirname(path);
      chain.push(path);
    }
    return chain.reverse();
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
  if (
    guard.isDenied(destination, "write") ||
    (await guard.matchesProtectedIdentity(root, new Map(), "write"))
  )
    throw refuse("Choose a project outside protected folders.");
  const exists = await stat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (exists) throw refuse("That folder already exists.");
  if (input.dryRun) return result;
  const project = await pin(root, identities.get(root)!);
  const createFolder = async (path: string) => {
    const parent = Path.dirname(path);
    await check(parent);
    const dir = await pin(parent, identities.get(parent)!);
    try {
      const name = Path.join(dir.path, Path.basename(path));
      await FSP.mkdir(name, { mode: 0o700 });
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
      const target = Path.join(destination, entry.path);
      if (guard.isDenied(target, "write")) throw refuse("A destination is protected.");
      const parent = Path.dirname(target);
      for (const path of ancestors(parent)) if (!identities.has(path)) await createFolder(path);
      await check(parent);
      const dir = await pin(parent, identities.get(parent)!);
      try {
        const name = Path.join(dir.path, Path.basename(target));
        const handle = await FSP.open(
          name,
          FS.constants.O_WRONLY | FS.constants.O_CREAT | FS.constants.O_EXCL | noFollow,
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
    const original = identities.get(destination);
    if (original && same(identities.get(root)!, await FSP.stat(project.path, { bigint: true }))) {
      for (const name of new Set([folder, ...(await FSP.readdir(project.path))])) {
        const candidate = Path.join(project.path, name);
        const current = await stat(candidate).catch(() => null);
        if (current?.isDirectory() && same(current, original)) {
          await FSP.rm(candidate, { recursive: true, force: true });
          break;
        }
      }
    }
    throw error;
  } finally {
    await project.close();
  }
}

export const addToProject = (
  input: ShareAddToProjectInput,
  root: string,
  bundle: ShareBundleDetail,
  read: BlobReader,
  guard: Guard,
) =>
  Effect.callback<ShareAddToProjectResult, ShareBundleError>((resume, signal) => {
    const pending = copy(input, root, bundle, read, guard, signal).then(
      (value) => resume(Effect.succeed(value)),
      (cause) =>
        resume(
          Effect.fail(
            cause instanceof ShareBundleError
              ? cause
              : refuse("Persi could not copy the bundle into a new folder."),
          ),
        ),
    );
    // On interruption wait for the active write and rollback before returning.
    return Effect.promise(() => pending);
  });
