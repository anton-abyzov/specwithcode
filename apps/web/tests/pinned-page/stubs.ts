// Fixture-only inputs for the pinned page check: the page's asset link and file access.
// GONE: the attachment was deleted and nothing is cached; the server answers
// AssetAttachmentNotFoundError. OFFLINE: any other failure. DELETED: deleted while its signed
// link is still cached, so the cache hands out a link but a fresh ask is refused.
const GONE = "fixture-thread-0a0e0000-0000-4000-8000-00000000901e-html";
const OFFLINE = "fixture-thread-0ff11000-0000-4000-8000-0000000000ff-html";
const DELETED = "fixture-thread-de1e7ed0-0000-4000-8000-000000000de1-html";
const idOf = (resource: unknown) =>
  (resource as { attachmentId?: string } | null)?.attachmentId ?? "";
const linkFor = (resource: unknown) => {
  const id = idOf(resource);
  return id === GONE || id === OFFLINE
    ? null
    : `/page.html?id=${encodeURIComponent(id)}${location.search.replace("?", "&")}`;
};

export function useAssetUrlState(_environmentId?: string, resource?: unknown) {
  if (resource === null || resource === undefined) return { _tag: "Loading" };
  const url = linkFor(resource);
  return url === null
    ? { _tag: "Failure" }
    : { _tag: "Success", url, expiresAt: Date.now() + 3_600_000 };
}

export function useAssetUrlRefresh(_environmentId?: string, resource?: unknown) {
  return async () => {
    const id = idOf(resource);
    if (id === GONE || id === DELETED) throw { _tag: "AssetAttachmentNotFoundError" };
    if (id === OFFLINE) throw { _tag: "EnvironmentConnectionError" };
    return linkFor(resource);
  };
}

export function useTheme() {
  return {
    theme: "system",
    resolvedTheme: new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
    themeHalves: null,
  };
}

export function useClientSettings(select: (value: Record<string, string>) => unknown) {
  return select({ fontFamilySans: "system", fontFamilyCode: "system" });
}

export function useFilesystemReadAccess() {
  return { canReadFiles: false };
}
