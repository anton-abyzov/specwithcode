// @effect-diagnostics nodeBuiltinImport:off - walk and verify real local files.
import * as Crypto from "node:crypto";
import * as Fs from "node:fs/promises";
import * as Path from "node:path";

import {
  expandHome,
  chunkCount,
  readPinned,
  inboxFolder,
  FileTransferRefusal,
  isCredentialLocation,
  isWithin,
  landingPath,
  MAX_FILE_BYTES,
  pinResolved,
  type PinnedFile,
  sha256Pinned,
} from "./files.ts";

interface Scope {
  readonly roots: ReadonlyArray<string>;
  readonly baseDir: string;
  readonly stateDir: string;
}

interface Entry {
  relative: string;
  file: PinnedFile | null;
  digest: string;
}

const refuse = (message: string): never => {
  throw new FileTransferRefusal(message);
};

// Use the same names on Windows and Unix. Never interpret a file name as a path.
const checkName = (name: string) => {
  if (
    !name ||
    /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) ||
    /^(?:\.git|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?)$/i.test(name)
  )
    refuse("The folder contains a reserved or non-portable name.");
};

// readPinned checks credentials in each block. Inspect the seam too, before
// opening the first remote offer. Keep only the suffix, never a whole file.
async function digestForSend(file: PinnedFile) {
  const hash = Crypto.createHash("sha256");
  let tail = "";
  let total = 0;
  for (let i = 0; i < chunkCount(file.size); i++) {
    const bytes = await readPinned(file, i);
    const text = bytes.toString("latin1");
    const window = tail + text;
    if (
      tail &&
      /"(?:client_secret|private_key)"\s*:|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u.test(window)
    )
      refuse("The folder contains a credential. Send that file separately with owner approval.");
    tail = text.slice(-256);
    // An arbitrarily long run of spaces must not conceal a split marker.
    if (
      i + 1 < chunkCount(file.size) &&
      /"(?:client_secret|private_key)"\s*$|-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY-{1,4})?$/u.test(
        window,
      )
    )
      refuse("A file in the folder may contain a credential.");
    hash.update(bytes);
    total += bytes.length;
  }
  if (total !== file.size) refuse("A file changed while checking the folder.");
  return hash.digest("hex");
}

export async function inventory(path: string, scope: Scope) {
  const asked = expandHome(path);
  if (!Path.isAbsolute(asked) || !(await Fs.lstat(asked).catch(() => null))?.isDirectory())
    refuse(`Folder ${path} is missing or is not an absolute, unlinked directory.`);
  const root = await Fs.realpath(asked);
  if (!scope.roots.some((base) => isWithin(base, root)))
    refuse("The folder is outside this thread's project and approved folders.");
  const inbox = await Fs.realpath(inboxFolder(scope.stateDir)).catch(() =>
    inboxFolder(scope.stateDir),
  );
  const entries: Entry[] = [];
  const hash = Crypto.createHash("sha256");
  let size = 0;
  async function visit(real: string, relative: string) {
    if (entries.length >= 100000 || relative.split("/").length > 128)
      refuse("Split this folder into smaller trees before sending it.");
    if (isWithin(inbox, real)) refuse("The shared transfer inbox cannot be sent as a folder.");
    const stat = await Fs.lstat(real);
    if (
      stat.isSymbolicLink() ||
      (await Fs.realpath(real)) !== real ||
      (await isCredentialLocation(real, scope.baseDir, scope.stateDir))
    )
      refuse("The folder contains a link or protected location. Nothing was sent.");
    if (stat.isDirectory()) {
      entries.push({ relative, file: null, digest: "" });
      const names = (await Fs.readdir(real)).sort();
      const seen = new Set<string>();
      for (const name of names) {
        checkName(name);
        const key = name.normalize("NFC").toLowerCase();
        if (seen.has(key)) refuse("Two names in the folder would collide on another machine.");
        seen.add(key);
        await visit(Path.join(real, name), relative ? relative + "/" + name : name);
      }
      return;
    }
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES)
      refuse("Only regular files without hard links up to 4 GB can move in a folder.");
    const file = await pinResolved(real);
    if (file.secret)
      refuse("The folder contains a secret. Send it separately with owner approval.");
    entries.push({ relative, file, digest: await digestForSend(file) });
    size += file.size;
  }
  await visit(root, "");
  for (const entry of entries)
    hash.update(JSON.stringify([entry.relative, entry.file?.size ?? null, entry.digest]) + "\n");
  return { entries, size, digest: hash.digest("hex") };
}

// Canonicalize aliases above the first granted root, e.g. /tmp on macOS.
// Never follow a link inside that root, even if it leads back to the same tree.
async function canonicalDestination(path: string, roots: Scope["roots"]) {
  if (roots.some((root) => isWithin(root, path))) return path;
  const base = Path.parse(path).root;
  let prefix = base;
  for (const segment of Path.relative(base, path).split(Path.sep)) {
    prefix = Path.join(prefix, segment);
    const real = await Fs.realpath(prefix).catch(() => null);
    if (!real) break;
    if (roots.some((root) => isWithin(root, real))) {
      if (roots.includes(real)) return Path.join(real, Path.relative(prefix, path));
      break;
    }
  }
  return path;
}

// A retry trusts the receiver's current bytes, never a saved progress counter.
export async function prepareEntry(
  scope: Scope,
  destination: string,
  directory: boolean,
  size: number,
  digest: string | undefined,
) {
  const expanded = expandHome(destination);
  if (!Path.isAbsolute(expanded)) refuse("Name the destination by its absolute path.");
  const wanted = await canonicalDestination(Path.resolve(expanded), scope.roots);
  const final = await landingPath({
    name: "entry",
    destinationPath: wanted,
    roots: scope.roots,
    inbox: scope.stateDir,
    id: "",
  });
  if (final !== wanted || (await isCredentialLocation(final, scope.baseDir, scope.stateDir)))
    refuse("The destination crosses a link or protected location.");
  const stat = await Fs.lstat(final).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (directory) {
    if (!stat) await Fs.mkdir(final, { recursive: true, mode: 0o700 });
    else if (!stat.isDirectory()) refuse("A folder entry conflicts with an existing file or link.");
    return { final, verified: true };
  }
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) refuse("A folder file needs a SHA-256 hash.");
  if (!stat) return { final, verified: false };
  if (stat.isFile() && stat.nlink === 1 && stat.size === size) {
    const pin = await pinResolved(final);
    if (!pin.secret && (await sha256Pinned(pin)) === digest) return { final, verified: true };
  }
  return refuse("A destination file differs or is unsafe. Nothing was overwritten.");
}
