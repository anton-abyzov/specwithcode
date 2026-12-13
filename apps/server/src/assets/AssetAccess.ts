import type { AssetResource, AssetVariant } from "@specweave-studio/contracts";
import {
  AssetAttachmentNotFoundError,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  AssetGitHubMediaUrlValidationError,
  AssetPreviewTypeValidationError,
  AssetProjectFaviconInspectionError,
  AssetProjectFaviconNotFoundError,
  AssetProjectFaviconResolutionError,
  AssetSigningKeyLoadError,
  AssetWorkspaceAssetInspectionError,
  AssetWorkspaceAssetNotFoundError,
  AssetWorkspaceContextNotFoundError,
  AssetWorkspacePathValidationError,
  AssetWorkspaceResolutionError,
  AssetWorkspaceRootNormalizationError,
  ThreadId,
  ToolActivityNativeAppReference,
  TurnItemId,
} from "@specweave-studio/contracts";
import {
  audioMimeTypeFromExtension,
  hostPreviewMimeTypeFromExtension,
  hostTextPreviewMimeTypeFromExtension,
  isWorkspaceImagePreviewPath,
  isWorkspacePreviewEntryPath,
  WORKSPACE_BROWSER_PREVIEW_EXTENSIONS,
  WORKSPACE_IMAGE_PREVIEW_EXTENSIONS,
} from "@specweave-studio/shared/filePreview";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
  type ImageDimensions,
} from "@specweave-studio/shared/imageDimensions";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { bindingRefused, requestDeviceClaim } from "../fleet/deviceBoundTransfers.ts";
import { githubMediaFetchUrl, githubMediaFileName } from "@specweave-studio/shared/githubMedia";
import { VIDEO_FILE_EXTENSIONS } from "@specweave-studio/shared/video";
import { PROJECT_FAVICON_FALLBACK_MARKER } from "@specweave-studio/shared/projectFavicon";
import { toolOutputImages } from "@specweave-studio/shared/toolOutput";
import { htmlFileLinkScope } from "@specweave-studio/shared/htmlFileLinks";
import * as Clock from "effect/Clock";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import {
  base64UrlDecodeUtf8,
  base64UrlEncode,
  signPayload,
  timingSafeEqualBase64Url,
} from "../auth/utils.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { parseAttachmentFileExtension, resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { expandHomePathWith } from "../pathExpansion.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import * as NativeAppIconResolver from "./NativeAppIconResolver.ts";
import { assetThumbnail, isThumbnailableExtension } from "./AssetThumbnails.ts";
import { openMediaFile, readMediaFileHeader, type OpenMediaFile } from "./MediaFile.ts";

export const ASSET_ROUTE_PREFIX = "/api/assets";

const SIGNING_SECRET_NAME = "asset-access-signing-key";
const ASSET_TOKEN_TTL_MS = 60 * 60 * 1000;
const PROJECT_FAVICON_TOKEN_BUCKET_MS = 30 * 60 * 1000;
const PROJECT_FAVICON_VERSION_PREFIX = "v";
const INLINE_VIDEO_MIME_TYPE_PATTERN = /^video\/[\w!#$&^.+-]+$/i;
// Extensions a document viewer or audio player may request inline. The extension comes from
// the attachment id the server assigned, never from the client's mime type.
const INLINE_PREVIEW_MIME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  html: "text/html",
  htm: "text/html",
};
const inlinePreviewMimeTypeForExtension = (extension: string) =>
  INLINE_PREVIEW_MIME_TYPES[extension] ?? audioMimeTypeFromExtension(`.${extension}`) ?? undefined;
const WORKSPACE_MEDIA_PREVIEW_EXTENSIONS = [
  ...VIDEO_FILE_EXTENSIONS.map((extension) => `.${extension}`),
  ".aac",
  ".aiff",
  ".flac",
  ".m4a",
  ".mp3",
  ".oga",
  ".ogg",
  ".opus",
  ".wav",
];
const PREVIEW_ASSET_EXTENSIONS = new Set([
  ...WORKSPACE_BROWSER_PREVIEW_EXTENSIONS,
  ...WORKSPACE_IMAGE_PREVIEW_EXTENSIONS,
  ...WORKSPACE_MEDIA_PREVIEW_EXTENSIONS,
  ".css",
  ".js",
  ".mjs",
  ".otf",
  ".ttf",
  ".woff",
  ".woff2",
]);
/**
 * A path an HTML preview may load as a dependency: no dot segment anywhere (hidden files and
 * folders, `.` and `..`) and an asset extension. Applied to the name a page asks for and again
 * to where that name really leads, so a link cannot dress another file up as an asset.
 */
const isPreviewDependencyPath = (filePath: string, path: Path.Path) =>
  filePath.length > 0 &&
  !filePath.includes("\0") &&
  !filePath.split(/[\\/]/).some((segment) => segment.startsWith(".")) &&
  PREVIEW_ASSET_EXTENSIONS.has(path.extname(filePath).toLowerCase());

/**
 * A file's extension, lower-cased, read the way `path.extname` reads it: a name that only starts
 * with a dot (".png") has none.
 */
const fileExtension = (filePath: string) => {
  const name = filePath.slice(Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
};
/**
 * Whether a link leads to a file of the type its name says. The response's type follows the
 * target, so a picture name over a page, or a page name over a document, would change what runs.
 * Two names with no extension are not the same type: ".png" over ".html" would serve the page.
 */
const sameFileType = (target: string, requested: string) => {
  const canonical = (ext: string) => (ext === ".jpeg" ? ".jpg" : ext);
  const extension = canonical(fileExtension(target));
  return extension !== "" && extension === canonical(fileExtension(requested));
};
const htmlFilePreview = (filePath: string) =>
  /\.html?$/i.test(filePath) ? { htmlPreview: "file" as const } : {};

/**
 * The approved device a URL was signed for (1327): it stops working when that
 * device's approval ends, like everything else the device was given.
 */
const DeviceBoundClaim = {
  approvedDevice: Schema.optionalKey(
    Schema.Struct({ key: Schema.String, approval: Schema.String }),
  ),
};

const AssetClaimsSchema = Schema.Union([
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("workspace-file"),
    workspaceRoot: Schema.String,
    baseRelativePath: Schema.String,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("workspace-file-exact"),
    workspaceRoot: Schema.String,
    relativePath: Schema.String,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("media-file-exact"),
    filePath: Schema.String,
    device: Schema.String,
    inode: Schema.String,
    /** Signed in at mint time for images only, so the same file has a full and a thumb URL. */
    variant: Schema.optionalKey(Schema.Literal("thumb")),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("attachment"),
    attachmentId: Schema.String,
    /** Decided at mint time. Absent tokens (from before this field) serve
        inline, which is only ever the image case. */
    download: Schema.optionalKey(Schema.Boolean),
    /** Display name and mime the caller supplied at mint time; drive the
        download filename and Content-Type. */
    fileName: Schema.optionalKey(Schema.String),
    mimeType: Schema.optionalKey(Schema.String),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("project-favicon"),
    workspaceRoot: Schema.String,
    relativePath: Schema.NullOr(Schema.String),
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("project-favicon-external"),
    filePath: Schema.String,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("native-app-icon"),
    app: ToolActivityNativeAppReference,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("tool-output-image"),
    threadId: ThreadId,
    itemId: TurnItemId,
    index: Schema.Number,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("design-asset"),
    /** Resolved from the design's owner at mint time; content-addressed, so it never changes. */
    filePath: Schema.String,
    asset: Schema.String,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    version: Schema.Literal(1),
    ...DeviceBoundClaim,
    kind: Schema.Literal("github-media"),
    /** Already narrowed to a GitHub media host at mint time; the signature is what keeps it there. */
    url: Schema.String,
    cwd: Schema.String,
    expiresAt: Schema.Number,
  }),
]);
type AssetClaims = typeof AssetClaimsSchema.Type;

const AssetClaimsJson = Schema.fromJsonString(AssetClaimsSchema);
const decodeAssetClaims = Schema.decodeUnknownOption(AssetClaimsJson);
const encodeAssetClaims = Schema.encodeSync(AssetClaimsJson);

export type ResolvedAsset =
  | {
      readonly kind: "file";
      readonly path: string;
      readonly download?: boolean;
      readonly fileName?: string;
      readonly mimeType?: string;
      readonly file?: OpenMediaFile;
      /** Content-addressed bytes a client may cache for good. */
      readonly immutable?: boolean;
      /** Host HTML whose local picture paths are swapped for signed URLs before serving. */
      readonly rewritesLocalReferences?: boolean;
      /** File HTML (workspace or host), never an attachment. The route frames and locks it. */
      readonly htmlPreview?: "file";
    }
  | {
      readonly kind: "bytes";
      readonly bytes: Uint8Array;
      readonly mimeType: string;
    }
  | {
      readonly kind: "github-media";
      readonly url: string;
      readonly cwd: string;
      /** When the signed URL that granted this stops working, which bounds how long a client
          may keep the bytes it fetched with it. */
      readonly expiresAt: number;
    };

function decodeClaims(encodedPayload: string): AssetClaims | null {
  try {
    return Option.getOrNull(decodeAssetClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
}

function decodeRelativePath(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

const optionOnNotFound = <A, R>(
  effect: Effect.Effect<A, PlatformError.PlatformError, R>,
): Effect.Effect<Option.Option<A>, PlatformError.PlatformError, R> =>
  effect.pipe(
    Effect.asSome,
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(Option.none<A>()) : Effect.fail(error),
    }),
  );

// The largest image a provider turn accepts, as base64 (4 characters per 3 bytes).
const MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH = Math.ceil(PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / 3) * 4;

/**
 * Decodes one image a tool returned inline; null when the stored item has no
 * such image, or it is larger than a provider turn accepts.
 */
const readToolOutputImage = Effect.fn("AssetAccess.readToolOutputImage")(function* (input: {
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly index: number;
}) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const item = yield* orchestrator.getTurnItem(input);
  const image =
    item?.type === "dynamic_tool" ? toolOutputImages(item.output)[input.index] : undefined;
  return image?.data === undefined || image.data.length > MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH
    ? null
    : { mimeType: image.mimeType, bytes: Buffer.from(image.data, "base64") };
});

/** What an absolute `media-file` may serve: media, audio, browser documents and text results. */
const hostFileMimeType = (extension: string): string | null =>
  hostPreviewMimeTypeFromExtension(extension) ?? hostTextPreviewMimeTypeFromExtension(extension);

const resolveCanonicalFile = Effect.fn("AssetAccess.resolveCanonicalFile")(function* (
  filePath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const canonicalFile = yield* optionOnNotFound(fileSystem.realPath(filePath));
  if (Option.isNone(canonicalFile)) return null;

  const info = yield* optionOnNotFound(fileSystem.stat(canonicalFile.value));
  return Option.isSome(info) && info.value.type === "File" ? canonicalFile.value : null;
});

/**
 * True for a credential or app state file (see WorkspaceSensitivePaths): the
 * path as named, where it really leads, and its device and inode, so a link or
 * another spelling of a protected file is caught. Callers answer as if the file
 * were missing. A path that no longer resolves counts as protected.
 */
const isProtectedAssetFile = Effect.fn("AssetAccess.isProtectedAssetFile")(function* (
  requestedPath: string,
  canonicalFile: string,
) {
  const guard = yield* WorkspaceSensitivePaths.sensitivePathGuardSnapshot;
  if (guard.isDenied(requestedPath) || guard.isDenied(canonicalFile)) return true;
  const realpath = yield* WorkspaceSensitivePaths.SensitivePathsRealpath;
  const nativeFile = yield* Effect.promise(() => realpath(canonicalFile).catch(() => null));
  if (nativeFile === null || guard.isDenied(nativeFile)) return true;
  return yield* Effect.promise(() => guard.matchesProtectedIdentity(nativeFile));
});

/** The canonical file, or null when it is protected. */
const unlessProtected = (requestedPath: string, canonicalFile: string | null) =>
  canonicalFile === null
    ? Effect.succeed(null)
    : isProtectedAssetFile(requestedPath, canonicalFile).pipe(
        Effect.map((isProtected) => (isProtected ? null : canonicalFile)),
      );

/**
 * An absolute host file by the rules absolute `media-file` assets follow: its
 * canonical path when it is a regular file that is not protected, else null.
 */
export const readableHostFile = Effect.fn("AssetAccess.readableHostFile")(function* (
  requestedPath: string,
) {
  const canonicalFile = yield* resolveCanonicalFile(requestedPath);
  return yield* unlessProtected(requestedPath, canonicalFile);
});

const resolveCanonicalWorkspaceFile = Effect.fn("AssetAccess.resolveCanonicalWorkspaceFile")(
  function* (input: {
    readonly workspaceRoot: string;
    readonly relativePath: string;
    /**
     * Set for an HTML preview's dependency: the folder of the page, relative to the root. The
     * resolved file, below that folder (or from the root when a link leads elsewhere), must
     * pass the dependency rule itself. The page's own folder may be a dot folder, as reports
     * under `.specweave/` are.
     */
    readonly previewDependencyBase?: string;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
    const resolved = yield* workspacePaths.resolveRelativePathWithinRoot(input).pipe(
      Effect.asSome,
      Effect.catchTags({
        WorkspacePathOutsideRootError: () => Effect.succeedNone,
      }),
    );
    if (Option.isNone(resolved)) return null;

    const [canonicalRoot, canonicalFile] = yield* Effect.all([
      optionOnNotFound(fileSystem.realPath(input.workspaceRoot)),
      optionOnNotFound(fileSystem.realPath(resolved.value.absolutePath)),
    ]);
    if (Option.isNone(canonicalRoot) || Option.isNone(canonicalFile)) return null;

    const path = yield* Path.Path;
    const relative = path.relative(canonicalRoot.value, canonicalFile.value);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
    if (input.previewDependencyBase !== undefined) {
      const base = path.normalize(input.previewDependencyBase);
      const belowBase =
        base === "." || !relative.startsWith(`${base}${path.sep}`)
          ? relative
          : relative.slice(base.length + 1);
      if (!isPreviewDependencyPath(belowBase, path)) return null;
    }

    const info = yield* optionOnNotFound(fileSystem.stat(canonicalFile.value));
    return Option.isSome(info) && info.value.type === "File" ? canonicalFile.value : null;
  },
);

const resolveCanonicalWorkspaceFileForRequest = (input: {
  readonly workspaceRoot: string;
  readonly relativePath: string;
  readonly previewDependencyBase?: string;
}) =>
  resolveCanonicalWorkspaceFile(input).pipe(
    Effect.tapError((cause) =>
      Effect.logError("Failed to resolve canonical asset path.", {
        workspaceRoot: input.workspaceRoot,
        relativePath: input.relativePath,
        cause,
      }),
    ),
    Effect.orElseSucceed(() => null),
  );

/**
 * Reads pixel dimensions from an image's header so clients can reserve the
 * exact box before the bytes arrive. Best effort: an unreadable or unsupported
 * file just leaves the field out, and the client measures after decode. Only
 * formats the parser understands are opened; SVG and the rest are skipped.
 */
const HEADER_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

/** From the identity-checked, non-blocking handle the caller already holds. */
const readImageDimensionsFromOpenFile = (filePath: string, file: OpenMediaFile) =>
  readMediaFileHeader(filePath, file, IMAGE_DIMENSIONS_HEADER_BYTES).pipe(
    Effect.map(readImageDimensions),
    Effect.orElseSucceed((): ImageDimensions | null => null),
  );

/**
 * Opens through `openMediaFile` so a path swapped for a FIFO cannot block the
 * request; a regular open would wait for a writer that never comes.
 */
const readImageDimensionsFromHeader = (filePath: string) =>
  openMediaFile(filePath).pipe(
    Effect.flatMap((file) =>
      file === null ? Effect.succeed(null) : readImageDimensionsFromOpenFile(filePath, file),
    ),
    Effect.scoped,
    Effect.orElseSucceed((): ImageDimensions | null => null),
  );

const finalizeAbsoluteMediaFileAsset = Effect.fn("AssetAccess.finalizeAbsoluteMediaFileAsset")(
  function* (input: {
    readonly requestedPath: string;
    readonly resource: AssetResource;
    readonly expiresAt: number;
    readonly variant?: AssetVariant | undefined;
  }) {
    const path = yield* Path.Path;
    const canonicalFile = yield* resolveCanonicalFile(input.requestedPath).pipe(
      Effect.mapError(
        (cause) => new AssetWorkspaceAssetInspectionError({ resource: input.resource, cause }),
      ),
    );
    if (!canonicalFile || (yield* isProtectedAssetFile(input.requestedPath, canonicalFile))) {
      return yield* new AssetWorkspaceAssetNotFoundError({ resource: input.resource });
    }
    if (hostFileMimeType(path.extname(canonicalFile)) === null) {
      return yield* new AssetPreviewTypeValidationError({ resource: input.resource });
    }
    const wantsDimensions = HEADER_IMAGE_EXTENSIONS.has(path.extname(canonicalFile).toLowerCase());
    const opened = yield* openMediaFile(canonicalFile).pipe(
      Effect.flatMap((file) =>
        file === null
          ? Effect.succeed(null)
          : Effect.map(
              wantsDimensions
                ? readImageDimensionsFromOpenFile(canonicalFile, file)
                : Effect.succeed(null),
              (dimensions) => ({
                identity: { device: file.info.dev.toString(), inode: file.info.ino.toString() },
                dimensions,
              }),
            ),
      ),
      Effect.scoped,
      Effect.mapError(
        (cause) => new AssetWorkspaceAssetInspectionError({ resource: input.resource, cause }),
      ),
    );
    if (!opened) {
      return yield* new AssetWorkspaceAssetNotFoundError({ resource: input.resource });
    }
    return {
      claims: {
        version: 1 as const,
        kind: "media-file-exact" as const,
        filePath: canonicalFile,
        ...opened.identity,
        ...(input.variant === "thumb" && isThumbnailableExtension(path.extname(canonicalFile))
          ? { variant: "thumb" as const }
          : {}),
        expiresAt: input.expiresAt,
      },
      fileName: path.basename(canonicalFile),
      imageDimensions: opened.dimensions,
    };
  },
);

const finalizeWorkspaceFileAsset = Effect.fn("AssetAccess.finalizeWorkspaceFileAsset")(
  function* (input: {
    readonly workspaceRoot: string;
    readonly requestedPath: string;
    readonly resource: AssetResource;
    readonly expiresAt: number;
  }) {
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
    const relativePath = path.isAbsolute(input.requestedPath)
      ? path.relative(input.workspaceRoot, input.requestedPath)
      : input.requestedPath;
    const resolved = yield* workspacePaths
      .resolveRelativePathWithinRoot({ workspaceRoot: input.workspaceRoot, relativePath })
      .pipe(
        Effect.mapError(
          (cause) =>
            new AssetWorkspacePathValidationError({
              resource: input.resource,
              cause,
            }),
        ),
      );
    if (!isWorkspacePreviewEntryPath(resolved.relativePath)) {
      return yield* new AssetPreviewTypeValidationError({
        resource: input.resource,
      });
    }
    const canonicalFile = yield* resolveCanonicalWorkspaceFile({
      workspaceRoot: input.workspaceRoot,
      relativePath: resolved.relativePath,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new AssetWorkspaceAssetInspectionError({
            resource: input.resource,
            cause,
          }),
      ),
    );
    if (!canonicalFile || (yield* isProtectedAssetFile(resolved.absolutePath, canonicalFile))) {
      return yield* new AssetWorkspaceAssetNotFoundError({
        resource: input.resource,
      });
    }
    // The file is served by the type of what a link leads to, so that must be previewable too,
    // and the same type as its name: a page name earns a token for its whole folder, a picture
    // or a document does not.
    if (
      !isWorkspacePreviewEntryPath(canonicalFile) ||
      !sameFileType(canonicalFile, resolved.relativePath)
    ) {
      return yield* new AssetPreviewTypeValidationError({
        resource: input.resource,
      });
    }
    const canonicalWorkspaceRoot = yield* fileSystem.realPath(input.workspaceRoot).pipe(
      Effect.mapError(
        (cause) =>
          new AssetWorkspaceResolutionError({
            resource: input.resource,
            cause,
          }),
      ),
    );
    const imageDimensions = HEADER_IMAGE_EXTENSIONS.has(
      path.extname(resolved.relativePath).toLowerCase(),
    )
      ? yield* readImageDimensionsFromHeader(canonicalFile)
      : null;
    return {
      claims: isWorkspaceImagePreviewPath(resolved.relativePath)
        ? {
            version: 1 as const,
            kind: "workspace-file-exact" as const,
            workspaceRoot: canonicalWorkspaceRoot,
            relativePath: resolved.relativePath,
            expiresAt: input.expiresAt,
          }
        : {
            version: 1 as const,
            kind: "workspace-file" as const,
            workspaceRoot: canonicalWorkspaceRoot,
            baseRelativePath: path.dirname(resolved.relativePath),
            expiresAt: input.expiresAt,
          },
      fileName: path.basename(resolved.relativePath),
      imageDimensions,
    };
  },
);

export const issueAssetUrl = Effect.fn("AssetAccess.issueAssetUrl")(function* (input: {
  readonly resource: AssetResource;
  /** A downscaled copy; only image `media-file` resources have one. */
  readonly variant?: AssetVariant | undefined;
  readonly workspaceRoot?: string;
  readonly projectFaviconPath?: string;
  /** The project's clone has not landed, so its icon is reported missing without a lookup. */
  readonly projectCheckoutPending?: boolean;
  /** A design asset's file, found by DesignService after it checked the caller may view the design. */
  readonly designAssetFile?: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
  let expiresAt = (yield* Clock.currentTimeMillis) + ASSET_TOKEN_TTL_MS;
  let claims: AssetClaims;
  let fileName: string;
  let sourcePath: string | undefined;
  let imageDimensions: ImageDimensions | null = null;

  switch (input.resource._tag) {
    case "media-file": {
      let requestedPath = expandHomePathWith(input.resource.path, path);
      if (!path.isAbsolute(requestedPath)) {
        if (!input.workspaceRoot) {
          return yield* new AssetWorkspaceContextNotFoundError({ resource: input.resource });
        }
        const workspaceRoot = yield* workspacePaths
          .normalizeWorkspaceRoot(input.workspaceRoot)
          .pipe(
            Effect.mapError(
              (cause) =>
                new AssetWorkspaceRootNormalizationError({ resource: input.resource, cause }),
            ),
          );
        requestedPath = path.resolve(workspaceRoot, requestedPath);
      }
      const finalized = yield* finalizeAbsoluteMediaFileAsset({
        requestedPath,
        resource: input.resource,
        expiresAt,
        variant: input.variant,
      });
      claims = finalized.claims;
      fileName = finalized.fileName;
      imageDimensions = finalized.imageDimensions;
      break;
    }
    case "workspace-file": {
      if (!input.workspaceRoot) {
        return yield* new AssetWorkspaceContextNotFoundError({
          resource: input.resource,
        });
      }
      const workspaceRoot = yield* workspacePaths.normalizeWorkspaceRoot(input.workspaceRoot).pipe(
        Effect.mapError(
          (cause) =>
            new AssetWorkspaceRootNormalizationError({
              resource: input.resource,
              cause,
            }),
        ),
      );
      const finalized = yield* finalizeWorkspaceFileAsset({
        workspaceRoot,
        requestedPath: input.resource.path,
        resource: input.resource,
        expiresAt,
      });
      claims = finalized.claims;
      fileName = finalized.fileName;
      imageDimensions = finalized.imageDimensions;
      break;
    }
    case "draft-workspace-file": {
      // The draft names its workspace root in the resource itself; an explicit
      // root only overrides it.
      const draftWorkspaceRoot = input.workspaceRoot ?? input.resource.cwd;
      if (path.isAbsolute(input.resource.path)) {
        // An absolute draft path serves exactly like an absolute media path.
        const finalized = yield* finalizeAbsoluteMediaFileAsset({
          requestedPath: input.resource.path,
          resource: input.resource,
          expiresAt,
        });
        claims = finalized.claims;
        fileName = finalized.fileName;
        imageDimensions = finalized.imageDimensions;
        break;
      }
      const workspaceRoot = yield* workspacePaths.normalizeWorkspaceRoot(draftWorkspaceRoot).pipe(
        Effect.mapError(
          (cause) =>
            new AssetWorkspaceRootNormalizationError({
              resource: input.resource,
              cause,
            }),
        ),
      );
      const finalized = yield* finalizeWorkspaceFileAsset({
        workspaceRoot,
        requestedPath: input.resource.path,
        resource: input.resource,
        expiresAt,
      });
      claims = finalized.claims;
      fileName = finalized.fileName;
      imageDimensions = finalized.imageDimensions;
      break;
    }
    case "attachment": {
      const config = yield* ServerConfig.ServerConfig;
      const attachmentPath = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId: input.resource.attachmentId,
      });
      if (!attachmentPath) {
        return yield* new AssetAttachmentNotFoundError({
          resource: input.resource,
        });
      }
      // Generic files carry their extension inside the attachment id (that
      // shape resolves the on-disk path); images do not. Videos and images
      // render inline. Other generic files download unless a viewer requests
      // a supported document or audio format inline.
      const extension = parseAttachmentFileExtension(input.resource.attachmentId);
      const isGenericFile = extension !== null;
      const videoMimeType = input.resource.mimeType?.split(";", 1)[0]?.trim() ?? "";
      const isVideo = INLINE_VIDEO_MIME_TYPE_PATTERN.test(videoMimeType);
      const inlinePreviewMimeType =
        input.resource.disposition === "inline" && extension !== null
          ? inlinePreviewMimeTypeForExtension(extension)
          : undefined;
      if (!isGenericFile) {
        imageDimensions = yield* readImageDimensionsFromHeader(attachmentPath);
      }
      claims = {
        version: 1,
        kind: "attachment",
        attachmentId: input.resource.attachmentId,
        ...(isGenericFile && !isVideo && inlinePreviewMimeType === undefined
          ? { download: true }
          : {}),
        ...(input.resource.fileName !== undefined ? { fileName: input.resource.fileName } : {}),
        ...(inlinePreviewMimeType !== undefined
          ? { mimeType: inlinePreviewMimeType }
          : input.resource.mimeType !== undefined
            ? { mimeType: isVideo ? videoMimeType : input.resource.mimeType }
            : {}),
        expiresAt,
      };
      fileName = input.resource.fileName ?? path.basename(attachmentPath);
      break;
    }
    case "project-favicon": {
      const workspaceRoot = yield* workspacePaths.normalizeWorkspaceRoot(input.resource.cwd).pipe(
        Effect.mapError(
          (cause) =>
            new AssetWorkspaceRootNormalizationError({
              resource: input.resource,
              cause,
            }),
        ),
      );
      const faviconResolver = yield* ProjectFaviconResolver.ProjectFaviconResolver;
      // A lookup in a half-cloned checkout would cache a miss that outlives the clone.
      const faviconPath = input.projectCheckoutPending
        ? null
        : yield* faviconResolver
            .resolvePath(workspaceRoot, input.projectFaviconPath ?? undefined)
            .pipe(
              Effect.mapError(
                (cause) =>
                  new AssetProjectFaviconResolutionError({
                    resource: input.resource,
                    cause,
                  }),
              ),
            );
      const isExternalOverride =
        faviconPath !== null &&
        input.projectFaviconPath !== undefined &&
        path.isAbsolute(input.projectFaviconPath) &&
        path.normalize(faviconPath) === path.normalize(input.projectFaviconPath);
      const relativePath =
        faviconPath && !isExternalOverride ? path.relative(workspaceRoot, faviconPath) : null;
      const sourceFaviconPath = isExternalOverride ? faviconPath : relativePath;
      if (sourceFaviconPath && !isWorkspaceImagePreviewPath(sourceFaviconPath)) {
        return yield* new AssetPreviewTypeValidationError({ resource: input.resource });
      }
      sourcePath = sourceFaviconPath ?? undefined;
      const canonicalFaviconPath = sourceFaviconPath
        ? yield* (
            isExternalOverride
              ? resolveCanonicalFile(sourceFaviconPath)
              : resolveCanonicalWorkspaceFile({ workspaceRoot, relativePath: sourceFaviconPath })
          ).pipe(
            Effect.mapError(
              (cause) =>
                new AssetProjectFaviconInspectionError({
                  resource: input.resource,
                  cause,
                }),
            ),
          )
        : null;
      if (sourceFaviconPath && !canonicalFaviconPath) {
        return yield* new AssetProjectFaviconNotFoundError({
          resource: input.resource,
        });
      }
      claims =
        isExternalOverride && canonicalFaviconPath
          ? {
              version: 1,
              kind: "project-favicon-external",
              filePath: canonicalFaviconPath,
              expiresAt,
            }
          : {
              version: 1,
              kind: "project-favicon",
              workspaceRoot: yield* fileSystem.realPath(workspaceRoot).pipe(
                Effect.mapError(
                  (cause) =>
                    new AssetWorkspaceResolutionError({
                      resource: input.resource,
                      cause,
                    }),
                ),
              ),
              relativePath,
              expiresAt,
            };
      if (sourceFaviconPath && canonicalFaviconPath) {
        const crypto = yield* Crypto.Crypto;
        const faviconBytes = yield* fileSystem.readFile(canonicalFaviconPath).pipe(
          Effect.mapError(
            (cause) =>
              new AssetProjectFaviconInspectionError({
                resource: input.resource,
                cause,
              }),
          ),
        );
        const revision = yield* crypto.digest("SHA-256", faviconBytes).pipe(
          Effect.map(Hex.encode),
          Effect.mapError(
            (cause) =>
              new AssetProjectFaviconInspectionError({
                resource: input.resource,
                cause,
              }),
          ),
        );
        fileName = `${PROJECT_FAVICON_VERSION_PREFIX}${revision}-${path.basename(sourceFaviconPath)}`;
      } else {
        fileName = PROJECT_FAVICON_FALLBACK_MARKER;
      }
      break;
    }
    case "tool-output-image": {
      const image = yield* readToolOutputImage(input.resource).pipe(
        Effect.mapError(
          (cause) => new AssetWorkspaceAssetInspectionError({ resource: input.resource, cause }),
        ),
      );
      if (image === null) {
        return yield* new AssetWorkspaceAssetNotFoundError({ resource: input.resource });
      }
      claims = {
        version: 1,
        kind: "tool-output-image",
        threadId: input.resource.threadId,
        itemId: input.resource.itemId,
        index: input.resource.index,
        expiresAt,
      };
      // The allowed types are all `image/<extension>`.
      fileName = `image-${input.resource.index + 1}.${image.mimeType.slice("image/".length)}`;
      imageDimensions = readImageDimensions(image.bytes);
      break;
    }
    case "native-app-icon": {
      claims = {
        version: 1,
        kind: "native-app-icon",
        app: input.resource.app,
        expiresAt,
      };
      fileName = "native-app-icon.png";
      break;
    }
    case "design-asset": {
      const canonicalFile = input.designAssetFile
        ? yield* resolveCanonicalFile(input.designAssetFile).pipe(
            Effect.mapError(
              (cause) =>
                new AssetWorkspaceAssetInspectionError({ resource: input.resource, cause }),
            ),
          )
        : null;
      if (canonicalFile === null || path.basename(canonicalFile) !== input.resource.asset) {
        return yield* new AssetWorkspaceAssetNotFoundError({ resource: input.resource });
      }
      claims = {
        version: 1,
        kind: "design-asset",
        filePath: canonicalFile,
        asset: input.resource.asset,
        expiresAt,
      };
      fileName = input.resource.asset;
      if (HEADER_IMAGE_EXTENSIONS.has(path.extname(canonicalFile).toLowerCase())) {
        imageDimensions = yield* readImageDimensionsFromHeader(canonicalFile);
      }
      break;
    }
    case "github-media": {
      const fetchUrl = githubMediaFetchUrl(input.resource.url);
      if (fetchUrl === null) {
        return yield* new AssetGitHubMediaUrlValidationError({});
      }
      claims = {
        version: 1,
        kind: "github-media",
        url: fetchUrl,
        cwd: input.resource.cwd,
        expiresAt,
      };
      fileName = githubMediaFileName(fetchUrl);
      break;
    }
  }

  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const signingSecret = yield* secretStore.getOrCreateRandom(SIGNING_SECRET_NAME, 32).pipe(
    Effect.mapError(
      (cause) =>
        new AssetSigningKeyLoadError({
          resource: input.resource,
          cause,
        }),
    ),
  );
  if (claims.kind === "project-favicon" || claims.kind === "project-favicon-external") {
    const issuedAt = yield* Clock.currentTimeMillis;
    expiresAt =
      (Math.floor(issuedAt / PROJECT_FAVICON_TOKEN_BUCKET_MS) + 2) *
      PROJECT_FAVICON_TOKEN_BUCKET_MS;
    claims = { ...claims, expiresAt };
  }
  const approvedDevice = yield* requestDeviceClaim(yield* ConnectDeviceTrust.ConnectDeviceTrust);
  if (approvedDevice !== undefined) claims = { ...claims, approvedDevice };
  const encodedPayload = base64UrlEncode(encodeAssetClaims(claims));
  const token = `${encodedPayload}.${signPayload(encodedPayload, signingSecret)}`;
  return {
    relativeUrl: `${ASSET_ROUTE_PREFIX}/${token}/${encodeURIComponent(fileName)}`,
    expiresAt,
    ...(sourcePath !== undefined ? { sourcePath } : {}),
    ...(imageDimensions !== null ? { imageDimensions } : {}),
  };
});

/**
 * Signed URLs for the pictures a served HTML document names by host path.
 * Only media inside the document's scope is signed (its own folder tree, or
 * the increment `reports/` tree it sits in; see `htmlFileLinkScope`), judged
 * by where each path really leads, so a page cannot reach the rest of the
 * host through its references (its scripts can read what it embeds). Each
 * file follows the absolute `media-file` rules (canonical, regular, not
 * protected) and must be image, video or audio by its real name; anything
 * else stays as written.
 */
export const issueLocalReferenceUrls = Effect.fn("AssetAccess.issueLocalReferenceUrls")(function* (
  paths: ReadonlyArray<string>,
  htmlFilePath: string,
) {
  const path = yield* Path.Path;
  const isMedia = (file: string) =>
    /^(?:image|video|audio)\//.test(hostPreviewMimeTypeFromExtension(path.extname(file)) ?? "");
  const folder = htmlFileLinkScope(htmlFilePath);
  const insideFolder = (file: string) => {
    const relative = path.relative(folder, file);
    return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const signingSecret = yield* secretStore
    .getOrCreateRandom(SIGNING_SECRET_NAME, 32)
    .pipe(Effect.orElseSucceed(() => null));
  const urls = new Map<string, string>();
  if (!signingSecret) return urls;
  const expiresAt = (yield* Clock.currentTimeMillis) + ASSET_TOKEN_TTL_MS;
  const approvedDevice = yield* requestDeviceClaim(yield* ConnectDeviceTrust.ConnectDeviceTrust);
  yield* Effect.forEach(
    paths,
    (requestedPath) =>
      Effect.gen(function* () {
        if (!isMedia(requestedPath) || !insideFolder(requestedPath)) return;
        const canonicalFile = yield* readableHostFile(requestedPath);
        if (canonicalFile === null || !isMedia(canonicalFile) || !insideFolder(canonicalFile))
          return;
        const identity = yield* openMediaFile(canonicalFile).pipe(
          Effect.map((file) =>
            file === null
              ? null
              : { device: file.info.dev.toString(), inode: file.info.ino.toString() },
          ),
          Effect.scoped,
        );
        if (identity === null) return;
        const encodedPayload = base64UrlEncode(
          encodeAssetClaims({
            version: 1,
            kind: "media-file-exact",
            filePath: canonicalFile,
            ...identity,
            expiresAt,
            ...(approvedDevice === undefined ? {} : { approvedDevice }),
          }),
        );
        const token = `${encodedPayload}.${signPayload(encodedPayload, signingSecret)}`;
        urls.set(
          requestedPath,
          `${ASSET_ROUTE_PREFIX}/${token}/${encodeURIComponent(path.basename(canonicalFile))}`,
        );
      }).pipe(Effect.orElseSucceed(() => undefined)),
    { concurrency: 8, discard: true },
  );
  return urls;
});

export const resolveAsset = Effect.fn("AssetAccess.resolveAsset")(function* (
  token: string,
  relativePath: string,
) {
  const [encodedPayload, signature] = token.split(".");
  if (!encodedPayload || !signature) return null;

  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const signingSecret = yield* secretStore.getOrCreateRandom(SIGNING_SECRET_NAME, 32).pipe(
    Effect.tapError((cause) => Effect.logError("Failed to load the asset signing key.", { cause })),
    Effect.orElseSucceed(() => null),
  );
  if (!signingSecret) return null;
  if (!timingSafeEqualBase64Url(signature, signPayload(encodedPayload, signingSecret))) return null;

  const claims = decodeClaims(encodedPayload);
  if (!claims || claims.expiresAt <= (yield* Clock.currentTimeMillis)) return null;
  // Signed for a device: only while that device's approval stands (1327).
  if (yield* bindingRefused(yield* ConnectDeviceTrust.ConnectDeviceTrust, claims.approvedDevice))
    return null;
  const path = yield* Path.Path;

  if (claims.kind === "attachment") {
    const config = yield* ServerConfig.ServerConfig;
    const attachmentPath = resolveAttachmentPathById({
      attachmentsDir: config.attachmentsDir,
      attachmentId: claims.attachmentId,
    });
    if (!attachmentPath) return null;
    const fileSystem = yield* FileSystem.FileSystem;
    const info = yield* optionOnNotFound(fileSystem.stat(attachmentPath)).pipe(
      Effect.tapError((cause) =>
        Effect.logError("Failed to inspect attachment asset.", {
          attachmentId: claims.attachmentId,
          path: attachmentPath,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => Option.none()),
    );
    return Option.isSome(info) && info.value.type === "File"
      ? ({
          kind: "file",
          path: attachmentPath,
          ...(claims.download ? { download: true } : {}),
          ...(claims.fileName !== undefined ? { fileName: claims.fileName } : {}),
          ...(claims.mimeType !== undefined ? { mimeType: claims.mimeType } : {}),
        } satisfies ResolvedAsset)
      : null;
  }

  if (claims.kind === "project-favicon") {
    if (claims.relativePath === null) return null;
    const faviconPath = yield* resolveCanonicalWorkspaceFileForRequest({
      workspaceRoot: claims.workspaceRoot,
      relativePath: claims.relativePath,
    }).pipe(
      Effect.flatMap((file) =>
        unlessProtected(path.resolve(claims.workspaceRoot, claims.relativePath!), file),
      ),
    );
    return faviconPath ? ({ kind: "file", path: faviconPath } satisfies ResolvedAsset) : null;
  }

  if (claims.kind === "project-favicon-external") {
    const faviconPath = yield* resolveCanonicalFile(claims.filePath).pipe(
      Effect.tapError((cause) =>
        Effect.logError("Failed to resolve canonical asset path.", {
          filePath: claims.filePath,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => null),
      Effect.flatMap((file) => unlessProtected(claims.filePath, file)),
    );
    return faviconPath === claims.filePath
      ? ({ kind: "file", path: faviconPath } satisfies ResolvedAsset)
      : null;
  }

  if (claims.kind === "github-media") {
    return {
      kind: "github-media",
      url: claims.url,
      cwd: claims.cwd,
      expiresAt: claims.expiresAt,
    } satisfies ResolvedAsset;
  }

  if (claims.kind === "tool-output-image") {
    const image = yield* readToolOutputImage(claims).pipe(
      Effect.tapError((cause) =>
        Effect.logError("Failed to read tool output image.", {
          threadId: claims.threadId,
          itemId: claims.itemId,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => null),
    );
    return image ? ({ kind: "bytes", ...image } satisfies ResolvedAsset) : null;
  }

  if (claims.kind === "native-app-icon") {
    const nativeAppIconResolver = yield* NativeAppIconResolver.NativeAppIconResolver;
    const iconPath = yield* nativeAppIconResolver.resolve(claims.app);
    return iconPath ? ({ kind: "file", path: iconPath } satisfies ResolvedAsset) : null;
  }

  const decodedPath = decodeRelativePath(relativePath);
  if (decodedPath === null) return null;
  if (claims.kind === "design-asset") {
    if (decodedPath !== claims.asset) return null;
    // A file replaced by a link, or removed, since the URL was minted is not served.
    const canonicalFile = yield* resolveCanonicalFile(claims.filePath).pipe(
      Effect.orElseSucceed(() => null),
    );
    return canonicalFile === claims.filePath
      ? ({ kind: "file", path: canonicalFile, immutable: true } satisfies ResolvedAsset)
      : null;
  }
  if (claims.kind === "media-file-exact") {
    if (decodedPath !== path.basename(claims.filePath)) return null;
    const canonicalFile = yield* resolveCanonicalFile(claims.filePath).pipe(
      Effect.tapError((cause) =>
        Effect.logError("Failed to resolve canonical media path.", {
          filePath: claims.filePath,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => null),
    );
    if (canonicalFile !== claims.filePath) return null;
    if (yield* isProtectedAssetFile(claims.filePath, canonicalFile)) return null;
    const mimeType = hostFileMimeType(path.extname(canonicalFile));
    if (!mimeType) return null;
    const file = yield* openMediaFile(canonicalFile, claims).pipe(
      Effect.tapError((cause) =>
        Effect.logError("Failed to open canonical media file.", { filePath: canonicalFile, cause }),
      ),
      Effect.orElseSucceed(() => null),
    );
    if (file && claims.variant === "thumb") {
      // Any miss (no resizer, an image that is small already, a failure) serves the original.
      const thumbnail = yield* assetThumbnail({ filePath: canonicalFile, file });
      if (thumbnail !== null) {
        return { kind: "file", path: thumbnail, mimeType: "image/jpeg" } satisfies ResolvedAsset;
      }
    }
    return file
      ? ({
          kind: "file",
          path: canonicalFile,
          mimeType,
          file,
          ...(mimeType === "text/html"
            ? { rewritesLocalReferences: true, htmlPreview: "file" as const }
            : {}),
        } satisfies ResolvedAsset)
      : null;
  }
  if (claims.kind === "workspace-file-exact") {
    if (decodedPath !== path.basename(claims.relativePath)) return null;
    const exactWorkspaceFile = yield* resolveCanonicalWorkspaceFileForRequest({
      workspaceRoot: claims.workspaceRoot,
      relativePath: claims.relativePath,
    }).pipe(
      Effect.flatMap((file) =>
        unlessProtected(path.resolve(claims.workspaceRoot, claims.relativePath), file),
      ),
    );
    // Checked again: a link can be repointed after its URL was issued, to a file that is not a
    // preview or to another type of file (a picture's URL must never serve a page).
    return exactWorkspaceFile &&
      isWorkspacePreviewEntryPath(exactWorkspaceFile) &&
      sameFileType(exactWorkspaceFile, claims.relativePath)
      ? ({
          kind: "file",
          path: exactWorkspaceFile,
          ...htmlFilePreview(exactWorkspaceFile),
        } satisfies ResolvedAsset)
      : null;
  }
  if (!isPreviewDependencyPath(decodedPath, path)) return null;
  const joinedRelativePath =
    claims.baseRelativePath === "." ? decodedPath : path.join(claims.baseRelativePath, decodedPath);
  const workspaceFile = yield* resolveCanonicalWorkspaceFileForRequest({
    workspaceRoot: claims.workspaceRoot,
    relativePath: joinedRelativePath,
    previewDependencyBase: claims.baseRelativePath,
  }).pipe(
    Effect.flatMap((file) =>
      unlessProtected(path.resolve(claims.workspaceRoot, joinedRelativePath), file),
    ),
  );
  // The response's type follows the target, so a link must not change the file's kind: a
  // picture name over a page would render that page, and a page name over a picture likewise.
  return workspaceFile && sameFileType(workspaceFile, joinedRelativePath)
    ? ({
        kind: "file",
        path: workspaceFile,
        ...htmlFilePreview(workspaceFile),
      } satisfies ResolvedAsset)
    : null;
});
