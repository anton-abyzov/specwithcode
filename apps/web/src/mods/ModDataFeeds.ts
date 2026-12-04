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

import { useServerConfigs, useThreadProjection, useThreadShell } from "../state/entities";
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

/** A name without anything in front of its last slash: a title is never a path or an address. */
const baseName = (name: string): string =>
  name.split(/[\\/]/u).findLast((part) => part.trim().length > 0) ?? "";

/**
 * What a mod may see of one artifact. A link the reply gave no label is named
 * after its address (its host, or the end of its path), which a mod must not
 * see, so it is called "Link"; a labelled link keeps the label the reply wrote.
 */
export function modArtifactSource(artifact: ThreadArtifact): ModArtifactSource {
  if (artifact.kind !== "link") return { name: artifact.name, kind: artifact.kind };
  const address = artifact.url.toLowerCase();
  const name = artifact.name.trim();
  const fromAddress =
    name.length === 0 || name === artifact.host || address.includes(name.toLowerCase());
  return { name: fromAddress ? "Link" : name, kind: "link" };
}

/** The fields of an artifact a mod may see; its key, path, URL and message stay here. */
interface ModArtifactSource {
  readonly name: string;
  readonly kind: string;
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
        title: clipModText(baseName(artifact.name), MOD_ARTIFACT_TITLE_LENGTH) || "Untitled",
        kind: clipModText(artifact.kind, 24),
      })),
    };
  });
  return { threads: rows, truncated };
}

/**
 * Artifacts of the session open in this window, when it belongs to the mod's
 * host. Only that session's messages are loaded in the client; nothing is
 * fetched for the mod's sake.
 */
function useOpenThreadArtifacts(
  environmentId: EnvironmentId,
  enabled: boolean,
): ModArtifactsResult | null {
  const routeRef = useParams({ strict: false, select: resolveThreadRouteRef });
  const ref =
    enabled && routeRef !== null && routeRef.environmentId === environmentId ? routeRef : null;
  const shell = useThreadShell(ref);
  const thread = useThreadProjection(ref);
  const messages = thread?.projection.messages;
  const turnItems = thread?.projection.turnItems;
  const title = shell?.title ?? "";
  const cwd = shell?.worktreePath ?? undefined;
  return useMemo(() => {
    if (!enabled) return null;
    if (ref === null) return buildModArtifacts([]);
    const replies = (messages ?? [])
      .filter((message) => message.role === "assistant")
      .map((message) => ({ id: message.id, text: message.text }));
    const pages: ModArtifactSource[] = [];
    for (const item of turnItems ?? []) {
      if (item.type !== "dynamic_tool" || item.status !== "completed") continue;
      const render = htmlRenderFromToolItem(item);
      if (render) pages.push({ name: htmlRenderFileName(render.title), kind: "html" });
    }
    return buildModArtifacts([
      {
        title,
        artifacts: [
          ...pages.toReversed(),
          ...collectThreadArtifacts(replies, cwd).map(modArtifactSource),
        ],
      },
    ]);
  }, [cwd, enabled, messages, ref, title, turnItems]);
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
  const artifacts = useOpenThreadArtifacts(environmentId, canArtifacts);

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
