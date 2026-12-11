import { isBlockedPreviewUrl } from "@specweave-studio/shared/preview";
import {
  PREVIEW_EGRESS_BYPASS_LIST,
  type PreviewEgressProxy,
} from "@specweave-studio/shared/previewEgressProxy";
import type { Session } from "electron";

/**
 * Guards every request of a desktop preview session against link-local and
 * cloud metadata addresses:
 * - `webRequest.onBeforeRequest` cancels literal and reserved-name URLs
 *   immediately before any connection attempt.
 * - `session.setProxy` routes every non-loopback connection (including
 *   redirects, subresources, fetches, WebSockets and `session.fetch` favicons)
 *   through the local SOCKS5 egress proxy so resolved DNS addresses are checked
 *   and pinned at connect time too.
 */
export const guardPreviewDestinations = async (
  browserSession: Pick<Session, "webRequest" | "setProxy">,
  egressProxy: PreviewEgressProxy,
): Promise<void> => {
  browserSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: isBlockedPreviewUrl(details.url) });
  });
  const port = await egressProxy.port();
  await browserSession.setProxy({
    mode: "fixed_servers",
    proxyRules: `socks5://127.0.0.1:${port}`,
    proxyBypassRules: PREVIEW_EGRESS_BYPASS_LIST,
  });
};
