import { usePullRequestLinking } from "~/hooks/usePullRequestLinking";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
} from "@specweave-studio/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextClipboardHtml,
} from "@specweave-studio/shared/composerContextClipboard";
import {
  ChevronRightIcon,
  CodeIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  GlobeIcon,
  GraduationCapIcon,
  ImageIcon,
  InfoIcon,
  LightbulbIcon,
  MailIcon,
  MessageSquareIcon,
  MessageSquareWarningIcon,
  OctagonAlertIcon,
  PresentationIcon,
  TableIcon,
  TriangleAlertIcon,
  WorkflowIcon,
  WrapTextIcon,
  type LucideIcon,
} from "lucide-react";
import { Check, Copy } from "lucide";
import {
  AuthPreviewOperateScope,
  type AssetResource,
  type AssetVariant,
  type EnvironmentId,
  type ScopedThreadRef,
  type ServerProviderSkill,
  type ThreadPullRequestKey,
} from "@specweave-studio/contracts";
import { faviconUrlForOrigin } from "@specweave-studio/shared/favicon";
import { githubMediaFetchUrl } from "@specweave-studio/shared/githubMedia";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import {
  codexArtifactTemplatePresentationLabel,
  type CodexArtifactTemplate,
  type CodexArtifactTemplateKind,
} from "@specweave-studio/client-runtime/codex-artifact-templates";
import {
  classifyMarkdownImageSource,
  firstUnembeddedMedia,
  type UnembeddedMedia,
  markdownImageSourceFragment,
} from "@specweave-studio/client-runtime/markdown-images";
import { inlineCodeFilePathCandidate } from "@specweave-studio/client-runtime/markdown-links";
import {
  draftWorkspaceFileResource,
  isWorkspaceRelativeMediaSource,
  markdownImageResource,
  parentDirectoryForAssetCwd,
} from "@specweave-studio/client-runtime/media-source";
import {
  mediaFileReference,
  mediaUrlReference,
} from "@specweave-studio/client-runtime/media-reference";
import {
  mediaKindFromPath,
  mediaMimeTypeFromExtension,
} from "@specweave-studio/shared/filePreview";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import React, {
  Children,
  lazy,
  Fragment,
  Suspense,
  type CSSProperties,
  type ComponentProps,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  isValidElement,
  use,
  useCallback,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Components,
  ExtraProps as ReactMarkdownExtraProps,
  Options as ReactMarkdownOptions,
} from "react-markdown";
import ReactMarkdown from "react-markdown";
import { toHtml } from "hast-util-to-html";
import { createIncrementalMarkdownPlugin } from "../markdown-incremental";
import { defaultUrlTransform } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import { parseAssistantCitationHref } from "@specweave-studio/shared/assistantCitations";
import { parseComposerContextHref } from "@specweave-studio/shared/composerContextReferences";
import { AssistantCitationChip } from "./chat/AssistantCitationChip";
import { CHAT_REMARK_GFM } from "../markdown-gfm";
import type { Root } from "mdast";
import remarkParse from "remark-parse";
import { unified, type Processor } from "unified";
import { isWindowsAbsolutePath } from "@specweave-studio/shared/path";
import { remarkGithubAlerts } from "../markdown-github-alerts";
import {
  artifactTemplateFromHastProperties,
  CODEX_ARTIFACT_TEMPLATE_HAST_PROPERTIES,
  remarkCodexDirectives,
  renderCodexFileCitationsAsMarkdown,
} from "@specweave-studio/client-runtime/codex-markdown-directives";
import { renderSkillInlineMarkdownChildren } from "./chat/SkillInlineText";
import {
  resolveMarkdownMediaPreview,
  type ExpandedImagePreview,
} from "./chat/ExpandedImagePreview";
import { ExpandedImageDialog } from "./chat/ExpandedImageDialog";
import { markdownImageGallery, markdownImageItems } from "./chat/markdownImageGallery";
import { MediaVideoPlayer } from "./media/MediaVideoPlayer";
import { MediaActions, type MediaActionSource } from "./media/MediaActions";
import { resolveProtocolRelativeMediaUrl } from "./media/mediaContent";
import { FileTagChipContent } from "./chat/FileTagChip";
import { PierreEntryIcon } from "./chat/PierreEntryIcon";
import {
  revealInFileExplorerLabelForKind,
  revealInFileExplorerLabelForOs,
} from "./preview/fileExplorerLabel";
import {
  resolveExternalWebLinkHost,
  showExternalLinkContextMenu,
} from "./chat/externalLinkContextMenu";
import { hasSpecificPierreIconForFileName, syntheticFileNameForLanguageId } from "../pierre-icons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { Button } from "./ui/button";
import { MorphIcon } from "~/components/MorphIcon";
import { ContextChip } from "./ContextChip";
import { type RemoteFileMachine, useMachineName, useRemoteFileMachine } from "./chat/fileMachines";
import { StudioThreadLink } from "./StudioThreadLink";
import {
  STUDIO_THREAD_HREF_PREFIX,
  parseStudioThreadHref,
  looksLikeEnvironmentId,
  parseStudioThreadTarget,
} from "../studio/studioThreadLinks";
import { DeadThreadLinkChip } from "./ThreadLinkChip";
import { draftOutsideDocumentImport, OutsideDocumentLink } from "./chat/OutsideDocumentLink";
import {
  providerHostedDocument,
  providerHostedDocumentMarkdown,
  providerHostedDocumentNoun,
} from "../providerHostedDocument";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/collapsible";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { recordVisitForThread } from "../browserHistoryStore";
import {
  PreferredEditorEnvironmentRequiredError,
  useOpenInPreferredEditor,
  usePreferredEditor,
} from "../editorPreferences";
import { openInEditorMenuLabel } from "../editorLabels";
import { resolveDiffThemeName, type DiffThemeName } from "../lib/diffRendering";
import { fnv1a32 } from "../lib/diffRendering";
import { LRUCache } from "../lib/lruCache";
import { noteReaderScrollAround } from "../lib/readerScroll";
import { getSyntaxHighlighterPromise } from "../lib/syntaxHighlighting";
import { GitHubIcon } from "./Icons";
import { createIncrementalHighlightedDocument } from "../lib/incrementalHighlighting";
import { HighlightedCodeLines } from "./chat/HighlightedCodeLines";
import {
  InlineShellRunButton,
  InlineShellRunPanel,
  InlineShellRunScope,
} from "./chat/InlineShellRun";
import {
  groupHighlightedWords,
  resolveCodeFenceLanguage,
  runnableShellCommand,
  SHELL_FENCE_LANGUAGE_REGEX,
} from "./chat/shellCodeBlocks";
import { RenderErrorBoundary } from "./RenderErrorBoundary";
import { remarkDocumentReadability } from "./chat/documentReadability";
import { lazyFeature } from "./LazyFeature";
import { structuredFenceView } from "./chat/StructuredBlocks";
import { STRUCTURED_FENCE_LANGUAGES } from "./chat/structuredBlocks.logic";
import { useTheme } from "../hooks/useTheme";
import { getClientSettings, useClientSettings } from "../hooks/useSettings";
import { remarkDisplayDates } from "../markdown-display-dates";
import { remarkBareDomainLinks } from "../markdown-bare-domains";
import { remarkProseFilePaths } from "../proseFilePaths";
import { remarkPreserveWindowsPathText } from "../markdown-windows-paths";
import { InsideMarkdownTable, MarkdownTable } from "./MarkdownTable";
import { chatMarkdownClipboardPayload } from "../markdown-clipboard";
import { exactCopyText, exactPathText } from "../exactClipboardText";
import { MarkdownPathList } from "./chat/MarkdownPathList";
import { remarkNormalizeListItemIndentation } from "../markdown-list-indentation";
import {
  extractMarkdownLinkHrefs,
  isWindowsDrivePathHref,
  normalizeMarkdownLinkDestination,
  confirmedFileLink,
  confirmedFileLinks,
  isBareFileNameSpan,
  resolveInlineCodeFileLinkMeta,
  mayBeDirectory,
  resolveFileReferences,
  markdownFileReferences,
  pathListLines,
  resolveMarkdownFileLinkMeta,
  rewriteMarkdownFileUriHref,
  shouldOpenMarkdownFileLinkInBrowserByDefault,
  shouldOpenMarkdownFileLinkInEditor,
  type MarkdownFileLinkMeta,
} from "../markdown-links";
import { isMarkdownFileLinkLabel } from "@specweave-studio/client-runtime/markdown-links";
import { isElectron } from "../env";
import { parseAllowlistedSystemSettingsHref } from "@specweave-studio/shared/systemSettingsLinks";
import { readLocalApi } from "../localApi";
import { useExistingFileLinks } from "./chat/useExistingFileLinks";
import {
  MARKDOWN_DOCUMENT_PATTERN,
  MarkdownDocumentReader,
  type MarkdownDocumentTarget,
} from "./chat/MarkdownDocumentReader";
import { useAssetUrlRefresh, useAssetUrlState } from "../assets/assetUrls";
import { cn, isMacPlatform } from "../lib/utils";
import { useRemoteOpenResolution, type RemoteOpenMode } from "../remoteOpen";
import { useRightPanelStore } from "../rightPanelStore";
import { openFileInFront, stepOutOfViewerOverlay, viewerOverlayInFront } from "~/lib/openInFront";
import { InViewerOverlay, type ViewerFileTarget } from "~/viewerOverlayStore";
import { readThreadShell, useProjects } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { shellEnvironment } from "../state/shell";
import { assetEnvironment } from "../state/assets";
import { readEnvironmentScope, usePreparedConnection, useEnvironmentScope } from "../state/session";
import { previewEnvironment } from "../state/preview";
import { useAtomCommand } from "../state/use-atom-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { projectEnvironment } from "../state/projects";
import {
  claimWorkspaceBasenameLookup,
  needsWorkspaceBasenameLookup,
  pickWorkspaceBasenameMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
} from "../workspaceBasenameLookup";
import {
  parseChangeRequestUrl,
  pullRequestCandidateUrlFromReferenceAutolink,
  resolvePullRequestPreviewTarget,
  useOpenChangeRequestLink,
} from "~/lib/openPullRequestLink";
import { useOpenLink } from "../browser/useOpenLink";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { isPreviewAvailableFor } from "../browser/previewRuntime";
import { isAbsolutePath, resolvePathLinkTarget } from "../terminal-links";
import {
  isBrowserPreviewFile,
  openFileInPreview,
  openUrlInPreview,
  BrowserPreviewUnavailableError,
  BrowserSettingsReadError,
} from "../browser/openFileInPreview";
import { resolveLinkTarget } from "../browser/browserLinkTarget";
import { PullRequestLinkPreview } from "./pullRequest/PullRequestLinkPreview";

interface ChatMarkdownProps {
  text: string;
  cwd: string | undefined;
  threadRef?: ScopedThreadRef | undefined;
  /** Panel that receives pull request links, including the standalone PR view. */
  pullRequestPanelRef?: ScopedThreadRef | undefined;
  /** Environment that owns non-thread markdown, such as a pull request panel. */
  environmentId?: EnvironmentId | undefined;
  /** Environment that authored System Settings links when different from the file-link environment. */
  systemSettingsEnvironmentId?: EnvironmentId | undefined;
  onTaskListChange?: ((input: { markerOffset: number; checked: boolean }) => void) | undefined;
  isStreaming?: boolean;
  skills?: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">>;
  className?: string;
  /** Treat single newlines as hard breaks — chat-style user input. */
  lineBreaks?: boolean;
  /** Parse sanitized raw HTML instead of displaying its source text. */
  parseRawHtml?: boolean;
  /** Human-readable dates for assistant prose; off for authored messages and file previews. */
  formatDates?: boolean;
  /** Append a prompt that invokes a newly created artifact-template skill. */
  onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  /** Directory that anchors relative links and images; defaults to `cwd`. Set
      to the file's own directory when rendering a markdown file. */
  imageBaseDir?: string | undefined;
  onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  extraRemarkPlugins?: NonNullable<ReactMarkdownOptions["remarkPlugins"]>;
  /** Renders a `studio-context://` link as a chip; without it the link shows its label as text. */
  renderContextReference?: ((reference: ChatMarkdownContextReference) => ReactNode) | undefined;
  /** Renders a `studio://thread/` link; null falls back to the standard thread chip. */
  renderThreadLink?: ((reference: ChatMarkdownThreadLink) => ReactNode | null) | undefined;
  /** Loads GitHub-hosted media through `cwd`'s GitHub credential, which a private repository's
      uploads need; without it those images and videos load unauthenticated and 404. */
  githubMedia?: boolean | undefined;
  /** Levels added to each markdown heading in the accessibility tree so the
      text nests under the heading that introduces it, such as a chat message's
      author. Rendered tags and their styling are unchanged. */
  headingLevelOffset?: number | undefined;
  /** Folders the thread named files in; a bare file name may sit in one of them. */
  contextFolders?: ReadonlyArray<string> | undefined;
  /** Show the first image or video the text names only by path as one thumbnail below it.
      For agent messages; off for authored text, documents and previews. */
  mediaFallback?: boolean | undefined;
}

export interface ChatMarkdownContextReference {
  kind: string;
  contextId: string;
  label: string;
}

export interface ChatMarkdownThreadLink {
  /** Thread IDs the link may name, most likely first (see parseStudioThreadHref). */
  candidates: readonly string[];
  label: string;
}

export function canUseMarkdownFileShellActions(
  environmentId: EnvironmentId | null,
  remoteOpenMode: RemoteOpenMode,
  isRemoteOpenResolved: boolean,
): boolean {
  return environmentId !== null && isRemoteOpenResolved && remoteOpenMode === "local-exec";
}

export function hasMarkdownFilePrimaryAction(input: {
  canOpenInEditor: boolean;
  canOpenInBrowser: boolean;
  canOpenInPanel: boolean;
  canOpenMedia?: boolean;
  canOpenDocument?: boolean;
}): boolean {
  return (
    input.canOpenInEditor ||
    input.canOpenInBrowser ||
    input.canOpenInPanel ||
    input.canOpenMedia === true ||
    input.canOpenDocument === true
  );
}

export function shouldUseMarkdownFileBrowserPrimaryAction(input: {
  iconPath: string;
  canOpenInEditor: boolean;
  canOpenInBrowser: boolean;
  canOpenInPanel: boolean;
  canOpenDocument?: boolean;
}): boolean {
  return (
    input.canOpenInBrowser &&
    (shouldOpenMarkdownFileLinkInBrowserByDefault(input.iconPath) ||
      (!input.canOpenInEditor && !input.canOpenInPanel && input.canOpenDocument !== true))
  );
}

const EMPTY_MARKDOWN_SKILLS: ReadonlyArray<Pick<ServerProviderSkill, "name" | "displayName">> = [];
const EMPTY_REMARK_PLUGINS: NonNullable<ReactMarkdownOptions["remarkPlugins"]> = [];
const EMPTY_CONTEXT_FOLDERS: ReadonlyArray<string> = [];

const ARTIFACT_TEMPLATE_ICON_BY_KIND = {
  document: FileTextIcon,
  presentation: PresentationIcon,
  spreadsheet: FileSpreadsheetIcon,
  site: GlobeIcon,
  "google-docs": FileTextIcon,
  "google-slides": PresentationIcon,
  "google-sheets": FileSpreadsheetIcon,
  image: ImageIcon,
  email: MailIcon,
  slack: MessageSquareIcon,
} satisfies Record<CodexArtifactTemplateKind, LucideIcon>;

function CodexArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const Icon = ARTIFACT_TEMPLATE_ICON_BY_KIND[props.template.artifactKind];
  const presentationLabel = codexArtifactTemplatePresentationLabel(props.template.artifactKind);

  return (
    <div
      role="group"
      aria-label={`${props.template.displayName} template`}
      data-chat-markdown-artifact-template
      className="my-[0.65rem] flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-card/60 px-3 py-2.5 text-foreground shadow-xs"
      data-artifact-kind={props.template.artifactKind}
      data-markdown-copy={`${props.template.displayName} (${presentationLabel})\n\n`}
      data-skill-name={props.template.skillName}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="relative flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background text-muted-foreground shadow-xs">
          <Icon aria-hidden className="size-5" />
          <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground shadow-xs">
            <GraduationCapIcon aria-hidden className="size-2.5" />
          </span>
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">
            {props.template.displayName}
          </span>
          <span className="block text-xs text-muted-foreground">{presentationLabel}</span>
        </span>
      </div>
      {props.onUse ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => props.onUse?.(props.template)}
        >
          Use template
        </Button>
      ) : null}
    </div>
  );
}

const CODE_FENCE_LANGUAGE_REGEX = /(?:^|\s)language-([^\s]+)/;
const WINDOWS_DRIVE_PATH_REGEX = /^[A-Za-z]:[\\/]/;
const MAX_HIGHLIGHT_CACHE_ENTRIES = 120;
const MAX_HIGHLIGHT_CACHE_MEMORY_BYTES = 6 * 1024 * 1024;

interface MarkdownActionFailureContext {
  readonly operation: string;
  readonly target?: string;
  readonly format?: "markdown" | "csv";
  readonly language?: string;
  readonly fenceTitle?: string;
  readonly copyTarget?: string;
}

function reportMarkdownActionFailure(context: MarkdownActionFailureContext, cause: unknown): void {
  console.error("[chat-markdown] action failed", context, cause);
}

const highlightedCodeCache = new LRUCache<string>(
  MAX_HIGHLIGHT_CACHE_ENTRIES,
  MAX_HIGHLIGHT_CACHE_MEMORY_BYTES,
);

const HIGHLIGHT_CACHE_HIDDEN_EVICT_MS = 2 * 60_000;
let highlightCacheEvictTimer: ReturnType<typeof setTimeout> | undefined;

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (highlightCacheEvictTimer !== undefined) {
      clearTimeout(highlightCacheEvictTimer);
      highlightCacheEvictTimer = undefined;
    }
    if (document.visibilityState === "hidden") {
      highlightCacheEvictTimer = setTimeout(() => {
        highlightCacheEvictTimer = undefined;
        if (document.visibilityState !== "hidden") return;
        highlightedCodeCache.clear();
      }, HIGHLIGHT_CACHE_HIDDEN_EVICT_MS);
    }
  });
}

function findTaskListMarkerOffset(markdown: string, listItemStart: number): number | null {
  const firstLineEnd = markdown.indexOf("\n", listItemStart);
  const firstLine = markdown.slice(
    listItemStart,
    firstLineEnd === -1 ? markdown.length : firstLineEnd,
  );
  const match = firstLine.match(/^(?:\s*(?:[-+*]|\d+[.)])\s+)(\[[ xX]\])/);
  if (!match?.[1]) return null;
  return listItemStart + firstLine.indexOf(match[1]);
}

/**
 * The default `1.25rem` marker gutter (`.chat-markdown ol`) fits one-character
 * markers. Wider markers can extend past it and get clipped by a collapsed
 * message's overflow. Widen the gutter to fit the widest marker, including a
 * negative marker's minus sign, the period, and the trailing space.
 */
function orderedListGutterStyle(
  itemCount: number,
  start: unknown,
): { "--list-gutter": string } | undefined {
  const parsedStart = Number.parseInt(String(start ?? 1), 10);
  const firstNumber = Number.isNaN(parsedStart) ? 1 : parsedStart;
  const lastNumber = firstNumber + Math.max(itemCount - 1, 0);
  const markerWidth = Math.max(String(firstNumber).length, String(lastNumber).length);
  if (markerWidth <= 1) return undefined;
  return { "--list-gutter": `${markerWidth + 2}ch` };
}

type MarkdownImageHastNode = {
  type?: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownImageHastNode[];
};

function meaningfulHastChildren(node: MarkdownImageHastNode): MarkdownImageHastNode[] {
  return (node.children ?? []).filter(
    (child) => !(child.type === "text" && (child as { value?: string }).value?.trim() === ""),
  );
}

/**
 * An image that is the only content of its block (optionally wrapped in a
 * link) is almost always a screenshot or figure, so it gets a reserved slot
 * while it loads. Images mixed with text or other images — badge rows, icons
 * in a sentence — stay inline at their natural size, since a placeholder taller
 * than the image would move the page more than the image itself does.
 */
/** Containers whose sole child image reads as a figure rather than part of a sentence. */
const STANDALONE_IMAGE_BLOCKS = new Set([
  "p",
  "div",
  "li",
  "td",
  "th",
  "figure",
  "center",
  "blockquote",
]);

function soleImageDescendant(node: MarkdownImageHastNode): MarkdownImageHastNode | undefined {
  const children = meaningfulHastChildren(node);
  if (children.length !== 1) return undefined;
  const only = children[0];
  if (only?.type !== "element") return undefined;
  if (only.tagName === "img") return only;
  // A link, emphasis, or similar inline wrapper around the image still counts
  // as long as nothing else shares the block.
  return only.tagName === "a" || only.tagName === "strong" || only.tagName === "em"
    ? soleImageDescendant(only)
    : undefined;
}

function markStandaloneImages(node: MarkdownImageHastNode) {
  // A raw `<img>` on its own line reaches the root without a paragraph.
  if (node.type === "root" || (node.tagName && STANDALONE_IMAGE_BLOCKS.has(node.tagName))) {
    const image = soleImageDescendant(node);
    if (image) image.properties = { ...image.properties, dataStandalone: true };
  }
  node.children?.forEach((child) => {
    if (child.type === "element") markStandaloneImages(child);
  });
}

/** Keep unmatched inline `<A>` placeholders from opening an HTML link over later blocks. */
function rehypePreserveBareAnchorPlaceholders() {
  return (tree: MarkdownImageHastNode) => {
    const anchors: Array<MarkdownImageHastNode | null> = [];
    let rawTextTag: string | undefined;
    const visit = (node: MarkdownImageHastNode) => {
      if (node.type === "raw" && typeof node.value === "string") {
        // Raw blocks can contain several tags. Consume whole tags, quoted attributes,
        // and comments so text resembling a closing anchor cannot pair a placeholder.
        const tags = /<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z](?:[^"'<>]|"[^"]*"|'[^']*')*>/g;
        let offset = 0;
        while (rawTextTag !== "plaintext") {
          // Raw text ends at its closing tag even inside comment-looking text.
          const matcher = rawTextTag ? new RegExp(`</${rawTextTag}\\s*>`, "gi") : tags;
          matcher.lastIndex = offset;
          const match = matcher.exec(node.value);
          if (!match) break;
          const [tag] = match;
          offset = matcher.lastIndex;
          if (rawTextTag) {
            rawTextTag = undefined;
            continue;
          }
          if (tag.startsWith("<!--")) continue;
          const closing = /^<\/([a-z]+)\s*>$/i.exec(tag)?.[1]?.toLowerCase();
          const opening = /^<([a-z]+)(?:\s|\/?>)/i.exec(tag)?.[1]?.toLowerCase();
          if (
            opening &&
            /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|plaintext)$/.test(opening)
          ) {
            rawTextTag = opening;
          } else if (opening === "a") {
            anchors.push(node.value === tag && /^<a\s*\/?>$/i.test(tag) ? node : null);
          } else if (closing === "a") {
            anchors.pop();
          }
        }
      }
      node.children?.forEach(visit);
    };

    visit(tree);
    for (const anchor of anchors) {
      if (anchor) anchor.type = "text";
    }
  };
}

/** Carries authored image source metadata through the sanitizer to the image renderer. */
function rehypePreserveImageSourceMeta() {
  return (tree: MarkdownImageHastNode) => {
    const visit = (node: MarkdownImageHastNode) => {
      const src = node.properties?.src;
      const title = node.properties?.title;
      if (node.type === "element" && node.tagName === "img") {
        node.properties = {
          ...node.properties,
          ...(typeof src === "string" && isWindowsDrivePathHref(src) ? { dataLocalSrc: src } : {}),
          ...(typeof title === "string" ? { dataMarkdownTitle: title } : {}),
        };
      }
      node.children?.forEach(visit);
    };

    visit(tree);
    markStandaloneImages(tree);
  };
}

const CHAT_MARKDOWN_SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "time"],
  attributes: {
    ...defaultSchema.attributes,
    "*": (defaultSchema.attributes?.["*"] ?? []).filter((attribute) => attribute !== "title"),
    code: [
      ...(defaultSchema.attributes?.code ?? []),
      "dataCodeMeta",
      "dataInlineCode",
      "dataProsePath",
    ],
    time: [...(defaultSchema.attributes?.time ?? []), "dateTime", "dataMarkdownCopy"],
    th: [...(defaultSchema.attributes?.th ?? []), "scope"],
    blockquote: [...(defaultSchema.attributes?.blockquote ?? []), "dataAlert"],
    div: [...(defaultSchema.attributes?.div ?? []), ...CODEX_ARTIFACT_TEMPLATE_HAST_PROPERTIES],
    a: [...(defaultSchema.attributes?.a ?? []), "dataPullRequestAutolink"],
    img: [
      ...(defaultSchema.attributes?.img ?? []),
      "dataLocalSrc",
      "dataMarkdownTitle",
      "dataStandalone",
    ],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: [
      ...(defaultSchema.protocols?.href ?? []),
      "file",
      "studio",
      "studio-citation",
      "studio-context",
      "x-apple.systempreferences",
    ],
    src: [...(defaultSchema.protocols?.src ?? []), "file", "studio-context"],
  },
} satisfies Parameters<typeof rehypeSanitize>[0];

const CHAT_MARKDOWN_REMARK_PLUGINS = [
  CHAT_REMARK_GFM,
  remarkBareDomainLinks,
  remarkKeepWindowsPathDestinations,
  remarkPreserveWindowsPathText,
  remarkGithubAlerts,
  remarkNormalizeListItemIndentation,
  remarkCodexDirectives,
  remarkPreserveCodeMeta,
  remarkProseFilePaths,
  remarkNormalizeLinksAndTagInlineCode,
] satisfies NonNullable<ReactMarkdownOptions["remarkPlugins"]>;

const CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS = [
  CHAT_REMARK_GFM,
  remarkBareDomainLinks,
  remarkKeepWindowsPathDestinations,
  remarkPreserveWindowsPathText,
  remarkGithubAlerts,
  remarkNormalizeListItemIndentation,
  remarkCodexDirectives,
  remarkBreaks,
  remarkPreserveCodeMeta,
  remarkProseFilePaths,
  remarkNormalizeLinksAndTagInlineCode,
] satisfies NonNullable<ReactMarkdownOptions["remarkPlugins"]>;

/** A Markdown file in the document reader: statements on their own lines, digests and paths set apart. */
const DOCUMENT_REMARK_PLUGINS = [remarkDocumentReadability] satisfies NonNullable<
  ReactMarkdownOptions["remarkPlugins"]
>;

const CHAT_MARKDOWN_REHYPE_PLUGINS = [
  rehypePreserveBareAnchorPlaceholders,
  rehypeRaw,
  rehypePreserveImageSourceMeta,
  [rehypeSanitize, CHAT_MARKDOWN_SANITIZE_SCHEMA],
] satisfies NonNullable<ReactMarkdownOptions["rehypePlugins"]>;

/** GitHub's own five alert kinds, in its colors: the glyph names the urgency, the title says it. */
const GITHUB_ALERT_PRESENTATIONS: Record<
  string,
  { label: string; Icon: typeof InfoIcon; borderClassName: string; titleClassName: string }
> = {
  note: {
    label: "Note",
    Icon: InfoIcon,
    borderClassName: "border-info/70",
    titleClassName: "text-info-foreground",
  },
  tip: {
    label: "Tip",
    Icon: LightbulbIcon,
    borderClassName: "border-success/70",
    titleClassName: "text-success-foreground",
  },
  important: {
    label: "Important",
    Icon: MessageSquareWarningIcon,
    borderClassName: "border-update/70",
    titleClassName: "text-update-foreground",
  },
  warning: {
    label: "Warning",
    Icon: TriangleAlertIcon,
    borderClassName: "border-warning/70",
    titleClassName: "text-warning-foreground",
  },
  caution: {
    label: "Caution",
    Icon: OctagonAlertIcon,
    borderClassName: "border-destructive/70",
    titleClassName: "text-destructive-foreground",
  },
};

function extractFenceLanguage(className: string | undefined): string {
  const match = className?.match(CODE_FENCE_LANGUAGE_REGEX);
  const raw = match?.[1] ?? "text";
  // Both native Markdown readers accept any casing of the chart tag.
  if (raw.toLowerCase() === "chart") return "chart";
  // Shiki doesn't bundle a gitignore grammar; ini is a close match (#685)
  return raw === "gitignore" ? "ini" : raw;
}

const FENCE_TITLE_ATTR_REGEX = /(?:^|\s)(?:title|file(?:name)?)=(?:"([^"]+)"|'([^']+)'|(\S+))/i;
const FENCE_FILENAME_TOKEN_REGEX = /^[\w@][\w@./-]*\.[A-Za-z0-9]+$/;

/** Pulls a filename out of fence meta: ```ts title="x.ts" / ```ts src/main.ts */
function extractFenceTitle(meta: string | undefined): string | null {
  if (!meta) return null;
  const attrMatch = FENCE_TITLE_ATTR_REGEX.exec(meta);
  const attrTitle = attrMatch?.[1] ?? attrMatch?.[2] ?? attrMatch?.[3];
  if (attrTitle) return attrTitle;
  return meta.split(/\s+/).find((candidate) => FENCE_FILENAME_TOKEN_REGEX.test(candidate)) ?? null;
}

function extractPreCodeMeta(node: unknown): string | undefined {
  const children = (
    node as
      | {
          children?: Array<{
            type?: string;
            tagName?: string;
            data?: { meta?: unknown };
            properties?: { dataCodeMeta?: unknown };
          }>;
        }
      | undefined
  )?.children;
  const codeNode = children?.find((child) => child?.type === "element" && child.tagName === "code");
  const meta = codeNode?.properties?.dataCodeMeta ?? codeNode?.data?.meta;
  return typeof meta === "string" && meta.trim().length > 0 ? meta.trim() : undefined;
}

function isClosedCodeFence(node: ReactMarkdownExtraProps["node"], text: string): boolean {
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  if (start === undefined || end === undefined) return false;
  const source = text.slice(start, end);
  const opening = /^(?:`{3,}|~{3,})/.exec(source)?.[0];
  // One class for the blockquote prefix: nested quantifiers here backtrack
  // exponentially on code lines that start with many `> ` markers.
  const closing = /(?:^|\n)[ \t>]*(`{3,}|~{3,})[ \t\r]*$/.exec(source)?.[1];
  return (
    opening !== undefined &&
    closing !== undefined &&
    opening[0] === closing[0] &&
    closing.length >= opening.length
  );
}

type MarkdownAstNode = {
  type?: string;
  meta?: unknown;
  url?: string;
  data?: {
    hProperties?: Record<string, unknown>;
  };
  children?: MarkdownAstNode[];
};

function remarkPreserveCodeMeta() {
  return (tree: MarkdownAstNode) => {
    const visit = (node: MarkdownAstNode) => {
      if (node.type === "code" && typeof node.meta === "string" && node.meta.trim().length > 0) {
        node.data = {
          ...node.data,
          hProperties: {
            ...node.data?.hProperties,
            dataCodeMeta: node.meta.trim(),
          },
        };
      }
      node.children?.forEach(visit);
    };

    visit(tree);
  };
}

interface DestinationCompileContext {
  readonly stack: ReadonlyArray<{ readonly type: string; url?: string }>;
  resume(): string;
  sliceSerialize(token: unknown): string;
}

function keepWindowsPathDestination(this: DestinationCompileContext, token: unknown) {
  const decoded = this.resume();
  const authored = this.sliceSerialize(token);
  const node = this.stack.at(-1);
  // Character references still need decoding, so those destinations keep the parsed URL.
  if (node)
    node.url = isWindowsAbsolutePath(authored) && !authored.includes("&") ? authored : decoded;
}

/**
 * CommonMark reads the `\.` in `C:\me\.specweave-studio\shot.png` as an escape, even in a link
 * destination. Every backslash in a Windows path is a separator, so link, image, and
 * definition destinations that are Windows paths keep the text as written.
 */
function remarkKeepWindowsPathDestinations(this: Processor) {
  const data = this.data();
  (data.fromMarkdownExtensions ??= []).push({
    exit: {
      resourceDestinationString: keepWindowsPathDestination,
      definitionDestinationString: keepWindowsPathDestination,
    },
  });
}

/**
 * Preserve Windows drive links as allowed `file:` URLs before sanitization.
 * The same traversal tags inline code while it can still be distinguished
 * from fenced code. Code inside links stays untagged to avoid nested anchors.
 */
function remarkNormalizeLinksAndTagInlineCode() {
  return (tree: MarkdownAstNode) => {
    const visit = (node: MarkdownAstNode, insideLink: boolean) => {
      if (
        (node.type === "link" || node.type === "definition") &&
        typeof node.url === "string" &&
        WINDOWS_DRIVE_PATH_REGEX.test(node.url)
      ) {
        node.url = `file:///${node.url.replaceAll("\\", "/")}`;
      }
      if (node.type === "inlineCode" && !insideLink) {
        node.data = {
          ...node.data,
          hProperties: {
            ...node.data?.hProperties,
            dataInlineCode: node.data?.hProperties?.dataInlineCode ?? "",
          },
        };
      }
      const childInsideLink = insideLink || node.type === "link" || node.type === "linkReference";
      node.children?.forEach((child) => visit(child, childInsideLink));
    };

    visit(tree, false);
  };
}

function nodeToPlainText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map((child) => nodeToPlainText(child)).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return nodeToPlainText(node.props.children);
  }
  return "";
}

function extractCodeBlock(
  children: ReactNode,
): { className: string | undefined; code: string } | null {
  const childNodes = Children.toArray(children);
  if (childNodes.length !== 1) {
    return null;
  }

  const onlyChild = childNodes[0];
  if (
    !isValidElement<{ className?: string; children?: ReactNode; node?: { tagName?: string } }>(
      onlyChild,
    )
  ) {
    return null;
  }
  // With a custom `code` component the child's type is that component, not
  // the "code" tag — the hast node react-markdown attaches still names it.
  if (onlyChild.type !== "code" && onlyChild.props.node?.tagName !== "code") {
    return null;
  }

  return {
    className: onlyChild.props.className,
    code: nodeToPlainText(onlyChild.props.children),
  };
}

function createHighlightCacheKey(code: string, language: string, themeName: DiffThemeName): string {
  return `${fnv1a32(code).toString(36)}:${code.length}:${language}:${themeName}`;
}

function estimateHighlightedSize(html: string, code: string): number {
  return Math.max(html.length * 2, code.length * 3);
}

function MarkdownDetails({
  children,
  open = false,
}: Pick<React.ComponentProps<"details">, "children" | "open">) {
  const [isOpen, setIsOpen] = useState(open);
  const childNodes = Children.toArray(children);
  const summaryIndex = childNodes.findIndex(
    (child) => isValidElement(child) && child.type === "summary",
  );
  const summaryNode = summaryIndex >= 0 ? childNodes[summaryIndex] : null;
  const summary =
    isValidElement<{ children?: ReactNode }>(summaryNode) && summaryNode.props.children
      ? summaryNode.props.children
      : "Details";
  const content = childNodes.filter((_, index) => index !== summaryIndex);

  return (
    <div className="my-2 border-y border-border/60">
      <Collapsible
        defaultOpen={open}
        onOpenChange={setIsOpen}
        data-markdown-details=""
        data-markdown-details-open={isOpen ? "true" : "false"}
      >
        <CollapsibleTrigger
          className="flex w-full items-center gap-2 py-2 text-left text-sm font-medium text-foreground data-panel-open:[&_svg]:rotate-90"
          data-markdown-details-summary=""
        >
          <ChevronRightIcon
            className="size-4 shrink-0 text-muted-foreground transition-transform"
            aria-hidden
          />
          <span>{summary}</span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div
            className="pb-3 ps-6 text-foreground/[calc(80%+var(--appearance-contrast-boost)/5)]"
            data-markdown-details-content=""
          >
            {content}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

/**
 * Filename titles render icon + text; language-only titles render just the
 * icon (redundant next to its own name) and fall back to the language text
 * when no specific icon exists or it fails to load.
 */
function MarkdownCodeBlockTitleContent({
  fenceTitle,
  language,
  theme,
}: {
  fenceTitle: string | null;
  language: string;
  theme: "light" | "dark";
}) {
  if (fenceTitle) {
    return (
      <>
        <PierreEntryIcon pathValue={fenceTitle} kind="file" theme={theme} className="size-3.5" />
        <span className="truncate">{fenceTitle}</span>
      </>
    );
  }

  const fileName = syntheticFileNameForLanguageId(language);
  if (!hasSpecificPierreIconForFileName(fileName)) {
    return <span className="truncate">{language}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex shrink-0 rounded-sm" aria-label={`Language: ${language}`} />
        }
      >
        <PierreEntryIcon pathValue={fileName} kind="file" theme={theme} className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="top">{language}</TooltipPopup>
    </Tooltip>
  );
}

function MarkdownCodeBlock({
  code,
  language,
  fenceTitle,
  theme,
  leadingActions,
  canWrap = true,
  diagram = false,
  children,
}: {
  code: string;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  leadingActions?: ReactNode;
  canWrap?: boolean;
  /** Renders content instead of code, with actions below it like tables. */
  diagram?: boolean;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(() => getClientSettings().wordWrap);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapLabel = wrapped ? "Disable line wrap" : "Wrap lines";
  const copyLabel = copied ? "Copied" : "Copy code";

  const handleCopy = useCallback(() => {
    if (typeof navigator === "undefined" || navigator.clipboard == null) {
      return;
    }
    void navigator.clipboard
      .writeText(exactCopyText(code))
      .then(() => {
        if (copiedTimerRef.current != null) {
          clearTimeout(copiedTimerRef.current);
        }
        setCopied(true);
        copiedTimerRef.current = setTimeout(() => {
          setCopied(false);
          copiedTimerRef.current = null;
        }, 1200);
      })
      .catch((cause) => {
        reportMarkdownActionFailure(
          {
            operation: "copy-code-block",
            language,
            ...(fenceTitle ? { fenceTitle } : {}),
          },
          cause,
        );
      });
  }, [code, fenceTitle, language]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current != null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    },
    [],
  );

  const copyButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            onClick={handleCopy}
            aria-label={copyLabel}
          />
        }
      >
        <MorphIcon className="size-3" icon={copied ? Check : Copy} />
      </TooltipTrigger>
      <TooltipPopup side="top">{copyLabel}</TooltipPopup>
    </Tooltip>
  );

  if (diagram) {
    return (
      <div className="my-[0.65rem]" data-language={language}>
        {children}
        <div className="mt-0.5 flex items-center justify-between select-none">
          {leadingActions}
          {copyButton}
        </div>
      </div>
    );
  }

  return (
    <div
      className="chat-markdown-codeblock my-[0.65rem] overflow-hidden rounded-lg border border-border/70 bg-secondary leading-snug dark:border-transparent dark:bg-input/32"
      data-language={language}
      data-wrap={wrapped ? "true" : "false"}
    >
      <div className="chat-markdown-codeblock-header flex items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3 select-none">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-2xs">
          <MarkdownCodeBlockTitleContent
            fenceTitle={fenceTitle}
            language={language}
            theme={theme}
          />
        </span>
        <span className="flex items-center gap-0.5" role="toolbar" aria-label="Code block actions">
          {leadingActions}
          {canWrap ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant={wrapped ? "secondary" : "ghost-muted"}
                    size="icon-xs"
                    aria-pressed={wrapped}
                    onClick={() => setWrapped((value) => !value)}
                    aria-label={wrapLabel}
                  />
                }
              >
                <WrapTextIcon className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="top">{wrapLabel}</TooltipPopup>
            </Tooltip>
          ) : null}
          <InlineShellRunButton />
          {copyButton}
        </span>
      </div>
      {children}
      <InlineShellRunPanel />
    </div>
  );
}

/**
 * Mermaid fences render as a diagram once the response settles; streaming and
 * the code toggle keep the highlighted source.
 */
function MarkdownMermaidCodeBlock({
  code,
  fenceTitle,
  theme,
  isStreaming,
  onExpand,
  children,
}: {
  code: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  isStreaming: boolean;
  onExpand: (imageUrl: string) => void;
  children: ReactNode;
}) {
  const [showCode, setShowCode] = useState(false);
  const showDiagram = !showCode && !isStreaming && code.trim().length > 0;
  const toggleLabel = showCode ? "Show diagram" : "Show code";
  return (
    <MarkdownCodeBlock
      code={code}
      language="mermaid"
      fenceTitle={fenceTitle}
      theme={theme}
      canWrap={!showDiagram}
      diagram={showDiagram}
      leadingActions={
        isStreaming ? null : (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  onClick={() => setShowCode((value) => !value)}
                  aria-label={toggleLabel}
                />
              }
            >
              {showCode ? <WorkflowIcon className="size-3" /> : <CodeIcon className="size-3" />}
            </TooltipTrigger>
            <TooltipPopup side="top">{toggleLabel}</TooltipPopup>
          </Tooltip>
        )
      }
    >
      {showDiagram ? (
        <RenderErrorBoundary resetKeys={[code, theme]} fallback={children}>
          <Suspense
            fallback={
              <div className="flex min-h-36 items-center justify-center text-xs text-muted-foreground">
                Rendering diagram
              </div>
            }
          >
            <MermaidDiagram source={code} theme={theme} onExpand={onExpand} />
          </Suspense>
        </RenderErrorBoundary>
      ) : (
        children
      )}
    </MarkdownCodeBlock>
  );
}

/**
 * Structured fences render as charts, data grids, status cards or key/value
 * facts once the response settles. Text the block cannot read keeps the code view,
 * and the toggle always reaches the source.
 */
function MarkdownStructuredCodeBlock({
  code,
  language,
  fenceTitle,
  theme,
  isStreaming,
  children,
}: {
  code: string;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  isStreaming: boolean;
  children: ReactNode;
}) {
  const [showCode, setShowCode] = useState(false);
  const view = useMemo(
    () => (isStreaming ? null : structuredFenceView(language, code)),
    [code, isStreaming, language],
  );
  const showView = !showCode && view !== null;
  const toggleLabel = showCode ? "Show formatted" : "Show raw";
  return (
    <MarkdownCodeBlock
      code={code}
      language={language}
      fenceTitle={fenceTitle}
      theme={theme}
      canWrap={!showView}
      diagram={showView}
      leadingActions={
        view === null ? null : (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  onClick={() => setShowCode((value) => !value)}
                  aria-label={toggleLabel}
                />
              }
            >
              {showCode ? <TableIcon className="size-3" /> : <CodeIcon className="size-3" />}
            </TooltipTrigger>
            <TooltipPopup side="top">{toggleLabel}</TooltipPopup>
          </Tooltip>
        )
      }
    >
      {showView ? (
        <RenderErrorBoundary resetKeys={[code, language]} fallback={children}>
          {fenceTitle ? (
            <p className="mb-1 truncate font-mono text-2xs text-muted-foreground">{fenceTitle}</p>
          ) : null}
          {view}
        </RenderErrorBoundary>
      ) : (
        children
      )}
    </MarkdownCodeBlock>
  );
}

interface SuspenseShikiCodeBlockProps {
  language: string;
  code: string;
  themeName: DiffThemeName;
  isStreaming: boolean;
}

function SuspenseShikiCodeBlock({
  language,
  code,
  themeName,
  isStreaming,
}: SuspenseShikiCodeBlockProps) {
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) setHasStreamed(true);
  const cacheKey = createHighlightCacheKey(code, language, themeName);
  // Once lines are mounted individually, keep that renderer when streaming
  // finishes so switching to cached HTML cannot clear an existing selection.
  const cachedHighlightedHtml =
    !isStreaming && !hasStreamed ? highlightedCodeCache.get(cacheKey) : null;

  if (cachedHighlightedHtml != null) {
    return (
      <div
        className="chat-markdown-shiki"
        dangerouslySetInnerHTML={{ __html: cachedHighlightedHtml }}
      />
    );
  }

  return (
    <UncachedShikiCodeBlock
      code={code}
      language={language}
      themeName={themeName}
      cacheKey={cacheKey}
      isStreaming={isStreaming}
      preserveLines={isStreaming || hasStreamed}
    />
  );
}

interface UncachedShikiCodeBlockProps {
  code: string;
  language: string;
  themeName: DiffThemeName;
  cacheKey: string;
  isStreaming: boolean;
  preserveLines: boolean;
}

function UncachedShikiCodeBlock({
  code,
  language,
  themeName,
  cacheKey,
  isStreaming,
  preserveLines,
}: UncachedShikiCodeBlockProps) {
  const highlighter = use(getSyntaxHighlighterPromise(language));
  const incrementalHighlight = useMemo(
    () =>
      preserveLines ? createIncrementalHighlightedDocument(highlighter, language, themeName) : null,
    [highlighter, preserveLines, language, themeName],
  );
  const highlighted = useMemo(() => {
    try {
      if (SHELL_FENCE_LANGUAGE_REGEX.test(language)) {
        // Wrapped commands break only at spaces, never inside a flag or path.
        const root = groupHighlightedWords(
          incrementalHighlight
            ? incrementalHighlight(code)
            : highlighter.codeToHast(code, { lang: language, theme: themeName }),
        );
        return preserveLines ? root : toHtml(root);
      }
      if (incrementalHighlight) return incrementalHighlight(code);
      return preserveLines
        ? highlighter.codeToHast(code, { lang: language, theme: themeName })
        : highlighter.codeToHtml(code, { lang: language, theme: themeName });
    } catch (error) {
      // Log highlighting failures for debugging while falling back to plain text
      console.warn(
        `Code highlighting failed for language "${language}", falling back to plain text.`,
        error instanceof Error ? error.message : error,
      );
      // If highlighting fails for this language, render as plain text
      return preserveLines
        ? highlighter.codeToHast(code, { lang: "text", theme: themeName })
        : highlighter.codeToHtml(code, { lang: "text", theme: themeName });
    }
  }, [code, highlighter, incrementalHighlight, language, preserveLines, themeName]);

  useEffect(() => {
    if (!isStreaming) {
      const highlightedHtml = typeof highlighted === "string" ? highlighted : toHtml(highlighted);
      highlightedCodeCache.set(
        cacheKey,
        highlightedHtml,
        estimateHighlightedSize(highlightedHtml, code),
      );
    }
  }, [cacheKey, code, highlighted, isStreaming]);

  return typeof highlighted === "string" ? (
    <div className="chat-markdown-shiki" dangerouslySetInnerHTML={{ __html: highlighted }} />
  ) : (
    <div className="chat-markdown-shiki">
      <HighlightedCodeLines root={highlighted} />
    </div>
  );
}

interface MarkdownFileLinkProps {
  href: string;
  targetPath: string;
  iconPath: string;
  /** What "Copy relative path" copies; null when the file sits outside the
      workspace, so the menu offers only the full path. */
  relativePath: string | null;
  /** What the files panel opens: workspace-relative inside the workspace, the
      absolute host path outside it, null when the panel cannot show the file. */
  panelPath: string | null;
  line?: number | undefined;
  label: string;
  copyMarkdown: string;
  theme: "light" | "dark";
  /** The message has somewhere to open a file: its thread, or the viewer overlay. */
  canOpenFiles: boolean;
  onOpen?: ((targetPath: string) => Promise<AtomCommandResult<unknown, unknown>>) | undefined;
  onOpenInPanel: (panelPath: string, line: number | undefined) => void;
  openInEditorMenuLabel: string;
  onOpenInBrowser?: (() => Promise<AtomCommandResult<unknown, unknown>>) | undefined;
  onOpenMedia?: (() => void) | undefined;
  /** Opens a markdown file as a document, docked beside the conversation. */
  onOpenDocument?: (() => void) | undefined;
  onReveal?: (() => Promise<AtomCommandResult<unknown, unknown>>) | undefined;
  /** Platform-specific menu label ("Reveal in Finder", ...); required for the
      reveal item to show. */
  revealLabel?: string | undefined;
  /** Opens the file in the app the host machine uses for its type. */
  onOpenWithDefaultApp?: (() => Promise<AtomCommandResult<unknown, unknown>>) | undefined;
  /** The machine the file is on, when it is not the one being viewed from. */
  machine?: RemoteFileMachine | null | undefined;
}

const MARKDOWN_FILE_LINK_CLASS_NAME = "chat-markdown-file-link";

function pathParentSegments(path: string): string[] {
  const normalized = path.replaceAll("\\", "/");
  const segments = normalized.split("/").filter((segment) => segment.length > 0);
  return segments.slice(0, -1);
}

function buildFileLinkParentSuffixByPath(filePaths: ReadonlyArray<string>): Map<string, string> {
  const groups = new Map<string, Set<string>>();
  for (const filePath of filePaths) {
    const normalizedPath = filePath.replaceAll("\\", "/");
    const pathSegments = normalizedPath.split("/").filter((segment) => segment.length > 0);
    const basename = pathSegments[pathSegments.length - 1];
    if (!basename) continue;
    const group = groups.get(basename) ?? new Set<string>();
    group.add(normalizedPath);
    groups.set(basename, group);
  }

  const suffixByPath = new Map<string, string>();
  for (const group of groups.values()) {
    const uniquePaths = [...group];
    if (uniquePaths.length < 2) continue;

    const parentSegmentsByPath = new Map(
      uniquePaths.map((filePath) => [filePath, pathParentSegments(filePath)]),
    );
    const minUniqueDepthByPath = new Map<string, number>();

    for (const filePath of uniquePaths) {
      const segments = parentSegmentsByPath.get(filePath) ?? [];
      let resolvedDepth = segments.length;
      for (let depth = 1; depth <= segments.length; depth += 1) {
        const candidate = segments.slice(-depth).join("/");
        const collision = uniquePaths.some((otherPath) => {
          if (otherPath === filePath) return false;
          const otherSegments = parentSegmentsByPath.get(otherPath) ?? [];
          return otherSegments.slice(-depth).join("/") === candidate;
        });
        if (!collision) {
          resolvedDepth = depth;
          break;
        }
      }
      minUniqueDepthByPath.set(filePath, resolvedDepth);
    }

    for (const filePath of uniquePaths) {
      const segments = parentSegmentsByPath.get(filePath) ?? [];
      if (segments.length === 0) continue;
      const minUniqueDepth = minUniqueDepthByPath.get(filePath) ?? 1;
      const suffixDepth = Math.min(segments.length, Math.max(minUniqueDepth, 2));
      suffixByPath.set(filePath, segments.slice(-suffixDepth).join("/"));
    }
  }

  return suffixByPath;
}

// Diagram code (and its SVG sanitizer) loads with the first mermaid block; the
// block's boundary shows the source if it cannot load.
const MermaidDiagram = lazyFeature(() =>
  import("./chat/MermaidDiagram").then((module) => module.MermaidDiagram),
);
const MessageFileViewer = lazy(() =>
  import("./chat/ThreadArtifacts").then((module) => ({ default: module.MessageFileViewer })),
);

function normalizeMarkdownLinkHrefKey(href: string): string {
  const normalizedHref = normalizeMarkdownLinkDestination(href);
  const rewrittenHref = rewriteMarkdownFileUriHref(normalizedHref) ?? normalizedHref;
  return WINDOWS_DRIVE_PATH_REGEX.test(rewrittenHref)
    ? rewrittenHref.replaceAll("\\", "/")
    : rewrittenHref;
}

const MARKDOWN_LINK_FAVICON_CLASS_NAME = "block size-full shrink-0 select-none";

/** Hosts whose favicon request already failed this session — skip straight to the globe. */
const failedFaviconHosts = new Set<string>();

/** Sites whose brand mark (drawn in `currentColor`) replaces the fetched favicon so it follows the theme. */
function brandLinkIcon(host: string): typeof GitHubIcon | null {
  const hostname = host.toLowerCase();
  if (hostname === "github.com" || hostname.endsWith(".github.com")) return GitHubIcon;
  return null;
}

const MarkdownLinkFavicon = memo(function MarkdownLinkFavicon({ host }: { host: string }) {
  const [failedHost, setFailedHost] = useState<string | null>(null);
  const BrandIcon = brandLinkIcon(host);
  const faviconUrl = BrandIcon ? null : faviconUrlForOrigin(`https://${host}`);
  return (
    <span
      className="ms-[0.25em] me-[0.2em] inline-flex size-[14px] [vertical-align:-0.125em]"
      aria-hidden
      data-link-favicon
    >
      {BrandIcon ? (
        <BrandIcon className={MARKDOWN_LINK_FAVICON_CLASS_NAME} />
      ) : faviconUrl === null || failedHost === host || failedFaviconHosts.has(host) ? (
        <GlobeIcon className={MARKDOWN_LINK_FAVICON_CLASS_NAME} />
      ) : (
        <img
          src={faviconUrl}
          alt=""
          loading="lazy"
          draggable={false}
          className={cn(MARKDOWN_LINK_FAVICON_CLASS_NAME, "rounded-sm")}
          onError={() => {
            failedFaviconHosts.add(host);
            setFailedHost(host);
          }}
        />
      )}
    </span>
  );
});

const CHAT_MARKDOWN_MEDIA_MAX_WIDTH_CLASS_NAME = "max-w-[min(100%,30rem)]";
const CHAT_MARKDOWN_MEDIA_BOUNDS_CLASS_NAME = cn(
  "max-h-[30rem]",
  CHAT_MARKDOWN_MEDIA_MAX_WIDTH_CLASS_NAME,
);
const CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME = "inline-block!";
const CHAT_MARKDOWN_MEDIA_FRAME_CLASS_NAME = "rounded-lg border border-border/40";
const CHAT_MARKDOWN_IMAGE_SIZE_CLASS_NAME = cn(
  "h-auto w-auto object-contain",
  CHAT_MARKDOWN_MEDIA_BOUNDS_CLASS_NAME,
);

function markdownImageCopy(alt: string, src: string, title: string | undefined): string {
  const escapedAlt = alt.replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]");
  const titleSuffix =
    title === undefined ? "" : ` "${title.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
  return `![${escapedAlt}](${src}${titleSuffix})`;
}

/**
 * `maxHeightRem` folds a height cap into the width bound: `max-height` alone
 * would not feed back through `aspect-ratio` once `width` is definite, so a
 * tall image would keep a box wider than the picture it draws.
 */
function authoredImageSizeStyle(
  width: string | number | undefined,
  height: string | number | undefined,
  maxHeightRem = 30,
): CSSProperties | undefined {
  const parsedWidth = Number(width);
  const parsedHeight = Number(height);
  const hasWidth = Number.isFinite(parsedWidth) && parsedWidth > 0;
  const hasHeight = Number.isFinite(parsedHeight) && parsedHeight > 0;
  if (hasWidth && hasHeight) {
    return {
      width: parsedWidth,
      height: "auto",
      aspectRatio: `${parsedWidth} / ${parsedHeight}`,
      maxWidth: `min(100%, 30rem, ${(maxHeightRem * parsedWidth) / parsedHeight}rem)`,
    };
  }
  if (hasWidth) return { maxWidth: `min(100%, 30rem, ${parsedWidth}px)` };
  if (hasHeight) return { maxHeight: `min(30rem, ${parsedHeight}px)` };
  return undefined;
}

const CHAT_MARKDOWN_WORKSPACE_IMAGE_CLASS_NAME = cn(
  CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME,
  CHAT_MARKDOWN_MEDIA_FRAME_CLASS_NAME,
);
const MarkdownLinkContext = React.createContext(false);

function expandableMarkdownImageProps(
  onImageExpand: ((preview: ExpandedImagePreview) => void) | undefined,
  alt: string,
) {
  if (!onImageExpand) return {};
  const previewName = alt.trim() || "image";
  const expand = (event: ReactMouseEvent | ReactKeyboardEvent) => {
    if (event.currentTarget.closest("a")) return;
    event.preventDefault();
    event.stopPropagation();
    const item = markdownImageItems.get(event.currentTarget);
    if (item) onImageExpand(markdownImageGallery(event.currentTarget, item));
  };
  return {
    role: "button" as const,
    tabIndex: 0,
    "aria-label": `Preview ${previewName}`,
    onClick: expand,
    onKeyDown: (event: ReactKeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") expand(event);
    },
  };
}

function ChatMarkdownMediaUnavailableLabel(props: {
  readonly alt: string;
  readonly kind?: "image" | "video" | undefined;
}) {
  const label = props.kind === "video" ? "Video unavailable" : "Image unavailable";
  return (
    <span className="inline-flex items-center gap-1.5">
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      {props.alt.length > 0 ? `${label} · ${props.alt}` : label}
    </span>
  );
}

/** Inline chip for an image that sits in a line of text or can never load. */
function ChatMarkdownImageFallback(props: {
  readonly alt: string;
  readonly copyMarkdown?: string | undefined;
  readonly kind?: "image" | "video";
  readonly actionsSource?: MediaActionSource | undefined;
}) {
  const content = (
    <span
      data-markdown-copy={props.copyMarkdown}
      className={cn(
        CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME,
        "rounded-md border border-border/40 bg-muted/40 px-2 py-1 text-xs text-muted-foreground",
      )}
    >
      <ChatMarkdownMediaUnavailableLabel alt={props.alt} kind={props.kind} />
    </span>
  );
  return props.actionsSource ? (
    <MediaActions source={props.actionsSource}>{content}</MediaActions>
  ) : (
    content
  );
}

const CHAT_MARKDOWN_IMAGE_FRAME_CLASS_NAME = cn(
  "aspect-video w-full overflow-hidden bg-muted/60",
  CHAT_MARKDOWN_MEDIA_MAX_WIDTH_CLASS_NAME,
  CHAT_MARKDOWN_MEDIA_FRAME_CLASS_NAME,
);

/**
 * A standalone image holds a 16:9 slot (or its authored size) until it has
 * decoded, and keeps that slot if it fails, so a timeline row moves at most
 * once: when the natural size arrives. A bare `<img>` is zero height until
 * then. Once decoded the image renders bare again so its box, hit area, and
 * alignment are exactly the image's own. Inline images (badges, icons in a
 * sentence) skip the slot: a placeholder taller than the image would move the
 * page more than the image does.
 *
 * Callers key this on the file's identity, not its URL: a re-signed URL for
 * the same file keeps the decoded image on screen while the new bytes arrive,
 * and a different file starts from the slot again.
 */
function ChatMarkdownImage(props: {
  /** Null while the URL is being resolved; the last decoded image stays up. */
  readonly src: string | null;
  readonly sourceFailed?: boolean | undefined;
  readonly alt: string;
  readonly copyMarkdown: string | undefined;
  readonly standalone: boolean;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  /** Sanitized authored attributes (`id`, `align`, …) that fragment links and layout rely on. */
  readonly imageProps?:
    | Omit<ComponentProps<"img">, "src" | "alt" | "className" | "style">
    | undefined;
  readonly actionsSource: MediaActionSource;
  readonly originalUrl?: string | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = props.src ?? loadedSrc;
  const failed = props.sourceFailed === true || (src !== null && failedSrc === src);
  // A failure forgets the decoded image so the next URL loads behind the slot.
  const settled = src !== null && !failed && (!props.standalone || loadedSrc !== null);
  // Cached images are complete before `onLoad` can fire.
  const markLoadedIfComplete = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) return;
      if (image.complete && image.naturalWidth > 0) setLoadedSrc(image.currentSrc || image.src);
      markdownImageItems.set(image, {
        src,
        name: props.alt.trim() || "image",
        actionsSource: props.actionsSource,
        ...(props.originalUrl ? { originalUrl: props.originalUrl } : {}),
      });
    },
    [props.actionsSource, props.alt, props.originalUrl, src],
  );
  const imageEvents = (loadingSrc: string) => ({
    onLoad: () => {
      setLoadedSrc(loadingSrc);
      setFailedSrc(null);
    },
    onError: () => {
      setFailedSrc(loadingSrc);
      setLoadedSrc(null);
    },
  });

  if (settled) {
    return (
      <MediaActions source={props.actionsSource}>
        <img
          {...props.imageProps}
          ref={markLoadedIfComplete}
          src={src}
          alt={props.alt}
          data-markdown-copy={props.copyMarkdown}
          decoding="async"
          draggable={false}
          className={cn(
            CHAT_MARKDOWN_IMAGE_SIZE_CLASS_NAME,
            props.className,
            props.onImageExpand && "cursor-zoom-in",
          )}
          style={props.style}
          {...expandableMarkdownImageProps(props.onImageExpand, props.alt)}
          {...imageEvents(src)}
        />
      </MediaActions>
    );
  }
  if (!props.standalone) {
    return failed ? (
      <ChatMarkdownImageFallback
        alt={props.alt}
        copyMarkdown={props.copyMarkdown}
        actionsSource={props.actionsSource}
      />
    ) : (
      <span
        id={props.imageProps?.id}
        data-markdown-copy={props.copyMarkdown}
        role="status"
        aria-label="Loading image"
        className={CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME}
      />
    );
  }
  return (
    <MediaActions source={props.actionsSource}>
      <span
        id={props.imageProps?.id}
        data-markdown-copy={props.copyMarkdown}
        className={cn(
          CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME,
          CHAT_MARKDOWN_IMAGE_FRAME_CLASS_NAME,
          "relative",
        )}
        style={props.style}
        {...(failed
          ? { role: "alert" as const }
          : { role: "status" as const, "aria-label": "Loading image" })}
      >
        {failed ? (
          <span className="flex size-full items-center justify-center p-2 text-center text-xs text-muted-foreground">
            <ChatMarkdownMediaUnavailableLabel alt={props.alt} />
          </span>
        ) : src !== null ? (
          <img
            ref={markLoadedIfComplete}
            src={src}
            alt={props.alt}
            decoding="async"
            draggable={false}
            className="invisible absolute inset-0 size-full"
            {...imageEvents(src)}
          />
        ) : null}
      </span>
    </MediaActions>
  );
}

function ChatMarkdownVideo(props: {
  readonly src: string | null;
  readonly alt: string;
  readonly copyMarkdown: string | undefined;
  readonly originalUrl?: string | undefined;
  readonly sourceFailed?: boolean | undefined;
  readonly style?: CSSProperties | undefined;
  readonly mediaIdentity?: string | undefined;
  readonly actionsSource?: MediaActionSource | undefined;
  readonly onRetry?: (() => Promise<unknown>) | undefined;
}) {
  return (
    <MediaVideoPlayer
      key={props.mediaIdentity ?? props.copyMarkdown ?? props.src}
      src={props.src}
      sourceFailed={props.sourceFailed}
      label={props.alt}
      originalUrl={props.originalUrl}
      style={props.style}
      copyMarkdown={props.copyMarkdown}
      className={cn(
        CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME,
        CHAT_MARKDOWN_MEDIA_MAX_WIDTH_CLASS_NAME,
        "w-full",
      )}
      videoClassName={cn(
        CHAT_MARKDOWN_MEDIA_BOUNDS_CLASS_NAME,
        CHAT_MARKDOWN_MEDIA_FRAME_CLASS_NAME,
      )}
      onRetry={props.onRetry}
      actionsSource={props.actionsSource}
    />
  );
}

/** Environment-hosted media loads through an exact-file signed asset URL. */
export const ChatMarkdownAssetImage = memo(function ChatMarkdownAssetImage(props: {
  readonly environmentId: EnvironmentId;
  readonly resource: Extract<
    AssetResource,
    {
      readonly _tag:
        | "attachment"
        | "workspace-file"
        | "draft-workspace-file"
        | "media-file"
        | "github-media"
        | "tool-output-image";
    }
  >;
  readonly kind?: "image" | "video";
  readonly alt: string;
  readonly copyMarkdown?: string;
  readonly srcFragment?: string;
  /** Reserve a slot while loading; off for images that share a line with text. */
  readonly standalone?: boolean | undefined;
  /** Caps the box height in rem while keeping the image's ratio; 30 by default. */
  readonly maxHeightRem?: number | undefined;
  readonly style?: CSSProperties | undefined;
  readonly className?: string | undefined;
  /** Sanitized authored attributes (`id`, `align`, …) that fragment links and layout rely on. */
  readonly imageProps?:
    | Omit<ComponentProps<"img">, "src" | "alt" | "className" | "style">
    | undefined;
  /** Where the media also lives on the web, for the failure state's escape hatch. */
  readonly originalUrl?: string | undefined;
  /** The workspace media frame, on by default; off for media that keeps the author's own box. */
  readonly framed?: boolean | undefined;
  /** Loaded instead of the failure state when no URL can be signed, such as against a server
      too old to know this resource. Only safe when the client can reach it directly. */
  readonly fallbackSrc?: string | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  /** Load a downscaled copy; the expanded viewer and the media actions keep the full file. */
  readonly variant?: AssetVariant | undefined;
}) {
  const assetUrl = useAssetUrlState(props.environmentId, props.resource, props.variant);
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, props.resource);
  const resource = props.resource;
  const path =
    resource._tag === "media-file"
      ? resource.path
      : resource._tag === "draft-workspace-file"
        ? isAbsolutePath(resource.path)
          ? resource.path
          : `${resource.cwd.replace(/[\\/]+$/, "")}/${resource.path}`
        : resource._tag === "workspace-file" && props.workspaceRoot
          ? `${props.workspaceRoot.replace(/[\\/]+$/, "")}/${resource.path}`
          : undefined;
  const reference = path
    ? mediaFileReference(path, props.workspaceRoot)
    : props.originalUrl
      ? mediaUrlReference(props.originalUrl)
      : undefined;
  const relativePath = reference?.kind === "file" ? reference.relativePath : undefined;
  const fallbackSrc = assetUrl._tag === "Failure" ? props.fallbackSrc : undefined;
  const src =
    assetUrl._tag === "Success"
      ? assetUrl.url + (props.srcFragment ?? "")
      : fallbackSrc === undefined
        ? null
        : fallbackSrc + (props.srcFragment ?? "");
  // The server reads the pixel size from the file header, so the slot can be
  // the image's final box instead of a 16:9 guess. An authored size wins; a
  // caller's height cap shrinks the box while keeping the ratio.
  const knownSize = assetUrl._tag === "Success" ? assetUrl.imageDimensions : undefined;
  const maxHeightRem = props.maxHeightRem ?? 30;
  const style =
    props.style ??
    (knownSize
      ? authoredImageSizeStyle(knownSize.width, knownSize.height, maxHeightRem)
      : maxHeightRem !== 30
        ? { maxHeight: `${maxHeightRem}rem` }
        : undefined);
  const actionsSource: MediaActionSource = {
    kind: props.kind ?? "image",
    name: props.alt || (props.kind ?? "image"),
    src,
    ...(fallbackSrc === undefined
      ? { asset: { environmentId: props.environmentId, resource } }
      : {}),
    ...(reference ? { reference } : {}),
    ...(relativePath && (resource._tag === "media-file" || resource._tag === "workspace-file")
      ? {
          onOpenFile: () => {
            // The side panel is behind the viewer overlay; step out so it shows.
            stepOutOfViewerOverlay();
            useRightPanelStore
              .getState()
              .openFile(
                { environmentId: props.environmentId, threadId: resource.threadId },
                relativePath,
              );
          },
        }
      : {}),
  };

  if (props.kind === "video") {
    return (
      <ChatMarkdownVideo
        src={src}
        sourceFailed={assetUrl._tag === "Failure" && fallbackSrc === undefined}
        alt={props.alt}
        copyMarkdown={props.copyMarkdown}
        originalUrl={props.originalUrl}
        style={props.style}
        mediaIdentity={JSON.stringify([props.environmentId, props.resource, props.srcFragment])}
        onRetry={refreshAssetUrl}
        actionsSource={actionsSource}
      />
    );
  }

  return (
    <ChatMarkdownImage
      key={JSON.stringify([props.environmentId, props.resource, props.srcFragment])}
      src={src}
      sourceFailed={assetUrl._tag === "Failure" && fallbackSrc === undefined}
      alt={props.alt}
      copyMarkdown={props.copyMarkdown}
      standalone={props.standalone ?? true}
      className={cn(
        props.framed === false ? undefined : CHAT_MARKDOWN_WORKSPACE_IMAGE_CLASS_NAME,
        props.className,
      )}
      style={style}
      imageProps={props.imageProps}
      actionsSource={actionsSource}
      originalUrl={props.originalUrl}
      onImageExpand={props.onImageExpand}
    />
  );
});

/**
 * The first image or video a message names only by path, as one thumbnail
 * under the message. Nothing renders when the file cannot be signed, so a
 * moved or foreign path leaves the chip alone.
 */
const ChatMarkdownMediaFallback = memo(function ChatMarkdownMediaFallback(props: {
  readonly threadRef: ScopedThreadRef;
  readonly media: UnembeddedMedia;
  readonly cwd: string | undefined;
  readonly onOpen: (path: string) => void;
}) {
  const { threadRef, media, onOpen } = props;
  const resource = useMemo(
    () => ({ _tag: "media-file" as const, threadId: threadRef.threadId, path: media.path }),
    [media.path, threadRef.threadId],
  );
  const variant = media.kind === "image" ? "thumb" : undefined;
  const assetUrl = useAssetUrlState(threadRef.environmentId, resource, variant);
  const openFullFile = useCallback(() => onOpen(media.path), [media.path, onOpen]);
  if (assetUrl._tag === "Failure") return null;
  return (
    <div className="mt-2" data-media-fallback={media.kind}>
      <ChatMarkdownAssetImage
        environmentId={threadRef.environmentId}
        resource={resource}
        kind={media.kind}
        alt={media.path.split(/[\\/]/).at(-1) ?? media.kind}
        variant={variant}
        maxHeightRem={15}
        workspaceRoot={props.cwd}
        // The thumbnail is a downscaled copy; the viewer loads the file itself.
        onImageExpand={openFullFile}
      />
    </div>
  );
});

function leadingExternalLinkTextLength(text: string): number {
  const protocol = /^(?:https?:\/\/)/i.exec(text)?.[0];
  if (protocol) return protocol.length;
  return Math.min(text.length, 1);
}

// Long words such as URLs can break after any character so they fit narrow
// table columns. Short ones, like a PR number, stay whole.
function breakableExternalLinkText(text: string): ReactNode[] {
  return Array.from(text.matchAll(/\s+|\S+/g), ({ 0: word, index: start }) =>
    word.length <= 16
      ? word
      : Array.from(word, (character, offset) => (
          <React.Fragment key={`${start + offset}:${character}`}>
            {character}
            <wbr />
          </React.Fragment>
        )),
  );
}

function plainHastText(node: unknown): string | null {
  if (!node || typeof node !== "object" || !("children" in node) || !Array.isArray(node.children)) {
    return null;
  }
  const parts = node.children.map((child) => {
    if (
      child &&
      typeof child === "object" &&
      "type" in child &&
      child.type === "text" &&
      "value" in child &&
      typeof child.value === "string"
    ) {
      return child.value;
    }
    return null;
  });
  return parts.every((part) => part !== null) ? parts.join("") : null;
}

/**
 * The anchor's words, gathered through any nesting. A context label that picked up emphasis or a
 * code span still has to read as its label; `plainHastText` gives up on the first non-text child,
 * which would leave the raw context id showing in its place.
 */
function hastPlainTextDeep(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  if ("type" in node && node.type === "text" && "value" in node && typeof node.value === "string") {
    return node.value;
  }
  if (!("children" in node) || !Array.isArray(node.children)) return "";
  return node.children.map(hastPlainTextDeep).join("");
}

/**
 * Whether the link carries any words of its own. An anchor that is only an image — a badge, a
 * "Fix in Cursor" button — already shows its identity, and a favicon bolted on in front of it
 * is a stray logo rather than a hint.
 */
function hastHasText(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (
    "type" in node &&
    node.type === "text" &&
    "value" in node &&
    typeof node.value === "string" &&
    node.value.trim().length > 0
  ) {
    return true;
  }
  return "children" in node && Array.isArray(node.children) && node.children.some(hastHasText);
}

const SANITIZED_FRAGMENT_PREFIX = "user-content-";

function decodeMarkdownFragmentId(href: string): string {
  const encodedId = href.slice(1);
  try {
    return decodeURIComponent(encodedId);
  } catch {
    return encodedId;
  }
}

function normalizeSanitizedFragmentId(id: string): string {
  let normalizedId = id;
  while (normalizedId.startsWith(SANITIZED_FRAGMENT_PREFIX)) {
    normalizedId = normalizedId.slice(SANITIZED_FRAGMENT_PREFIX.length);
  }
  return normalizedId;
}

function findMarkdownFragmentTarget(anchor: HTMLAnchorElement, href: string): HTMLElement | null {
  const decodedId = decodeMarkdownFragmentId(href);
  const normalizedId = normalizeSanitizedFragmentId(decodedId);
  const matchesFragment = (element: HTMLElement) =>
    element.id === decodedId || normalizeSanitizedFragmentId(element.id) === normalizedId;
  const markdownRoot = anchor.closest<HTMLElement>(".chat-markdown");
  if (markdownRoot) {
    const localTargets = Array.from(markdownRoot.querySelectorAll<HTMLElement>("[id]"));
    const localTarget = localTargets.find(matchesFragment);
    if (localTarget) return localTarget;
  }

  return (
    document.getElementById(decodedId) ??
    Array.from(document.querySelectorAll<HTMLElement>("[id]")).find(matchesFragment) ??
    null
  );
}

function handleMarkdownFragmentClick(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }

  const target = findMarkdownFragmentTarget(event.currentTarget, href);
  if (!target) return;

  event.preventDefault();
  const nextUrl = new URL(window.location.href);
  nextUrl.hash = href.slice(1);
  window.history.pushState(window.history.state, "", nextUrl);
  noteReaderScrollAround(target);
  target.scrollIntoView({ block: "nearest" });
}

function MarkdownExternalLinkContent({
  host,
  plainText,
  children,
}: {
  host: string;
  plainText: string | null;
  children: ReactNode;
}) {
  if (plainText) {
    const leadingLength = leadingExternalLinkTextLength(plainText);
    return (
      <>
        <span className="whitespace-nowrap">
          <MarkdownLinkFavicon host={host} />
          {plainText.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(plainText.slice(leadingLength))}
      </>
    );
  }

  const childNodes = Children.toArray(children);
  const firstChild = childNodes[0];

  if (typeof firstChild === "string" && firstChild.length > 0) {
    const leadingLength = leadingExternalLinkTextLength(firstChild);
    return (
      <>
        <span className="whitespace-nowrap">
          <MarkdownLinkFavicon host={host} />
          {firstChild.slice(0, leadingLength)}
        </span>
        {breakableExternalLinkText(firstChild.slice(leadingLength))}
        {childNodes.slice(1)}
      </>
    );
  }

  return (
    <>
      <span className="whitespace-nowrap">
        <MarkdownLinkFavicon host={host} />
        {firstChild}
      </span>
      {childNodes.slice(1)}
    </>
  );
}

const MarkdownFileLink = memo(function MarkdownFileLink({
  href,
  targetPath,
  iconPath,
  relativePath,
  panelPath,
  line,
  label,
  copyMarkdown,
  theme,
  canOpenFiles,
  onOpen,
  onOpenInPanel,
  openInEditorMenuLabel,
  onOpenInBrowser,
  onOpenMedia,
  onOpenDocument,
  onReveal,
  revealLabel,
  onOpenWithDefaultApp,
  machine,
}: MarkdownFileLinkProps) {
  const handleOpenInEditor = useCallback(() => {
    if (!onOpen) {
      return;
    }
    void (async () => {
      try {
        const result = await onOpen(targetPath);
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
          return;
        }
        reportMarkdownActionFailure(
          { operation: "open-file-in-editor", target: targetPath },
          result.cause,
        );
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Unable to open file",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
      } catch (cause) {
        reportMarkdownActionFailure(
          { operation: "open-file-in-editor", target: targetPath },
          cause,
        );
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Unable to open file",
            description: cause instanceof Error ? cause.message : "An error occurred.",
          }),
        );
      }
    })();
  }, [onOpen, targetPath]);

  // A file on a machine that cannot be reached now says so, never opens blank:
  // true when it said so and the open should stop.
  const saidOffline = useCallback(() => {
    if (!machine?.offline) return false;
    toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: `${machine.name} is offline`,
        description: `${targetPath}\nTry again once ${machine.name} is back online.`,
      }),
    );
    return true;
  }, [machine, targetPath]);

  const handleOpenInFilePreview = useCallback(() => {
    if (saidOffline()) return;
    if (onOpenDocument) {
      onOpenDocument();
      return;
    }
    // An image or video opens in the media viewer, over whatever is on screen;
    // the files panel shows only its bytes, and behind a modal it is hidden.
    if (onOpenMedia) {
      onOpenMedia();
      return;
    }
    if (canOpenFiles && panelPath) {
      onOpenInPanel(panelPath, line);
      return;
    }
    handleOpenInEditor();
  }, [
    canOpenFiles,
    handleOpenInEditor,
    line,
    saidOffline,
    onOpenDocument,
    onOpenInPanel,
    onOpenMedia,
    panelPath,
  ]);

  const handleOpenInBrowser = useCallback(() => {
    if (!onOpenInBrowser) {
      return;
    }
    void (async () => {
      try {
        const result = await onOpenInBrowser();
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
          return;
        }
        reportMarkdownActionFailure(
          { operation: "open-file-in-browser", target: targetPath },
          result.cause,
        );
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Unable to open file in browser",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
      } catch (cause) {
        reportMarkdownActionFailure(
          { operation: "open-file-in-browser", target: targetPath },
          cause,
        );
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Unable to open file in browser",
            description: cause instanceof Error ? cause.message : "An error occurred.",
          }),
        );
      }
    })();
  }, [onOpenInBrowser, targetPath]);

  const handleRevealInFileManager = useCallback(() => {
    if (!onReveal) {
      return;
    }
    void (async () => {
      try {
        const result = await onReveal();
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
          return;
        }
        reportMarkdownActionFailure(
          { operation: "reveal-file-in-file-manager", target: targetPath },
          result.cause,
        );
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Unable to reveal file",
            description: error instanceof Error ? error.message : "An error occurred.",
          }),
        );
      } catch (cause) {
        reportMarkdownActionFailure(
          { operation: "reveal-file-in-file-manager", target: targetPath },
          cause,
        );
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Unable to reveal file",
            description: cause instanceof Error ? cause.message : "An error occurred.",
          }),
        );
      }
    })();
  }, [onReveal, targetPath]);

  const handleOpenWithDefaultApp = useCallback(() => {
    if (!onOpenWithDefaultApp) return;
    void (async () => {
      let failure: unknown;
      try {
        const result = await onOpenWithDefaultApp();
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
        reportMarkdownActionFailure(
          { operation: "open-file-in-default-app", target: targetPath },
          result.cause,
        );
        failure = squashAtomCommandFailure(result);
      } catch (cause) {
        reportMarkdownActionFailure(
          { operation: "open-file-in-default-app", target: targetPath },
          cause,
        );
        failure = cause;
      }
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Unable to open file",
          description: failure instanceof Error ? failure.message : "An error occurred.",
        }),
      );
    })();
  }, [onOpenWithDefaultApp, targetPath]);

  const handleCopy = useCallback(
    (value: string, title: string) => {
      if (typeof window === "undefined" || !navigator.clipboard?.writeText) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: `Failed to copy ${title.toLowerCase()}`,
            description: "Clipboard API unavailable.",
          }),
        );
        return;
      }

      void navigator.clipboard.writeText(exactPathText(value)).then(
        () => {
          toastManager.add({
            type: "success",
            title: `${title} copied`,
            description: value,
          });
        },
        (error) => {
          reportMarkdownActionFailure(
            { operation: "copy-file-path", target: targetPath, copyTarget: title },
            error,
          );
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: `Failed to copy ${title.toLowerCase()}`,
              description: error instanceof Error ? error.message : "An error occurred.",
            }),
          );
        },
      );
    },
    [targetPath],
  );

  const showFileContextMenu = useCallback(
    async (position: { x: number; y: number }) => {
      const api = readLocalApi();
      if (!api) return;

      try {
        const clicked = await api.contextMenu.show(
          [
            ...(onOpenMedia ? ([{ id: "preview-media", label: "Preview media" }] as const) : []),
            ...(onOpen ? ([{ id: "open", label: openInEditorMenuLabel }] as const) : []),
            ...(onOpenInBrowser
              ? ([{ id: "open-in-browser", label: "Open in integrated browser" }] as const)
              : []),
            ...(onOpenWithDefaultApp
              ? ([{ id: "open-default", label: "Open with default app" }] as const)
              : []),
            ...(onReveal && revealLabel ? ([{ id: "reveal", label: revealLabel }] as const) : []),
            ...(relativePath !== null
              ? ([{ id: "copy-relative", label: "Copy relative path" }] as const)
              : []),
            { id: "copy-full", label: "Copy full path" },
          ] as const,
          position,
        );

        // Copying a path needs no machine; every other item opens the file there.
        if (clicked !== "copy-relative" && clicked !== "copy-full" && saidOffline()) return;
        if (clicked === "preview-media") {
          onOpenMedia?.();
          return;
        }
        if (clicked === "open") {
          handleOpenInEditor();
          return;
        }
        if (clicked === "open-in-browser") {
          handleOpenInBrowser();
          return;
        }
        if (clicked === "open-default") {
          handleOpenWithDefaultApp();
          return;
        }
        if (clicked === "reveal") {
          handleRevealInFileManager();
          return;
        }
        if (clicked === "copy-relative" && relativePath !== null) {
          handleCopy(relativePath, "Relative path");
          return;
        }
        if (clicked === "copy-full") {
          handleCopy(targetPath, "Full path");
        }
      } catch (cause) {
        reportMarkdownActionFailure(
          { operation: "show-file-context-menu", target: targetPath },
          cause,
        );
      }
    },
    [
      handleCopy,
      handleOpenInBrowser,
      handleOpenInEditor,
      handleRevealInFileManager,
      handleOpenWithDefaultApp,
      onOpenInBrowser,
      onOpenMedia,
      onOpen,
      onOpenWithDefaultApp,
      onReveal,
      saidOffline,
      openInEditorMenuLabel,
      relativePath,
      revealLabel,
      targetPath,
    ],
  );

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const position =
        event.clientX === 0 && event.clientY === 0
          ? (() => {
              const bounds = event.currentTarget.getBoundingClientRect();
              return { x: bounds.left, y: bounds.bottom };
            })()
          : { x: event.clientX, y: event.clientY };
      void showFileContextMenu(position);
    },
    [showFileContextMenu],
  );

  const canOpenInEditor = onOpen !== undefined;
  const canOpenInBrowser = onOpenInBrowser !== undefined;
  const canOpenInPanel = canOpenFiles && Boolean(panelPath);
  const canOpenDocument = onOpenDocument !== undefined;
  const hasPrimaryAction = hasMarkdownFilePrimaryAction({
    canOpenInEditor,
    canOpenInBrowser,
    canOpenInPanel,
    canOpenMedia: onOpenMedia !== undefined,
    canOpenDocument,
  });
  const useBrowserPrimaryAction = shouldUseMarkdownFileBrowserPrimaryAction({
    iconPath,
    canOpenInEditor,
    canOpenInBrowser,
    canOpenInPanel,
    canOpenDocument,
  });

  // A file on another machine says which, and whether that machine is reachable.
  const chipLabel = machine
    ? `${label} · ${machine.offline ? `${machine.name}, offline` : `on ${machine.name}`}`
    : label;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          hasPrimaryAction ? (
            <ContextChip
              kind="mention"
              render={<a href={href} />}
              className={MARKDOWN_FILE_LINK_CLASS_NAME}
              data-markdown-copy={copyMarkdown}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (saidOffline()) return;
                if (onOpen && shouldOpenMarkdownFileLinkInEditor(event)) {
                  handleOpenInEditor();
                  return;
                }
                if (useBrowserPrimaryAction) {
                  handleOpenInBrowser();
                  return;
                }
                handleOpenInFilePreview();
              }}
              onContextMenu={handleContextMenu}
            >
              <FileTagChipContent path={iconPath} label={chipLabel} theme={theme} />
            </ContextChip>
          ) : (
            <ContextChip
              kind="mention"
              render={<button type="button" />}
              aria-label={`File options for ${label}`}
              aria-haspopup="menu"
              className={cn(MARKDOWN_FILE_LINK_CLASS_NAME, "select-text")}
              data-markdown-copy={copyMarkdown}
              onClick={handleContextMenu}
              onContextMenu={handleContextMenu}
            >
              <FileTagChipContent path={iconPath} label={chipLabel} theme={theme} />
            </ContextChip>
          )
        }
      />
      <TooltipPopup side="top" variant="code">
        {/* The full path: the chip already shows the shortened form, and a link
            to the workspace root collapses to a bare label that repeats it. */}
        <div className="overflow-x-auto whitespace-nowrap scrollbar-thumb-border/78 scrollbar-track-transparent [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border/78 [&::-webkit-scrollbar-track]:bg-transparent">
          {targetPath}
        </div>
        {machine ? (
          <div data-file-machine={machine.name}>
            {machine.offline
              ? `On ${machine.name}, which is offline now`
              : `On ${machine.name}, opened read-only from there`}
          </div>
        ) : null}
      </TooltipPopup>
    </Tooltip>
  );
}, areMarkdownFileLinkPropsEqual);

function areMarkdownFileLinkPropsEqual(
  previous: Readonly<MarkdownFileLinkProps>,
  next: Readonly<MarkdownFileLinkProps>,
): boolean {
  return (
    previous.href === next.href &&
    previous.targetPath === next.targetPath &&
    previous.iconPath === next.iconPath &&
    previous.relativePath === next.relativePath &&
    previous.panelPath === next.panelPath &&
    previous.line === next.line &&
    previous.label === next.label &&
    previous.copyMarkdown === next.copyMarkdown &&
    previous.theme === next.theme &&
    previous.canOpenFiles === next.canOpenFiles &&
    previous.onOpen === next.onOpen &&
    previous.onOpenInPanel === next.onOpenInPanel &&
    previous.openInEditorMenuLabel === next.openInEditorMenuLabel &&
    previous.onOpenInBrowser === next.onOpenInBrowser &&
    previous.onOpenMedia === next.onOpenMedia &&
    previous.onOpenDocument === next.onOpenDocument &&
    previous.onReveal === next.onReveal &&
    previous.revealLabel === next.revealLabel &&
    previous.onOpenWithDefaultApp === next.onOpenWithDefaultApp &&
    previous.machine?.name === next.machine?.name &&
    previous.machine?.offline === next.machine?.offline
  );
}

function useChatMarkdownState({
  text,
  references,
  cwd,
  threadRef,
  pullRequestPanelRef,
  environmentId: explicitEnvironmentId,
  systemSettingsEnvironmentId: explicitSystemSettingsEnvironmentId,
  onTaskListChange,
  isStreaming = false,
  skills = EMPTY_MARKDOWN_SKILLS,
  onUseArtifactTemplate,
  imageBaseDir,
  onImageExpand,
  renderContextReference,
  renderThreadLink,
  headingLevelOffset = 0,
  githubMedia = false,
  contextFolders = EMPTY_CONTEXT_FOLDERS,
}: ChatMarkdownProps & { references: ReturnType<typeof markdownFileReferences> }) {
  const { resolvedTheme } = useTheme();
  const [localMediaPreview, setLocalMediaPreview] = useState<ExpandedImagePreview | null>(null);
  const [documentTarget, setDocumentTarget] = useState<MarkdownDocumentTarget | null>(null);
  const [viewerTarget, setViewerTarget] = useState<MarkdownFileLinkMeta | null>(null);
  const markdownRef = useRef<HTMLDivElement>(null);
  // Media from a document already open in the viewer overlay goes in a
  // lightbox over it: taking the overlay would close that document, and the
  // preview with it.
  const [localMediaInViewer, setLocalMediaInViewer] = useState(false);
  const openLocalMedia = useCallback((preview: ExpandedImagePreview | null) => {
    setLocalMediaInViewer(
      markdownRef.current?.closest('[data-viewer-overlay-content="true"]') != null,
    );
    setLocalMediaPreview(preview);
  }, []);
  const expandMedia = onImageExpand ?? openLocalMedia;
  const mediaRequestId = useRef(0);
  useEffect(() => {
    setLocalMediaPreview(null);
    return () => {
      mediaRequestId.current += 1;
    };
  }, [threadRef?.environmentId, threadRef?.threadId, explicitEnvironmentId, cwd, imageBaseDir]);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const searchProjectEntries = useAtomQueryRunner(projectEnvironment.searchEntries, {
    reportFailure: false,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, {
    reportFailure: false,
  });
  const pullRequestLinking = usePullRequestLinking(threadRef?.environmentId);
  const environmentId = threadRef?.environmentId ?? explicitEnvironmentId ?? null;
  const systemSettingsEnvironmentId = explicitSystemSettingsEnvironmentId ?? environmentId;
  const canOperateHost = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateSystemSettingsHost = useEnvironmentScope(
    systemSettingsEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const remoteOpen = useRemoteOpenResolution(environmentId);
  const systemSettingsRemoteOpen = useRemoteOpenResolution(systemSettingsEnvironmentId);
  // Paths in a thread's messages are on that thread's machine; on another
  // machine than this one, chips name it and say when it is offline.
  const remoteFileMachine = useRemoteFileMachine(environmentId);
  const machineName = useMachineName(environmentId);
  const systemSettingsMachineName = useMachineName(systemSettingsEnvironmentId);
  const canUseShellActions =
    canOperateHost &&
    canUseMarkdownFileShellActions(environmentId, remoteOpen.state.mode, remoteOpen.isResolved);
  const canUseSystemSettingsShellActions =
    canOperateSystemSettingsHost &&
    canUseMarkdownFileShellActions(
      systemSettingsEnvironmentId,
      systemSettingsRemoteOpen.state.mode,
      systemSettingsRemoteOpen.isResolved,
    );
  const preparedConnection = usePreparedConnection(environmentId);
  const openMarkdownMedia = useCallback(
    (
      source: string,
      resolvedFilePath?: string,
      clickedImage?: HTMLImageElement | null,
      resolvedFileRelative?: boolean,
    ) => {
      const requestId = ++mediaRequestId.current;
      void resolveMarkdownMediaPreview({
        source,
        resolvedFilePath,
        resolvedFileRelative,
        cwd,
        threadRef,
        environmentId,
        httpBaseUrl:
          preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : undefined,
        createAssetUrl,
        onOpenFile: (() => {
          const targetEnvironmentId = threadRef?.environmentId ?? environmentId;
          if (targetEnvironmentId === null) return undefined;
          return (path: string) =>
            openFileInFront({
              environmentId: targetEnvironmentId,
              threadRef: threadRef ?? null,
              cwd: cwd ?? "",
              path,
              line: undefined,
            });
        })(),
      }).then(
        (preview) => {
          if (preview && mediaRequestId.current === requestId) {
            const selected = preview.images[preview.index];
            expandMedia(
              selected && selected.type !== "video" && markdownRef.current
                ? markdownImageGallery(clickedImage ?? markdownRef.current, selected)
                : preview,
            );
          }
        },
        (error: unknown) => {
          if (mediaRequestId.current !== requestId) return;
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Media unavailable",
              description:
                error instanceof Error
                  ? error.message
                  : "The file could not be loaded. It may have been moved or deleted.",
            }),
          );
        },
      );
    },
    [createAssetUrl, cwd, environmentId, expandMedia, preparedConnection, threadRef],
  );
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const projects = useProjects();
  const availableEditors = serverConfig?.availableEditors ?? [];
  const [preferredEditor] = usePreferredEditor(availableEditors);
  const preferredEditorMenuLabel = openInEditorMenuLabel(preferredEditor);
  const openInPreferredEditor = useOpenInPreferredEditor(environmentId, availableEditors);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, {
    reportFailure: false,
  });
  const revealInFileManagerLabel =
    environmentId !== null &&
    serverConfig?.shellRevealInFileManager === true &&
    serverConfig.availableEditors.includes("file-manager")
      ? serverConfig.shellRevealInFileManagerKind === undefined
        ? revealInFileExplorerLabelForOs(serverConfig.environment.platform.os)
        : revealInFileExplorerLabelForKind(serverConfig.shellRevealInFileManagerKind)
      : undefined;
  const revealFileInFileManager = useCallback(
    (filePath: string) => {
      if (environmentId === null) {
        return Promise.resolve(
          AsyncResult.failure<void, PreferredEditorEnvironmentRequiredError>(
            Cause.fail(new PreferredEditorEnvironmentRequiredError({ targetPath: filePath })),
          ),
        );
      }
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        return Promise.resolve(
          AsyncResult.failure<void, Error>(
            Cause.fail(new Error("This connection cannot reveal files on this environment.")),
          ),
        );
      }
      return openInEditor({
        environmentId,
        input: { cwd: filePath, editor: "file-manager", reveal: true },
      });
    },
    [environmentId, openInEditor],
  );
  // A file opens in the app its machine uses for its type.
  const openFileWithDefaultApp = useCallback(
    (filePath: string) =>
      openInEditor({
        environmentId: environmentId!,
        input: { cwd: filePath, editor: "file-manager" },
      }),
    [environmentId, openInEditor],
  );
  const canOpenWithDefaultApp =
    canUseShellActions &&
    environmentId !== null &&
    serverConfig?.availableEditors.includes("file-manager") === true;
  // A folder opens in the file manager; where the host cannot open one, its
  // path is copied so it can still be found.
  const openFolder = useCallback(
    async (folderPath: string): Promise<AtomCommandResult<unknown, unknown>> => {
      if (
        environmentId !== null &&
        readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      ) {
        return openInEditor({
          environmentId,
          input: { cwd: folderPath, editor: "file-manager" },
        });
      }
      await writeTextToClipboard(folderPath, "folder path");
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: "Folder path copied",
          description: folderPath,
        }),
      );
      return AsyncResult.success(undefined);
    },
    [environmentId, openInEditor],
  );
  const diffThemeName = resolveDiffThemeName(resolvedTheme);
  const authoredMarkdownFileLinks = useMemo(() => {
    const metaByHref = new Map<
      string,
      NonNullable<ReturnType<typeof resolveMarkdownFileLinkMeta>>
    >();
    for (const href of extractMarkdownLinkHrefs(renderCodexFileCitationsAsMarkdown(text))) {
      if (parseComposerContextHref(href)) continue;
      const normalizedHref = normalizeMarkdownLinkHrefKey(href);
      if (metaByHref.has(normalizedHref)) continue;
      const meta = resolveMarkdownFileLinkMeta(normalizedHref, cwd, imageBaseDir ?? cwd);
      if (meta) {
        metaByHref.set(normalizedHref, meta);
      }
    }
    return metaByHref;
  }, [cwd, imageBaseDir, text]);
  const markdownFileLinkMetaByHref = useExistingFileLinks(
    authoredMarkdownFileLinks,
    environmentId,
    cwd,
  );
  const authoredInlineCodeFileLinks = useMemo(
    () =>
      resolveFileReferences<string | number>(
        [...references.inline, ...references.paths],
        cwd,
        imageBaseDir ?? cwd,
        contextFolders,
      ),
    [contextFolders, cwd, imageBaseDir, references],
  );
  const inlineFileLinks = useExistingFileLinks(authoredInlineCodeFileLinks, environmentId, cwd);
  // A bare name (`llms.txt`) links only once the thread's machine has it.
  const confirmedInlineCodeFileLinks = useMemo(
    () => confirmedFileLinks(inlineFileLinks),
    [inlineFileLinks],
  );
  // The message's file links in the order it names them, for the viewer.
  const viewerLinks = useMemo(
    () =>
      [
        ...[...markdownFileLinkMetaByHref.values()].map(
          (meta) => [text.indexOf(meta.basename), meta] as const,
        ),
        // Shorthand stands for its files, in the order it names them.
        ...[...confirmedInlineCodeFileLinks].flatMap(([key, meta]) => {
          const at = typeof key === "number" ? references.inline[key]!.offset : text.indexOf(key);
          return (meta.expansions ?? (meta.glob ? [] : [meta])).map((file) => [at, file] as const);
        }),
      ]
        .toSorted((left, right) => left[0] - right[0])
        .map(([, meta]) => meta),
    [confirmedInlineCodeFileLinks, markdownFileLinkMetaByHref, references.inline, text],
  );
  const fileLinkParentSuffixByPath = useMemo(() => {
    const filePaths = [
      ...[...markdownFileLinkMetaByHref.values()].map((meta) => meta.filePath),
      ...[...confirmedInlineCodeFileLinks.values()].map((meta) => meta.filePath),
    ];
    return buildFileLinkParentSuffixByPath(filePaths);
  }, [confirmedInlineCodeFileLinks, markdownFileLinkMetaByHref]);
  const markdownUrlTransform = useCallback((href: string) => {
    if (parseAssistantCitationHref(href)) return href;
    if (parseComposerContextHref(href)) return href;
    if (parseAllowlistedSystemSettingsHref(href) !== null) return href;
    // Every thread link renders as a chip below; one that names no thread says so.
    if (href.startsWith(STUDIO_THREAD_HREF_PREFIX)) return href;
    if (isWindowsDrivePathHref(href)) return href;
    return rewriteMarkdownFileUriHref(href) ?? defaultUrlTransform(href);
  }, []);
  // Re-emit highlighted content as markdown so copying out of the rendered
  // view keeps links, emphasis, lists, and code fences intact.
  const handleCopy = useCallback((event: ReactClipboardEvent<HTMLDivElement>) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !event.clipboardData) return;
    const payload = chatMarkdownClipboardPayload(selection);
    if (!payload) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", payload.text);
    const fragment = event.clipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME);
    event.clipboardData.setData(
      "text/html",
      fragment
        ? encodeComposerContextClipboardHtml(payload.text, fragment, payload.html)
        : payload.html,
    );
  }, []);
  const openChangeRequestLink = useOpenChangeRequestLink(threadRef, pullRequestPanelRef);
  const openDeferredMarkdownLink = useOpenLink(threadRef);
  // Subscribed rather than read at click time: the anchor has to decide
  // synchronously whether to intercept its `_blank`, and a subscription is what
  // makes a persisted "app" apply once settings hydrate after launch.
  const linkTargetPreference = useClientSettings((settings) => settings.browserLinkTarget);
  const resolveThreadPullRequest = useCallback(
    (href: string): (ThreadPullRequestKey & { readonly url: string }) | null => {
      if (
        threadRef === undefined ||
        readThreadShell(threadRef) === null ||
        !pullRequestLinking.canLink(href)
      )
        return null;
      const parsed = parseChangeRequestUrl(href);
      return parsed === null ? null : { ...parsed, url: href };
    },
    [pullRequestLinking, threadRef],
  );
  const linkedThreadPullRequestFor = useCallback(
    (href: string) => {
      if (threadRef === undefined || !pullRequestLinking.isLinked(readThreadShell(threadRef), href))
        return null;
      const parsed = parseChangeRequestUrl(href);
      return parsed === null ? null : { ...parsed, url: href };
    },
    [pullRequestLinking, threadRef],
  );
  const updateThreadPullRequestLink = useCallback(
    async (href: string, linked: boolean) => {
      if (threadRef === undefined || (!linked && linkedThreadPullRequestFor(href) === null)) return;
      if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
      await pullRequestLinking.changeLink(threadRef, href, linked);
    },
    [linkedThreadPullRequestFor, pullRequestLinking, threadRef],
  );
  const openExternalLinkInPreview = useCallback(
    (url: string) => {
      if (!threadRef || !canOperatePreview) {
        return Promise.resolve(
          AsyncResult.failure<void, BrowserPreviewUnavailableError>(
            Cause.fail(
              new BrowserPreviewUnavailableError({
                message: "Preview access is unavailable for this client.",
              }),
            ),
          ),
        );
      }
      return openUrlInPreview({ threadRef, url, openPreview }).then((result) => {
        if (result._tag === "Success") recordVisitForThread(threadRef, url);
        else if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          if (error instanceof BrowserSettingsReadError) {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: "Unable to open link in browser",
                description: error.message,
              }),
            );
          }
        }
        return result;
      });
    },
    [canOperatePreview, openPreview, threadRef],
  );
  const openMarkdownFileInPreview = useCallback(
    (path: string) => {
      if (!threadRef || !canOperatePreview || preparedConnection._tag === "None") {
        return Promise.resolve(
          AsyncResult.failure<void, BrowserPreviewUnavailableError>(
            Cause.fail(
              new BrowserPreviewUnavailableError({
                message: "Environment is not connected.",
              }),
            ),
          ),
        );
      }
      return openFileInPreview({
        threadRef,
        filePath: path,
        workspaceRoot: cwd,
        httpBaseUrl: preparedConnection.value.httpBaseUrl,
        createAssetUrl,
        openPreview,
      });
    },
    [canOperatePreview, createAssetUrl, cwd, openPreview, preparedConnection, threadRef],
  );
  const findWorkspaceBasenameMatch = useCallback(
    async (workspaceRelativePath: string) => {
      if (
        !cwd ||
        environmentId === null ||
        !readEnvironmentScope(environmentId, AuthFilesystemReadScope) ||
        !needsWorkspaceBasenameLookup(workspaceRelativePath)
      ) {
        return null;
      }
      const result = await searchProjectEntries({
        environmentId,
        input: {
          cwd,
          query: workspaceRelativePath,
          limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
          kind: "file",
        },
      });
      return result._tag === "Success"
        ? pickWorkspaceBasenameMatch(workspaceRelativePath, result.value.entries)
        : null;
    },
    [cwd, environmentId, searchProjectEntries],
  );
  // Inside the viewer overlay, files open in the overlay, in the viewer's
  // place, rather than in the side panel behind it or as another viewer.
  const inViewerOverlay = use(InViewerOverlay);
  // Where a file link opens from: the thread, or the owning environment when
  // rendered outside a thread (Library, coordinator messages, project plan/memory).
  const fileOpensFrom = useMemo(
    () =>
      threadRef
        ? { environmentId: threadRef.environmentId, threadRef }
        : environmentId !== null
          ? { environmentId, threadRef: null }
          : null,
    [environmentId, threadRef],
  );
  // A bare filename resolves to the workspace root, which is rarely where the
  // file is, so ask the index before opening. Absolute host paths open as-is.
  const openFileInPanel = useCallback(
    (panelPath: string, line: number | undefined) => {
      if (fileOpensFrom === null) return;
      // Claimed on every open so a synchronous one supersedes a lookup already
      // in flight.
      const isLatestLookup = claimWorkspaceBasenameLookup();
      const openAt = (path: string) => {
        const hostPath = cwd && !isAbsolutePath(path) ? resolvePathLinkTarget(path, cwd) : path;
        const opened = openFileInFront({
          ...fileOpensFrom,
          cwd: cwd ?? "",
          path,
          line,
          ...(canUseShellActions
            ? { openInEditor: () => void openInPreferredEditor(hostPath) }
            : {}),
          ...(canUseShellActions && revealInFileManagerLabel !== undefined
            ? {
                reveal: () => void revealFileInFileManager(hostPath),
                revealLabel: revealInFileManagerLabel,
              }
            : {}),
        });
        if (!opened && canUseShellActions) {
          void openInPreferredEditor(hostPath);
        }
      };
      if (!cwd || !needsWorkspaceBasenameLookup(panelPath)) {
        openAt(panelPath);
        return;
      }
      void (async () => {
        const match = await findWorkspaceBasenameMatch(panelPath);
        if (!isLatestLookup()) return;
        openAt(match ?? panelPath);
      })();
    },
    [
      canUseShellActions,
      cwd,
      fileOpensFrom,
      findWorkspaceBasenameMatch,
      openInPreferredEditor,
      revealFileInFileManager,
      revealInFileManagerLabel,
    ],
  );
  const revealMarkdownFileInFileManager = useCallback(
    async (fileLinkMeta: MarkdownFileLinkMeta) => {
      const workspaceRelativePath = fileLinkMeta.workspaceRelativePath;
      const match = workspaceRelativePath
        ? await findWorkspaceBasenameMatch(workspaceRelativePath)
        : null;
      const filePath = match && cwd ? resolvePathLinkTarget(match, cwd) : fileLinkMeta.filePath;
      return revealFileInFileManager(filePath);
    },
    [cwd, findWorkspaceBasenameMatch, revealFileInFileManager],
  );
  // A file found nowhere still gets an answer: every place that was looked
  // in, beside the report or in a notice, never an empty viewer.
  const showUnresolvedFile = useCallback(
    (meta: MarkdownFileLinkMeta, from: Pick<ViewerFileTarget, "environmentId" | "threadRef">) => {
      const tried = meta.unresolved ?? [meta.filePath];
      if (viewerOverlayInFront()) {
        openFileInFront({
          ...from,
          cwd: cwd ?? "",
          path: meta.filePath,
          line: meta.line,
          tried,
        });
        return;
      }
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: machineName
            ? `File not found on ${machineName}`
            : `${meta.basename} was not found`,
          description: `Looked in:\n${tried.join("\n")}`,
        }),
      );
    },
    [cwd, machineName],
  );
  const fileLinkChip = useCallback(
    (
      fileLinkMeta: MarkdownFileLinkMeta,
      copyMarkdown: string,
      mediaSource?: string,
      bareName = false,
    ) => {
      const parentSuffix = fileLinkParentSuffixByPath.get(
        fileLinkMeta.filePath.replaceAll("\\", "/"),
      );
      const labelParts = [fileLinkMeta.basename];
      if (typeof parentSuffix === "string" && parentSuffix.length > 0) {
        labelParts.push(parentSuffix);
      }
      if (fileLinkMeta.line) {
        labelParts.push(
          `L${fileLinkMeta.line}${fileLinkMeta.column ? `:C${fileLinkMeta.column}` : ""}${fileLinkMeta.endLine ? `–${fileLinkMeta.endLine}` : ""}`,
        );
      }
      const label = fileLinkMeta.label ?? labelParts.join(" · ");
      // A settled candidate path replaces the authored one.
      const mediaPath = fileLinkMeta.filePath;
      // An extensionless path the host has not settled yet opens in the file
      // manager too: a folder shows, and a file opens in its default app.
      const isDirectory = mayBeDirectory(fileLinkMeta);
      // A file opens in the app's viewer overlay: markdown as a document, the
      // rest with the message's other files a step away. Inside a report
      // reader its file pane shows it instead.
      const opensInViewer =
        !isDirectory &&
        !inViewerOverlay &&
        threadRef !== undefined &&
        isAbsolutePath(fileLinkMeta.filePath);
      const isMarkdownDocument =
        opensInViewer && MARKDOWN_DOCUMENT_PATTERN.test(fileLinkMeta.basename);
      const canPreviewMedia =
        !isDirectory &&
        mediaMimeTypeFromExtension(
          fileLinkMeta.basename.slice(fileLinkMeta.basename.lastIndexOf(".")),
        ) !== null;
      // Media outside the workspace keeps the expanded preview; other host
      // files (a report in a temp dir) open read-only in the files panel.
      const panelPath = isDirectory
        ? null
        : (fileLinkMeta.workspaceRelativePath ??
          (!canPreviewMedia && isAbsolutePath(fileLinkMeta.filePath)
            ? fileLinkMeta.filePath
            : null));

      return (
        <MarkdownFileLink
          href={fileLinkMeta.targetPath}
          targetPath={fileLinkMeta.targetPath}
          iconPath={fileLinkMeta.filePath}
          // A file outside the workspace has no relative path: its display
          // falls back to the full path, so copying it would repeat that.
          relativePath={
            fileLinkMeta.workspaceRelativePath !== null || !isAbsolutePath(fileLinkMeta.filePath)
              ? fileLinkMeta.displayPath
              : null
          }
          panelPath={panelPath}
          line={fileLinkMeta.line}
          label={label}
          copyMarkdown={copyMarkdown}
          theme={resolvedTheme}
          // Media needs a thread's media viewer; the file pane would read it as text.
          canOpenFiles={fileOpensFrom !== null && (threadRef !== undefined || !canPreviewMedia)}
          {...(isDirectory
            ? { onOpen: openFolder }
            : canUseShellActions
              ? { onOpen: openInPreferredEditor }
              : {})}
          onOpenInPanel={openFileInPanel}
          onOpenDocument={
            fileLinkMeta.unresolved && fileOpensFrom
              ? () => showUnresolvedFile(fileLinkMeta, fileOpensFrom)
              : bareName &&
                  threadRef &&
                  fileLinkMeta.line !== undefined &&
                  MARKDOWN_DOCUMENT_PATTERN.test(fileLinkMeta.basename)
                ? () => {
                    // Both rendered Markdown readers lack source lines. The file
                    // panel reveals a line even when rendered view is preferred.
                    claimWorkspaceBasenameLookup();
                    stepOutOfViewerOverlay();
                    useRightPanelStore
                      .getState()
                      .openFile(
                        threadRef,
                        fileLinkMeta.workspaceRelativePath ?? fileLinkMeta.filePath,
                        fileLinkMeta.line,
                      );
                  }
                : isMarkdownDocument
                  ? () => setDocumentTarget({ path: fileLinkMeta.filePath })
                  : opensInViewer
                    ? () => setViewerTarget(fileLinkMeta)
                    : undefined
          }
          onOpenMedia={
            environmentId !== null && canPreviewMedia
              ? () =>
                  openMarkdownMedia(
                    mediaPath,
                    fileLinkMeta.filePath,
                    null,
                    // The settled path is absolute; what the message wrote says whose file it is.
                    mediaSource !== undefined && isWorkspaceRelativeMediaSource(mediaSource),
                  )
              : undefined
          }
          openInEditorMenuLabel={preferredEditorMenuLabel}
          onReveal={
            canUseShellActions && revealInFileManagerLabel !== undefined
              ? () => revealMarkdownFileInFileManager(fileLinkMeta)
              : undefined
          }
          revealLabel={revealInFileManagerLabel}
          onOpenWithDefaultApp={
            canOpenWithDefaultApp && !isDirectory
              ? () => openFileWithDefaultApp(fileLinkMeta.filePath)
              : undefined
          }
          machine={remoteFileMachine}
          onOpenInBrowser={
            threadRef &&
            !isDirectory &&
            !inViewerOverlay &&
            canOperatePreview &&
            isPreviewAvailableFor(threadRef.environmentId) &&
            isBrowserPreviewFile(fileLinkMeta.filePath)
              ? () => openMarkdownFileInPreview(fileLinkMeta.filePath)
              : undefined
          }
        />
      );
    },
    [
      canUseShellActions,
      canOperatePreview,
      canOpenWithDefaultApp,
      cwd,
      environmentId,
      fileLinkParentSuffixByPath,
      openFileWithDefaultApp,
      remoteFileMachine,
      fileOpensFrom,
      openFileInPanel,
      openFolder,
      openInPreferredEditor,
      setDocumentTarget,
      setViewerTarget,
      showUnresolvedFile,
      openMarkdownFileInPreview,
      openMarkdownMedia,
      preferredEditorMenuLabel,
      inViewerOverlay,
      resolvedTheme,
      revealInFileManagerLabel,
      revealMarkdownFileInFileManager,
      threadRef,
    ],
  );

  const startFileDrag =
    canUseShellActions && typeof window !== "undefined"
      ? window.desktopBridge?.startFileDrag
      : undefined;
  const canOpenLocalMacSystemSettings =
    (systemSettingsEnvironmentId === null
      ? canOperateSystemSettingsHost
      : canUseSystemSettingsShellActions) &&
    isElectron &&
    typeof navigator !== "undefined" &&
    isMacPlatform(navigator.platform) &&
    readLocalApi() !== undefined;
  const componentState = useMemo(
    () => ({
      canOperateHost,
      canOpenLocalMacSystemSettings,
      machineName: systemSettingsMachineName,
      startFileDrag,
      canOperatePreview,
      cwd,
      diffThemeName,
      environmentId,
      expandMedia,
      fileLinkChip,
      githubMedia,
      renderContextReference,
      renderThreadLink,
      headingLevelOffset,
      imageBaseDir,
      inlineFileLinks,
      inlineReferences: references.inline,
      isStreaming,
      linkTargetPreference,
      markdownFileLinkMetaByHref,
      onTaskListChange,
      onUseArtifactTemplate,
      openChangeRequestLink,
      openDeferredMarkdownLink,
      openExternalLinkInPreview,
      openMarkdownMedia,
      projects,
      linkedThreadPullRequestFor,
      resolveThreadPullRequest,
      resolvedTheme,
      serverConfig,
      skills,
      text,
      threadRef,
      updateThreadPullRequestLink,
    }),
    [
      canOperateHost,
      canOpenLocalMacSystemSettings,
      systemSettingsMachineName,
      startFileDrag,
      canOperatePreview,
      cwd,
      diffThemeName,
      environmentId,
      expandMedia,
      fileLinkChip,
      githubMedia,
      renderContextReference,
      renderThreadLink,
      headingLevelOffset,
      imageBaseDir,
      inlineFileLinks,
      references.inline,
      isStreaming,
      linkTargetPreference,
      markdownFileLinkMetaByHref,
      onTaskListChange,
      onUseArtifactTemplate,
      openChangeRequestLink,
      openDeferredMarkdownLink,
      openExternalLinkInPreview,
      openMarkdownMedia,
      projects,
      linkedThreadPullRequestFor,
      resolveThreadPullRequest,
      resolvedTheme,
      serverConfig,
      skills,
      text,
      threadRef,
      updateThreadPullRequestLink,
    ],
  );
  return {
    componentState,
    handleCopy,
    markdownRef,
    markdownUrlTransform,
    localMediaPreview,
    localMediaInViewer,
    setLocalMediaPreview,
    documentTarget,
    setDocumentTarget,
    viewerTarget,
    setViewerTarget,
    viewerLinks,
    openFileInPanel,
    openFolder,
  };
}

const ChatMarkdownRendererContext = React.createContext<
  ReturnType<typeof useChatMarkdownState>["componentState"]
>(null!);

// Screen readers take a heading's level from its tag, which would let a `#` in a
// message outrank the heading placed above it. Override only the exposed level:
// the tag keeps driving the stylesheet and copy-as-markdown.
function markdownHeadingRenderer(level: 1 | 2 | 3 | 4 | 5 | 6) {
  const Tag = `h${level}` as const;
  return function MarkdownHeading({
    node: _node,
    ...props
  }: ComponentProps<typeof Tag> & ReactMarkdownExtraProps) {
    const { headingLevelOffset } = use(ChatMarkdownRendererContext);
    return (
      <Tag
        {...props}
        aria-level={headingLevelOffset > 0 ? Math.min(level + headingLevelOffset, 6) : undefined}
      />
    );
  };
}

// Keep component types stable when streaming changes the message state.
const CHAT_MARKDOWN_COMPONENTS = {
  h1: markdownHeadingRenderer(1),
  h2: markdownHeadingRenderer(2),
  h3: markdownHeadingRenderer(3),
  h4: markdownHeadingRenderer(4),
  h5: markdownHeadingRenderer(5),
  h6: markdownHeadingRenderer(6),
  div: function MarkdownDiv({ node, children, ...props }) {
    const { onUseArtifactTemplate } = use(ChatMarkdownRendererContext);
    const artifactTemplate = artifactTemplateFromHastProperties(node?.properties);
    if (artifactTemplate) {
      return (
        <CodexArtifactTemplateCard template={artifactTemplate} onUse={onUseArtifactTemplate} />
      );
    }
    return <div {...props}>{children}</div>;
  },
  p: function MarkdownParagraph({ node: _node, children, ...props }) {
    const { skills } = use(ChatMarkdownRendererContext);
    return <p {...props}>{renderSkillInlineMarkdownChildren(children, skills)}</p>;
  },
  blockquote: function MarkdownBlockquote({ node: _node, children, ...props }) {
    const alert =
      GITHUB_ALERT_PRESENTATIONS[String((props as Record<string, unknown>)["data-alert"] ?? "")];
    if (!alert) {
      return <blockquote {...props}>{children}</blockquote>;
    }
    // Not a <blockquote>: the stylesheet mutes those, and an alert's body is ordinary
    // text under a colored title — which is how the host renders it.
    return (
      <div role="note" className={cn("my-1 border-l-2 pl-3", alert.borderClassName)}>
        <p className={cn("flex items-center gap-1.5 font-medium", alert.titleClassName)}>
          <alert.Icon aria-hidden className="size-3.5 shrink-0" />
          {alert.label}
        </p>
        {children}
      </div>
    );
  },
  ol: function MarkdownOrderedList({ node, start, style, ...props }) {
    const itemCount =
      node?.children?.filter((child) => child.type === "element" && child.tagName === "li")
        .length ?? 0;
    const gutterStyle = orderedListGutterStyle(itemCount, start);
    return (
      <ol {...props} start={start} style={gutterStyle ? { ...style, ...gutterStyle } : style} />
    );
  },
  li: function MarkdownListItem({ node, children, ...props }) {
    const { text, skills } = use(ChatMarkdownRendererContext);
    const listItemStart = node?.position?.start.offset;
    const markerOffset =
      typeof listItemStart === "number" ? findTaskListMarkerOffset(text, listItemStart) : null;
    return (
      <li {...props} data-task-marker-offset={markerOffset ?? undefined}>
        {renderSkillInlineMarkdownChildren(children, skills)}
      </li>
    );
  },
  input: function MarkdownInput({ node: _node, type, checked, disabled: _disabled, ...props }) {
    const { onTaskListChange } = use(ChatMarkdownRendererContext);
    if (type !== "checkbox" || !onTaskListChange) {
      return (
        <input
          {...props}
          type={type}
          checked={checked}
          disabled={_disabled}
          readOnly={type === "checkbox"}
        />
      );
    }
    return (
      <input
        {...props}
        type="checkbox"
        name="markdown-task"
        aria-label="Toggle task"
        checked={checked}
        onChange={(event) => {
          const markerOffset = Number(event.currentTarget.closest("li")?.dataset.taskMarkerOffset);
          if (!Number.isSafeInteger(markerOffset)) return;
          onTaskListChange({ markerOffset, checked: event.currentTarget.checked });
        }}
      />
    );
  },
  a: function MarkdownAnchor({ node, href, children, title: _title, ...props }) {
    const {
      canOperateHost,
      canOpenLocalMacSystemSettings,
      machineName,
      canOperatePreview,
      cwd,
      environmentId,
      imageBaseDir,
      markdownFileLinkMetaByHref,
      threadRef,
      openMarkdownMedia,
      openChangeRequestLink,
      openDeferredMarkdownLink,
      linkTargetPreference,
      openExternalLinkInPreview,
      projects,
      linkedThreadPullRequestFor,
      resolveThreadPullRequest,
      serverConfig,
      updateThreadPullRequestLink,
      fileLinkChip,
      renderContextReference,
      renderThreadLink,
      text,
    } = use(ChatMarkdownRendererContext);
    const citation = href ? parseAssistantCitationHref(href) : null;
    if (citation) return <AssistantCitationChip citation={citation} />;
    const contextReference = href ? parseComposerContextHref(href) : null;
    if (contextReference) {
      const label = hastPlainTextDeep(node) || contextReference.contextId;
      return renderContextReference ? (
        renderContextReference({ ...contextReference, label })
      ) : (
        <span>{label}</span>
      );
    }
    // A coordinator's link to a thread opens like a thread chip. The caller may render
    // its own threads (the project page opens them in its pane); any other link resolves
    // against this machine's threads, and one that names none says so.
    const studioThread = href ? parseStudioThreadHref(href) : null;
    if (studioThread !== null) {
      const label = hastPlainTextDeep(node) || studioThread[0]!;
      const custom = renderThreadLink?.({ candidates: studioThread, label }) ?? null;
      return custom !== null ? (
        custom
      ) : (
        <StudioThreadLink environmentId={environmentId} candidates={studioThread} label={label} />
      );
    }
    // A worker on another machine: `studio://thread/<environment>/<thread>` opens
    // there when this browser is connected to that machine.
    const otherMachine = href ? parseStudioThreadTarget(href) : null;
    if (otherMachine?.environmentId && looksLikeEnvironmentId(otherMachine.environmentId)) {
      const label = hastPlainTextDeep(node) || otherMachine.candidates[0]!;
      return (
        <StudioThreadLink
          environmentId={otherMachine.environmentId as EnvironmentId}
          candidates={otherMachine.candidates}
          label={label}
          linkedEnvironment
        />
      );
    }
    // A thread link that is not one safe ID segment (`CI/CD`, `id#latest`, empty) names
    // no thread; never let it fall through to an empty `<a href="">`.
    if (href?.startsWith(STUDIO_THREAD_HREF_PREFIX))
      return <DeadThreadLinkChip label={hastPlainTextDeep(node) || "Thread"} reason="missing" />;
    const systemSettingsLink = href ? parseAllowlistedSystemSettingsHref(href) : null;
    if (systemSettingsLink !== null) {
      const label = hastPlainTextDeep(node) || `Open ${systemSettingsLink.macPath}`;
      if (canOpenLocalMacSystemSettings) {
        return (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 align-baseline text-xs font-medium text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:bg-primary/10 hover:decoration-primary cursor-pointer"
                  data-system-settings-pane={systemSettingsLink.pane}
                  onClick={() => {
                    void readLocalApi()?.shell.openSystemSettings(systemSettingsLink.pane);
                  }}
                >
                  {label}
                </button>
              }
            />
            <TooltipPopup>{systemSettingsLink.macPath}</TooltipPopup>
          </Tooltip>
        );
      }
      const unavailableHint = machineName
        ? `Open on ${machineName}: ${systemSettingsLink.macPath}`
        : `Open on macOS: ${systemSettingsLink.macPath}`;
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                className="inline-flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 align-baseline text-xs font-medium text-muted-foreground"
                data-system-settings-pane={systemSettingsLink.pane}
                data-system-settings-unavailable="true"
              >
                {label}
              </span>
            }
          />
          <TooltipPopup>{unavailableHint}</TooltipPopup>
        </Tooltip>
      );
    }
    const normalizedHref = href ? normalizeMarkdownLinkHrefKey(href) : "";
    const fileLinkMeta = normalizedHref
      ? (markdownFileLinkMetaByHref.get(normalizedHref) ??
        resolveMarkdownFileLinkMeta(normalizedHref, cwd, imageBaseDir ?? cwd))
      : null;
    // A page on a provider's site (a claude.ai artifact, a ChatGPT share) is not one
    // of the project's reports: a neutral chip says so and offers to save it here.
    const hostedDocument = fileLinkMeta ? null : providerHostedDocument(href);
    if (hostedDocument !== null) {
      const text = hastPlainTextDeep(node).trim();
      // A bare pasted URL names nothing; say what kind of page it is.
      const label =
        text.length === 0 || text === href ? providerHostedDocumentNoun(hostedDocument) : text;
      return (
        <OutsideDocumentLink
          document={hostedDocument}
          label={label}
          copyMarkdown={providerHostedDocumentMarkdown(hostedDocument, label)}
          onSaveToProject={
            threadRef
              ? () => draftOutsideDocumentImport(threadRef, hostedDocument, label)
              : undefined
          }
          onOpen={() => {
            const api = readLocalApi();
            if (api) void api.shell.openExternal(hostedDocument.url);
            else window.open(hostedDocument.url, "_blank", "noopener,noreferrer");
          }}
          onCopy={() => void writeTextToClipboard(hostedDocument.url, "link")}
        />
      );
    }
    if (!fileLinkMeta) {
      const faviconHost = resolveExternalWebLinkHost(href);
      const pullRequestAutolink = String(
        (props as Record<string, unknown>)["data-pull-request-autolink"] ?? "",
      );
      const pullRequestCopy =
        pullRequestAutolink === "commit"
          ? /\/commit\/([0-9a-f]{40})$/iu.exec(href ?? "")?.[1]
          : pullRequestAutolink === "reference"
            ? plainHastText(node)
            : undefined;
      const isPullRequestAutolink = pullRequestCopy !== undefined;
      const confirmBeforeOpen = pullRequestAutolink === "reference";
      const pullRequestCandidateUrl =
        confirmBeforeOpen && href ? pullRequestCandidateUrlFromReferenceAutolink(href) : href;
      const pullRequestPreviewTarget = pullRequestCandidateUrl
        ? resolvePullRequestPreviewTarget({
            environmentId,
            projects,
            pullRequestsEnabled: serverConfig?.environment.capabilities.pullRequests === true,
            url: pullRequestCandidateUrl,
          })
        : null;
      const isSameDocumentLink = href?.startsWith("#") ?? false;
      const onClick = props.onClick;
      const canOpenInPreview =
        canOperatePreview && Boolean(threadRef && isPreviewAvailableFor(threadRef.environmentId));
      const linkChildren = <MarkdownLinkContext value>{children}</MarkdownLinkContext>;
      const link = (
        <a
          {...props}
          className={cn(props.className, pullRequestAutolink === "commit" && "font-mono")}
          data-markdown-copy={pullRequestCopy}
          href={href}
          target={isSameDocumentLink ? undefined : "_blank"}
          rel={isSameDocumentLink ? undefined : "noopener noreferrer"}
          onClick={(event) => {
            onClick?.(event);
            if (isSameDocumentLink && href) {
              handleMarkdownFragmentClick(event, href);
              return;
            }
            if (
              href &&
              faviconHost !== null &&
              mediaKindFromPath(href) !== null &&
              !event.defaultPrevented &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              event.stopPropagation();
              openMarkdownMedia(
                href,
                undefined,
                event.target instanceof HTMLImageElement
                  ? event.target
                  : event.currentTarget.querySelector("img"),
              );
              return;
            }
            // A link to a change request in a workspace project opens beside the
            // conversation instead of in a browser: it is the thing being talked about, and
            // the panel it opens offers the browser as one of its actions.
            if (
              !href ||
              openChangeRequestLink(event, href, undefined, environmentId ?? undefined)
            ) {
              return;
            }
            // Anything else follows the "Open links in" setting. The system browser
            // keeps the `_blank` the shell already handles; the in-app browser needs
            // the click intercepted here. A modifier click is the way out of the
            // in-app default, so it is left to the shell too.
            if (
              event.defaultPrevented ||
              resolveLinkTarget({
                url: href,
                event,
                preference: linkTargetPreference,
                canOpenInApp: canOpenInPreview,
              }) !== "app"
            ) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            // Keep the link here if saved settings could not be read.
            void openExternalLinkInPreview(href).then((result) => {
              if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
              reportMarkdownActionFailure(
                { operation: "open-link-in-preview", target: href },
                result.cause,
              );
              if (squashAtomCommandFailure(result) instanceof BrowserSettingsReadError) return;
              void readLocalApi()?.shell.openExternal(href);
            });
          }}
          onContextMenu={(event) => {
            if (!href || !faviconHost) return;
            event.preventDefault();
            event.stopPropagation();
            const api = readLocalApi();
            if (!api) return;
            const threadLinkAction = !canOperateHost
              ? undefined
              : linkedThreadPullRequestFor(href) !== null
                ? "unlink-from-thread"
                : resolveThreadPullRequest(href) === null
                  ? undefined
                  : "link-to-thread";
            void showExternalLinkContextMenu({
              href,
              canOpenInPreview,
              threadLinkAction,
              position: { x: event.clientX, y: event.clientY },
              showContextMenu: (items, position) => api.contextMenu.show(items, position),
              openInPreview: async (target) => {
                const result = await openExternalLinkInPreview(target);
                if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                  reportMarkdownActionFailure(
                    { operation: "open-link-in-preview", target },
                    result.cause,
                  );
                }
              },
              openExternal: (target) => api.shell.openExternal(target),
              copyLink: (target) => writeTextToClipboard(target, "link"),
              updateThreadLink: updateThreadPullRequestLink,
              reportFailure: (operation, cause) => {
                reportMarkdownActionFailure({ operation, target: href }, cause);
                if (
                  operation === "link-pull-request-to-thread" ||
                  operation === "unlink-pull-request-from-thread"
                ) {
                  toastManager.add(
                    stackedThreadToast({
                      type: "error",
                      title:
                        operation === "link-pull-request-to-thread"
                          ? "Unable to link pull request"
                          : "Unable to unlink pull request",
                      description: cause instanceof Error ? cause.message : "The request failed.",
                    }),
                  );
                }
              },
            });
          }}
        >
          {faviconHost && hastHasText(node) && !isPullRequestAutolink ? (
            <MarkdownExternalLinkContent host={faviconHost} plainText={plainHastText(node)}>
              {linkChildren}
            </MarkdownExternalLinkContent>
          ) : (
            linkChildren
          )}
        </a>
      );
      if (!faviconHost || !href) {
        return link;
      }
      if (pullRequestPreviewTarget !== null) {
        return (
          <PullRequestLinkPreview
            link={link}
            originalUrl={href}
            target={pullRequestPreviewTarget}
            confirmBeforeOpen={confirmBeforeOpen}
            onOpenPullRequest={(targetUrl) =>
              openChangeRequestLink(
                {
                  metaKey: false,
                  ctrlKey: false,
                  preventDefault: () => undefined,
                  stopPropagation: () => undefined,
                },
                targetUrl,
                undefined,
                environmentId ?? undefined,
              )
            }
            onOpenFallback={openDeferredMarkdownLink}
          />
        );
      }
      return (
        <Tooltip>
          <TooltipTrigger render={link} />
          <TooltipPopup side="top">{href}</TooltipPopup>
        </Tooltip>
      );
    }

    const label = nodeToPlainText(children);
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    const source = start !== undefined && end !== undefined ? text.slice(start, end) : "";
    const copyMarkdown =
      source.startsWith("[") && source.includes("](")
        ? source
        : `[${(label || fileLinkMeta.basename).replace(/[\\[\]]/g, "\\$&")}](${normalizedHref})`;
    const chip = fileLinkChip(fileLinkMeta, copyMarkdown, normalizedHref);
    return isMarkdownFileLinkLabel(label, normalizedHref) ? (
      chip
    ) : (
      <span data-markdown-copy={copyMarkdown}>
        {children} {chip}
      </span>
    );
  },
  code: function MarkdownCode({ node, children, className, ...props }) {
    const { cwd, imageBaseDir, inlineFileLinks, inlineReferences, fileLinkChip } = use(
      ChatMarkdownRendererContext,
    );
    const insideTable = use(InsideMarkdownTable);
    if (node?.properties?.dataInlineCode != null) {
      const codeText = nodeToPlainText(children);
      // A path the message wrote as prose copies as prose, and stays prose if it is no file link.
      const prose = node.properties.dataProsePath != null;
      const copyText = prose ? codeText : `\`${codeText}\``;
      const id = node.properties.dataInlineCode;
      const reference = prose || id === "" ? undefined : inlineReferences[Number(id)];
      const known =
        reference?.span === codeText.trim() ? inlineFileLinks.get(reference.key) : undefined;
      // A bare name the host has not confirmed is code, not a link to nothing.
      const fileLinkMeta = known
        ? confirmedFileLink(known)
        : isBareFileNameSpan(codeText)
          ? null
          : resolveInlineCodeFileLinkMeta(codeText, cwd, imageBaseDir ?? cwd);
      if (fileLinkMeta?.expansions && fileLinkMeta.expansions.length > 0) {
        // Shorthand is never a file of its own: each file it names gets a chip.
        return (
          <span data-markdown-copy={`\`${codeText}\``} data-file-link-group="true">
            {fileLinkMeta.expansions.map((meta, index) => (
              <Fragment key={meta.targetPath}>
                {index > 0 ? " " : null}
                {fileLinkChip(
                  meta,
                  `\`${meta.targetPath}\``,
                  undefined,
                  isBareFileNameSpan(codeText),
                )}
              </Fragment>
            ))}
          </span>
        );
      }
      // A pattern the host has not matched yet stays as written.
      if (fileLinkMeta && !fileLinkMeta.glob && !fileLinkMeta.expansions) {
        return fileLinkChip(
          fileLinkMeta,
          copyText,
          inlineCodeFilePathCandidate(codeText) ?? codeText.trim(),
          isBareFileNameSpan(codeText),
        );
      }
      if (prose) return codeText;
      // Each word is one box, so a report table can wrap a command at its
      // spaces without splitting a path at a dash or slash. Find still reads
      // the boxes as one run of text.
      if (insideTable && typeof children === "string") {
        return (
          <code {...props} className={className} data-path-wrap="">
            {children.split(/(\s+)/u).map((part, index) =>
              part === "" || /^\s+$/u.test(part) ? (
                part
              ) : (
                <span key={index} className="chat-markdown-code-word">
                  {part}
                </span>
              ),
            )}
          </code>
        );
      }
    }
    return (
      <code {...props} className={className}>
        {children}
      </code>
    );
  },
  img: function MarkdownImage({ node, title, src, alt, ...props }) {
    const {
      expandMedia,
      cwd,
      environmentId,
      githubMedia,
      imageBaseDir,
      threadRef,
      renderContextReference,
    } = use(ChatMarkdownRendererContext);
    const imageExpand = use(MarkdownLinkContext) ? undefined : expandMedia;
    const contextReference = typeof src === "string" ? parseComposerContextHref(src) : null;
    if (contextReference) {
      const label = alt || contextReference.contextId;
      return renderContextReference ? (
        renderContextReference({ ...contextReference, label })
      ) : (
        <span>{label}</span>
      );
    }
    const localSrc = node?.properties?.dataLocalSrc;
    const markdownTitle = node?.properties?.dataMarkdownTitle;
    const standalone = node?.properties?.dataStandalone === true;
    const authoredSrc = typeof localSrc === "string" ? localSrc : src;
    const authoredTitle = typeof markdownTitle === "string" ? markdownTitle : title;
    const srcString =
      typeof authoredSrc === "string" ? normalizeMarkdownLinkDestination(authoredSrc) : "";
    const classifiedSrc =
      typeof localSrc === "string" ? srcString.replaceAll("\\", "/") : srcString;
    const altText = alt ?? "";
    const copyMarkdown = markdownImageCopy(altText, srcString, authoredTitle);
    const { className, style: _style, width, height, ...imageProps } = props;
    const authoredSizeStyle = authoredImageSizeStyle(width, height);
    const imageSource = classifyMarkdownImageSource(classifiedSrc, imageBaseDir ?? cwd);
    const kind = mediaKindFromPath(classifiedSrc) ?? "image";
    const directUri = imageSource._tag === "Direct" ? imageSource.uri : null;
    const githubMediaUrl =
      directUri === null ? null : githubMediaFetchUrl(resolveProtocolRelativeMediaUrl(directUri));
    if (
      githubMedia &&
      cwd !== undefined &&
      environmentId !== null &&
      directUri !== null &&
      githubMediaUrl !== null
    ) {
      return (
        <ChatMarkdownAssetImage
          environmentId={environmentId}
          resource={{ _tag: "github-media", cwd, url: githubMediaUrl }}
          alt={altText}
          kind={kind}
          copyMarkdown={copyMarkdown}
          standalone={standalone}
          className={className}
          style={authoredSizeStyle}
          imageProps={imageProps}
          srcFragment={markdownImageSourceFragment(classifiedSrc)}
          originalUrl={resolveProtocolRelativeMediaUrl(directUri)}
          // A pull request body draws its own boxes; keep the author's, not the workspace frame.
          framed={false}
          // A server too old to sign this resource, or one with no route to GitHub, still leaves
          // the public half of these working exactly as it did before. The canonical URL, not the
          // authored one: a `blob` link addresses the page, and only the raw host has the bytes.
          fallbackSrc={githubMediaUrl}
          onImageExpand={imageExpand}
        />
      );
    }
    if (imageSource._tag === "Direct") {
      const mediaSrc = resolveProtocolRelativeMediaUrl(imageSource.uri);
      const originalUrl =
        resolveExternalWebLinkHost(imageSource.uri) !== null ? imageSource.uri : undefined;
      const reference = mediaUrlReference(imageSource.uri);
      const actionsSource: MediaActionSource = {
        kind,
        name: altText || kind,
        src: mediaSrc,
        ...(reference ? { reference } : {}),
      };
      if (kind === "video") {
        return (
          <ChatMarkdownVideo
            src={mediaSrc}
            alt={altText}
            copyMarkdown={copyMarkdown}
            originalUrl={originalUrl}
            style={authoredSizeStyle}
            actionsSource={actionsSource}
          />
        );
      }
      return (
        <ChatMarkdownImage
          key={mediaSrc}
          src={mediaSrc}
          alt={altText}
          copyMarkdown={copyMarkdown}
          standalone={standalone}
          className={className}
          style={authoredSizeStyle}
          imageProps={imageProps}
          actionsSource={actionsSource}
          originalUrl={originalUrl}
          onImageExpand={imageExpand}
        />
      );
    }
    const imageEnvironmentId = threadRef?.environmentId ?? environmentId;
    if (imageSource._tag === "WorkspaceFile" && imageEnvironmentId !== null) {
      const resource = threadRef
        ? markdownImageResource(threadRef.threadId, imageSource)
        : draftWorkspaceFileResource(imageSource.path, cwd);
      if (resource !== null) {
        return (
          <ChatMarkdownAssetImage
            environmentId={imageEnvironmentId}
            resource={resource}
            alt={altText}
            kind={kind}
            copyMarkdown={copyMarkdown}
            srcFragment={markdownImageSourceFragment(classifiedSrc)}
            standalone={standalone}
            style={authoredSizeStyle}
            workspaceRoot={cwd}
            onImageExpand={imageExpand}
          />
        );
      }
    }
    return <ChatMarkdownImageFallback alt={altText} copyMarkdown={copyMarkdown} kind={kind} />;
  },
  table: function MarkdownTableRenderer({ node: _node, ...props }) {
    return <MarkdownTable {...props} />;
  },
  // A cell's content is one box, so a report can give long text a readable
  // width (index.css); elsewhere the box is display: contents.
  th: function MarkdownTableHeader({ node: _node, scope, children, ...props }) {
    return (
      <th {...props} scope={scope ?? "col"}>
        <span className="chat-markdown-cell">{children}</span>
      </th>
    );
  },
  td: function MarkdownTableCell({ node: _node, children, ...props }) {
    return (
      <td {...props}>
        <span className="chat-markdown-cell">{children}</span>
      </td>
    );
  },
  details: function MarkdownDetailsRenderer({ node: _node, children, open: detailsOpen }) {
    return <MarkdownDetails open={detailsOpen}>{children}</MarkdownDetails>;
  },
  pre: function MarkdownPre({ node, children, ...props }) {
    const {
      resolvedTheme,
      diffThemeName,
      expandMedia,
      isStreaming,
      text,
      cwd,
      imageBaseDir,
      inlineFileLinks,
      fileLinkChip,
      startFileDrag,
    } = use(ChatMarkdownRendererContext);
    const codeBlock = extractCodeBlock(children);
    if (!codeBlock) {
      return <pre {...props}>{children}</pre>;
    }

    const language = resolveCodeFenceLanguage(
      extractFenceLanguage(codeBlock.className),
      codeBlock.code,
    );
    // A fence that only lists files shows the files, each with its full path.
    const pathLines = isStreaming ? null : pathListLines(codeBlock.code, language);
    const pathEntries = pathLines?.map((line) => {
      const meta =
        inlineFileLinks.get(line) ?? resolveInlineCodeFileLinkMeta(line, cwd, imageBaseDir ?? cwd);
      if (!meta || (meta.glob && !meta.expansions?.length) || meta.expansions?.length === 0) {
        return [];
      }
      // A shorthand line lists each file it names.
      return (meta.expansions ?? [meta]).map((file) => ({
        line: meta.expansions ? file.filePath : line,
        chip: meta.expansions ? fileLinkChip(file, file.filePath) : fileLinkChip(file, line, line),
        fullPath: file.filePath,
        missing: file.unresolved !== undefined,
      }));
    });
    if (pathEntries && pathEntries.every((entries) => entries.length > 0)) {
      return <MarkdownPathList entries={pathEntries.flat()} startFileDrag={startFileDrag} />;
    }
    const fenceTitle = extractFenceTitle(extractPreCodeMeta(node));
    const highlightedCode = (
      <RenderErrorBoundary
        resetKeys={[codeBlock.code, language, diffThemeName, isStreaming]}
        fallback={<pre {...props}>{children}</pre>}
      >
        {/* Reserve the block's height but stay hidden until Shiki has colored
           it, so plain text never flashes before the highlighted version. */}
        <Suspense
          fallback={
            <pre {...props} className="invisible" aria-hidden>
              {children}
            </pre>
          }
        >
          <SuspenseShikiCodeBlock
            language={language}
            code={codeBlock.code}
            themeName={diffThemeName}
            isStreaming={isStreaming}
          />
        </Suspense>
      </RenderErrorBoundary>
    );
    if (language === "mermaid") {
      return (
        <MarkdownMermaidCodeBlock
          code={codeBlock.code}
          fenceTitle={fenceTitle}
          theme={resolvedTheme}
          isStreaming={isStreaming}
          onExpand={(src) => expandMedia({ images: [{ src, name: "Mermaid diagram" }], index: 0 })}
        >
          {highlightedCode}
        </MarkdownMermaidCodeBlock>
      );
    }
    if (
      STRUCTURED_FENCE_LANGUAGES.has(language) &&
      (language !== "chart" || isClosedCodeFence(node, text))
    ) {
      return (
        <MarkdownStructuredCodeBlock
          code={codeBlock.code}
          language={language}
          fenceTitle={fenceTitle}
          theme={resolvedTheme}
          isStreaming={isStreaming}
        >
          {highlightedCode}
        </MarkdownStructuredCodeBlock>
      );
    }
    // A closed shell fence gets a Run action that shows its output under the block.
    const runCommand =
      !isStreaming && isClosedCodeFence(node, text)
        ? runnableShellCommand(language, codeBlock.code)
        : null;
    return (
      <InlineShellRunScope command={runCommand}>
        <MarkdownCodeBlock
          code={codeBlock.code}
          language={language}
          fenceTitle={fenceTitle}
          theme={resolvedTheme}
        >
          {highlightedCode}
        </MarkdownCodeBlock>
      </InlineShellRunScope>
    );
  },
} satisfies Components;

function ChatMarkdown({
  text,
  className,
  lineBreaks = false,
  parseRawHtml = true,
  formatDates = false,
  extraRemarkPlugins = EMPTY_REMARK_PLUGINS,
  mediaFallback = false,
  ...props
}: ChatMarkdownProps) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const incrementalParsing =
    props.isStreaming === true &&
    extraRemarkPlugins.length === 0 &&
    /(?:^|\n) {0,3}(?:`{3}|~{3})/.test(text);
  const pluginsForMessage = useMemo(() => {
    const plugins: NonNullable<ReactMarkdownOptions["remarkPlugins"]> = [
      ...(lineBreaks ? CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS : CHAT_MARKDOWN_REMARK_PLUGINS),
      ...extraRemarkPlugins,
    ];
    if (formatDates) plugins.push([remarkDisplayDates, { timestampFormat }]);
    if (incrementalParsing) plugins.push(createIncrementalMarkdownPlugin());
    return plugins;
  }, [extraRemarkPlugins, formatDates, incrementalParsing, lineBreaks, timestampFormat]);

  // Give the renderer the parse we used to locate file references, once.
  // Transforms mutate the tree. Let it go after use and let subsequent
  // renders and synthetic list-recovery parses use the normal parser.
  const { references, remarkPlugins } = useMemo(() => {
    if (!text.includes("`") && !text.includes("~~~")) {
      return { references: markdownFileReferences(text), remarkPlugins: pluginsForMessage };
    }
    // List recovery parses synthetic text whose offsets can coincide with
    // the main document or other list items. Index the recovered tree once
    // per parse, before other transforms can add code for prose paths.
    const processor = unified().use(remarkParse).use(pluginsForMessage);
    const prepare = (tree: Root, parser: Pick<Processor, "parse">) => {
      const normalize = remarkNormalizeListItemIndentation.call(parser);
      normalize(tree as Parameters<typeof normalize>[0], { value: text });
      return markdownFileReferences(text, tree);
    };
    let tree: Root | undefined = processor.parse(text);
    const references = prepare(tree, processor);
    function reuseDocument(this: Processor) {
      const parse = this.parser!;
      this.parser = (source, file) => {
        if (source !== text) return parse(source, file);
        if (tree) {
          const document = tree;
          tree = undefined;
          return document;
        }
        const document = parse(source, file) as Root;
        prepare(document, this);
        return document;
      };
    }
    return {
      references,
      remarkPlugins: [
        ...pluginsForMessage.filter((plugin) => plugin !== remarkNormalizeListItemIndentation),
        reuseDocument,
      ],
    };
  }, [text, pluginsForMessage]);
  const {
    componentState,
    handleCopy,
    markdownRef,
    markdownUrlTransform,
    localMediaPreview,
    localMediaInViewer,
    setLocalMediaPreview,
    documentTarget,
    setDocumentTarget,
    viewerTarget,
    setViewerTarget,
    viewerLinks,
    openFileInPanel,
    openFolder,
  } = useChatMarkdownState({ text, references, ...props });
  // A reply still streaming may embed its own media yet, so the fallback waits for the end.
  const fallbackMedia = useMemo(
    () => (mediaFallback && props.isStreaming !== true ? firstUnembeddedMedia(text) : null),
    [mediaFallback, props.isStreaming, text],
  );
  const openMarkdownMedia = componentState.openMarkdownMedia;
  const openFallbackMedia = useCallback(
    (path: string) => openMarkdownMedia(path, path),
    [openMarkdownMedia],
  );
  // react-markdown converts unparsed HTML nodes to text when skipHtml is false.
  // Keep that behavior explicit because literal mode depends on escaping the
  // complete source token instead of dropping it from the rendered message.
  return (
    <div
      ref={markdownRef}
      className={cn(
        "chat-markdown w-full min-w-0 text-sm leading-relaxed text-foreground/[calc(80%+var(--appearance-contrast-boost)/5)] [overflow-wrap:anywhere] [word-break:break-word]",
        className,
      )}
      // Gates the fade-in for blocks that arrive while the response streams.
      data-streaming={componentState.isStreaming ? "" : undefined}
      onCopy={handleCopy}
    >
      <ChatMarkdownRendererContext value={componentState}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={parseRawHtml ? CHAT_MARKDOWN_REHYPE_PLUGINS : undefined}
          skipHtml={false}
          components={CHAT_MARKDOWN_COMPONENTS}
          urlTransform={markdownUrlTransform}
        >
          {text}
        </ReactMarkdown>
      </ChatMarkdownRendererContext>
      {fallbackMedia && props.threadRef ? (
        <ChatMarkdownMediaFallback
          threadRef={props.threadRef}
          media={fallbackMedia}
          cwd={props.cwd}
          onOpen={openFallbackMedia}
        />
      ) : null}
      {localMediaPreview ? (
        <ExpandedImageDialog
          preview={localMediaPreview}
          onClose={() => setLocalMediaPreview(null)}
          threadRef={localMediaInViewer ? null : (props.threadRef ?? null)}
        />
      ) : null}
      {viewerTarget && props.threadRef ? (
        <Suspense fallback={null}>
          <MessageFileViewer
            threadRef={props.threadRef}
            cwd={props.cwd}
            target={viewerTarget}
            links={viewerLinks}
            onClose={() => setViewerTarget(null)}
            onOpenInPanel={(meta) =>
              openFileInPanel(meta.workspaceRelativePath ?? meta.filePath, meta.line)
            }
          />
        </Suspense>
      ) : null}
      {documentTarget && props.threadRef ? (
        <MarkdownDocumentReader
          environmentId={props.threadRef.environmentId}
          cwd={props.cwd || parentDirectoryForAssetCwd(documentTarget.path)}
          target={documentTarget}
          onClose={() => setDocumentTarget(null)}
          onOpenExternally={() => void openFolder(documentTarget.path)}
          onOpenFile={(path) => setDocumentTarget({ path })}
          threadRef={props.threadRef}
          renderMarkdown={(markdown, baseDir) => (
            <ChatMarkdown
              text={markdown}
              cwd={props.cwd}
              imageBaseDir={baseDir}
              extraRemarkPlugins={DOCUMENT_REMARK_PLUGINS}
              threadRef={props.threadRef}
              isStreaming={false}
            />
          )}
        />
      ) : null}
    </div>
  );
}

export default memo(ChatMarkdown);
