import {
  isBlockedPreviewUrl,
  normalizePreviewUrl,
  PREVIEW_BLOCKED_DESTINATION_MESSAGE,
} from "@specweave-studio/shared/preview";

export {
  makePreviewEgressProxy,
  PREVIEW_EGRESS_BYPASS_LIST,
  previewEgressArgs,
  type PreviewEgressProxy,
  type PreviewEgressProxyOptions,
  type PreviewEgressRefusal,
  type PreviewLookup,
  type ResolvedAddress,
} from "@specweave-studio/shared/previewEgressProxy";

/**
 * Normalises a URL an agent or viewer asked for and refuses one whose host is
 * written as a blocked address, so the request fails fast with a clear
 * message. The proxy above is the guard; this only answers early.
 */
export const checkedPreviewUrl = (rawUrl: string): string => {
  const url = normalizePreviewUrl(rawUrl);
  if (isBlockedPreviewUrl(url)) throw new Error(PREVIEW_BLOCKED_DESTINATION_MESSAGE);
  return url;
};
