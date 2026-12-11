import { isBlockedPreviewUrl } from "@specweave-studio/shared/preview";
import type { Session } from "electron";

/**
 * Cancels every request of a preview session whose host is written as a
 * link-local or cloud metadata address: each redirect hop, subresource,
 * fetch and WebSocket alike. It reads the URL only, so a name that resolves
 * to such an address is not refused here; the server's headless browser
 * checks resolved addresses as well.
 */
export const guardPreviewDestinations = (browserSession: Pick<Session, "webRequest">) => {
  browserSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: isBlockedPreviewUrl(details.url) });
  });
};
