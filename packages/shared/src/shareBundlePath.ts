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

/** A bounded number of lookups per file and folder prefix. Preserve both original paths for the preview. */
export function shareBundlePathConflict(
  paths: ReadonlyArray<string>,
): ShareBundlePathConflict | null {
  // A compatibility character can fold to text containing "/". Only a
  // literal separator in the source creates a boundary. NUL is forbidden.
  const files = new Map<string, string>();
  type Prefix = { key: string; first?: string };
  const prefixes = new Map<string, Prefix>();
  // Paths are byte-bounded. Each distinct directory needs one fold, even
  // when every file is in a different child of the same deep directory.
  const prefixOf = (spelling: string): Prefix => {
    const known = prefixes.get(spelling);
    if (known !== undefined) return known;
    const slash = spelling.lastIndexOf("/");
    const parent = slash < 0 ? "" : prefixOf(spelling.slice(0, slash)).key + "\0";
    const prefix = { key: parent + shareBundlePathKey(spelling.slice(slash + 1)) };
    prefixes.set(spelling, prefix);
    return prefix;
  };
  for (const path of paths) {
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? null : prefixOf(path.slice(0, slash));
    if (parent) parent.first ??= path;
    const key = (parent ? parent.key + "\0" : "") + shareBundlePathKey(path.slice(slash + 1));
    const taken = files.get(key);
    if (taken !== undefined) return { kind: "same-name", first: taken, second: path };
    files.set(key, path);
  }
  const folders = new Map<string, { spelling: string; first: string }>();
  for (const [raw, { key: folded, first: path }] of prefixes) {
    if (path === undefined) continue;
    let spelling = raw;
    let key = folded;
    while (true) {
      const previous = folders.get(key);
      if (previous) {
        // An identical prefix also proves every ancestor has been checked.
        if (previous.spelling === spelling) break;
        return { kind: "folder-spelling", first: previous.first, second: path };
      }
      const file = files.get(key);
      if (file !== undefined) return { kind: "folder-and-file", first: file, second: path };
      folders.set(key, { spelling, first: path });
      const slash = spelling.lastIndexOf("/");
      if (slash < 0) break;
      spelling = spelling.slice(0, slash);
      key = key.slice(0, key.lastIndexOf("\0"));
    }
  }
  return null;
}
