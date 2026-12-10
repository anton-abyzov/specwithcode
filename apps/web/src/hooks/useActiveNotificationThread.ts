import { useParams, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { useSettingsProjectGroups } from "../components/settings/useSettingsProjectGroups";
import { parseProjectWorkspaceSearch } from "../studio/projectPaneThreads";

/** Only a known, scoped destination can suppress an alert for the visible chat. */
export function useActiveNotificationThread() {
  const route = useParams({ strict: false });
  const search = useSearch({
    strict: false,
    select: (value) => parseProjectWorkspaceSearch(value as Record<string, unknown>),
  });
  const groups = useSettingsProjectGroups();
  if (route.environmentId && route.threadId)
    return { environmentId: route.environmentId, threadId: route.threadId };
  if (!route.projectKey || !search?.thread) return null;
  const group = groups.find((candidate) => candidate.projectKey === route.projectKey);
  const member = search.checkout
    ? group?.memberProjects.find(
        (candidate) => `${candidate.environmentId}:${candidate.id}` === search.checkout,
      )
    : undefined;
  const environmentId = search.threadEnvironment ?? member?.environmentId;
  // Do not guess from the notifying environment or a thread ID shared by machines.
  return environmentId ? { environmentId, threadId: search.thread } : null;
}

/**
 * The projects a project page shows (`<environment id>:<project id>` for each
 * of its machines), or null on any other page. An alert for a thread of
 * another project names that project (1772).
 */
export function useOnScreenProjects(): ReadonlySet<string> | null {
  const route = useParams({ strict: false });
  const groups = useSettingsProjectGroups();
  const key = route.projectKey;
  return useMemo(() => {
    if (!key) return null;
    const group = groups.find((candidate) => candidate.projectKey === key);
    return group
      ? new Set(group.memberProjects.map((member) => `${member.environmentId}:${member.id}`))
      : null;
  }, [groups, key]);
}
