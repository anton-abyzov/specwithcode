import {
  COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES,
  COMPOSER_DRAFT_MAX_ATTACHMENTS,
  COMPOSER_DRAFT_MAX_PROMPT_LENGTH,
  isProviderSendTurnSupportedImageMimeType,
  PERSONAL_CONTINUATION_DRAFT_MAX_BYTES,
  type PersonalContinuationDraft,
  type ComposerDraftRecord,
} from "@specweave-studio/contracts";
import {
  formatComposerContextReference,
  replaceComposerContextReferences,
} from "@specweave-studio/shared/composerContextReferences";
import { isInlineCodeFileReference } from "@specweave-studio/shared/markdownFilePaths";
import { containsMemorySecret } from "@specweave-studio/shared/personalAssistant";
import * as Base64 from "effect/encoding/Base64";
import { splitPromptIntoComposerSegments } from "../composer-editor-mentions";
import { toKindScopedComposerContextId } from "../lib/composerContextReferences";
import { randomUUID } from "../lib/utils";
import { fileReferenceSpans } from "../markdown-links";

export interface LocalDraft {
  prompt: string;
  attachments: readonly {
    type: "file" | "image";
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    file: Blob | null;
  }[];
  pending: boolean;
  hasLocalReferences: boolean;
  missingImage: boolean;
}

export const draftChanged =
  "Open the original conversation and check the draft. Wait for it to save, then try again.";
export const reattach =
  "Open the original conversation and reattach or remove any unavailable files before continuing.";
const localOnly =
  "Remove local file links, citations and other machine-specific references from the draft, or attach the files instead.";

export type PortableDraft = PersonalContinuationDraft;

/** Recheck the actual editor, not just a persisted prompt. The host may have a newer
 * version, and an unopened conversation may have an unsent draft in another window. */
export function checkDraftSnapshot(
  current: LocalDraft,
  host: ComposerDraftRecord | null,
  previous?: LocalDraft,
) {
  if (current.pending)
    throw new Error("Finish editing or uploading attachments, then recheck the draft.");
  if (current.hasLocalReferences) throw new Error(localOnly);
  if (
    current.missingImage ||
    current.attachments.some((item) => !item.file || item.file.size !== item.sizeBytes)
  )
    throw new Error(reattach);
  if (
    current.attachments.length > COMPOSER_DRAFT_MAX_ATTACHMENTS ||
    current.attachments.reduce((total, item) => total + item.sizeBytes, 0) >
      COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES ||
    current.prompt.length > COMPOSER_DRAFT_MAX_PROMPT_LENGTH
  ) {
    throw new Error("Shorten the draft or reduce its attachments to 40 files and 25 MiB in total.");
  }
  if (
    current.prompt.trim() !== (host?.prompt ?? "").trim() ||
    (host && current.prompt !== host.prompt) ||
    (host?.attachments.length ?? 0) !== current.attachments.length ||
    current.attachments.some(
      (item) =>
        !host?.attachments.some(
          (stored) =>
            stored.id === item.id &&
            stored.type === item.type &&
            stored.name === item.name &&
            stored.mimeType === item.mimeType &&
            stored.sizeBytes === item.sizeBytes,
        ),
    )
  )
    throw new Error(draftChanged);
  if (
    previous &&
    (previous.prompt !== current.prompt ||
      previous.attachments.length !== current.attachments.length ||
      previous.attachments.some(
        (item, index) =>
          item.id !== current.attachments[index]?.id ||
          item.file !== current.attachments[index]?.file,
      ))
  ) {
    throw new Error(draftChanged);
  }
}

const secret = "Remove any credentials from the draft or its attachments and try again.";
const unsupported = "Attach supported images, plain text files or PDFs before continuing.";

async function readBytes(file: Blob, type: "image" | "file", mimeType: string) {
  if (
    type === "image"
      ? !isProviderSendTurnSupportedImageMimeType(mimeType)
      : !/^(?:text\/[a-z0-9+._-]+|application\/(?:pdf|json|xml|yaml))(?:;\s*charset=utf-8)?$/i.test(
          mimeType,
        )
  ) {
    throw new Error(unsupported);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error(reattach);
  } catch {
    throw new Error(reattach);
  }
  // Match the sent attachment checks before allowing a binary file to skip the
  // text credential scan. MIME types alone are controlled by the sender.
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  const mime = mimeType.toLowerCase();
  if (type === "image") {
    const matches =
      (mime === "image/png" && head.startsWith("\x89PNG\r\n\x1a\n")) ||
      (mime === "image/jpeg" && head.startsWith("\xff\xd8\xff")) ||
      (mime === "image/gif" && (head.startsWith("GIF87a") || head.startsWith("GIF89a"))) ||
      (mime === "image/webp" && head.startsWith("RIFF") && head.slice(8) === "WEBP");
    if (!matches) throw new Error(unsupported);
  } else if (mime === "application/pdf") {
    if (!head.startsWith("%PDF-")) throw new Error(unsupported);
  } else {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error(unsupported);
    }
    if (text.includes("\0")) throw new Error(unsupported);
    if (containsMemorySecret(text)) throw new Error(secret);
  }
  return Base64.encode(bytes);
}

/** A copied image owns fresh bytes and context ID. Exclude upload handles,
 * file paths, desktop capture metadata and accessibility trees. */
export async function prepareDraftCopy(snapshot: LocalDraft): Promise<PortableDraft | null> {
  if (!snapshot.prompt.trim() && !snapshot.attachments.length) return null;
  if (containsMemorySecret(snapshot.prompt)) throw new Error(secret);
  // Bound chips carry their own bytes. Check only the surrounding Markdown
  // with the same file rules used by chat and the receiving machine.
  const unbound = replaceComposerContextReferences(snapshot.prompt, () => " ");
  if (fileReferenceSpans(unbound).some(isInlineCodeFileReference)) {
    throw new Error(
      "The draft links to a local file. Write its name as plain text or attach the file before continuing.",
    );
  }
  const segments = splitPromptIntoComposerSegments(snapshot.prompt + " ");
  if (
    /(?:^|\s)@[\w.-]+\/[^\s]+\.[a-z0-9]+(?:$|\s)/i.test(snapshot.prompt) ||
    segments.some(
      (part) => part.type === "mention" || part.type === "citation" || part.type === "skill",
    ) ||
    /(?:^|[\s("'\x60])(?:file:\/\/|~\/|\.{1,2}\/|\/(?:Users|Volumes|home|tmp|private|mnt)\/|[a-z]:[\\/]|\\\\)/i.test(
      snapshot.prompt,
    )
  ) {
    throw new Error(localOnly);
  }
  const replacements = new Map<string, { type: "image" | "file"; id: string }>();
  const attachments: PortableDraft["attachments"][number][] = [];
  for (const { name, mimeType, sizeBytes, type, id: original, file } of snapshot.attachments) {
    if (containsMemorySecret(name)) throw new Error(secret);
    if (
      !file ||
      file.size === 0 ||
      !name.trim() ||
      name.length > 255 ||
      mimeType.length > 100 ||
      name === "." ||
      name === ".." ||
      /[\\/:]/.test(name) ||
      Array.from(name).some((char) => char.charCodeAt(0) < 32)
    )
      throw new Error(reattach);
    const id = randomUUID();
    const key = toKindScopedComposerContextId(type, original);
    if (replacements.has(key)) throw new Error(reattach);
    replacements.set(key, { type, id });
    attachments.push({
      name,
      mimeType,
      sizeBytes,
      type,
      id,
      dataBase64: await readBytes(file, type, mimeType),
    });
  }
  const prompt = replaceComposerContextReferences(snapshot.prompt, ({ contextId, kind, label }) => {
    const replacement = replacements.get(contextId);
    if (!replacement || replacement.type !== kind) throw new Error(localOnly);
    return formatComposerContextReference({
      kind,
      label,
      contextId: toKindScopedComposerContextId(kind, replacement.id),
    });
  });
  if (prompt.length > COMPOSER_DRAFT_MAX_PROMPT_LENGTH)
    throw new Error("Shorten your draft and try again.");
  const draft = { prompt, attachments };
  if (
    new TextEncoder().encode(JSON.stringify(draft)).byteLength >
    PERSONAL_CONTINUATION_DRAFT_MAX_BYTES
  ) {
    throw new Error("The encoded draft exceeds 40 MiB. Shorten it or remove large attachments.");
  }
  return draft;
}
