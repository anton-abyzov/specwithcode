/**
 * Whether an installed page's window shows a newer version than it showed last
 * time, so the window can say "Updated". Remembered per install in this
 * window's local storage; the first version ever shown is never "updated".
 */

/** How long the window says "Updated". */
export const ARTIFACT_APP_UPDATED_NOTICE_MS = 4_000;

const KEY_PREFIX = "specwithcode:artifact-app:shown:";

type VersionStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Records that `attachmentId` is the version on screen for `installId`, and
 * answers whether another version was the one shown before. Storage that
 * cannot be read or written answers false: a missed notice is harmless.
 */
export function noteArtifactAppVersionShown(
  storage: VersionStorage | null,
  installId: string,
  attachmentId: string,
): boolean {
  if (storage === null) return false;
  try {
    const key = `${KEY_PREFIX}${installId}`;
    const before = storage.getItem(key);
    if (before === attachmentId) return false;
    storage.setItem(key, attachmentId);
    return before !== null;
  } catch {
    return false;
  }
}

/** The window's local storage, or null where there is none or it is refused. */
export function artifactAppVersionStorage(): VersionStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Whether the version's address answers with its page. A frame fires `load`
 * for an error response too, so the load alone does not show that the version
 * is on screen. Any failure answers false: a missed notice is harmless.
 */
export async function artifactAppPageAnswers(
  src: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<boolean> {
  try {
    // A plain GET, so no preflight; only the status is read and the body is let go.
    const response = await request(src, { cache: "no-store", signal });
    void response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}
