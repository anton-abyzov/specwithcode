/**
 * Pinned pages: an `html_render` page opened as a tab in a thread's right panel.
 *
 * The tab is a `page` surface in `rightPanelStore.ts`, saved with the panel's
 * other tabs, so it comes back after a restart. It holds only what is needed to
 * draw the page again: the thread it was published in and the page's
 * reference (its attachment id and title). The tab draws the page in the same
 * sandboxed frame as the transcript copy and gains no capability: no sound, no
 * fullscreen, no same-origin, and its address is fixed to this attachment.
 */
import {
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MIN_HEIGHT,
  type HtmlRenderReference,
} from "@specweave-studio/shared/htmlRender";

/** The reference fields a pinned page keeps; measured heights and stage flags are not needed. */
type PinnedPageReference = Pick<HtmlRenderReference, "attachmentId" | "title" | "height">;

export interface PageSurface {
  readonly id: `page:${string}`;
  readonly kind: "page";
  /** The thread the page was published in. */
  readonly threadId: string;
  readonly reference: PinnedPageReference;
}

/**
 * The thread part of an attachment id, as the server makes it
 * (`toSafeThreadAttachmentSegment` in `apps/server/src/attachmentStore.ts`).
 */
export function threadAttachmentSegment(threadId: string): string | null {
  const segment = threadId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 80)
    .replace(/[-_]+$/g, "");
  if (segment.length === 0) return null;
  return segment === "pending" ? "_pending" : segment;
}

const HTML_PAGE_ID_SUFFIX = /^-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-html$/;

/**
 * An `html_render` page of this thread: `<thread segment>-<uuid>-html`, the only shape the server
 * stores a page under (`HtmlRender.ts`). Other attachments (images, files) and another thread's
 * pages are refused, so a saved tab cannot load them.
 */
export function isThreadPageId(threadId: unknown, attachmentId: unknown): attachmentId is string {
  if (typeof threadId !== "string" || typeof attachmentId !== "string") return false;
  const segment = threadAttachmentSegment(threadId);
  return (
    segment !== null &&
    attachmentId.startsWith(segment) &&
    HTML_PAGE_ID_SUFFIX.test(attachmentId.slice(segment.length))
  );
}

const clampHeight = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.trunc(value)))
    : HTML_RENDER_MIN_HEIGHT;

const cleanTitle = (value: unknown): string => {
  const title =
    typeof value === "string" ? value.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) : "";
  return title.length > 0 ? title : "Page";
};

/** One tab per page: pinning the same page again finds this id and focuses its tab. */
export function pageSurfaceId(attachmentId: string): PageSurface["id"] {
  return `page:${attachmentId}`;
}

/** The tab for a page, or null when the reference is not one a page can come from. */
export function pageSurface(
  threadId: string,
  reference: Pick<HtmlRenderReference, "attachmentId" | "title"> & { height?: number },
): PageSurface | null {
  if (!reference || typeof reference !== "object") return null;
  if (!isThreadPageId(threadId, reference.attachmentId)) return null;
  return {
    id: pageSurfaceId(reference.attachmentId),
    kind: "page",
    threadId,
    reference: {
      attachmentId: reference.attachmentId,
      title: cleanTitle(reference.title),
      height: clampHeight(reference.height),
    },
  };
}

/**
 * A saved `page` surface read back from storage, rebuilt field by field so a
 * damaged or hand-edited entry cannot carry anything else into the panel.
 * `ownerThreadId` is the thread whose panel or history holds the entry.
 */
export function restorePageSurface(saved: unknown, ownerThreadId: string): PageSurface | null {
  if (!saved || typeof saved !== "object") return null;
  const entry = saved as Partial<Record<keyof PageSurface, unknown>>;
  if (entry.kind !== "page" || typeof entry.threadId !== "string") return null;
  // Only into the thread it was saved for: the owner comes from the panel or history entry
  // that holds it, never from the saved page itself.
  if (entry.threadId !== ownerThreadId) return null;
  const reference = entry.reference as Partial<Record<keyof PinnedPageReference, unknown>> | null;
  if (!reference || typeof reference !== "object") return null;
  if (!isThreadPageId(entry.threadId, reference.attachmentId)) return null;
  const surface = pageSurface(entry.threadId, {
    attachmentId: reference.attachmentId,
    title: typeof reference.title === "string" ? reference.title : "",
    height: typeof reference.height === "number" ? reference.height : HTML_RENDER_MIN_HEIGHT,
  });
  return surface !== null && entry.id === surface.id ? surface : null;
}

type PinnedPageState = "loading" | "ready" | "checking" | "missing" | "unavailable";

/** The server's answer for an attachment that is no longer on disk. */
export function isMissingPageError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { _tag?: unknown })._tag === "AssetAttachmentNotFoundError"
  );
}

/** The mount check's answer: a fresh link, or the server's error. */
type PageCheck = { readonly url: string | null } | { readonly error: unknown };

/**
 * What the tab shows. Every pinned tab asks the server once when it opens,
 * because a cached link outlives a deleted attachment. Only the server's
 * "attachment not found" means the page is gone, and that wins over a cached
 * link. Any other failure (no connection yet, no file access) leaves the tab in
 * place with a retry, so a good page is never offered for closing as missing.
 */
export function pinnedPageState(input: {
  readonly src: string | null;
  readonly failed: boolean;
  /** The mount check, or undefined while it has not answered. */
  readonly check?: PageCheck | undefined;
}): PinnedPageState {
  const { check } = input;
  if (check !== undefined && "error" in check && isMissingPageError(check.error)) return "missing";
  if (input.src !== null) return "ready";
  if (check !== undefined && "url" in check && check.url !== null) return "ready";
  if (!input.failed) return "loading";
  if (check === undefined) return "checking";
  return "unavailable";
}

export const PINNED_PAGE_MISSING_TEXT = "This page is no longer available";
