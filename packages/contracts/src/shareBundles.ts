/**
 * Share bundles (1930): a frozen copy of the files a person picked in one
 * project, kept by the server outside every project. A bundle holds its files
 * by SHA-256, a portable manifest that may leave the machine, and a local
 * record that never does.
 */
import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";

/** 128 random bits as lower-case hex: the folder name, so nothing else may pass. */
export const SHARE_BUNDLE_ID_PATTERN = /^[0-9a-f]{32}$/;
export const ShareBundleId = Schema.String.check(Schema.isPattern(SHARE_BUNDLE_ID_PATTERN)).pipe(
  Schema.brand("ShareBundleId"),
);
export type ShareBundleId = typeof ShareBundleId.Type;

export const SHARE_BUNDLE_SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const ShareBundleSha256 = Schema.String.check(Schema.isPattern(SHARE_BUNDLE_SHA256_PATTERN));
/** CRC-32 of a file's bytes as eight lower-case hex digits, for the zip writer. */
export const ShareBundleCrc32 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}$/));

const KIB = 1024;
const MIB = 1024 * KIB;
const GIB = 1024 * MIB;

/** The limits of one bundle, of the store, and of the content scan (AC-01, AC-03, AC-04). */
export const SHARE_BUNDLE_LIMITS = {
  /** Entries in one bundle, counting the ones a freeze generates. */
  maxEntries: 20_000,
  /** Bytes in one bundle, counting the ones a freeze generates. */
  maxBytes: 4 * GIB,
  /** Bundles one machine keeps. */
  maxBundles: 500,
  /** Bytes of distinct files one machine keeps for its bundles. */
  maxStoreBytes: 20 * GIB,
  /** Items in one selection. */
  maxSelectionItems: 20_000,
  /** Head of a file read to tell text from binary. */
  scanSniffBytes: 8 * KIB,
  /** Text read from one file. */
  scanMaxFileBytes: 2 * MIB,
  /** Text read for one bundle. */
  scanMaxTotalBytes: 64 * MIB,
  maxTitleLength: 200,
  maxWhiteboards: 20,
  maxPngBytes: 4 * MIB,
  maxSvgBytes: MIB,
  maxWhiteboardBytes: 16 * MIB,
} as const;

const RelativePath = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096));

/**
 * One thing the owner picked: a file or folder of the project by its
 * project-relative path, or a page an agent showed with `html_render` in one
 * of the project's threads.
 */
export const ShareSelectionItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("path"), relativePath: RelativePath }),
  Schema.Struct({
    kind: Schema.Literal("html-render"),
    threadId: ThreadId,
    attachmentId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  }),
]);
export type ShareSelectionItem = typeof ShareSelectionItem.Type;

const ChoicePaths = Schema.Array(RelativePath).check(
  Schema.isMaxLength(SHARE_BUNDLE_LIMITS.maxEntries),
);

/**
 * What the owner changed in the preview, each by project-relative path as the
 * preview listed it. Nothing here can bring back a secret-named path or a link.
 */
export const ShareSelectionChoices = Schema.Struct({
  /** Excluded paths to include after all. */
  addBack: ChoicePaths,
  /** Included paths to leave out. */
  remove: ChoicePaths,
  /** Files with a token finding whose name the owner typed, including generated bundle paths. */
  includeFlagged: ChoicePaths,
});
export type ShareSelectionChoices = typeof ShareSelectionChoices.Type;

/** Why a path stays out of a bundle. Each excluded path has exactly one. */
export const ShareExclusionReason = Schema.Literals([
  /** A symbolic link, or a path reached through one. Never followed, never included. */
  "link",
  /** A regular file with more than one name on disk. */
  "hard-link",
  /** `.git` and other version-control folders. */
  "version-control",
  /** Agent, editor and app settings (`.specweave`, `.claude`, `.vscode`, ...). */
  "tool-settings",
  /** Dependencies, build output and caches. */
  "rebuildable",
  /** `.DS_Store`, `Thumbs.db`, editor swap files. */
  "system-file",
  /** Folders named for evidence, scratch work or source notes. */
  "working-notes",
  /** A name that reads as a credential (`.env`, keys, `.mcp.json`, ...). */
  "secret-name",
  /** A path Persi keeps away from every reader on this machine. */
  "protected",
  /** A form's responses sheet. */
  "form-responses",
  /** The content scan found a token in it. */
  "token",
  /** A name some disks cannot keep as written (AC-05). */
  "unsafe-name",
  /** A pipe, socket or device. */
  "special-file",
  /** It could not be read. */
  "unreadable",
  /** The owner removed it. */
  "removed",
]);
export type ShareExclusionReason = typeof ShareExclusionReason.Type;

/**
 * How an excluded path can be brought back: `add-back` by listing it in
 * `addBack`, `type-name` by typing its name (`includeFlagged`), `never`.
 */
export const ShareExclusionOverride = Schema.Literals(["add-back", "type-name", "never"]);
export type ShareExclusionOverride = typeof ShareExclusionOverride.Type;

/** What the content scan did with one file. There is no state that means "clean". */
export const ShareScanState = Schema.Literals([
  "checked",
  "partly-checked",
  "not-checked-binary",
  "not-checked-budget",
]);
export type ShareScanState = typeof ShareScanState.Type;

/**
 * `token`: a credential pattern, the file is left out. `home-path`: the text
 * names this machine's home folder. `user-name`: it names this machine's user.
 */
export const ShareFindingKind = Schema.Literals(["token", "home-path", "user-name"]);
export type ShareFindingKind = typeof ShareFindingKind.Type;

/** A coarse kind for lists and icons; what a viewer serves is decided by extension there. */
export const ShareEntryType = Schema.Literals([
  "page",
  "sheet",
  "form",
  "whiteboard",
  "markdown",
  "pdf",
  "image",
  "video",
  "audio",
  "document",
  "script",
  "style",
  "data",
  "text",
  "archive",
  "file",
]);
export type ShareEntryType = typeof ShareEntryType.Type;

const TYPE_BY_EXTENSION: Readonly<Record<string, ShareEntryType>> = {
  html: "page",
  htm: "page",
  md: "markdown",
  markdown: "markdown",
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  avif: "image",
  svg: "image",
  ico: "image",
  bmp: "image",
  mp4: "video",
  m4v: "video",
  webm: "video",
  mov: "video",
  mp3: "audio",
  m4a: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  doc: "document",
  docx: "document",
  ppt: "document",
  pptx: "document",
  xls: "document",
  xlsx: "document",
  odt: "document",
  rtf: "document",
  js: "script",
  mjs: "script",
  cjs: "script",
  ts: "script",
  wasm: "script",
  css: "style",
  json: "data",
  csv: "data",
  tsv: "data",
  xml: "data",
  yaml: "data",
  yml: "data",
  txt: "text",
  vtt: "text",
  srt: "text",
  zip: "archive",
  gz: "archive",
  tar: "archive",
};

/** The entry type of a path, by its name alone. */
export function shareEntryTypeOf(path: string): ShareEntryType {
  const name = (path.split("/").at(-1) ?? "").normalize("NFC").toLowerCase();
  if (name.endsWith(".sheet.json")) return "sheet";
  if (name.endsWith(".form.json")) return "form";
  if (name.endsWith(".excalidraw")) return "whiteboard";
  const dot = name.lastIndexOf(".");
  const extension = name.slice(dot + 1);
  return dot > 0 && Object.hasOwn(TYPE_BY_EXTENSION, extension)
    ? TYPE_BY_EXTENSION[extension]!
    : "file";
}

/** Up to 20 pairs, 4 MiB PNG and 1 MiB SVG per board, 16 MiB decoded in all.
 * Keys are bundle-relative .excalidraw paths. Omit a pair when drawing failed. */
const Whiteboards = Schema.Array(
  Schema.Struct({
    path: RelativePath,
    pngBase64: Schema.String.check(
      Schema.isMaxLength(4 * Math.ceil(SHARE_BUNDLE_LIMITS.maxPngBytes / 3)),
    ),
    svgBase64: Schema.String.check(
      Schema.isMaxLength(4 * Math.ceil(SHARE_BUNDLE_LIMITS.maxSvgBytes / 3)),
    ),
  }),
).check(Schema.isMaxLength(SHARE_BUNDLE_LIMITS.maxWhiteboards));
const BundleTitle = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(SHARE_BUNDLE_LIMITS.maxTitleLength),
);

export const SharePreviewInput = Schema.Struct({
  /** Preview and freeze use the same drawings and title (default Persi). */
  title: Schema.optional(BundleTitle),
  whiteboards: Schema.optional(Whiteboards),
  projectId: ProjectId,
  items: Schema.Array(ShareSelectionItem).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(SHARE_BUNDLE_LIMITS.maxSelectionItems),
  ),
  choices: Schema.optional(ShareSelectionChoices),
});
export type SharePreviewInput = typeof SharePreviewInput.Type;

export const SharePreviewFile = Schema.Struct({
  /** The path the file gets in the bundle, relative to the top of the selection. */
  path: Schema.String,
  /** Where it is in the project. */
  sourcePath: Schema.String,
  size: NonNegativeInt,
  type: ShareEntryType,
  scan: ShareScanState,
});
export type SharePreviewFile = typeof SharePreviewFile.Type;

export const SharePreviewExcluded = Schema.Struct({
  /** Project-relative. A folder left out as a whole is listed once, not per file. */
  path: Schema.String,
  reason: ShareExclusionReason,
  override: ShareExclusionOverride,
});
export type SharePreviewExcluded = typeof SharePreviewExcluded.Type;

export const SharePreviewFinding = Schema.Struct({
  /** Project-relative. */
  path: Schema.String,
  finding: ShareFindingKind,
  /** The kind of token, such as "GitHub token"; never any of the file's text. */
  detail: Schema.NullOr(Schema.String),
  scan: ShareScanState,
  /** Whether the file is in the bundle as previewed. */
  included: Schema.Boolean,
});
export type SharePreviewFinding = typeof SharePreviewFinding.Type;

/** A rendered page in the selection. Its entry is made when the bundle is frozen. */
export const SharePreviewPage = Schema.Struct({
  threadId: ThreadId,
  attachmentId: Schema.String,
  size: NonNegativeInt,
});
export type SharePreviewPage = typeof SharePreviewPage.Type;

export const ShareScanCounts = Schema.Struct({
  checked: NonNegativeInt,
  partlyChecked: NonNegativeInt,
  notCheckedBinary: NonNegativeInt,
  notCheckedBudget: NonNegativeInt,
});
export type ShareScanCounts = typeof ShareScanCounts.Type;

export const SharePathConflict = Schema.Struct({
  kind: Schema.Literals(["same-name", "folder-and-file", "folder-spelling"]),
  first: Schema.String,
  second: Schema.String,
});
export type SharePathConflict = typeof SharePathConflict.Type;

export const SharePreview = Schema.Struct({
  /** Names this exact preview; a freeze takes it back and fails when the files no longer match. */
  digest: ShareBundleSha256,
  /** The project folder the bundle's paths are relative to; empty for the project's own top. */
  base: Schema.String,
  files: Schema.Array(SharePreviewFile),
  generated: Schema.optional(
    Schema.Array(
      Schema.Struct({
        path: Schema.String,
        size: NonNegativeInt,
        role: Schema.Literals(["index", "view", "export"]),
        scan: Schema.optional(ShareScanState),
      }),
    ),
  ),
  noView: Schema.optional(Schema.Array(Schema.String)),
  /** Generated names already occupied by an owner file or directory. */
  skippedGenerated: Schema.optional(Schema.Array(Schema.String)),
  noImage: Schema.optional(Schema.Array(Schema.String)),
  pages: Schema.Array(SharePreviewPage),
  excluded: Schema.Array(SharePreviewExcluded),
  findings: Schema.Array(SharePreviewFinding),
  scan: ShareScanCounts,
  /** Files and pages that would be in the bundle. */
  count: NonNegativeInt,
  totalBytes: NonNegativeInt,
  /** Two bundle paths some disks read as one; a freeze refuses until one is removed. */
  conflict: Schema.NullOr(SharePathConflict),
});
export type SharePreview = typeof SharePreview.Type;

export const ShareFreezeInput = Schema.Struct({
  projectId: ProjectId,
  items: SharePreviewInput.fields.items,
  choices: Schema.optional(ShareSelectionChoices),
  /** The digest of the preview the owner confirmed. */
  digest: ShareBundleSha256,
  title: BundleTitle,
  whiteboards: Schema.optional(Whiteboards),
  /** The bundle this one is a new version of. */
  replaces: Schema.optional(ShareBundleId),
});
export type ShareFreezeInput = typeof ShareFreezeInput.Type;

/** `original`: the owner's file. `view`, `export`, `index`: made by the freeze. */
export const ShareEntryRole = Schema.Literals(["original", "view", "export", "index"]);
export type ShareEntryRole = typeof ShareEntryRole.Type;

export const ShareBundleEntry = Schema.Struct({
  path: Schema.String,
  size: NonNegativeInt,
  sha256: ShareBundleSha256,
  crc32: ShareBundleCrc32,
  type: ShareEntryType,
  role: ShareEntryRole,
});
export type ShareBundleEntry = typeof ShareBundleEntry.Type;

/**
 * The portable manifest: the only record of a bundle that ever leaves the
 * machine. It holds nothing about where the files came from.
 */
export const ShareBundleManifest = Schema.Struct({
  version: Schema.Literal(1),
  id: ShareBundleId,
  title: Schema.String.check(Schema.isMaxLength(SHARE_BUNDLE_LIMITS.maxTitleLength)),
  createdAt: IsoDateTime,
  entries: Schema.Array(ShareBundleEntry),
  startPage: Schema.optional(Schema.String),
  replaces: Schema.optional(ShareBundleId),
  /** SHA-256 over the entries sorted by path. */
  rootHash: ShareBundleSha256,
});
export type ShareBundleManifest = typeof ShareBundleManifest.Type;

const ReasonCounts = Schema.Record(Schema.String, NonNegativeInt);

/** The local record of a bundle (`local.json`): never exported, never signed. */
export const ShareBundleLocalRecord = Schema.Union([
  Schema.Struct({
    origin: Schema.Literal("own"),
    source: Schema.Struct({
      projectId: ProjectId,
      items: Schema.Array(ShareSelectionItem),
      choices: ShareSelectionChoices,
    }),
    /** Excluded paths by reason, as counts. */
    exclusions: ReasonCounts,
    scan: ShareScanCounts,
    /** Flagged files by finding, as counts. */
    findings: ReasonCounts,
  }),
  Schema.Struct({
    origin: Schema.Literal("received"),
    signerFingerprint: Schema.String,
    importedAt: IsoDateTime,
  }),
]);
export type ShareBundleLocalRecord = typeof ShareBundleLocalRecord.Type;

export const ShareBundleOrigin = Schema.Literals(["own", "received"]);
export type ShareBundleOrigin = typeof ShareBundleOrigin.Type;

/** One row of the bundle list. */
export const ShareBundleSummary = Schema.Struct({
  id: ShareBundleId,
  title: Schema.String,
  createdAt: IsoDateTime,
  origin: ShareBundleOrigin,
  entryCount: NonNegativeInt,
  totalBytes: NonNegativeInt,
  rootHash: ShareBundleSha256,
  /** The project an own bundle was made from. */
  projectId: Schema.optional(ProjectId),
  senderKeyChanged: Schema.optional(Schema.Boolean),
  replaces: Schema.optional(ShareBundleId),
});
export type ShareBundleSummary = typeof ShareBundleSummary.Type;

export const ShareBundleListInput = Schema.Struct({});
export const DamagedShareBundle = Schema.Struct({
  id: ShareBundleId,
  damaged: Schema.Literal(true),
  totalBytes: NonNegativeInt,
});
export type DamagedShareBundle = typeof DamagedShareBundle.Type;
export const ShareBundleList = Schema.Struct({
  bundles: Schema.Array(Schema.Union([ShareBundleSummary, DamagedShareBundle])),
});
export type ShareBundleList = typeof ShareBundleList.Type;

export const ShareBundleOpenInput = Schema.Struct({
  id: ShareBundleId,
  runScripts: Schema.optional(Schema.Boolean),
});
export const ShareBundleView = Schema.Struct({
  relativeUrl: Schema.String,
  scripts: Schema.Boolean,
  expiresAt: Schema.Number,
});

export const ShareBundleIdInput = Schema.Struct({ id: ShareBundleId });
export type ShareBundleIdInput = typeof ShareBundleIdInput.Type;

export const ShareBundleDetail = Schema.Struct({
  manifest: ShareBundleManifest,
  local: ShareBundleLocalRecord,
  /** Computed on read. The portable manifest retains the original signed claim. */
  senderKeyChanged: Schema.optional(Schema.Boolean),
});
export type ShareBundleDetail = typeof ShareBundleDetail.Type;

export const ShareBundleDeleteResult = Schema.Struct({ id: ShareBundleId });

export const ShareBundleErrorCode = Schema.Literals([
  "invalid",
  "not_found",
  /** A selected path is not inside the project. */
  "outside_project",
  /** A personal assistant project shares nothing. */
  "personal_project",
  "too_many_entries",
  "too_large",
  /** `persi-share.json` at the top of the selection. */
  "reserved_name",
  /** A file changed while it was read. */
  "changed",
  /** The files no longer match the confirmed preview. */
  "preview_mismatch",
  /** Two entries some disks read as one, or a path that fails the entry-path check. */
  "path_conflict",
  "quota",
  /** The call exists; this kind of item is frozen by a later release. */
  "not-yet-supported",
  "not-available",
  "integrity",
  "person_only",
  "failed",
]);
export type ShareBundleErrorCode = typeof ShareBundleErrorCode.Type;

export class ShareBundleError extends Schema.TaggedError<ShareBundleError>()("ShareBundleError", {
  code: ShareBundleErrorCode,
  message: Schema.String,
  /** The project-relative path the refusal is about, when there is one. */
  path: Schema.optional(Schema.String),
}) {}

export const ShareExportInput = Schema.Struct({
  id: ShareBundleId,
  path: Schema.String.check(Schema.isMinLength(1)),
});
export type ShareExportInput = typeof ShareExportInput.Type;

export const ShareImportInput = Schema.Struct({ path: ShareExportInput.fields.path });
export type ShareImportInput = typeof ShareImportInput.Type;
export const ShareImportResult = Schema.Struct({
  ...ShareBundleDetail.fields,
  senderKeyChanged: Schema.Boolean,
});
export type ShareImportResult = typeof ShareImportResult.Type;

// Confirm the exact host shown during the offline look step.
export const ShareReceiveLinkInput = Schema.Union([
  Schema.Struct({ step: Schema.Literal("look"), link: Schema.String }),
  Schema.Struct({
    step: Schema.Literal("fetch"),
    link: Schema.String,
    confirmedHost: Schema.String,
    passcode: Schema.optional(Schema.String),
  }),
]);
export type ShareReceiveLinkInput = typeof ShareReceiveLinkInput.Type;
export const ShareReceiveLinkResult = Schema.Union([
  Schema.Struct({ host: Schema.String }),
  ShareImportResult,
]);
export type ShareReceiveLinkResult = typeof ShareReceiveLinkResult.Type;

export const ShareAddToProjectInput = Schema.Struct({
  id: ShareBundleId,
  projectId: ProjectId,
  folder: RelativePath,
  dryRun: Schema.Boolean,
  settings: ChoicePaths,
});
export type ShareAddToProjectInput = typeof ShareAddToProjectInput.Type;
export const ShareAddToProjectResult = Schema.Struct({
  folder: RelativePath,
  title: Schema.String,
  origin: ShareBundleOrigin,
  risks: Schema.Array(
    Schema.Struct({
      path: RelativePath,
      kind: Schema.Literals(["html", "script", "settings"]),
    }),
  ),
  written: Schema.Array(RelativePath),
});
export type ShareAddToProjectResult = typeof ShareAddToProjectResult.Type;

export const ShareChannel = Schema.Literals(["file", "private-link", "public-link", "account"]);
export type ShareChannel = typeof ShareChannel.Type;
const GrantId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/));
const Permission = Schema.Literals(["view", "copy"]);
const target = {
  bundleId: ShareBundleId,
  rootHash: ShareBundleSha256,
  confirmedTitle: Schema.optionalKey(Schema.String),
};
export const ShareGrantInput = Schema.Struct({
  ...target,
  channel: ShareChannel,
  permission: Permission,
  expiresInSeconds: Schema.optionalKey(NonNegativeInt),
});
export type ShareGrantInput = typeof ShareGrantInput.Type;
export const ShareRevokeInput = Schema.Struct({ grantId: GrantId });
export const ShareMoveGrantInput = Schema.Struct({ ...target, grantId: GrantId });
export type ShareMoveGrantInput = typeof ShareMoveGrantInput.Type;
export const ShareGrantsInput = Schema.Struct({ bundleId: Schema.optionalKey(ShareBundleId) });
export const ShareGrant = Schema.Struct({
  grantId: GrantId,
  bundleId: ShareBundleId,
  rootHash: ShareBundleSha256,
  channel: ShareChannel,
  permission: Permission,
  createdAt: NonNegativeInt,
  expiresAt: NonNegativeInt,
  revokedAt: Schema.NullOr(NonNegativeInt),
  expiredAt: Schema.NullOr(NonNegativeInt),
  lastOpenedAt: Schema.NullOr(NonNegativeInt),
  opens: NonNegativeInt,
  bytesSent: NonNegativeInt,
});
export type ShareGrant = typeof ShareGrant.Type;
export const ShareGrantResult = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  grant: ShareGrant,
  passcode: Schema.optionalKey(Schema.String),
});
export const ShareRevokeResult = ShareGrant;
export const ShareMoveGrantResult = ShareGrant;
export const ShareGrantsResult = Schema.Struct({ grants: Schema.Array(ShareGrant) });
export const ShareEventsInput = Schema.Struct({
  ...ShareGrantsInput.fields,
  grantId: Schema.optionalKey(GrantId),
  beforeId: Schema.optionalKey(NonNegativeInt),
});
export type ShareEventsInput = typeof ShareEventsInput.Type;
export const ShareEvent = Schema.Struct({
  id: NonNegativeInt,
  bundleId: Schema.NullOr(ShareBundleId),
  grantId: Schema.NullOr(GrantId),
  kind: Schema.Literals([
    "made",
    "granted",
    "grant_moved",
    "revoked",
    "expired",
    "deleted",
    "exported",
    "imported",
    "added_to_project",
    "first_opened",
    "refused",
    "passcode_failed",
    "passcode_locked",
    "web_links_toggled",
  ]),
  at: NonNegativeInt,
  clientKey: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Schema.String),
});
export type ShareEvent = typeof ShareEvent.Type;
export const ShareEventsResult = Schema.Struct({ events: Schema.Array(ShareEvent) });
