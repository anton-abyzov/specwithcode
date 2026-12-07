/**
 * The read-only summaries a mod may ask for beyond sessions and SpecWeave:
 * usage (`usage:read`), Git (`git:read`) and artifacts (`artifacts:read`).
 *
 * Usage and Git are built and bounded on the server (`mods.usage`,
 * `mods.git`). Artifacts exist only in this client, so they are bounded here.
 * A mod never chooses what is read: none of the requests takes input.
 */
import {
  clipModText,
  MOD_ARTIFACT_TITLE_LENGTH,
  MOD_ARTIFACTS_MAX_PER_THREAD,
  MOD_ARTIFACTS_MAX_THREADS,
  type EnvironmentId,
  type ModArtifactsResult,
  type ModPermission,
} from "@specweave-studio/contracts";
import { htmlRenderFileName } from "@specweave-studio/shared/htmlRender";
import { htmlRenderFromToolItem } from "@specweave-studio/shared/toolOutput";
import { useParams } from "@tanstack/react-router";
import { type RefObject, useEffect, useMemo, useState } from "react";

import {
  useProject,
  useServerConfigs,
  useThreadProjection,
  useThreadShell,
} from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { collectThreadArtifacts, type ThreadArtifact } from "../threadArtifacts";
import { resolveThreadRouteRef } from "../threadRoutes";
import type { ModDataEvent, ModRequestMethod } from "./protocol";

/** How often usage and Git are re-read while a mod that may see them runs. */
const USAGE_REFRESH_MS = 60_000;
const GIT_REFRESH_MS = 30_000;

type Post = (message: unknown) => void;

/**
 * One summary a mod follows. It answers the mod's request, holding a request
 * made before the first read until that read ends so the call never hangs,
 * and sends the summary's event once per change after the mod has started.
 */
export class ModFeed<T> {
  private value: T | null = null;
  private failure: string | null = null;
  private started = false;
  private sent: string | null = null;
  private readonly waiting: number[] = [];

  constructor(
    private readonly event: ModDataEvent,
    private readonly post: Post,
  ) {}

  /** The latest read: a value, or why there is none. Both null while the first read runs. */
  update(value: T | null, failure: string | null): void {
    this.value = value;
    this.failure = value === null ? failure : null;
    if (value === null && this.failure === null) return;
    for (const requestId of this.waiting.splice(0)) this.respond(requestId);
    this.announce();
  }

  /** The mod's hooks are registered; it hears about the current summary now. */
  start(): void {
    this.started = true;
    this.announce();
  }

  request(requestId: number): void {
    if (this.value === null && this.failure === null) this.waiting.push(requestId);
    else this.respond(requestId);
  }

  private respond(requestId: number): void {
    this.post(
      this.value === null
        ? { type: "response", requestId, ok: false, error: this.failure ?? "Not available." }
        : { type: "response", requestId, ok: true, value: this.value },
    );
  }

  private announce(): void {
    if (!this.started || this.value === null) return;
    const serialized = JSON.stringify(this.value);
    if (serialized === this.sent) return;
    this.sent = serialized;
    this.post({ type: "event", event: this.event, e: this.value });
  }
}

/** A name without anything in front of its last slash: a file is shown by name, never by place. */
const baseName = (name: string): string =>
  name.split(/[\\/]/u).findLast((part) => part.trim().length > 0) ?? "";

/**
 * An address, a query or fragment, a host or file name, a numbered or local
 * host with or without a port, an account, or the start of a folder.
 */
const NOT_A_LABEL = new RegExp(
  [
    String.raw`:\/\/|[?#\\@]|%[0-9a-f]{2}|www\.`,
    // example.test, report.pdf
    String.raw`[a-z0-9-]\.[a-z]{2,}`,
    // 10.0.0.5, 10.0.0.5:8080, [::1], localhost, intranet:8080
    String.raw`(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])|\[[0-9a-f:.]+\]|\blocalhost\b|[a-z][a-z0-9-]*:\d{1,5}\b`,
    // ~/notes, ./a, ../a, /abs, a/b/c
    String.raw`^\s*(?:~|\.{0,2}\/)|[^\s/]\/[^\s/]+\/[^\s/]`,
  ].join("|"),
  "iu",
);

/**
 * A label a reply wrote, when it is only words. One that holds an address, a
 * host, `?`, `#` or a folder is refused whole: a part of it would still carry
 * a part of the address.
 */
export function safeModLabel(label: string): string | null {
  const text = label.replace(/\s+/gu, " ").trim();
  return text.length === 0 || NOT_A_LABEL.test(text) ? null : text;
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * What a mod may see of one artifact.
 *
 * A file is shown by its name. A link the reply gave no label is named after
 * its address (its host, or the end of its path), so it is called "Link". A
 * labelled link keeps its label only when the label is plain words and is not
 * a piece of the address itself.
 */
export function modArtifactSource(artifact: ThreadArtifact): ModArtifactSource {
  if (artifact.kind === "link") {
    const label = artifact.labelled === true ? safeModLabel(artifact.name) : null;
    const address = [artifact.url, decoded(artifact.url)].join(" ").toLowerCase();
    const fromAddress =
      label === null || (!label.includes(" ") && address.includes(label.toLowerCase()));
    return { name: fromAddress ? "Link" : label, kind: "link", titled: true };
  }
  if (artifact.kind === "native") {
    return { name: safeModLabel(artifact.name) ?? "Untitled", kind: "native", titled: true };
  }
  return { name: artifact.name, kind: artifact.kind };
}

/** The fields of an artifact a mod may see; its key, path, URL and message stay here. */
interface ModArtifactSource {
  readonly name: string;
  readonly kind: string;
  /**
   * True when `name` is a checked title and not a file's name. Anything else
   * is cut to what follows its last slash, so a path never passes.
   */
  readonly titled?: boolean;
}

/** Bounded titles and kinds of each thread's artifacts. Nothing else is copied. */
export function buildModArtifacts(
  threads: ReadonlyArray<{
    readonly title: string;
    readonly artifacts: ReadonlyArray<ModArtifactSource>;
  }>,
): ModArtifactsResult {
  let truncated = threads.length > MOD_ARTIFACTS_MAX_THREADS;
  const rows = threads.slice(0, MOD_ARTIFACTS_MAX_THREADS).map((thread) => {
    truncated ||= thread.artifacts.length > MOD_ARTIFACTS_MAX_PER_THREAD;
    return {
      thread: clipModText(thread.title, MOD_ARTIFACT_TITLE_LENGTH) || "Untitled session",
      artifacts: thread.artifacts.slice(0, MOD_ARTIFACTS_MAX_PER_THREAD).map((artifact) => ({
        title:
          clipModText(
            artifact.titled === true ? artifact.name : baseName(artifact.name),
            MOD_ARTIFACT_TITLE_LENGTH,
          ) || "Untitled",
        kind: clipModText(artifact.kind, 24),
      })),
    };
  });
  return { threads: rows, truncated };
}

/** What a mod without `threads:read` is told the open session is called. */
export const MOD_OPEN_SESSION_LABEL = "Open session";

/** The session open in this window, as far as its artifacts go. */
export interface ModOpenThread {
  readonly title: string;
  /** The session's own working copy, when it has one. */
  readonly worktreePath: string | null | undefined;
  /** The folder of the session's project: where its files are when it has no working copy. */
  readonly workspaceRoot: string | null | undefined;
  /** True for a session of the personal assistant, whose artifacts are private. */
  readonly personal: boolean;
  readonly replies: ReadonlyArray<{ readonly id: string; readonly text: string }>;
  /** Titles of the pages the session rendered, oldest first. */
  readonly pages: ReadonlyArray<string>;
}

/**
 * The artifacts of the open session for a mod. The session's title is a
 * person's words about their work, so it goes only to a mod that may already
 * read session titles (`threads:read`); the personal assistant's sessions are
 * never listed.
 */
export function buildOpenThreadArtifacts(
  thread: ModOpenThread | null,
  canReadThreads: boolean,
): ModArtifactsResult {
  if (thread === null || thread.personal) return buildModArtifacts([]);
  const cwd = thread.worktreePath ?? thread.workspaceRoot ?? undefined;
  return buildModArtifacts([
    {
      title: canReadThreads ? thread.title : MOD_OPEN_SESSION_LABEL,
      artifacts: [
        ...thread.pages
          .map((title): ModArtifactSource => ({ name: htmlRenderFileName(title), kind: "html" }))
          .toReversed(),
        ...collectThreadArtifacts(thread.replies, cwd).map(modArtifactSource),
      ],
    },
  ]);
}

/**
 * Artifacts of the session open in this window, when it belongs to the mod's
 * host. Only that session's messages are loaded in the client; nothing is
 * fetched for the mod's sake.
 */
function useOpenThreadArtifacts(
  environmentId: EnvironmentId,
  enabled: boolean,
  canReadThreads: boolean,
): ModArtifactsResult | null {
  const routeRef = useParams({ strict: false, select: resolveThreadRouteRef });
  const ref =
    enabled && routeRef !== null && routeRef.environmentId === environmentId ? routeRef : null;
  const shell = useThreadShell(ref);
  const project = useProject(
    ref === null || shell === null
      ? null
      : { environmentId: ref.environmentId, projectId: shell.projectId },
  );
  const thread = useThreadProjection(ref);
  const messages = thread?.projection.messages;
  const turnItems = thread?.projection.turnItems;
  const title = shell?.title ?? "";
  const worktreePath = shell?.worktreePath;
  const workspaceRoot = project?.workspaceRoot;
  // Until the project is known the session is treated as private.
  const personal = project === null || project.workspaceSettings?.kind === "personal";
  return useMemo(() => {
    if (!enabled) return null;
    if (ref === null) return buildOpenThreadArtifacts(null, canReadThreads);
    const pages: string[] = [];
    for (const item of turnItems ?? []) {
      if (item.type !== "dynamic_tool" || item.status !== "completed") continue;
      const render = htmlRenderFromToolItem(item);
      if (render) pages.push(render.title);
    }
    return buildOpenThreadArtifacts(
      {
        title,
        worktreePath,
        workspaceRoot,
        personal,
        replies: (messages ?? [])
          .filter((message) => message.role === "assistant")
          .map((message) => ({ id: message.id, text: message.text })),
        pages,
      },
      canReadThreads,
    );
  }, [
    canReadThreads,
    enabled,
    messages,
    personal,
    ref,
    title,
    turnItems,
    workspaceRoot,
    worktreePath,
  ]);
}

const PREDATES = "This SpecWithCode service predates this access for mods. Update it first.";

/** Polls one of the server's summaries while `active`. */
function useServerSummary<A, E>(
  atom: Parameters<typeof useEnvironmentQuery<A, E>>[0],
  active: boolean,
  refreshMs: number,
) {
  const { data, error, refresh } = useEnvironmentQuery(active ? atom : null);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(refresh, refreshMs);
    return () => window.clearInterval(timer);
  }, [active, refresh, refreshMs]);
  return { data, failed: data === null && error !== null };
}

interface ModDataFeeds {
  /** Answers one of the three summary requests; false for any other method. */
  readonly answer: (method: ModRequestMethod, requestId: number) => boolean;
  /** Call when the mod reports it has started: it then hears each summary it may see. */
  readonly started: () => void;
}

/**
 * The usage, Git and artifact summaries for one mod's frame. A feed exists
 * only for a permission the mod was approved for, so a request without it is
 * refused before it reaches here (`decideModRequest`) and no event is sent.
 */
export function useModDataFeeds(
  environmentId: EnvironmentId,
  permissions: ReadonlyArray<ModPermission>,
  frameRef: RefObject<HTMLIFrameElement | null>,
): ModDataFeeds {
  const canUsage = permissions.includes("usage:read");
  const canGit = permissions.includes("git:read");
  const canArtifacts = permissions.includes("artifacts:read");
  const supported =
    useServerConfigs().get(environmentId)?.environment.capabilities.studioModsSummaries === true;

  // Made once per frame: the feeds remember what the mod was last told.
  const [{ usage: usageFeed, git: gitFeed, artifacts: artifactsFeed }] = useState(() => {
    const post: Post = (message) => frameRef.current?.contentWindow?.postMessage(message, "*");
    return {
      usage: new ModFeed<unknown>("usage.changed", post),
      git: new ModFeed<unknown>("git.changed", post),
      artifacts: new ModFeed<unknown>("artifacts.changed", post),
    };
  });

  const usage = useServerSummary(
    serverEnvironment.modsUsage({ environmentId, input: {} }),
    canUsage && supported,
    USAGE_REFRESH_MS,
  );
  const git = useServerSummary(
    serverEnvironment.modsGit({ environmentId, input: {} }),
    canGit && supported,
    GIT_REFRESH_MS,
  );
  const artifacts = useOpenThreadArtifacts(
    environmentId,
    canArtifacts,
    permissions.includes("threads:read"),
  );

  useEffect(() => {
    if (!canUsage) return;
    if (!supported) usageFeed.update(null, PREDATES);
    else usageFeed.update(usage.data, usage.failed ? "Could not read usage on this host." : null);
  }, [canUsage, supported, usage.data, usage.failed, usageFeed]);
  useEffect(() => {
    if (!canGit) return;
    if (!supported) gitFeed.update(null, PREDATES);
    else gitFeed.update(git.data, git.failed ? "Could not read Git on this host." : null);
  }, [canGit, supported, git.data, git.failed, gitFeed]);
  useEffect(() => {
    if (canArtifacts) artifactsFeed.update(artifacts, null);
  }, [artifacts, artifactsFeed, canArtifacts]);

  return useMemo(
    (): ModDataFeeds => ({
      answer: (method, requestId) => {
        const feed =
          method === "usage.summary"
            ? usageFeed
            : method === "git.summary"
              ? gitFeed
              : method === "artifacts.list"
                ? artifactsFeed
                : null;
        feed?.request(requestId);
        return feed !== null;
      },
      started: () => {
        if (canUsage) usageFeed.start();
        if (canGit) gitFeed.start();
        if (canArtifacts) artifactsFeed.start();
      },
    }),
    [artifactsFeed, canArtifacts, canGit, canUsage, gitFeed, usageFeed],
  );
}
