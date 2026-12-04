// Fixture-only inputs for the pinned page check: the page's asset link and file access.
// An attachment id containing "gone" stands for a page whose attachment was deleted:
// the server refuses its link, as it does for a missing attachment.
const linkFor = (resource: unknown) => {
  const id = (resource as { attachmentId?: string } | null)?.attachmentId ?? "";
  return id.includes("gone")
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
  return async () => linkFor(resource);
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
