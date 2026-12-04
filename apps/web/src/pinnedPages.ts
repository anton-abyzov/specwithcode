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
 * Attachment ids are `<thread segment>-<uuid>[-<ext>]` (`attachmentStore.ts`): letters, digits,
 * `_` and `-`. The server refuses any id with a dot or a slash, so a tab never holds one.
 */
const ATTACHMENT_ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,255}$/;

const isAttachmentId = (value: unknown): value is string =>
  typeof value === "string" && ATTACHMENT_ID_PATTERN.test(value);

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
  if (typeof threadId !== "string" || threadId.length === 0) return null;
  if (!isAttachmentId(reference.attachmentId)) return null;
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
 */
export function restorePageSurface(saved: unknown): PageSurface | null {
  if (!saved || typeof saved !== "object") return null;
  const entry = saved as Partial<Record<keyof PageSurface, unknown>>;
  if (entry.kind !== "page" || typeof entry.threadId !== "string") return null;
  const reference = entry.reference as Partial<Record<keyof PinnedPageReference, unknown>> | null;
  if (!reference || typeof reference !== "object") return null;
  if (!isAttachmentId(reference.attachmentId)) return null;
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

/**
 * What the tab shows. A failed link is asked for once more to learn why: only
 * the server's "attachment not found" means the page is gone. Any other
 * failure (no connection yet, no file access) leaves the tab in place with a
 * retry, so a good page is never offered for closing as missing.
 */
export function pinnedPageState(input: {
  readonly src: string | null;
  readonly failed: boolean;
  /** The second ask's error, or undefined while it has not answered. */
  readonly failure?: { readonly error: unknown } | undefined;
}): PinnedPageState {
  if (input.src !== null) return "ready";
  if (!input.failed) return "loading";
  if (input.failure === undefined) return "checking";
  return isMissingPageError(input.failure.error) ? "missing" : "unavailable";
}

export const PINNED_PAGE_MISSING_TEXT = "This page is no longer available";
