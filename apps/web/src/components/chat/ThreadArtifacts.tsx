import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import { executeAtomQuery } from "@specweave-studio/client-runtime/state/runtime";
import { turnItemDetailRevision } from "@specweave-studio/client-runtime/work-log/item-detail";
import type { OrchestrationV2TurnItem, ScopedThreadRef } from "@specweave-studio/contracts";
import { htmlRenderFileName } from "@specweave-studio/shared/htmlRender";
import { htmlRenderFromToolItem } from "@specweave-studio/shared/toolOutput";
import * as Schema from "effect/Schema";
import {
  ChevronDownIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileIcon,
  FileStackIcon,
  FileTextIcon,
  FileVideoIcon,
  GlobeIcon,
  HashIcon,
  ImageIcon,
  LinkIcon,
  ShapesIcon,
  ClipboardListIcon,
  TableIcon,
} from "lucide-react";
import { type ComponentProps, use, useEffect, useMemo, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { openFileInFront } from "~/lib/openInFront";
import {
  ARTIFACT_KIND_LABEL,
  shelfEntries,
  shelfLocalPath,
  type ShelfEntry,
} from "~/artifactShelf";
import {
  cachedDetailRead,
  isClaudeArtifactUrl,
  isNativeArtifactCandidate,
  type NativeArtifactDetailRead,
  type NativeArtifactReference,
  resolveNativeArtifacts,
} from "~/nativeArtifacts";
import { appAtomRegistry } from "../../rpc/atomRegistry";
// Relative, so the headless fixture (tests/project-workspace) can stand in for it.
import { useThreadProjection } from "../../state/entities";
import { useEnvironment, useUnreachableEnvironmentIds } from "../../state/environments";
import { useMachineNickname, useMachineNicknames } from "../../studio/machineNickname";
import { orchestrationEnvironment } from "../../state/orchestration";
import { viewerIso } from "~/viewerDate";
import { InViewerOverlay } from "~/viewerOverlayStore";
import {
  collectThreadArtifacts,
  settleThreadArtifacts,
  isViewableArtifact,
  nativeArtifact,
  type ThreadArtifact,
  type ThreadArtifactKind,
  type ThreadFileArtifact,
  type ThreadRenderArtifact,
  fileArtifact,
} from "~/threadArtifacts";
import { fileLinkMetaAtPath, mayBeDirectory, type MarkdownFileLinkMeta } from "~/markdown-links";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tip } from "../studio/shell/Tip";
import { ArtifactShelfList } from "./ArtifactShelfList";
import {
  readOriginSnapshot,
  remapShelfPath,
  shelfOrigins,
  type ShelfOrigin,
  type ShelfSnapshotEntry,
  useArtifactShelfState,
} from "./useArtifactShelfState";
import { useArtifactFileChecks } from "./useMissingArtifactFiles";
import { useExistingFileLinks } from "./useExistingFileLinks";
import { FeatureSlot, lazyFeature } from "../LazyFeature";
import type { ArtifactViewer as ArtifactViewerComponent } from "./ArtifactViewer";
import {
  artifactResource,
  extensionBadge,
  openExternally,
  type ViewableArtifact,
} from "./artifactViewerShared";

type ArtifactViewerProps = ComponentProps<typeof ArtifactViewerComponent>;

// The viewer and its previews (sheets, whiteboards, documents, decks) load on
// first open; a thread's list and cards do not need them.
const LazyArtifactViewer = lazyFeature<ArtifactViewerProps>(() =>
  import("./ArtifactViewer").then((module) => module.ArtifactViewer),
);

function ArtifactViewer(props: ArtifactViewerProps) {
  return (
    <FeatureSlot feature={LazyArtifactViewer} placement="overlay" onDismiss={props.onClose}>
      <LazyArtifactViewer {...props} />
    </FeatureSlot>
  );
}

const KIND_ICON: Record<ThreadArtifactKind, typeof FileIcon> = {
  image: ImageIcon,
  video: FileVideoIcon,
  audio: FileAudioIcon,
  html: HashIcon,
  markdown: FileTextIcon,
  pdf: FileTextIcon,
  code: FileCodeIcon,
  file: FileIcon,
  link: LinkIcon,
  native: GlobeIcon,
  sheet: TableIcon,
  whiteboard: ShapesIcon,
  form: ClipboardListIcon,
};

/** What an artifact is, in the overlay header's words. */
const KIND_LABEL = ARTIFACT_KIND_LABEL;

const artifactDetailReaders = new Map<string, NativeArtifactDetailRead<OrchestrationV2TurnItem>>();
/** A host that has not returned a tool call by then is asked again next time. */
const DETAIL_READ_TIMEOUT_MS = 10_000;

/**
 * Reads an Artifact call's full result, which the timeline withholds, once
 * per finished revision for the session.
 */
function artifactDetailReader(
  threadRef: ScopedThreadRef,
): NativeArtifactDetailRead<OrchestrationV2TurnItem> {
  const scope = `${threadRef.environmentId}:${threadRef.threadId}`;
  const existing = artifactDetailReaders.get(scope);
  if (existing) return existing;
  const reader = cachedDetailRead<OrchestrationV2TurnItem>(
    async (item) => {
      const result = await executeAtomQuery(
        appAtomRegistry,
        orchestrationEnvironment.turnItem({
          environmentId: threadRef.environmentId,
          input: {
            threadId: threadRef.threadId,
            itemId: item.id,
            revision: turnItemDetailRevision(item),
          },
        }),
        // A reconnecting host never answers; a hung read must not stay cached.
        {
          reportFailure: false,
          reportDefect: false,
          signal: AbortSignal.timeout(DETAIL_READ_TIMEOUT_MS),
        },
      );
      if (result._tag !== "Success") throw new Error("The host did not return the tool call.");
      return result.value.item;
    },
    (item) => `${item.id}:${turnItemDetailRevision(item)}`,
  );
  artifactDetailReaders.set(scope, reader);
  return reader;
}

const NO_NATIVE_ARTIFACTS: ReadonlyArray<NativeArtifactReference> = [];
/** A page the host did not answer for is asked again after this, doubling to the cap. */
const DETAIL_RETRY_MS = 15_000;
const DETAIL_RETRY_CAP_MS = 5 * 60_000;

/**
 * The pages the thread published with Claude Code's Artifact tool, one per
 * page at its latest version. Their results reach the client only on a
 * detail read, so one read per page, and only for publish calls. A page the
 * host did not answer for is asked again later, and at once when its machine
 * comes back; nothing is asked while it is offline.
 */
function useNativeArtifacts(
  threadRef: ScopedThreadRef | null,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem> | undefined,
): ReadonlyArray<NativeArtifactReference> {
  const candidates = useMemo(
    () => (turnItems ?? []).filter(isNativeArtifactCandidate),
    [turnItems],
  );
  const signature = candidates
    .map((item) => `${item.id}:${turnItemDetailRevision(item)}`)
    .join("\n");
  const scope = threadRef === null ? null : `${threadRef.environmentId}:${threadRef.threadId}`;
  const unreachable = useUnreachableEnvironmentIds();
  const offline = threadRef !== null && unreachable.has(threadRef.environmentId);
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{
    readonly scope: string;
    readonly refs: ReadonlyArray<NativeArtifactReference>;
  } | null>(null);
  useEffect(() => {
    if (threadRef === null || scope === null || candidates.length === 0 || offline) return;
    let active = true;
    let unanswered = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = artifactDetailReader(threadRef);
    void resolveNativeArtifacts(candidates, (item) =>
      read(item).catch((error: unknown) => {
        unanswered = true;
        throw error;
      }),
    ).then((refs) => {
      if (!active) return;
      setResolved({ scope, refs });
      if (unanswered) {
        const delay = Math.min(DETAIL_RETRY_CAP_MS, DETAIL_RETRY_MS * 2 ** Math.min(attempt, 5));
        retry = setTimeout(() => setAttempt((count) => count + 1), delay);
      }
    });
    return () => {
      active = false;
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [scope, signature, offline, attempt]);
  return candidates.length > 0 && resolved?.scope === scope ? resolved.refs : NO_NATIVE_ARTIFACTS;
}

/**
 * Everything a thread produced or pointed at: the files, pages, documents and
 * links its replies name, the pages it published with `html_render`, and the
 * claude.ai pages Claude Code published. Paths are settled on the host, so a
 * file in a sibling worktree lists where it really is.
 */
export function useThreadArtifacts(
  threadRef: ScopedThreadRef | null,
  cwd: string | undefined,
): ReadonlyArray<ThreadArtifact> {
  const thread = useThreadProjection(threadRef);
  const messages = thread?.projection.messages;
  const turnItems = thread?.projection.turnItems;
  const natives = useNativeArtifacts(threadRef, turnItems);
  const authored = useMemo(() => {
    const replies = (messages ?? [])
      .filter((message) => message.role === "assistant")
      .map((message) => ({ id: message.id, text: message.text }));
    const createdFiles = (turnItems ?? []).flatMap((item) =>
      item.type === "file_change" && item.status === "completed"
        ? (item.changes?.length
            ? item.changes.flatMap((change) =>
                /^(?:delete|remove)/i.test(change.operation) ? [] : [change.path],
              )
            : [item.fileName]
          ).map((path) => ({ path, itemId: item.id }))
        : [],
    );
    const fromText = collectThreadArtifacts(replies, cwd, createdFiles);
    const renders: ThreadRenderArtifact[] = [];
    for (const item of turnItems ?? []) {
      if (item.type !== "dynamic_tool" || item.status !== "completed") continue;
      const render = htmlRenderFromToolItem(item);
      if (!render) continue;
      renders.push({
        key: `render:${render.attachmentId}`,
        kind: "html",
        name: htmlRenderFileName(render.title),
        attachmentId: render.attachmentId,
        messageId: item.id,
      });
    }
    // Before the replies, so a reply's own mention of the page's URL lists as this entry.
    return [...renders.reverse(), ...natives.map(nativeArtifact), ...fromText];
  }, [cwd, messages, natives, turnItems]);
  return useSettledArtifacts(authored, threadRef, cwd);
}

/** The thread's artifacts the viewer opens, oldest first, as stepping through them goes. */
export function useThreadViewables(
  threadRef: ScopedThreadRef | null,
  cwd: string | undefined,
): ReadonlyArray<ViewableArtifact> {
  const artifacts = useThreadArtifacts(threadRef, cwd);
  return useMemo(() => artifacts.filter(isViewableArtifact).toReversed(), [artifacts]);
}

/** The artifacts with their paths settled on the host; files it lacks drop out. */
function useSettledArtifacts(
  authored: ReadonlyArray<ThreadArtifact>,
  threadRef: ScopedThreadRef | null,
  cwd: string | undefined,
): ReadonlyArray<ThreadArtifact> {
  const metaByKey = useMemo(
    () =>
      new Map(
        authored.flatMap((artifact) =>
          artifact.kind !== "link" && "meta" in artifact ? [[artifact.key, artifact.meta]] : [],
        ),
      ),
    [authored],
  );
  const settled = useExistingFileLinks(metaByKey, threadRef?.environmentId ?? null, cwd);
  return useMemo(() => settleThreadArtifacts(authored, settled), [authored, settled]);
}

/**
 * The thread header's artifacts chip: a count that opens the organized list,
 * and the viewer that steps through it. A thread continued from another
 * machine lists what its origin listed, found again in this checkout.
 */
export function ThreadArtifactsMenu(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly cwd: string | undefined;
  /** Inside a project: the list ends with a way to the project's Artifacts tab. */
  readonly onShowProjectArtifacts?: (() => void) | undefined;
}) {
  const tx = useTx();
  const thread = useThreadProjection(props.threadRef);
  const appThread = thread?.projection.thread;
  const environmentId = props.threadRef?.environmentId ?? null;
  const originsKey = JSON.stringify([
    appThread?.execution?.sourceRoot ?? null,
    appThread?.movedFrom ?? null,
  ]);
  const origins = useMemo(
    () => (environmentId === null ? [] : shelfOrigins(appThread, environmentId)),
    [environmentId, originsKey],
  );
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const own = useThreadArtifacts(props.threadRef, props.cwd);
  const origin = origins[0] ?? null;
  const originSnapshot = useMemo(
    () => (origin === null ? false : readOriginSnapshot(origin).length > 0),
    [origin],
  );
  // With a snapshot of the origin's list to count from, its own thread is
  // read only while its entries are on screen.
  const inherited = useInheritedArtifacts(
    origin,
    props.cwd,
    !originSnapshot || listOpen || openKey !== null,
  );
  const artifacts = useMemo(
    () => (inherited.artifacts.length === 0 ? own : [...own, ...inherited.artifacts]),
    [inherited.artifacts, own],
  );
  // Oldest first, so stepping forward moves forward in the thread.
  const viewable = useMemo(() => artifacts.filter(isViewableArtifact).toReversed(), [artifacts]);
  // When the list last opened: what has gone quiet since is aged against it.
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const shelfState = useArtifactShelfState(props.threadRef, {
    origins,
    workspaceRoot: props.cwd ?? null,
  });
  const { entries, notice } = useShelfEntries(
    props.threadRef,
    artifacts,
    shelfState,
    listOpen,
    openedAt,
    props.cwd,
    inherited,
  );
  const { recordSnapshot } = shelfState;
  useEffect(() => {
    if (listOpen) recordSnapshot(entries);
  }, [listOpen]);
  const stateByKey = useMemo(
    () => new Map(entries.map((entry) => [entry.artifact.key, entry] as const)),
    [entries],
  );
  // Entries, not artifacts: a thread that only named a pull request has nothing to list.
  if (entries.length === 0 || props.threadRef === null) return null;
  const index = viewable.findIndex((artifact) => artifact.key === openKey);
  // Logs fold away and are not counted, unless the thread named nothing else.
  const listed = entries.filter((entry) => !entry.hidden);
  const visible = listed.filter((entry) => entry.pinned || !entry.log).length || listed.length;
  const { onShowProjectArtifacts } = props;
  return (
    <>
      <Popover
        open={listOpen}
        onOpenChange={(open) => {
          if (open) setOpenedAt(Date.now());
          setListOpen(open);
        }}
      >
        {/* The file stack and "in this thread" set it apart from the project's Artifacts. */}
        <Tip label={tx("Artifacts in this thread")}>
          <PopoverTrigger
            render={
              <Button
                size="xs"
                variant="ghost"
                aria-label={`${visible} ${visible === 1 ? "artifact" : "artifacts"} in this thread`}
                data-thread-artifacts={visible}
              />
            }
          >
            <FileStackIcon aria-hidden />
            <span className="tabular-nums">{visible}</span>
          </PopoverTrigger>
        </Tip>
        <PopoverPopup align="end" padding="compact" className="w-96 max-w-[90vw]">
          <ArtifactShelfList
            heading={tx("Artifacts in this thread")}
            footer={
              onShowProjectArtifacts ? (
                <button
                  type="button"
                  className="w-full rounded-md px-2 py-1 text-left text-muted-foreground text-xs hover:bg-accent/50 hover:text-foreground"
                  data-thread-artifacts-project="true"
                  onClick={() => {
                    setListOpen(false);
                    onShowProjectArtifacts();
                  }}
                >
                  All project artifacts
                </button>
              ) : null
            }
            entries={entries}
            now={openedAt}
            notice={notice}
            iconFor={(entry) => KIND_ICON[entry.artifact.kind]}
            onOpen={(entry) => {
              // Links and claude.ai pages open in the browser; nothing frames them here.
              if (entry.artifact.kind === "native") {
                const url = entry.artifact.native.url;
                // A result that named another site has no link to offer.
                if (url === null) return;
                setListOpen(false);
                openExternally(url);
                return;
              }
              setListOpen(false);
              if (entry.artifact.kind === "link") openExternally(entry.artifact.url);
              else setOpenKey(entry.artifact.key);
            }}
            onPin={(entry, pinned) => shelfState.setPinned(entry.id, pinned)}
            onHide={(entry, hidden) => shelfState.setHidden(entry.id, hidden)}
          />
        </PopoverPopup>
      </Popover>
      {index >= 0 ? (
        <ArtifactViewer
          threadRef={props.threadRef}
          cwd={props.cwd}
          artifacts={viewable}
          index={index}
          onIndex={(next) => setOpenKey(viewable[next]?.key ?? null)}
          onClose={() => setOpenKey(null)}
          fileStateOf={(artifact) => {
            const entry = stateByKey.get(artifact.key);
            return entry?.fileState
              ? { state: entry.fileState, reason: entry.stateReason, offline: notice !== null }
              : null;
          }}
        />
      ) : null}
    </>
  );
}

/** What a continued thread carries from its origin, already moved into this checkout. */
interface InheritedArtifacts {
  readonly artifacts: ReadonlyArray<ThreadArtifact>;
  /** When the origin's messages named them, by message id. */
  readonly dates: ReadonlyMap<string, number>;
  readonly machineLabel: string | null;
}

const NO_INHERITED: InheritedArtifacts = { artifacts: [], dates: new Map(), machineLabel: null };

/** An origin's artifact as this checkout has it; a page kept as an attachment stays behind. */
function carriedArtifact(
  artifact: ThreadArtifact,
  fromRoot: string | null,
  toRoot: string | undefined,
): ThreadArtifact | null {
  const into = toRoot ?? null;
  if (artifact.kind === "native") {
    const localPath = remapShelfPath(artifact.native.localPath, fromRoot, into);
    return localPath === artifact.native.localPath
      ? artifact
      : nativeArtifact({ ...artifact.native, localPath });
  }
  if ("attachmentId" in artifact) return null;
  if (!("meta" in artifact)) return artifact;
  const path = remapShelfPath(artifact.meta.filePath, fromRoot, into);
  if (path === artifact.meta.filePath) return artifact;
  return fileArtifact(fileLinkMetaAtPath(artifact.meta, path, toRoot), artifact.messageId);
}

/** The entries an origin last showed here, for when its thread cannot be read. */
function snapshotArtifacts(
  snapshot: ReadonlyArray<ShelfSnapshotEntry>,
  root: string | null,
): ThreadArtifact[] {
  return snapshot.flatMap((entry): ThreadArtifact[] => {
    const messageId = `snapshot:${entry.id}`;
    if (entry.kind === "link" && entry.url) {
      try {
        const parsed = new URL(entry.url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return [];
        const host = parsed.hostname.replace(/^www\./, "");
        return [
          { key: entry.url, kind: "link", url: entry.url, host, name: entry.name, messageId },
        ];
      } catch {
        return [];
      }
    }
    if (entry.kind === "native") {
      // A link that is not a claude.ai page's is never carried; a page kept without one is.
      const url = entry.url === undefined ? null : isClaudeArtifactUrl(entry.url);
      if (!entry.path || (entry.url !== undefined && url === null)) return [];
      return [
        nativeArtifact({
          key: `claudeAgent:${url ?? `path:${entry.path}`}`,
          provider: "claudeAgent",
          title: entry.name,
          version: null,
          seq: null,
          localPath: entry.path,
          url,
          artifactId: null,
          audience: null,
          itemId: messageId,
          publishedAt: entry.at ?? null,
          source: "snapshot",
        }),
      ];
    }
    if (!entry.path || !entry.path.startsWith("/")) return [];
    return [fileArtifact(fileLinkMetaAtPath({}, entry.path, root ?? undefined), messageId)];
  });
}

/**
 * The entries of the thread this one continued: read from its own thread
 * while `live` and its machine is connected here, else from the snapshot it
 * left when its list was last opened here. Paths move from its checkout into
 * this one, so they are checked on this machine.
 */
function useInheritedArtifacts(
  origin: ShelfOrigin | null,
  cwd: string | undefined,
  live: boolean,
): InheritedArtifacts {
  const originRef = useMemo(
    () =>
      origin === null || !live
        ? null
        : { environmentId: origin.environmentId, threadId: origin.threadId },
    [origin?.environmentId, origin?.threadId, live],
  );
  const source = useThreadProjection(originRef);
  const fromThread = useThreadArtifacts(originRef, origin?.workspaceRoot ?? undefined);
  const originEnvironment = useEnvironment(origin?.environmentId ?? null);
  const nickname = useMachineNicknames();
  const messages = source?.projection.messages;
  const turnItems = source?.projection.turnItems;
  const sourceDates = useMemo(() => artifactDates(messages, turnItems), [messages, turnItems]);
  return useMemo(() => {
    if (origin === null) return NO_INHERITED;
    const loaded = originRef !== null && (messages?.length ?? 0) > 0;
    const snapshot = loaded ? [] : readOriginSnapshot(origin);
    const listed = loaded ? fromThread : snapshotArtifacts(snapshot, origin.workspaceRoot);
    return {
      artifacts: listed.flatMap(
        (artifact) => carriedArtifact(artifact, origin.workspaceRoot, cwd) ?? [],
      ),
      dates: loaded
        ? sourceDates
        : new Map(
            snapshot.flatMap((entry) =>
              entry.at === undefined ? [] : [[`snapshot:${entry.id}`, entry.at] as const],
            ),
          ),
      machineLabel: nickname(origin.environmentId, origin.machineLabel ?? originEnvironment?.label),
    };
  }, [
    cwd,
    fromThread,
    messages,
    nickname,
    origin,
    originEnvironment?.label,
    originRef,
    sourceDates,
  ]);
}

/** When each message and tool call was written. */
function artifactDates(
  messages: ReadonlyArray<{ readonly id: string; readonly createdAt: unknown }> | undefined,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem> | undefined,
): ReadonlyMap<string, number> {
  const byId = new Map<string, number>();
  const add = (id: string, value: unknown) => {
    const iso = viewerIso(value as Parameters<typeof viewerIso>[0]);
    const at = iso === null ? Number.NaN : Date.parse(iso);
    if (!Number.isNaN(at)) byId.set(id, at);
  };
  for (const message of messages ?? []) add(message.id, message.createdAt);
  // Turn items carry when they finished, or their last update.
  for (const item of turnItems ?? []) add(item.id, item.completedAt ?? item.updatedAt);
  return byId;
}

const SOURCE_LABEL_LENGTH = 48;

/** A reply named by its first line, plain text, short enough for a row. */
function replyLabel(text: string): string {
  const line = text
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0 && !part.startsWith("```"));
  const plain = (line ?? "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/[*_`~]/g, "")
    .trim();
  if (plain.length === 0) return "Reply";
  return plain.length > SOURCE_LABEL_LENGTH
    ? `${plain.slice(0, SOURCE_LABEL_LENGTH - 1).trimEnd()}…`
    : plain;
}

/** What named each artifact: a reply by its first line, or the kind of tool call. */
function artifactSources(
  messages:
    | ReadonlyArray<{ readonly id: string; readonly role: string; readonly text: string }>
    | undefined,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem> | undefined,
): ReadonlyMap<string, string> {
  const byId = new Map<string, string>();
  for (const message of messages ?? []) {
    if (message.role === "assistant") byId.set(message.id, replyLabel(message.text));
  }
  for (const item of turnItems ?? []) {
    if (item.type === "file_change") byId.set(item.id, "File change");
    else if (item.type === "dynamic_tool" && isNativeArtifactCandidate(item)) {
      byId.set(item.id, "Published to claude.ai");
    } else if (item.type === "dynamic_tool" && htmlRenderFromToolItem(item)) {
      byId.set(item.id, "Published page");
    }
  }
  return byId;
}

/**
 * Where each local file stands on the thread's machine, and what the list
 * says about the machine. An offline machine makes every file unreachable
 * without asking it; otherwise each folder is checked while the list is open.
 */
function useShelfFileChecks(
  threadRef: ScopedThreadRef | null,
  paths: ReadonlyArray<string>,
  enabled: boolean,
) {
  const environmentId = threadRef?.environmentId ?? null;
  const environment = useEnvironment(environmentId);
  const machine = useMachineNickname(environmentId, environment?.label) || null;
  const unreachable = useUnreachableEnvironmentIds();
  const offline =
    environmentId !== null && unreachable.has(environmentId)
      ? `${machine ?? "The machine"} is offline`
      : null;
  const checks = useArtifactFileChecks({ environmentId, paths, enabled, offline });
  return {
    checks,
    notice:
      offline !== null && paths.length > 0
        ? `${machine ?? "The machine"} is offline. Its files can't be checked until it is back.`
        : null,
  };
}

/**
 * The thread's artifacts as list entries: deduplicated, dated and named by
 * the message that last named them, and files checked against the host while
 * the list is open.
 */
function useShelfEntries(
  threadRef: ScopedThreadRef | null,
  artifacts: ReadonlyArray<ThreadArtifact>,
  { pinned, hidden }: Pick<ReturnType<typeof useArtifactShelfState>, "pinned" | "hidden">,
  checkFiles: boolean,
  now: number,
  cwd: string | undefined,
  inherited: InheritedArtifacts = NO_INHERITED,
): { readonly entries: ReadonlyArray<ShelfEntry>; readonly notice: string | null } {
  const thread = useThreadProjection(threadRef);
  const messages = thread?.projection.messages;
  const turnItems = thread?.projection.turnItems;
  const dates = useMemo(() => artifactDates(messages, turnItems), [messages, turnItems]);
  const sources = useMemo(() => artifactSources(messages, turnItems), [messages, turnItems]);
  const paths = useMemo(
    () => artifacts.flatMap((artifact) => shelfLocalPath(artifact) ?? []),
    [artifacts],
  );
  const { checks, notice } = useShelfFileChecks(threadRef, paths, checkFiles);
  const carried = useMemo(() => new Set(inherited.artifacts), [inherited.artifacts]);
  const entries = useMemo(
    () =>
      shelfEntries({
        artifacts,
        mentionedAt: (artifact) =>
          dates.get(artifact.messageId) ?? inherited.dates.get(artifact.messageId) ?? null,
        source: (artifact) => {
          // A result with no claude.ai link does not read as published there.
          if (artifact.kind === "native" && artifact.native.url === null) return null;
          const label = sources.get(artifact.messageId);
          return label ? { label } : null;
        },
        inherited: (artifact) =>
          carried.has(artifact) ? { machineLabel: inherited.machineLabel } : null,
        root: cwd ?? null,
        fileChecks: checks,
        pinned,
        hidden,
        now,
      }),
    [artifacts, carried, checks, cwd, dates, hidden, inherited, now, pinned, sources],
  );
  return { entries, notice };
}

/**
 * The viewer opened on one artifact with every viewable artifact of its
 * thread a step away, oldest first; the ones the click came with stay in
 * reach even when the thread's own list does not name them.
 */
function ThreadSequenceViewer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  /** What the click came with: a message's cards or its file links. */
  readonly local: ReadonlyArray<ViewableArtifact>;
  readonly initialKey: string;
  readonly onClose: () => void;
  readonly reveal?: { readonly key: string; readonly line: number } | undefined;
  readonly onOpenInPanel?: ((artifact: ThreadFileArtifact) => void) | undefined;
}) {
  const thread = useThreadArtifacts(props.threadRef, props.cwd);
  const sequence = useMemo(() => {
    const inThread = thread.filter(isViewableArtifact).toReversed();
    const keys = new Set(inThread.map((artifact) => artifact.key));
    return [...inThread, ...props.local.filter((artifact) => !keys.has(artifact.key))];
  }, [props.local, thread]);
  const [key, setKey] = useState(props.initialKey);
  const index = sequence.findIndex((artifact) => artifact.key === key);
  if (sequence.length === 0) return null;
  return (
    <ArtifactViewer
      threadRef={props.threadRef}
      cwd={props.cwd}
      artifacts={sequence}
      index={Math.max(0, index)}
      onIndex={(next) => setKey(sequence[next]?.key ?? props.initialKey)}
      onClose={props.onClose}
      reveal={props.reveal}
      onOpenInPanel={props.onOpenInPanel}
    />
  );
}

const CARD_KINDS = new Set<ThreadArtifactKind>([
  "image",
  "video",
  "audio",
  "html",
  "pdf",
  "markdown",
  "sheet",
  "whiteboard",
  "form",
]);

/**
 * The images, videos, pages and documents one message names, as cards. A card
 * opens the viewer, which steps through the rest.
 */
export function ArtifactCards(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly cwd: string | undefined;
  readonly text: string;
}) {
  const tx = useTx();
  const authored = useMemo(
    () =>
      collectThreadArtifacts([{ id: "message", text: props.text }], props.cwd)
        .filter((artifact) => CARD_KINDS.has(artifact.kind))
        .reverse(),
    [props.cwd, props.text],
  );
  const cards = useSettledArtifacts(authored, props.threadRef, props.cwd).filter(
    isViewableArtifact,
  );
  const [openKey, setOpenKey] = useState<string | null>(null);
  // Under a report in the overlay, a viewer of its own would take the overlay
  // and close the report with it; the file opens in the report's place instead,
  // with Back to the report.
  const inViewerOverlay = use(InViewerOverlay);
  if (cards.length === 0 || props.threadRef === null) return null;
  const threadRef = props.threadRef;
  const open = (card: ViewableArtifact) => {
    if (inViewerOverlay && "meta" in card) {
      openFileInFront({
        environmentId: threadRef.environmentId,
        threadRef,
        cwd: props.cwd ?? "",
        path: card.meta.filePath,
        line: card.meta.line,
      });
      return;
    }
    setOpenKey(card.key);
  };
  return (
    <>
      <ul className="artifact-cards" aria-label={tx("Attachments")}>
        {cards.map((card) => (
          <li key={card.key}>
            <button
              type="button"
              className="artifact-card"
              data-artifact-card={card.kind}
              onClick={() => open(card)}
            >
              <ArtifactThumbnail threadRef={threadRef} artifact={card} />
              <span className="artifact-card-label">
                <span className="report-reader-badge" aria-hidden>
                  {extensionBadge(card.name)}
                </span>
                <span className="truncate">{card.name}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {openKey !== null ? (
        <ThreadSequenceViewer
          threadRef={threadRef}
          cwd={props.cwd}
          local={cards}
          initialKey={openKey}
          onClose={() => setOpenKey(null)}
        />
      ) : null}
    </>
  );
}

function ArtifactThumbnail(props: {
  readonly threadRef: ScopedThreadRef;
  readonly artifact: ViewableArtifact;
}) {
  const { artifact } = props;
  const media = artifact.kind === "image" || artifact.kind === "video";
  const resource = useMemo(
    () => (media ? artifactResource(props.threadRef, artifact) : null),
    [artifact, media, props.threadRef],
  );
  const asset = useAssetUrlState(props.threadRef.environmentId, resource);
  const url = asset._tag === "Success" ? asset.url : null;
  if (url && artifact.kind === "image") {
    return <img src={url} alt="" className="artifact-card-thumb" loading="lazy" />;
  }
  if (url && artifact.kind === "video") {
    return <video src={`${url}#t=0.1`} muted preload="metadata" className="artifact-card-thumb" />;
  }
  const Icon = KIND_ICON[artifact.kind];
  return (
    <span className="artifact-card-thumb artifact-card-icon">
      <Icon aria-hidden />
    </span>
  );
}

/**
 * A file a message links to, opened in the overlay with the message's other
 * files a step away. The links are already settled on the host.
 */
export function MessageFileViewer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  /** The link that was clicked. */
  readonly target: MarkdownFileLinkMeta;
  /** Every file link in the message, in the order it names them. */
  readonly links: ReadonlyArray<MarkdownFileLinkMeta>;
  readonly onClose: () => void;
  readonly onOpenInPanel?: ((meta: MarkdownFileLinkMeta) => void) | undefined;
}) {
  const artifacts = useMemo(() => {
    const byKey = new Map<string, ThreadFileArtifact>();
    for (const meta of [...props.links, props.target]) {
      if (mayBeDirectory(meta) || meta.unresolved) continue;
      const artifact = fileArtifact(meta, "message");
      if (artifact.kind === "markdown" || byKey.has(artifact.key)) continue;
      byKey.set(artifact.key, artifact);
    }
    return [...byKey.values()];
  }, [props.links, props.target]);
  const targetKey = fileArtifact(props.target, "message").key;
  if (artifacts.length === 0) return null;
  return (
    <ThreadSequenceViewer
      threadRef={props.threadRef}
      cwd={props.cwd}
      local={artifacts}
      initialKey={targetKey}
      onClose={props.onClose}
      reveal={props.target.line ? { key: targetKey, line: props.target.line } : undefined}
      onOpenInPanel={
        props.onOpenInPanel
          ? (artifact) =>
              props.onOpenInPanel?.(
                artifact.key === targetKey ? props.target : (artifact.meta as MarkdownFileLinkMeta),
              )
          : undefined
      }
    />
  );
}

const STRIP_OPEN_STORAGE_KEY = "studio:viewer-thread-artifacts-open:v1";

/**
 * The thread's artifacts as a strip of tiles, newest first, above the thread
 * beside the viewer: one press puts another of them on the left.
 */
export function ThreadArtifactStrip(props: {
  readonly threadRef: ScopedThreadRef;
  /** Oldest first, as `useThreadViewables` gives them. */
  readonly artifacts: ReadonlyArray<ViewableArtifact>;
  /** The one the viewer shows, if it is one of them. */
  readonly currentKey: string | null;
  readonly onOpen: (key: string) => void;
}) {
  const tx = useTx();
  // Folded, the strip gives its height back to the thread; the choice holds on this device.
  const [open, setOpen] = useLocalStorage<boolean, boolean>(
    STRIP_OPEN_STORAGE_KEY,
    true,
    Schema.Boolean,
  );
  if (props.artifacts.length === 0) return null;
  return (
    <section
      className="viewer-thread-artifacts"
      data-open={open}
      aria-label={tx("Artifacts in this thread")}
    >
      <h3 className="viewer-thread-artifacts-title">
        <button
          type="button"
          className="viewer-thread-artifacts-toggle"
          aria-expanded={open}
          aria-controls="viewer-thread-artifacts-list"
          onClick={() => setOpen(!open)}
        >
          {renderRich(tx("Artifacts {span}"), {
            span: <span className="tabular-nums">{props.artifacts.length}</span>,
          })}
          <ChevronDownIcon aria-hidden className="viewer-thread-artifacts-chevron" />
        </button>
      </h3>
      <ul id="viewer-thread-artifacts-list" className="viewer-thread-artifacts-list" hidden={!open}>
        {props.artifacts.toReversed().map((artifact) => (
          <li key={artifact.key}>
            <button
              type="button"
              className="viewer-thread-artifact"
              data-strip-artifact={artifact.kind}
              aria-current={artifact.key === props.currentKey ? "true" : undefined}
              aria-label={`${KIND_LABEL[artifact.kind]}: ${artifact.name}`}
              onClick={() => props.onOpen(artifact.key)}
            >
              <ArtifactThumbnail threadRef={props.threadRef} artifact={artifact} />
              <span className="viewer-thread-artifact-name">
                <span className="report-reader-badge" aria-hidden>
                  {extensionBadge(artifact.name)}
                </span>
                <span className="truncate">{artifact.name}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
