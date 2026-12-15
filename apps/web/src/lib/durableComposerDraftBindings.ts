/**
 * Connects the durable draft core to this app: the thread and new-chat
 * composers (the composer draft store), the project coordinator's composer,
 * and the host's `composerDrafts.*` methods.
 */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  COMPOSER_DRAFT_KEY_PATTERN,
  WS_METHODS,
  type ComposerDraftKey,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
} from "@specweave-studio/contracts";
import { parseScopedThreadKey } from "@specweave-studio/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useEffect } from "react";

import {
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
} from "../composerDraftStore";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentCatalog } from "../connection/catalog";
import { environmentSession, readEnvironmentScope } from "../state/session";
import {
  getProjectCoordinatorComposer,
  type ProjectCoordinatorComposer,
} from "../studio/projectCoordinatorComposer";
import { pendingDraftWork } from "../components/chat/pendingDraftWork";
import type { LocalDraft, PortableDraft } from "../studio/personalContinuationDraft";
import {
  getPendingSnapShotAnimations,
  pendingSnapShotAnimationIdsForTarget,
} from "./snapShotAnimation";
import {
  readAttachmentUpload,
  releaseDraftAttachment,
  startAttachmentUpload,
} from "./attachmentUploadQueue";
import { createIndexedDbDraftJournal } from "./durableComposerDraftJournal";
import {
  createDurableDraftSync,
  type DurableDraftAttachment,
  type DurableDraftEdit,
  type DurableDraftSnapshot,
} from "./durableComposerDrafts";

const EDIT_LOG_STORAGE_KEY = "studio:composer-draft-edits:v1";
const EDIT_LOG_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

const commands = {
  get: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "composer-drafts:get",
    tag: WS_METHODS.composerDraftsGet,
  }),
  put: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "composer-drafts:put",
    tag: WS_METHODS.composerDraftsPut,
  }),
};

type CommandResult<A> = Awaited<ReturnType<typeof runAtomCommand<unknown, A, unknown>>>;

function unwrap<A>(result: CommandResult<A>): A {
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

const quiet = { reportFailure: false, reportDefect: false } as const;

function readEditLog(): Record<string, DurableDraftEdit> {
  try {
    const raw =
      typeof localStorage === "undefined" ? null : localStorage.getItem(EDIT_LOG_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, DurableDraftEdit>) : {};
  } catch {
    return {};
  }
}

let editLog: Record<string, DurableDraftEdit> | null = null;

export const durableComposerDrafts = createDurableDraftSync({
  transport: {
    get: async (environmentId, key) => {
      // No read access is "could not look", never "no draft": null would clear the composer.
      if (!readEnvironmentScope(environmentId as EnvironmentId, AuthOrchestrationReadScope)) {
        throw new Error("No read access to this machine's drafts.");
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        commands.get,
        { environmentId: environmentId as EnvironmentId, input: { key } },
        quiet,
      );
      return unwrap(result).draft;
    },
    peek: async (environmentId, key) => {
      // No read access is "could not look", never "no draft".
      if (!readEnvironmentScope(environmentId as EnvironmentId, AuthOrchestrationReadScope)) {
        throw new Error("No read access to this machine's drafts.");
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        commands.get,
        { environmentId: environmentId as EnvironmentId, input: { key, metadataOnly: true } },
        quiet,
      );
      return unwrap(result).draft;
    },
    put: async (environmentId, input) => {
      if (!readEnvironmentScope(environmentId as EnvironmentId, AuthOrchestrationOperateScope)) {
        throw new Error("This window may not save drafts to the host.");
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        commands.put,
        { environmentId: environmentId as EnvironmentId, input },
        quiet,
      );
      return unwrap(result);
    },
  },
  edits: {
    read: (key) => (editLog ??= readEditLog())[key],
    write: (key, edit) => {
      const log = (editLog ??= readEditLog());
      log[key] = edit;
      const oldest = edit.at - EDIT_LOG_MAX_AGE_MS;
      for (const [other, entry] of Object.entries(log)) {
        if (typeof entry?.at !== "number" || entry.at < oldest) delete log[other];
      }
      try {
        localStorage.setItem(EDIT_LOG_STORAGE_KEY, JSON.stringify(log));
      } catch {
        // Storage full or unavailable: the host copy still wins ties.
      }
    },
  },
  journal: createIndexedDbDraftJournal(),
  onError: (error) => console.warn("Could not save the draft to the host.", error),
});

/**
 * Resolves once this window is connected to the host with read access, so a
 * restore right after launch does not run before the session exists.
 */
export function whenHostReady(
  environmentId: string,
  signal: { cancelled: boolean },
): Promise<boolean> {
  const id = environmentId as EnvironmentId;
  const connectionAtom = environmentCatalog.stateAtom(id);
  const sessionAtom = environmentSession.sessionStateAtom(id);
  const ready = () =>
    readEnvironmentScope(id, AuthOrchestrationReadScope) &&
    Option.exists(
      AsyncResult.value(appAtomRegistry.get(connectionAtom)),
      (state) => state.phase === "connected",
    );
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const stops: Array<() => void> = [];
    const finish = (value: boolean) => {
      for (const stop of stops) stop();
      clearTimeout(timer);
      resolve(value);
    };
    const check = () => {
      if (signal.cancelled) finish(false);
      else if (ready()) finish(true);
    };
    const timer = setTimeout(() => finish(false), 120_000);
    stops.push(appAtomRegistry.subscribe(connectionAtom, check));
    stops.push(appAtomRegistry.subscribe(sessionAtom, check));
  });
}

type RestoreInput = Parameters<typeof durableComposerDrafts.restore>[0];

/**
 * Puts back this window's journaled draft at once, then reconciles with the
 * host when it is reachable (a newer edit from another window wins there).
 */
async function restoreLocalThenHost(
  environmentId: string,
  signal: { cancelled: boolean },
  input: RestoreInput,
): Promise<void> {
  try {
    await durableComposerDrafts.restoreLocal(input);
    if (signal.cancelled || !(await whenHostReady(environmentId, signal))) return;
    await durableComposerDrafts.restore(input);
  } catch (error) {
    console.warn("Could not restore the saved draft.", error);
  }
}

// ── Composers on screen, checked again when the window comes back ────────

/**
 * Each open composer's restore input, by host key. Another window can send or
 * change the same draft (the host is shared), so a window that comes back to
 * the front checks its copies against the host again.
 */
const openComposers = new Map<string, RestoreInput>();

function trackOpenComposer(input: RestoreInput): () => void {
  const id = `${input.target.environmentId}\u0000${input.target.key}`;
  openComposers.set(id, input);
  return () => {
    if (openComposers.get(id) === input) openComposers.delete(id);
  };
}

function refreshOpenComposers(): void {
  for (const input of openComposers.values()) {
    void durableComposerDrafts.refresh(input).catch((error: unknown) => {
      console.warn("Could not check the saved draft.", error);
    });
  }
}

function openComposerInput(environmentId: string, key: ComposerDraftKey): RestoreInput | undefined {
  return openComposers.get(`${environmentId}\u0000${key}`);
}

/** Said when a send stops because the draft already went out from another window. */
export const DRAFT_SENT_ELSEWHERE_MESSAGE =
  "This draft was already sent or changed in another window, so it was not sent again.";

// ── Thread and new-chat composers ────────────────────────────────────────

interface ThreadDraftTarget {
  readonly environmentId: string;
  readonly key: ComposerDraftKey;
}

function asDraftKey(key: string): ComposerDraftKey | null {
  return COMPOSER_DRAFT_KEY_PATTERN.test(key) ? (key as ComposerDraftKey) : null;
}

/** The host key of a composer draft store entry, or null for drafts kept only here. */
export function durableTargetForStoreKey(
  storeKey: string,
  environmentOfDraft: (storeKey: string) => string | undefined,
): ThreadDraftTarget | null {
  const threadRef = parseScopedThreadKey(storeKey);
  if (threadRef) {
    const key = asDraftKey(`thread:${threadRef.threadId}`);
    return key ? { environmentId: threadRef.environmentId, key } : null;
  }
  // New-chat drafts have a session naming their host; queued edits and
  // question answers do not and stay local.
  const environmentId = environmentOfDraft(storeKey);
  const key = environmentId ? asDraftKey(`draft:${storeKey}`) : null;
  return key && environmentId ? { environmentId, key } : null;
}

const toDurable = (
  attachment: ComposerImageAttachment | ComposerFileAttachment,
): DurableDraftAttachment | null =>
  attachment.file
    ? {
        id: attachment.id,
        type: attachment.type,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        file: attachment.file,
        ...(attachment.type === "image" && attachment.source ? { source: attachment.source } : {}),
      }
    : null;

export function snapshotOfThreadDraft(
  draft: ComposerThreadDraftState | undefined,
): DurableDraftSnapshot {
  if (!draft) return { prompt: "", attachments: [] };
  return {
    prompt: draft.prompt,
    attachments: [...draft.images, ...draft.files].flatMap((attachment) => {
      const durable = toDurable(attachment);
      return durable ? [durable] : [];
    }),
  };
}

let threadSyncStarted = false;

function startThreadDraftSync(): void {
  if (threadSyncStarted) return;
  threadSyncStarted = true;
  let previous = useComposerDraftStore.getState();
  useComposerDraftStore.subscribe((state) => {
    const before = previous;
    previous = state;
    if (state.draftsByThreadKey === before.draftsByThreadKey) return;
    const environmentOf = (storeKey: string) =>
      (state.draftThreadsByThreadKey[storeKey] ?? before.draftThreadsByThreadKey[storeKey])
        ?.environmentId;
    const changed = new Set([
      ...Object.keys(state.draftsByThreadKey),
      ...Object.keys(before.draftsByThreadKey),
    ]);
    for (const storeKey of changed) {
      const next = state.draftsByThreadKey[storeKey];
      if (next === before.draftsByThreadKey[storeKey]) continue;
      const target = durableTargetForStoreKey(storeKey, environmentOf);
      if (!target) continue;
      durableComposerDrafts.schedule(target, snapshotOfThreadDraft(next));
    }
  });
}

function addRestoredAttachments(
  target: ComposerThreadTarget,
  attachments: ReadonlyArray<DurableDraftAttachment>,
): void {
  const store = useComposerDraftStore.getState();
  const images: ComposerImageAttachment[] = [];
  const files: ComposerFileAttachment[] = [];
  for (const attachment of attachments) {
    const file =
      attachment.file instanceof File
        ? attachment.file
        : new File([attachment.file], attachment.name, { type: attachment.mimeType });
    if (attachment.type === "image") {
      images.push({
        type: "image",
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        ...(attachment.source ? { source: attachment.source } : {}),
        previewUrl: URL.createObjectURL(file),
        file,
      });
    } else {
      files.push({
        type: "file",
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        file,
      });
    }
  }
  if (images.length > 0) store.addImages(target, images);
  if (files.length > 0) store.addFiles(target, files);
}

/** Brings a thread's or new chat's host copy back into its composer when it opens. */
export function useDurableThreadDraftRestore(target: ComposerThreadTarget): void {
  const storeKey = composerTargetKey(target);
  useEffect(() => {
    startThreadDraftSync();
    const state = useComposerDraftStore.getState();
    const durable = durableTargetForStoreKey(
      storeKey,
      (key) => state.draftThreadsByThreadKey[key]?.environmentId,
    );
    if (!durable) return;
    const signal = { cancelled: false };
    const input = {
      target: durable,
      active: () => !signal.cancelled,
      local: () =>
        snapshotOfThreadDraft(useComposerDraftStore.getState().draftsByThreadKey[storeKey]),
      apply: (snapshot: DurableDraftSnapshot) => {
        if (signal.cancelled) return;
        const store = useComposerDraftStore.getState();
        const current = store.draftsByThreadKey[storeKey];
        const incoming = new Set(snapshot.attachments.map((attachment) => attachment.id));
        for (const image of current?.images ?? []) {
          if (!incoming.has(image.id)) store.removeImage(target, image.id);
        }
        for (const file of current?.files ?? []) {
          if (!incoming.has(file.id)) store.removeFile(target, file.id);
        }
        const present = new Set(
          [...(current?.images ?? []), ...(current?.files ?? [])].map((item) => item.id),
        );
        store.setPrompt(target, snapshot.prompt);
        addRestoredAttachments(
          target,
          snapshot.attachments.filter((attachment) => !present.has(attachment.id)),
        );
      },
    };
    void restoreLocalThenHost(durable.environmentId, signal, input);
    const untrack = trackOpenComposer(input);
    return () => {
      signal.cancelled = true;
      untrack();
    };
    // The target object changes identity on every render; its key does not.
  }, [storeKey]);
}

/**
 * Wraps a thread send: the composer clears at once, but the host keeps the
 * draft until the send is confirmed or fails (and the composer is restored).
 */
export function holdDurableThreadDraft(target: ComposerThreadTarget): () => void {
  const state = useComposerDraftStore.getState();
  const durable = durableTargetForStoreKey(
    composerTargetKey(target),
    (key) => state.draftThreadsByThreadKey[key]?.environmentId,
  );
  return durable ? durableComposerDrafts.hold(durable.key) : () => {};
}

/**
 * Run before a thread send: true when another window already sent (or
 * changed) the copy this composer shows. The composer then shows the host's
 * state, empty after a send, and the send must stop.
 */
export async function durableThreadDraftSentElsewhere(
  target: ComposerThreadTarget,
): Promise<"send" | "sent-elsewhere" | "edited"> {
  const storeKey = composerTargetKey(target);
  const state = useComposerDraftStore.getState();
  const before = state.draftsByThreadKey[storeKey];
  const durable = durableTargetForStoreKey(
    storeKey,
    (key) => state.draftThreadsByThreadKey[key]?.environmentId,
  );
  const input = durable ? openComposerInput(durable.environmentId, durable.key) : undefined;
  if (!input) return "send";
  if (await durableComposerDrafts.sentElsewhere(input)) return "sent-elsewhere";
  // Typed while the host answered: the send's snapshot is older than the composer.
  return useComposerDraftStore.getState().draftsByThreadKey[storeKey] === before
    ? "send"
    : "edited";
}

// ── Project coordinator composer ─────────────────────────────────────────

const coordinatorKey = (projectId: string) => asDraftKey(`coordinator:${projectId}`);

function snapshotOfCoordinator(composer: ProjectCoordinatorComposer): DurableDraftSnapshot {
  const { prompt, attachments } = composer.getSnapshot();
  return {
    prompt,
    attachments: attachments.flatMap((attachment) => {
      const durable = toDurable(attachment);
      return durable ? [durable] : [];
    }),
  };
}

/** Saves the coordinator's composer on every change and restores it when the project opens. */
export function useDurableCoordinatorDraft(
  environmentId: EnvironmentId,
  projectId: string,
  composer: ProjectCoordinatorComposer,
): void {
  useEffect(() => {
    const key = coordinatorKey(projectId);
    if (!key) return;
    const target = { environmentId, key };
    let last = composer.getSnapshot();
    const unsubscribe = composer.subscribe(() => {
      const next = composer.getSnapshot();
      if (next.prompt === last.prompt && next.attachments === last.attachments) return;
      last = next;
      durableComposerDrafts.schedule(target, snapshotOfCoordinator(composer));
    });
    const signal = { cancelled: false };
    const input: RestoreInput = {
      target,
      active: () => !signal.cancelled,
      local: () => snapshotOfCoordinator(composer),
      apply: (snapshot) => {
        if (signal.cancelled) return;
        const restored = snapshot.attachments.map((attachment) => {
          const file =
            attachment.file instanceof File
              ? attachment.file
              : new File([attachment.file], attachment.name, { type: attachment.mimeType });
          return attachment.type === "image"
            ? ({
                type: "image",
                id: attachment.id,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: attachment.sizeBytes,
                ...(attachment.source ? { source: attachment.source } : {}),
                previewUrl: URL.createObjectURL(file),
                file,
              } satisfies ComposerImageAttachment)
            : ({
                type: "file",
                id: attachment.id,
                name: attachment.name,
                mimeType: attachment.mimeType,
                sizeBytes: attachment.sizeBytes,
                file,
              } satisfies ComposerFileAttachment);
        });
        const incoming = new Set(restored.map((attachment) => attachment.id));
        for (const replaced of composer.getSnapshot().attachments) {
          // Each restored image owns a new URL, even when its upload ID survives.
          if (replaced.type === "image") URL.revokeObjectURL(replaced.previewUrl);
          if (!incoming.has(replaced.id)) releaseDraftAttachment(replaced);
        }
        composer.setPrompt(snapshot.prompt);
        composer.setAttachments(restored);
        last = composer.getSnapshot();
        for (const image of restored) startAttachmentUpload({ environmentId, image });
      },
    };
    void restoreLocalThenHost(environmentId, signal, input);
    const untrack = trackOpenComposer(input);
    return () => {
      signal.cancelled = true;
      untrack();
      unsubscribe();
    };
  }, [environmentId, projectId, composer]);
}

/** Run before a coordinator send; see `durableThreadDraftSentElsewhere`. */
export async function durableCoordinatorDraftSentElsewhere(
  environmentId: string,
  projectId: string,
): Promise<boolean> {
  const key = coordinatorKey(projectId);
  const input = key ? openComposerInput(environmentId, key) : undefined;
  return input ? durableComposerDrafts.sentElsewhere(input) : false;
}

// ── Save at once when the window may be about to go away ─────────────────

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const flush = () => void durableComposerDrafts.flush();
  window.addEventListener("blur", flush);
  window.addEventListener("pagehide", flush);
  window.addEventListener("beforeunload", flush);
  // A composer losing focus is the natural end of an edit.
  window.addEventListener("focusout", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
    else refreshOpenComposers();
  });
  // Back in front: a draft shown here may have been sent from another window or machine.
  window.addEventListener("focus", refreshOpenComposers);
}

// A personal continuation snapshots the visible editor but never clears or transfers its
// ownership. Keep both the topic key and the main assistant's project key on their host.
export async function readContinuationDraft(ref: ScopedThreadRef, main: ProjectId | null) {
  const key = main ? coordinatorKey(main) : asDraftKey("thread:" + ref.threadId);
  if (!key || !readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) {
    throw new Error("Reconnect to the original conversation with permission to use it.");
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    commands.get,
    {
      environmentId: ref.environmentId,
      input: { key, metadataOnly: true },
    },
    quiet,
  );
  if (result._tag !== "Success")
    throw new Error("Open the original conversation and check its saved draft, then try again.");
  const host = result.value.draft;
  const store = useComposerDraftStore.getState();
  const storeKey = composerTargetKey(ref);
  const topic = main ? undefined : store.draftsByThreadKey[storeKey];
  const composer = main ? getProjectCoordinatorComposer(ref.environmentId, main) : null;
  const assistant = composer?.getSnapshot();
  const attachments = assistant?.attachments ?? [...(topic?.images ?? []), ...(topic?.files ?? [])];
  const pending = assistant
    ? assistant.submitting ||
      !!assistant.problem ||
      !!assistant.preparing.length ||
      !!composer?.outgoing.size
    : !!store.backgroundSubmissionThreadKeys[storeKey] ||
      pendingDraftWork.has(storeKey) ||
      !!pendingSnapShotAnimationIdsForTarget(getPendingSnapShotAnimations(), ref).length;
  const local: LocalDraft = {
    prompt: assistant?.prompt ?? topic?.prompt ?? "",
    attachments,
    pending:
      pending ||
      attachments.some(({ id }) => {
        const upload = readAttachmentUpload(id);
        return (
          !!upload && (upload.status !== "ready" || upload.environmentId !== ref.environmentId)
        );
      }),
    hasLocalReferences: !!(
      topic?.terminalContexts.length ||
      topic?.threadContexts.length ||
      topic?.reviewComments.length ||
      topic?.previewAnnotations.length
    ),
    missingImage: !!topic?.persistedAttachments.some(
      ({ id }) => !topic.images.some((image) => image.id === id),
    ),
  };
  return { local, host };
}

/** Save before navigating so the existing topic restore hydrates real File objects and
 * starts fresh uploads. The host checks createOnly under its per-composer write lease. */
export async function createContinuationDraft(
  ref: ScopedThreadRef,
  draft: PortableDraft,
): Promise<boolean> {
  const key = asDraftKey("thread:" + ref.threadId);
  const storeKey = composerTargetKey(ref);
  const state = useComposerDraftStore.getState();
  if (
    !key ||
    !readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope) ||
    state.backgroundSubmissionThreadKeys[storeKey] ||
    pendingDraftWork.has(storeKey) ||
    composerDraftHasUserContent(state.draftsByThreadKey[storeKey])
  )
    return false;
  const result = await runAtomCommand(
    appAtomRegistry,
    commands.put,
    {
      environmentId: ref.environmentId,
      input: { key, createOnly: true, editedAt: Date.now(), ...draft },
    },
    quiet,
  );
  return (
    result._tag === "Success" &&
    result.value.revision === 1 &&
    !result.value.missingAttachmentIds.length
  );
}
