import { createContext, useContext, type ReactNode } from "react";
import {
  ChatAttachment as ChatAttachmentSchema,
  type ChatAttachment,
  type EnvironmentId,
  type ModelSelection,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";

import { outgoingText, remainderAfterSent } from "../lib/sendIdentity";

/** Where in the opened thread to land, such as a quoted passage. */
export interface ProjectThreadOpenOptions {
  readonly hash?: string;
  /** A fresh activation lets the same link reveal its passage again. */
  readonly state?: { readonly assistantCitationActivation?: string };
}

export interface ProjectMessageRouting {
  readonly coordinatorThreadId: ThreadId | null;
  /** Present only while the requests overlay is mounted. */
  readonly onCoordinatorRequestsResolved?: (() => void) | undefined;
  /** Closes the requests overlay, focusing the given element instead of its opener. */
  readonly closeCoordinatorRequests?: ((focus?: HTMLElement | null) => void) | undefined;
  /**
   * The coordinator's open question as the project page answers it, so the
   * requests overlay shows the same card and draft instead of its own.
   */
  readonly coordinatorQuestion?:
    | import("../components/studio/CoordinatorQuestionCard").CoordinatorQuestionRecoveryContext
    | null
    | undefined;
  /** Coordinator details share the project picker, including its persistence barrier. */
  readonly coordinatorModelControls?: ReactNode;
  /** Present only for the coordinator's native review, never a worker's runtime answers. */
  readonly continueCoordinator?: <T>(
    operation: (selection: ModelSelection) => Promise<T>,
  ) => Promise<T>;
  readonly saveCoordinatorModel?: (selection: ModelSelection) => Promise<void>;
  readonly send: (prompt: string, attachments?: ReadonlyArray<ChatAttachment>) => Promise<void>;
  /**
   * A worker, here or on another machine: its composer sends straight to the
   * worker, the way a thread outside a project does, with no coordinator turn.
   * The user chose the thread by typing in it.
   */
  readonly direct?: boolean;
  readonly openCoordinator: () => void;
  /** Messages typed in this worker that the coordinator kept or sent elsewhere, for its timeline. */
  readonly routedMessages?: ReadonlyArray<import("../types").ChatMessage>;
  /**
   * Opens a thread in the project's right panel. Returns false when the thread
   * belongs elsewhere, so the caller opens it full page instead.
   */
  readonly openThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    options?: ProjectThreadOpenOptions,
  ) => boolean;
}
export const ProjectMessageRoutingContext = createContext<ProjectMessageRouting | null>(null);
export const useProjectMessageRouting = () => useContext(ProjectMessageRoutingContext);

/** Whether a composer message goes to the coordinator rather than to its own thread. */
export function routesViaCoordinator(
  routing: ProjectMessageRouting | null,
): routing is ProjectMessageRouting {
  return routing !== null && routing.direct !== true;
}

/** Keep native approval/question submission in its own runtime. Ordinary messages route once. */
export async function routeProjectComposerSend(
  routing: ProjectMessageRouting | null,
  input: {
    prompt: string;
    hasOtherContent: boolean;
    nativeInput: boolean;
    prepareAttachments?: () => Promise<ReadonlyArray<ChatAttachment>>;
    clear: () => void;
    reportError: (message: string) => void;
  },
): Promise<boolean> {
  if (!routesViaCoordinator(routing) || input.nativeInput) return false;
  if (input.hasOtherContent) {
    input.reportError(
      "This reply has annotations or context cards. Keep this draft and send those from the full thread view.",
    );
    return true;
  }
  try {
    const attachments = await input.prepareAttachments?.();
    if (!input.prompt.trim() && !attachments?.length) return true;
    // Whitespace after the message is not part of it (see `lib/sendIdentity.ts`).
    const text = outgoingText(input.prompt);
    if (attachments?.length) await routing.send(text, attachments);
    else await routing.send(text);
    input.clear();
  } catch (error) {
    input.reportError(
      error instanceof Error
        ? error.message
        : "Message was not confirmed. Your draft is preserved; retry sends the same request.",
    );
  }
  return true;
}

type UploadReceipt = { key: string; attachments: ReadonlyArray<ChatAttachment> };
const inMemoryUploadReceipts = new Map<string, UploadReceipt[]>();
const isAttachment = Schema.is(ChatAttachmentSchema);

/** Reuse staged references after reload even when native verification would remint them. */
function draftUploadReceipt(scope: string, key: string) {
  const storageKey = `studio.project-draft-upload.v1:${scope}`;
  let receipts = inMemoryUploadReceipts.get(scope) ?? [];
  try {
    const raw = inMemoryUploadReceipts.has(scope)
      ? null
      : window.sessionStorage.getItem(storageKey);
    if (raw && raw.length <= 2_000_000) {
      const decoded: unknown = JSON.parse(raw);
      if (Array.isArray(decoded))
        receipts = decoded
          .filter(
            (entry): entry is UploadReceipt =>
              typeof entry?.key === "string" &&
              Array.isArray(entry.attachments) &&
              entry.attachments.every(
                (attachment: unknown) =>
                  isAttachment(attachment) && attachment.id.startsWith("pending-"),
              ),
          )
          .slice(-32);
    }
  } catch {
    /* The in-memory receipt still protects retries when browser storage is unavailable. */
  }
  function persist() {
    // Keep an empty in-memory tombstone after acknowledgement: a failed storage
    // removal must not resurrect the old staged refs on the next send.
    inMemoryUploadReceipts.set(scope, receipts);
    try {
      if (receipts.length) window.sessionStorage.setItem(storageKey, JSON.stringify(receipts));
      else window.sessionStorage.removeItem(storageKey);
    } catch {
      /* Preserve the in-memory request. */
    }
  }
  return {
    attachments: receipts.find((entry) => entry.key === key)?.attachments,
    remember(attachments: ReadonlyArray<ChatAttachment>) {
      receipts = [...receipts.filter((entry) => entry.key !== key), { key, attachments }].slice(
        -32,
      );
      persist();
    },
    acknowledge() {
      receipts = receipts.filter((entry) => entry.key !== key);
      persist();
    },
  };
}

/** Native upload preparation stays outside the large ChatView and clears only the captured draft. */
export async function sendProjectComposerDraft(input: {
  routing: ProjectMessageRouting;
  environmentId: EnvironmentId;
  draftTarget: import("../composerDraftStore").ComposerThreadTarget;
  promptRef: { current: string };
  supportsAttachmentUploads: boolean;
  hasDirectAnnotation: boolean;
  /** Puts the caret after what stays in the box (nothing, or what was typed after the sent text). */
  resetCursor: (rest: string) => void;
  reportError: (message: string) => void;
}): Promise<void> {
  const prompt = input.promptRef.current;
  const { useComposerDraftStore } = await import("../composerDraftStore");
  const {
    startAttachmentUpload,
    awaitAttachmentUploads,
    getUploadedAttachments,
    releaseDraftAttachments,
  } = await import("../lib/attachmentUploadQueue");
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(input.draftTarget);
  const attachments = draft ? [...draft.images, ...draft.files] : [];
  const receipt = draftUploadReceipt(
    JSON.stringify([input.environmentId, input.draftTarget]),
    // By the words as they go out: a space typed before a retry must find the same uploads,
    // or they are staged again under new ids and the retry becomes a new command.
    JSON.stringify([outgoingText(prompt), attachments.map((attachment) => attachment.id)]),
  );
  const hasContext = (value: typeof draft) =>
    Boolean(
      value &&
      (value.terminalContexts.length ||
        value.previewAnnotations.length ||
        value.reviewComments.length ||
        value.threadContexts.length),
    );
  await routeProjectComposerSend(input.routing, {
    prompt,
    nativeInput: false,
    hasOtherContent: input.hasDirectAnnotation || hasContext(draft),
    prepareAttachments: async () => {
      if (!attachments.length) return [];
      if (receipt.attachments) return receipt.attachments;
      if (!input.supportsAttachmentUploads)
        throw new Error("This host does not support attachment uploads.");
      for (const image of attachments)
        startAttachmentUpload({
          environmentId: input.environmentId,
          image,
          draftTarget: input.draftTarget,
        });
      await awaitAttachmentUploads(attachments.map((a) => a.id));
      const uploaded = getUploadedAttachments({
        environmentId: input.environmentId,
        images: attachments,
      });
      if (!uploaded) throw new Error("Retry or remove failed uploads before sending.");
      receipt.remember(uploaded);
      return uploaded;
    },
    clear: () => {
      receipt.acknowledge();
      const current = useComposerDraftStore.getState().getComposerDraft(input.draftTarget);
      const currentIds = current ? [...current.images, ...current.files].map((a) => a.id) : [];
      if (
        hasContext(current) ||
        JSON.stringify(currentIds) !== JSON.stringify(attachments.map((a) => a.id))
      )
        return;
      // The thread composer stays editable while this runs. The sent text leaves the
      // box even so, and what was typed after it stays: left whole, the next press
      // would send the same message again.
      const rest = remainderAfterSent(input.promptRef.current, prompt);
      if (rest === null) return;
      input.promptRef.current = rest;
      useComposerDraftStore.getState().clearComposerContent(input.draftTarget);
      if (rest) useComposerDraftStore.getState().setPrompt(input.draftTarget, rest);
      releaseDraftAttachments(attachments);
      input.resetCursor(rest);
    },
    reportError: input.reportError,
  });
}
