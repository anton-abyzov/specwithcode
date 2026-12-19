import type { QueuedThreadMessage } from "./thread-outbox-model";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  updateComposerDraftSettings,
} from "./use-composer-drafts";

/** A pick belongs to the queued message. Restore it if the enqueue fails
 * and the person hasn't already selected another model in the meantime. */
export function clearEnqueuedDraft(key: string) {
  const { modelSelection } = getComposerDraftSnapshot(key);
  clearComposerDraftContent(key, { clearModelSelection: true, deferAttachmentCleanup: true });
  return () => {
    if (modelSelection && getComposerDraftSnapshot(key).modelSelection === undefined) {
      updateComposerDraftSettings(key, { modelSelection });
    }
  };
}

/** A validation snapshot isn't a model pick. Keep older outbox rows and
 * new-task selections compatible, and never overwrite a newer draft pick. */
export function restoredDraftModel(key: string, message: QueuedThreadMessage) {
  if (!message.modelSelection || message.modelSelectionExplicit === false) return {};
  const draft = getComposerDraftSnapshot(key);
  if (draft.modelSelection !== undefined) return {};
  if (!message.creation && !draft.text && draft.attachments.length === 0) return {};
  return { modelSelection: message.modelSelection };
}
