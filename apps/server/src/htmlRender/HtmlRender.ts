// @effect-diagnostics nodeBuiltinImport:off - page files open without blocking, which FileSystem.open cannot do.
import * as NodeFS from "node:fs";

import type { ThreadId } from "@specweave-studio/contracts";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import {
  clampHtmlRenderHeight,
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MEASURE_FONTS,
  HTML_RENDER_MEASURE_WIDTHS,
  HTML_RENDER_STAGE_READY_GLOBAL,
  htmlRenderTheme,
  htmlRenderThemeFragment,
  injectHtmlRenderBootstrap,
  isHtmlRenderStagePage,
  type HtmlRenderReference,
} from "@specweave-studio/shared/htmlRender";
import {
  STUDIO_CODE_DARK_THEME_COLORS,
  STUDIO_CODE_LIGHT_THEME_COLORS,
  type ThemeAppearance,
} from "@specweave-studio/shared/themePalettes";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  agentProtectedPathsForConfig,
  makeAgentPathGuard,
  type AgentPathGuard,
} from "../provider/AgentProtectedPaths.ts";
import { createAttachmentId } from "../attachmentStore.ts";
import { resolveRootCliCommand } from "../cli/invocation.ts";
import * as ServerConfig from "../config.ts";
import * as HeadlessChrome from "./headlessChrome.ts";
import { inlineArtifactLibraries, SPECWITHCODE_ARTIFACT_LIBRARIES } from "./localArtifactLibs.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as PreviewBrowserHost from "../preview/PreviewBrowserHost.ts";
import * as ProcessOwners from "../resourceTelemetry/ProcessOwners.ts";

const MIB = 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * MIB;
const MAX_PAGE_BYTES = 25 * MIB;
const formatMib = (bytes: number) => `${(bytes / MIB).toFixed(1)} MiB`;

export class HtmlRenderImagesNotFoundError extends Schema.TaggedError<HtmlRenderImagesNotFoundError>()(
  "HtmlRenderImagesNotFoundError",
  { paths: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `These local images could not be read: ${this.paths.join(", ")}. Use absolute paths to existing image files, or remove them.`;
  }
}

export class HtmlRenderImageTooLargeError extends Schema.TaggedError<HtmlRenderImageTooLargeError>()(
  "HtmlRenderImageTooLargeError",
  { path: Schema.String, sizeBytes: Schema.Number },
) {
  override get message(): string {
    return `${this.path} is ${formatMib(this.sizeBytes)}; each local image must be at most ${formatMib(MAX_IMAGE_BYTES)}.`;
  }
}

export class HtmlRenderPageTooLargeError extends Schema.TaggedError<HtmlRenderPageTooLargeError>()(
  "HtmlRenderPageTooLargeError",
  { sizeBytes: Schema.Number },
) {
  override get message(): string {
    return `With its images inlined the page is ${formatMib(this.sizeBytes)}; the limit is ${formatMib(MAX_PAGE_BYTES)}. Use smaller images.`;
  }
}

export class HtmlRenderLibraryError extends Schema.TaggedError<HtmlRenderLibraryError>()(
  "HtmlRenderLibraryError",
  { unknown: Schema.Array(Schema.String), unavailable: Schema.Array(Schema.String) },
) {
  override get message(): string {
    const known = SPECWITHCODE_ARTIFACT_LIBRARIES.map((name) => `specwithcode:${name}`).join(", ");
    return this.unknown.length > 0
      ? `${this.unknown.map((name) => `specwithcode:${name}`).join(", ")} is not a Persi library. The libraries are ${known}.`
      : `This Persi build does not carry ${this.unavailable.map((name) => `specwithcode:${name}`).join(", ")}; update Persi or load the library another way.`;
  }
}

export class HtmlRenderPageFileError extends Schema.TaggedError<HtmlRenderPageFileError>()(
  "HtmlRenderPageFileError",
  { path: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.path} could not be used: ${this.reason}`;
  }
}

export class HtmlRenderStoreError extends Schema.TaggedError<HtmlRenderStoreError>()(
  "HtmlRenderStoreError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The HTML render could not be saved.";
  }
}

export type HtmlRenderPrepareError =
  | HtmlRenderImagesNotFoundError
  | HtmlRenderImageTooLargeError
  | HtmlRenderPageTooLargeError
  | HtmlRenderLibraryError;

export interface HtmlPreview {
  /** Base64 PNG of the top `capturedHeight` pixels. */
  readonly png: string;
  readonly width: number;
  /** Height the page needs to show without scrolling. */
  readonly contentHeight: number;
  readonly capturedHeight: number;
  readonly consoleMessages: ReadonlyArray<HeadlessChrome.ConsoleMessage>;
  /** Local image paths that could not be read; they show as broken images. */
  readonly missingImages?: ReadonlyArray<string>;
}

export class HtmlRender extends Context.Service<
  HtmlRender,
  {
    /**
     * The page in an HTML file the agent names instead of passing it inline: an
     * absolute path to an existing `.html` or `.htm` file of at most 25 MiB that
     * the agent may read.
     */
    readonly readPageFile: (path: string) => Effect.Effect<string, HtmlRenderPageFileError>;
    /** The self-contained page that gets stored: local images inlined, theme bootstrap injected. */
    readonly prepare: (
      html: string,
      projectImage?: ProjectImageReader,
    ) => Effect.Effect<string, HtmlRenderPrepareError>;
    /**
     * Stores a prepared page as a thread attachment for clients to show inline,
     * measuring its height at each client width when the preview browser is
     * already installed.
     */
    readonly publish: (input: {
      readonly threadId: ThreadId;
      readonly html: string;
      readonly title: string;
      readonly height: number;
      readonly kind?: HtmlRenderReference["kind"];
    }) => Effect.Effect<HtmlRenderReference, HtmlRenderPrepareError | HtmlRenderStoreError>;
    /** Screenshots a page in headless Chrome, tolerating unreadable local images. */
    readonly preview: (input: {
      readonly html: string;
      readonly width?: number | undefined;
      readonly appearance?: ThemeAppearance | undefined;
    }) => Effect.Effect<
      HtmlPreview,
      | Exclude<HtmlRenderPrepareError, HtmlRenderImagesNotFoundError>
      | PreviewBrowser.PreviewBrowserInstallError
      | PreviewBrowser.PreviewBrowserInstallingError
      | PreviewBrowser.PreviewBrowserUnsupportedError
      | PreviewBrowserHost.PreviewBrowserHostError
      | HeadlessChrome.HtmlRenderBrowserError
    >;
    /**
     * Renders a self-contained page of a known size (a design frame) to a PNG
     * of exactly `width` x `height` at `scale`, or to a PDF using the page's
     * own `@page` sizes. Base64 bytes.
     */
    readonly capture: (input: {
      readonly html: string;
      readonly width: number;
      readonly height: number;
      readonly scale: number;
      readonly format: "png" | "pdf";
    }) => Effect.Effect<
      string,
      | PreviewBrowser.PreviewBrowserInstallError
      | PreviewBrowser.PreviewBrowserInstallingError
      | PreviewBrowser.PreviewBrowserUnsupportedError
      | PreviewBrowserHost.PreviewBrowserHostError
      | HeadlessChrome.HtmlRenderBrowserError
    >;
    /**
     * Transparent PNGs of several self-contained documents of known sizes at
     * `scale`, from one browser launch, in order. Base64 bytes.
     */
    readonly captureImages: (input: {
      readonly items: ReadonlyArray<{
        readonly html: string;
        readonly width: number;
        readonly height: number;
      }>;
      readonly scale: number;
    }) => Effect.Effect<
      ReadonlyArray<string>,
      | PreviewBrowser.PreviewBrowserInstallError
      | PreviewBrowser.PreviewBrowserInstallingError
      | PreviewBrowser.PreviewBrowserUnsupportedError
      | PreviewBrowserHost.PreviewBrowserHostError
      | HeadlessChrome.HtmlRenderBrowserError
    >;
    /**
     * Where the text of each `[data-node]` element of a self-contained page
     * breaks into lines, for exports that set text line by line (SVG).
     */
    readonly measureTextLines: (input: {
      readonly html: string;
      readonly width: number;
      readonly height: number;
    }) => Effect.Effect<
      ReadonlyArray<HeadlessChrome.TextLines>,
      | PreviewBrowser.PreviewBrowserInstallError
      | PreviewBrowser.PreviewBrowserInstallingError
      | PreviewBrowser.PreviewBrowserUnsupportedError
      | PreviewBrowserHost.PreviewBrowserHostError
      | HeadlessChrome.HtmlRenderBrowserError
    >;
  }
>()("specweave-studio/htmlRender/HtmlRender") {}

const IMAGE_MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
};
const IMAGE_EXTENSIONS = Object.keys(IMAGE_MIME_TYPES).join("|");
// POSIX `/…` (not protocol-relative `//…`) or Windows `C:\…` / `C:/…`.
const ABSOLUTE_PATH = String.raw`(?:/(?!/)|[a-z]:[\\/])`;
// An absolute image path that is a whole quoted string ("…", '…', `…`) or an
// unquoted CSS url(…). URLs, data:, blob:, and relative paths never match.
const LOCAL_IMAGE_PATTERN = new RegExp(
  String.raw`(["'\x60])(${ABSOLUTE_PATH}(?:(?!\1)[^\r\n]){0,2048}?\.(?:${IMAGE_EXTENSIONS}))\1` +
    String.raw`|url\(\s*(${ABSOLUTE_PATH}[^\s"'\x60()]{0,2048}?\.(?:${IMAGE_EXTENSIONS}))\s*\)`,
  "gid",
);

const findLocalImages = (html: string) =>
  Array.from(html.matchAll(LOCAL_IMAGE_PATTERN)).flatMap((match) => {
    const span = match.indices?.[2] ?? match.indices?.[3];
    return span ? [{ start: span[0], end: span[1], path: html.slice(span[0], span[1]) }] : [];
  });

// Inside a JS string literal a Windows path's backslashes are escaped.
const filePathFor = (reference: string) =>
  /^[a-z]:/i.test(reference) ? reference.replaceAll("\\\\", "\\") : reference;

const dataUriPrefix = (path: string) =>
  `data:${IMAGE_MIME_TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream"};base64,`;

const latin1 = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

/**
 * Whether file bytes are an image, whatever the file is named, so a symlink or
 * renamed file cannot carry other data, such as a secret, into a page.
 */
const isImageBytes = (bytes: Uint8Array) => {
  const head = latin1(bytes, 0, 12);
  if (
    head.startsWith("\x89PNG") ||
    head.startsWith("\xff\xd8\xff") ||
    head.startsWith("GIF8") ||
    head.startsWith("\0\0\x01\0") ||
    (head.startsWith("BM") && head.slice(6, 10) === "\0\0\0\0") ||
    (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") ||
    /^ftyp(?:avif|avis|mif1)$/.test(head.slice(4, 12))
  ) {
    return true;
  }
  return hasSvgRoot(new TextDecoder().decode(bytes.subarray(0, 4096)));
};

/** The index just past `token` at or after `from`, or -1 when it never appears. */
const after = (text: string, token: string, from: number) => {
  const at = text.indexOf(token, from);
  return at === -1 ? -1 : at + token.length;
};

/**
 * Whether an XML document's root element is <svg>, after any processing
 * instructions, comments, and a doctype. One forward pass, so no input can
 * make it slow, and quoted text never counts as markup.
 */
const hasSvgRoot = (text: string) => {
  let at = 0;
  while (at !== -1) {
    while (/\s/.test(text.charAt(at))) at += 1;
    if (text.startsWith("<?", at)) at = after(text, "?>", at + 2);
    else if (text.startsWith("<!--", at)) at = after(text, "-->", at + 4);
    else if (text.slice(at, at + 9).toLowerCase() === "<!doctype") at = afterDoctype(text, at + 9);
    // XML names are case-sensitive, and only these characters can end one here.
    else return /^<svg[ \t\r\n/>]/.test(text.slice(at, at + 5));
  }
  return false;
};

/** The index just past a doctype whose body starts at `from`, honoring quotes and its internal subset. */
const afterDoctype = (text: string, from: number) => {
  let inSubset = false;
  let at = from;
  while (at !== -1 && at < text.length) {
    const char = text[at];
    if (char === '"' || char === "'") at = after(text, char, at + 1);
    else if (inSubset && text.startsWith("<!--", at)) at = after(text, "-->", at + 4);
    else if (inSubset && text.startsWith("<?", at)) at = after(text, "?>", at + 2);
    else if (char === ">" && !inSubset) return at + 1;
    else {
      if (char === "[") inSubset = true;
      else if (char === "]") inSubset = false;
      at += 1;
    }
  }
  return -1;
};

// Snapshot pages supply a confined reader for both the size probe and the bytes.
// A refused project read must never fall back to the general host reader.
export type ProjectImageReader = (
  path: string,
  probe: boolean,
) => Effect.Effect<{ readonly size: number; readonly bytes: Uint8Array } | undefined>;

/** Replaces every local image reference with a data URI; unreadable paths stay as written. */
const inlineLocalImages = Effect.fn("HtmlRender.inlineLocalImages")(function* (
  html: string,
  agentPathGuard: AgentPathGuard,
  projectImage?: ProjectImageReader,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const references = findLocalImages(html);
  const files = yield* Effect.forEach(
    [...new Set(references.map((reference) => reference.path))],
    (path) =>
      projectImage
        ? projectImage(filePathFor(path), true).pipe(
            Effect.map((file) => ({ path, size: file?.size })),
          )
        : // A credential store never reaches the page, also through a link named *.png.
          agentPathGuard.isProtected(filePathFor(path)).pipe(
            Effect.flatMap((isProtected) =>
              isProtected
                ? Effect.succeed({ path, size: undefined })
                : fileSystem.stat(filePathFor(path)).pipe(
                    Effect.map((info) => ({
                      path,
                      size: info.type === "File" ? Number(info.size) : undefined,
                    })),
                    Effect.orElseSucceed(() => ({ path, size: undefined })),
                  ),
            ),
          ),
    { concurrency: 8 },
  );
  const oversized = files.find((file) => file.size !== undefined && file.size > MAX_IMAGE_BYTES);
  if (oversized?.size !== undefined) {
    return yield* new HtmlRenderImageTooLargeError({
      path: oversized.path,
      sizeBytes: oversized.size,
    });
  }
  const sizes = new Map(files.map((file) => [file.path, file.size]));
  const pageBytes = references.reduce((total, reference) => {
    const size = sizes.get(reference.path);
    return size === undefined
      ? total
      : total +
          dataUriPrefix(reference.path).length +
          Math.ceil(size / 3) * 4 -
          Buffer.byteLength(reference.path);
  }, Buffer.byteLength(html));
  if (pageBytes > MAX_PAGE_BYTES) {
    return yield* new HtmlRenderPageTooLargeError({ sizeBytes: pageBytes });
  }
  // Files can grow after `stat`. Each read stops one byte past the image
  // limit, and reading stops once the images read so far cannot fit the page.
  let readBytes = 0;
  const images = yield* Effect.forEach(
    files.filter((file) => file.size !== undefined),
    (file) =>
      Effect.gen(function* () {
        const read = yield* projectImage
          ? projectImage(filePathFor(file.path), false).pipe(
              Effect.map((image) => Option.fromNullishOr(image?.bytes)),
            )
          : fileSystem
              .stream(filePathFor(file.path), { bytesToRead: MAX_IMAGE_BYTES + 1 })
              .pipe(Stream.mkUint8Array, Effect.option);
        if (Option.isNone(read) || !isImageBytes(read.value)) return [];
        const bytes = read.value;
        if (bytes.byteLength > MAX_IMAGE_BYTES) {
          return yield* new HtmlRenderImageTooLargeError({
            path: file.path,
            sizeBytes: bytes.byteLength,
          });
        }
        readBytes += Math.ceil(bytes.byteLength / 3) * 4;
        if (readBytes > MAX_PAGE_BYTES) {
          return yield* new HtmlRenderPageTooLargeError({ sizeBytes: readBytes });
        }
        return [{ path: file.path, bytes }];
      }),
    { concurrency: 4 },
  ).pipe(Effect.map((entries) => entries.flat()));
  const dataUris = new Map(
    images.map(
      (image) =>
        // Node's encoder: images run to 10 MiB.
        [
          image.path,
          dataUriPrefix(image.path) + Buffer.from(image.bytes).toString("base64"),
        ] as const,
    ),
  );
  const parts: Array<string> = [];
  let cursor = 0;
  for (const reference of references) {
    const dataUri = dataUris.get(reference.path);
    if (dataUri === undefined) continue;
    parts.push(html.slice(cursor, reference.start), dataUri);
    cursor = reference.end;
  }
  parts.push(html.slice(cursor));
  const inlined = parts.join("");
  const inlinedBytes = Buffer.byteLength(inlined);
  if (inlinedBytes > MAX_PAGE_BYTES) {
    return yield* new HtmlRenderPageTooLargeError({ sizeBytes: inlinedBytes });
  }
  return {
    html: inlined,
    missing: files.filter((file) => !dataUris.has(file.path)).map((file) => file.path),
  };
});

const MIN_PREVIEW_WIDTH = 240;
const MAX_PREVIEW_WIDTH = 1_600;
// A stage page is previewed at a laptop width in 16:9 unless the caller asks otherwise.
const STAGE_PREVIEW_WIDTH = 1_280;
// Each preview or measurement runs its own browser; more at once mostly costs memory.
const MAX_CONCURRENT_BROWSERS = 2;
// Publishing waits this long at most for heights before returning without them.
const MEASURE_TIMEOUT = "6 seconds";

// Measured in the dark theme with Arial-metric fonts, so text wraps close to how clients show it.
const MEASURE_FRAGMENT = htmlRenderThemeFragment(
  htmlRenderTheme(STUDIO_CODE_DARK_THEME_COLORS, "dark", HTML_RENDER_MEASURE_FONTS),
);

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const previewBrowser = yield* PreviewBrowser.PreviewBrowser;
  const pathOps = yield* Path.Path;
  const agentPathGuard = makeAgentPathGuard(
    fileSystem,
    pathOps,
    agentProtectedPathsForConfig(config, pathOps),
  );
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const browsers = yield* Semaphore.make(MAX_CONCURRENT_BROWSERS);
  // Chrome's sandbox stays on unless the operator explicitly turns it off.
  // Chrome also refuses it as root, where that opt-out is the only way to run.
  const noSandbox = PreviewBrowserHost.sandboxDisabled(yield* HostProcessEnvironment);
  const setupCommand = yield* resolveRootCliCommand(PreviewBrowserHost.SETUP_SUBCOMMAND);

  /** Runs one browser launch; a host that cannot start it gets setup steps instead. */
  const launching = <A>(
    executable: string,
    run: (noSandbox: boolean) => Effect.Effect<A, HeadlessChrome.HtmlRenderBrowserError>,
  ) =>
    browsers.withPermits(1)(
      run(noSandbox).pipe(
        Effect.catchTags({
          HtmlRenderBrowserError: (error) =>
            error.output === undefined
              ? Effect.fail(error)
              : PreviewBrowserHost.diagnoseLaunchFailure({
                  executable,
                  setupCommand,
                  output: error.output,
                  sandboxOff: noSandbox,
                }).pipe(
                  Effect.provideContext(services),
                  Effect.flatMap((hostError) => Effect.fail(hostError ?? error)),
                ),
        }),
      ),
    );

  // Never installs the browser: html_render must not depend on it. `owner` is the thread the
  // measuring browser counts toward on the machine resource leaderboard.
  const measure = (html: string, owner: ProcessOwners.RegisteredProcessOwner) =>
    Effect.gen(function* () {
      const executable = yield* previewBrowser.installed;
      if (Option.isNone(executable)) return undefined;
      const heights = yield* launching(executable.value, (noSandbox) =>
        HeadlessChrome.measureHtmlHeights({
          executable: executable.value,
          noSandbox,
          html,
          widths: HTML_RENDER_MEASURE_WIDTHS,
          urlFragment: MEASURE_FRAGMENT,
        }).pipe(
          Effect.provideService(ProcessOwners.CurrentProcessOwner, owner),
          Effect.provideContext(services),
        ),
      ).pipe(
        Effect.timeoutOrElse({
          duration: MEASURE_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new HeadlessChrome.HtmlRenderBrowserError({
                reason: `measuring took longer than ${MEASURE_TIMEOUT}`,
              }),
            ),
        }),
      );
      return heights.toSorted(([left], [right]) => left - right);
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not measure an HTML render; publishing it without heights.", {
          cause,
        }).pipe(Effect.as(undefined)),
      ),
      Effect.withSpan("HtmlRender.measure"),
    );

  // The bootstrap goes in first so its head scan never runs over inlined image or library data.
  const inline = (html: string, projectImage?: ProjectImageReader) =>
    inlineLocalImages(injectHtmlRenderBootstrap(html), agentPathGuard, projectImage).pipe(
      Effect.flatMap(
        (result: {
          readonly html: string;
          readonly missing: Array<string>;
        }): Effect.Effect<
          { readonly html: string; readonly missing: Array<string> },
          HtmlRenderLibraryError | HtmlRenderPageTooLargeError
        > => {
          const libraries = inlineArtifactLibraries(result.html, {
            staticDir: config.staticDir,
            maxPageBytes: MAX_PAGE_BYTES,
          });
          if (libraries.unknown.length > 0 || libraries.unavailable.length > 0) {
            return Effect.fail(
              new HtmlRenderLibraryError({
                unknown: libraries.unknown,
                unavailable: libraries.unavailable,
              }),
            );
          }
          if (libraries.tooLarge) {
            return Effect.fail(
              new HtmlRenderPageTooLargeError({ sizeBytes: libraries.inlinedBytes }),
            );
          }
          return Effect.succeed({ ...result, html: libraries.html });
        },
      ),
      Effect.provideContext(services),
    );

  // Device and inode name one file.
  const sameFileIdentity = (a: NodeFS.BigIntStats, b: NodeFS.BigIntStats) =>
    a.dev === b.dev && a.ino === b.ino;

  const readPageFile = Effect.fn("HtmlRender.readPageFile")(
    function* (path: string) {
      const refuse = (reason: string) => new HtmlRenderPageFileError({ path, reason });
      if (!pathOps.isAbsolute(path)) return yield* refuse("the path must be absolute.");
      // `..` after a link means the link's parent to the system but not to a path check,
      // so only a path that is already in its plain form is read.
      if (path.split(/[\\/]/).some((part) => part === "." || part === "..")) {
        return yield* refuse("the path must not have . or .. parts.");
      }
      if (!/\.html?$/i.test(path)) return yield* refuse("only .html and .htm files can be shown.");
      const unreadable = () => refuse("the file does not exist or cannot be read.");
      // The file is opened first and everything after is checked against the open file, so
      // a link swapped in between the check and the read never reaches a protected file.
      // Opened without blocking: a pipe put in its place would otherwise wait for a writer.
      const file = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () =>
            NodeFS.promises.open(
              path,
              NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NONBLOCK ?? 0),
            ),
          catch: unreadable,
        }),
        (handle) => Effect.promise(() => handle.close().catch(() => undefined)),
      );
      const opened = yield* Effect.tryPromise({
        try: () => file.stat({ bigint: true }),
        catch: unreadable,
      });
      if (!opened.isFile()) return yield* refuse("it is not a file.");
      const real = yield* fileSystem.realPath(path).pipe(Effect.mapError(unreadable));
      if (!/\.html?$/i.test(real)) return yield* refuse("only .html and .htm files can be shown.");
      // A credential store never reaches the page, also through a link named *.html.
      if ((yield* agentPathGuard.isProtected(path)) || (yield* agentPathGuard.isProtected(real))) {
        return yield* refuse("Persi keeps this path away from agents.");
      }
      const checked = yield* Effect.tryPromise({
        try: () => NodeFS.promises.stat(real, { bigint: true }),
        catch: unreadable,
      });
      if (!sameFileIdentity(opened, checked)) {
        return yield* refuse("the file changed while it was being opened.");
      }
      if (Number(opened.size) > MAX_PAGE_BYTES) {
        return yield* refuse(
          `it is ${Number(opened.size)} bytes, over the ${formatMib(MAX_PAGE_BYTES)} limit.`,
        );
      }
      // One byte more than the cap shows a file that grew after it was measured.
      const bytes = new Uint8Array(MAX_PAGE_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = yield* Effect.tryPromise({
          try: () => file.read(bytes, length, bytes.length - length, null),
          catch: () => refuse("the file cannot be read."),
        });
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > MAX_PAGE_BYTES) {
        return yield* refuse(`it grew past ${formatMib(MAX_PAGE_BYTES)} while being read.`);
      }
      return new TextDecoder().decode(bytes.subarray(0, length));
    },
    (effect) => Effect.scoped(effect),
  );

  const prepare = Effect.fn("HtmlRender.prepare")(function* (
    html: string,
    projectImage?: ProjectImageReader,
  ) {
    const inlined = yield* inline(html, projectImage);
    if (inlined.missing.length > 0) {
      return yield* new HtmlRenderImagesNotFoundError({ paths: inlined.missing });
    }
    return inlined.html;
  });

  const publish = Effect.fn("HtmlRender.publish")(function* (input: {
    readonly threadId: ThreadId;
    readonly html: string;
    readonly title: string;
    readonly height: number;
    readonly kind?: HtmlRenderReference["kind"];
  }) {
    const html = yield* prepare(input.html);
    // A presentation has a fixed stage and is never shown at a content height,
    // and its warm-up can outlast the measuring browser.
    const stage = input.kind === undefined && isHtmlRenderStagePage(input.html);
    // The `-html` id suffix makes the asset route serve it as a sandboxed text/html document.
    const attachmentId = createAttachmentId(input.threadId, "html");
    const filePath =
      attachmentId === null
        ? null
        : resolveAttachmentRelativePath({
            attachmentsDir: config.attachmentsDir,
            relativePath: `${attachmentId}.html`,
          });
    if (attachmentId === null || filePath === null) {
      return yield* new HtmlRenderStoreError({ cause: new Error("Invalid thread id.") });
    }
    const heights = yield* fileSystem.writeFileString(filePath, html).pipe(
      Effect.mapError((cause) => new HtmlRenderStoreError({ cause })),
      Effect.andThen(
        stage
          ? Effect.succeed(undefined)
          : measure(html, {
              kind: "thread",
              threadId: input.threadId,
              role: "helper",
              detail: "HTML render",
            }),
      ),
      // Only the returned reference lets thread deletion find the page, so a
      // publish that fails or is interrupted before returning removes it.
      Effect.onError(() => fileSystem.remove(filePath, { force: true }).pipe(Effect.ignore)),
    );
    return {
      attachmentId,
      title: input.title.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) || "HTML",
      height: clampHtmlRenderHeight(input.height),
      ...(heights === undefined ? {} : { heights }),
      ...(input.kind === undefined ? {} : { kind: input.kind }),
      ...(stage ? { stage: true as const } : {}),
    } satisfies HtmlRenderReference;
  });

  const preview = Effect.fn("HtmlRender.preview")(function* (input: {
    readonly html: string;
    readonly width?: number | undefined;
    readonly appearance?: ThemeAppearance | undefined;
  }) {
    const stage = isHtmlRenderStagePage(input.html);
    const width = Math.min(
      MAX_PREVIEW_WIDTH,
      Math.max(
        MIN_PREVIEW_WIDTH,
        Math.round(input.width ?? (stage ? STAGE_PREVIEW_WIDTH : HTML_RENDER_COLUMN_WIDTH)),
      ),
    );
    const appearance = input.appearance ?? "dark";
    const inlined = yield* inline(input.html);
    const executable = yield* previewBrowser.executable;
    const theme = htmlRenderTheme(
      appearance === "light" ? STUDIO_CODE_LIGHT_THEME_COLORS : STUDIO_CODE_DARK_THEME_COLORS,
      appearance,
      HTML_RENDER_MEASURE_FONTS,
    );
    const screenshot = yield* launching(executable, (noSandbox) =>
      (stage
        ? HeadlessChrome.captureStageScreenshot({
            executable,
            noSandbox,
            html: inlined.html,
            width,
            urlFragment: htmlRenderThemeFragment(theme),
            readyGlobal: HTML_RENDER_STAGE_READY_GLOBAL,
          })
        : HeadlessChrome.captureHtmlScreenshot({
            executable,
            noSandbox,
            html: inlined.html,
            width,
            urlFragment: htmlRenderThemeFragment(theme),
          })
      ).pipe(Effect.provideContext(services)),
    );
    return {
      ...screenshot,
      width,
      ...(inlined.missing.length === 0 ? {} : { missingImages: inlined.missing }),
    } satisfies HtmlPreview;
  });

  const capture = Effect.fn("HtmlRender.capture")(function* (input: {
    readonly html: string;
    readonly width: number;
    readonly height: number;
    readonly scale: number;
    readonly format: "png" | "pdf";
  }) {
    const executable = yield* previewBrowser.executable;
    const captured = yield* launching(executable, (noSandbox) =>
      HeadlessChrome.captureFixedHtml({ executable, noSandbox, ...input }).pipe(
        Effect.provideContext(services),
      ),
    );
    return captured.data;
  });

  const captureImages = Effect.fn("HtmlRender.captureImages")(function* (input: {
    readonly items: ReadonlyArray<{
      readonly html: string;
      readonly width: number;
      readonly height: number;
    }>;
    readonly scale: number;
  }) {
    if (input.items.length === 0) return [];
    const executable = yield* previewBrowser.executable;
    return yield* launching(executable, (noSandbox) =>
      HeadlessChrome.captureFixedHtmlImages({ executable, noSandbox, ...input }).pipe(
        Effect.provideContext(services),
      ),
    );
  });

  const measureTextLines = Effect.fn("HtmlRender.measureTextLines")(function* (input: {
    readonly html: string;
    readonly width: number;
    readonly height: number;
  }) {
    const executable = yield* previewBrowser.executable;
    return yield* launching(executable, (noSandbox) =>
      HeadlessChrome.measureTextLines({ executable, noSandbox, ...input }).pipe(
        Effect.provideContext(services),
      ),
    );
  });

  return HtmlRender.of({
    readPageFile,
    prepare,
    publish,
    preview,
    capture,
    captureImages,
    measureTextLines,
  });
});

export const layer = Layer.effect(HtmlRender, make);
