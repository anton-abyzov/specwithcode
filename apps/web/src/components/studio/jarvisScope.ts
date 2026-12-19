import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import {
  projectAssistantAccess,
  projectCoordinatorIsFenced,
  projectDisplayTitle,
  type ProjectKnowledgeSearchResult,
  type ThreadId,
} from "@specweave-studio/contracts";
import {
  destination,
  placeAnswer,
  preferenceAnswer,
  type ProjectRequest,
} from "@specweave-studio/shared/liveAgent/jarvisProject";
import { machineAssistantOf } from "@specweave-studio/shared/personalAssistant";
import { belongsToProject } from "./ProjectAgent.logic";

export interface JarvisScope {
  project: EnvironmentProject;
  projects: readonly EnvironmentProject[];
  threads: readonly EnvironmentThreadShell[];
  selected: ThreadId | null;
  coordinator: ThreadId | null;
  personal: boolean;
  search: (
    source: EnvironmentProject,
    query: string,
  ) => Promise<ProjectKnowledgeSearchResult | null>;
  noteFiles?:
    | {
        list: (cwd: string) => Promise<
          readonly {
            path: string;
            kind: string;
            modifiedAt?: string | undefined;
            ignored?: boolean | undefined;
          }[]
        >;
        read: (cwd: string, relativePath: string) => Promise<string | null>;
      }
    | undefined;
  openProject: (source: EnvironmentProject) => boolean;
  openThread: (id: ThreadId) => void;
}

function available(p: EnvironmentProject) {
  const settings = p.workspaceSettings;
  return (
    !!settings &&
    !p.scratch &&
    !settings.archived &&
    !settings.paused &&
    !projectCoordinatorIsFenced(settings) &&
    projectAssistantAccess(settings)
  );
}

export function resolveRequest(scope: JarvisScope, request: ProjectRequest) {
  const { project, coordinator } = scope;
  const { id: projectId, environmentId } = project;
  if (!available(project) || project.workspaceSettings?.kind === "personal")
    return "Project access is unavailable.";
  if (request.kind === "clarify")
    return "Name the project or thread. For a message, say its name, then saying, then your message.";
  const local = scope.projects.filter((p) => p.environmentId === environmentId);
  if (request.kind === "place" || request.kind === "preference") {
    const assistant = scope.personal ? machineAssistantOf(local) : undefined;
    return { sources: assistant && available(assistant) ? [assistant, project] : [project] };
  }
  if (request.target === "project") {
    const target = /^current$/i.test(request.name)
      ? project
      : destination(
          local.filter((p) => available(p) && p.workspaceSettings?.kind !== "personal"),
          (p) => projectDisplayTitle(p),
          request.name,
        );
    if (!target) return "Which project? Use its unique full name on this machine.";
    if (request.kind === "send")
      return target.id === projectId
        ? { message: request.message, thread: null }
        : "Open that project first, then repeat the request there.";
    return {
      navigate: () =>
        request.kind === "find"
          ? "I found that project."
          : scope.openProject(target)
            ? "Opening the project."
            : "Choose its machine in Projects.",
    };
  }
  const threads = scope.threads.filter((t) =>
    belongsToProject({ projectId, environmentId, coordinator }, t.id, t),
  );
  const target = /^(this|current)$/i.test(request.name)
    ? threads.find((t) => t.id === scope.selected)
    : destination(threads, (t) => t.title, request.name);
  if (!target) return "Which thread? Use a unique full title in the active project.";
  if (request.kind === "send") return { message: request.message, thread: target };
  return {
    navigate: () => {
      if (request.kind === "find") return "I found that thread in this project.";
      scope.openThread(target.id);
      return "Opening the thread.";
    },
  };
}

// Only explicitly connected folders named for Obsidian, never the home
// directory or a recursively discovered vault. Read through the same host
// filesystem grant, relative path and sensitive-file checks as the file pane.
export async function locationNotes(
  scope: JarvisScope,
  source: EnvironmentProject,
  signal?: AbortSignal,
) {
  const files = scope.noteFiles;
  if (!files || !available(source) || source.environmentId !== scope.project.environmentId)
    return [];
  const folders = [
    source.workspaceRoot,
    ...(source.workspaceSettings?.environment?.additionalFolders ?? []),
  ];
  const roots = [
    ...new Set(
      folders.filter(
        (path): path is string =>
          !!path &&
          !/(?:^|[\/])\./.test(path) &&
          /(?:^|[\/])obsidian(?:[ -]vault)?[\/]?$/i.test(path),
      ),
    ),
  ].slice(0, 2);
  const passages = [];
  for (const cwd of roots) {
    signal?.throwIfAborted();
    const entries = await files.list(cwd).catch(() => []);
    for (const entry of entries
      .filter(
        (e) =>
          e.kind === "file" &&
          !e.ignored &&
          /^(?:home city|current location|location|places)\.md$/i.test(e.path),
      )
      .slice(0, 4)) {
      signal?.throwIfAborted();
      if (!entry.modifiedAt) continue;
      const excerpt = await files.read(cwd, entry.path).catch(() => null);
      if (excerpt) passages.push({ excerpt, modifiedAt: entry.modifiedAt });
    }
  }
  return passages;
}

// Search by fixed terms. Never send the request or an answer to another project.
export async function lookupFact(
  scope: JarvisScope,
  sources: readonly EnvironmentProject[],
  request: Extract<ProjectRequest, { kind: "place" | "preference" }>,
  signal?: AbortSignal,
  threadFacts: readonly { excerpt: string; modifiedAt: string }[] = [],
) {
  const queries = request.kind === "place" ? ["location", "city"] : [request.field];
  const hits = await Promise.all(
    sources.flatMap((source) =>
      queries.map(async (query) => {
        signal?.throwIfAborted();
        const result = await scope.search(source, query).catch(() => null);
        if (
          !result ||
          result.projectId !== source.id ||
          result.state !== "ready" ||
          result.truncated
        )
          return [];
        return result.results.filter(
          (hit) =>
            hit.kind === "memory" ||
            /(?:^|\/)obsidian(?:\/|$)/i.test(hit.location) ||
            /^obsidian\b/i.test(hit.title),
        );
      }),
    ),
  );
  signal?.throwIfAborted();
  if (request.kind === "preference")
    return preferenceAnswer(request.field, hits.flat(), Date.now());
  const notes = await Promise.all(sources.map((source) => locationNotes(scope, source, signal)));
  signal?.throwIfAborted();
  return placeAnswer(request.use, [...hits.flat(), ...notes.flat(), ...threadFacts], Date.now());
}
