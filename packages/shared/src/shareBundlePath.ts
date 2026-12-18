/**
 * The one check for a path inside a share bundle (1930 AC-05). It refuses and
 * never repairs: a path either passes exactly as written or the bundle, zip or
 * import that carries it is refused. Runs in the server and in the web app, so
 * it uses no Node API.
 */

/** The longest entry path, in UTF-8 bytes. */
export const SHARE_BUNDLE_MAX_PATH_BYTES = 512;
/** The longest single name, in UTF-8 bytes: the bound of byte-limited file systems. */
export const SHARE_BUNDLE_MAX_SEGMENT_BYTES = 255;
/** The manifest's own name; reserved for both files and folders at the top of a bundle. */
export const SHARE_BUNDLE_MANIFEST_NAME = "persi-share.json";

export type ShareBundlePathRefusal =
  | "empty"
  | "too-long"
  | "malformed"
  | "control-character"
  | "backslash"
  | "leading-slash"
  | "drive-letter"
  | "reserved-character"
  | "empty-segment"
  | "dot-segment"
  | "segment-too-long"
  | "trailing-dot-or-space"
  | "device-name";

export type ShareBundlePathResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: ShareBundlePathRefusal };

const encoder = new TextEncoder();
const byteLength = (value: string) => encoder.encode(value).length;

/** Names Windows gives to devices, with or without an extension; a port's digit may be superscript. */
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\..*)?$/i;
// eslint-disable-next-line no-control-regex -- Control characters are what this refuses.
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;
const LONE_SURROGATE = /\p{Cs}/u;
const RESERVED_CHARACTER = /[<>:"|?*]/;

const refuse = (reason: ShareBundlePathRefusal): ShareBundlePathResult => ({ ok: false, reason });

/**
 * Checks one entry path: forward slashes only, relative, every segment a name
 * every common file system keeps as written. Returns the same string on
 * success, never a cleaned-up one.
 */
export function shareBundlePath(path: string): ShareBundlePathResult {
  if (typeof path !== "string" || path.length === 0) return refuse("empty");
  if (LONE_SURROGATE.test(path)) return refuse("malformed");
  if (CONTROL_CHARACTER.test(path)) return refuse("control-character");
  if (path.includes("\\")) return refuse("backslash");
  if (path.startsWith("/")) return refuse("leading-slash");
  if (/^[A-Za-z]:/.test(path)) return refuse("drive-letter");
  if (RESERVED_CHARACTER.test(path)) return refuse("reserved-character");
  if (byteLength(path) > SHARE_BUNDLE_MAX_PATH_BYTES) return refuse("too-long");
  for (const segment of path.split("/")) {
    const folded = shareBundlePathKey(segment);
    if (!folded) return refuse("empty-segment");
    if (folded === "." || folded === "..") return refuse("dot-segment");
    if (byteLength(segment) > SHARE_BUNDLE_MAX_SEGMENT_BYTES) return refuse("segment-too-long");
    if (/[. ]$/.test(segment)) return refuse("trailing-dot-or-space");
    if (WINDOWS_DEVICE_NAME.test(segment)) return refuse("device-name");
  }
  return { ok: true, path };
}

export const isShareBundlePath = (path: string): boolean => shareBundlePath(path).ok;

/**
 * The key two paths share on a disk that ignores case and normalization:
 * `Notes/Café.md` and `notes/café.MD` are one file there.
 */
// Preserve dotless i as a distinct letter. Reject its Git lookalike separately
// instead of making unrelated Turkish names collide.
export const shareBundlePathKey = (path: string): string =>
  path
    .normalize("NFKC")
    .split("ı")
    .map((part) => part.toUpperCase().toLowerCase())
    .join("ı")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .normalize("NFC");

const settingsFolders = new Set([".claude", ".codex", ".cursor", ".agents", ".vscode"]);
const settingsFiles = new Set([".mcp.json", "agents.md", "claude.md"]);
export const isShareSettingsFolder = (name: string) =>
  settingsFolders.has(shareBundlePathKey(name));
export function sharePathPolicy(path: string) {
  const key = shareBundlePathKey(path);
  const segments = key.split("/");
  const git = segments.includes(".git");
  const leaf = segments.pop()!;
  const settings = settingsFiles.has(leaf) || segments.some((part) => settingsFolders.has(part));
  // Only the sensitive segment itself can be an imitation. Compatibility
  // folding in a sibling name (Straße/AGENTS.md) is unrelated to consent.
  const imitates = path.split("/").some((segment) =>
    shareBundlePathKey(segment)
      .split("/")
      .some(
        (part) =>
          part === ".gıt" ||
          part === ".gi\u0307t" ||
          ((part === ".git" || settingsFolders.has(part) || settingsFiles.has(part)) &&
            part !== segment.normalize("NFC").toLowerCase()),
      ),
  );
  return { key, git, settings, imitates };
}

/** The exported manifest occupies this path, so it cannot also be a folder. */
export const occupiesShareManifestPath = (path: string): boolean =>
  shareBundlePathKey(path).split("/", 1)[0] === SHARE_BUNDLE_MANIFEST_NAME;

export interface ShareBundlePathConflict {
  /** Folder spellings must agree even when their child files have distinct names. */
  readonly kind: "same-name" | "folder-and-file" | "folder-spelling";
  readonly first: string;
  readonly second: string;
}

export function shareBundleConflictMessage({ kind, first, second }: ShareBundlePathConflict) {
  if (kind === "folder-spelling")
    return `“${first}” and “${second}” use different spellings of the same folder. Use one spelling.`;
  if (kind === "folder-and-file") return `“${first}” is a file and also a folder of “${second}”.`;
  return `“${first}” and “${second}” are repeated paths after folding.`;
}

/** A real slash separates segments. Folding a character such as ℅ can
 * introduce a slash, so the sort key uses NUL, forbidden in bundle paths.
 * This puts each folder's descendants together immediately after the folder.
 */
export function shareBundlePathConflict(
  paths: ReadonlyArray<string>,
): ShareBundlePathConflict | null {
  if (paths.length < 2) return null;
  const segments = new Map<string, string>();
  const fold = (segment: string) => {
    let key = segments.get(segment);
    if (key === undefined) {
      key = shareBundlePathKey(segment);
      segments.set(segment, key);
    }
    return key;
  };
  // Reuse just the last parent for consecutive siblings, never an index
  // of ancestors. Each row holds one original path and one folded key.
  let lastFolder = "";
  let prefix = "";
  const rows = paths.map((path, index) => {
    const end = path.lastIndexOf("/") + 1;
    const folder = path.slice(0, end);
    if (folder !== lastFolder) {
      lastFolder = folder;
      prefix = end ? folder.slice(0, -1).split("/").map(fold).join("\0") + "\0" : "";
    }
    return { path, index, folder, key: prefix + fold(path.slice(end)) };
  });
  const sorted = rows.slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const rawPrefix = (path: string, depth: number) => {
    let slash = -1;
    for (let j = 0; j < depth; j++) slash = path.indexOf("/", slash + 1);
    return path.slice(0, slash + 1);
  };
  let duplicate: ShareBundlePathConflict | null = null;
  let secondIndex = Infinity;
  let nested: ShareBundlePathConflict | null = null;
  let spelling: { prefix: string; depth: number } | undefined;
  for (let i = 1; i < sorted.length; i++) {
    const left = sorted[i - 1]!;
    const right = sorted[i]!;
    if (left.key === right.key) {
      if (right.index < secondIndex) {
        duplicate = { kind: "same-name", first: left.path, second: right.path };
        secondIndex = right.index;
      }
      continue;
    }
    if (duplicate || nested) continue;
    if (right.key[left.key.length] === "\0" && right.key.startsWith(left.key)) {
      nested = { kind: "folder-and-file", first: left.path, second: right.path };
      continue;
    }
    if (spelling || left.folder === right.folder) continue;
    // Only complete shared segments matter. A different raw spelling of
    // any such segment is a folder conflict, even with different leaves.
    let boundary = -1;
    let depth = 0;
    for (let j = 0; j < left.key.length && left.key[j] === right.key[j]; j++) {
      if (left.key[j] === "\0") {
        boundary = j;
        depth++;
      }
    }
    if (boundary < 0) continue;
    if (!right.path.startsWith(rawPrefix(left.path, depth)))
      spelling = { prefix: left.key.slice(0, boundary + 1), depth };
  }
  if (duplicate || nested || !spelling) return duplicate ?? nested;
  // Select the first two original witnesses for the preview, even when
  // sorting moved a later child of the same folder next to the conflict.
  let first: string | undefined;
  let original = "";
  for (const { path, key } of rows) {
    if (!key.startsWith(spelling.prefix)) continue;
    if (first === undefined) {
      first = path;
      original = rawPrefix(path, spelling.depth);
    } else if (!path.startsWith(original)) return { kind: "folder-spelling", first, second: path };
  }
  return null;
}
