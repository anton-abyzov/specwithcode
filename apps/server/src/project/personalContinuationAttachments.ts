// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import {
  type ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
  type ThreadId,
  isProviderSendTurnSupportedImageMimeType,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  attachmentFileExtension,
  createAttachmentId,
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPath,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import {
  CONTINUATION_MAX_ATTACHMENTS,
  CONTINUATION_MAX_BYTES,
  type ConversationSnapshot,
} from "../handoff/personalContinuationWire.ts";
import { containsMemorySecret } from "./memorySecretScan.ts";
import { refused } from "./personalContinuationAccess.ts";

type PortableAttachment = ConversationSnapshot["messages"][number]["attachments"][number];
const isImage = Schema.is(ChatImageAttachment);
const isFile = Schema.is(ChatFileAttachment);

export const tooLarge = () =>
  refused(
    "This conversation exceeds the 24 MiB encoded copy limit, 4,000 messages or 64 attachments. Start a new topic with a shorter excerpt.",
  );
export const secretFound = () =>
  refused(
    "This conversation appears to contain a secret. Start a new topic without that information.",
  );
const unsafe = () =>
  refused(
    "A sent attachment is unsupported or unsafe to copy. Start a new topic and attach a supported image, text file or PDF.",
  );
const unreadable = () =>
  refused(
    "A sent attachment is missing or has changed. Restore it on the original machine or start a new topic.",
  );

function portableDescription(
  item: Pick<PortableAttachment, "name" | "mimeType"> & { type: string },
) {
  if (
    /[\\/:]/.test(item.name) ||
    Array.from(item.name).some((char) => char.charCodeAt(0) < 32) ||
    item.name === "." ||
    item.name === ".." ||
    !item.name.trim() ||
    item.name.length > 255 ||
    item.mimeType.length > 100
  )
    return false;
  if (item.type === "image") return isProviderSendTurnSupportedImageMimeType(item.mimeType);
  return (
    item.type === "file" &&
    /^(?:text\/[a-z0-9+._-]+|application\/(?:pdf|json|xml|yaml))(?:;\s*charset=utf-8)?$/i.test(
      item.mimeType,
    )
  );
}

export function validateBytes(item: PortableAttachment, data: Buffer) {
  if (!portableDescription(item) || !data.length || data.toString("base64") !== item.data)
    return unsafe();
  if (containsMemorySecret(item.name)) return secretFound();
  // The sender may have supplied the MIME type. Refuse a renamed text file
  // before it can bypass secret checks by claiming to be an image or PDF.
  const head = data.toString("latin1", 0, 12);
  const mime = item.mimeType.toLowerCase();
  if (item.type === "image") {
    const matches =
      (mime === "image/png" && head.startsWith("\x89PNG\r\n\x1a\n")) ||
      (mime === "image/jpeg" && head.startsWith("\xff\xd8\xff")) ||
      (mime === "image/gif" && (head.startsWith("GIF87a") || head.startsWith("GIF89a"))) ||
      (mime === "image/webp" && head.startsWith("RIFF") && head.endsWith("WEBP"));
    if (!matches) return unsafe();
  } else if (mime === "application/pdf") {
    if (!head.startsWith("%PDF-")) return unsafe();
  } else {
    const text = data.toString("utf8");
    if (text.includes("\0") || !Buffer.from(text).equals(data)) return unsafe();
    if (containsMemorySecret(text)) return secretFound();
  }
  return null;
}

export function attachmentReader(attachmentsDir: string, threadId: ThreadId) {
  let count = 0;
  let encoded = 0;
  return (attachment: ChatAttachment) =>
    Effect.gen(function* () {
      const { name, mimeType, type, sizeBytes, id } = attachment;
      if (
        (type !== "image" && type !== "file") ||
        !portableDescription(attachment) ||
        !Number.isSafeInteger(sizeBytes) ||
        sizeBytes <= 0
      )
        return yield* unsafe();
      encoded += 4 * Math.ceil(sizeBytes / 3);
      if (++count > CONTINUATION_MAX_ATTACHMENTS || encoded > CONTINUATION_MAX_BYTES)
        return yield* tooLarge();
      if (!isImage(attachment) && !isFile(attachment)) return yield* unsafe();
      const segment = parseThreadSegmentFromAttachmentId(id);
      if (!segment || segment !== toSafeThreadAttachmentSegment(threadId)) return yield* unsafe();
      const path = resolveAttachmentPath({ attachmentsDir, attachment });
      if (!path) return yield* unsafe();
      // Read only a file referenced by this thread, never text paths or links.
      const data = yield* Effect.tryPromise({
        try: async () => {
          const original = await NodeFSP.lstat(path);
          if (!original.isFile()) return null;
          const file = await NodeFSP.open(
            path,
            NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
          );
          try {
            const stat = await file.stat();
            if (
              !stat.isFile() ||
              stat.nlink !== 1 ||
              stat.size !== sizeBytes ||
              stat.dev !== original.dev ||
              stat.ino !== original.ino
            )
              return null;
            const bytes = Buffer.alloc(sizeBytes);
            let offset = 0;
            while (offset < sizeBytes) {
              const { bytesRead } = await file.read(bytes, offset, sizeBytes - offset, offset);
              if (bytesRead === 0) return null;
              offset += bytesRead;
            }
            return (await file.stat()).size === sizeBytes ? bytes : null;
          } finally {
            await file.close();
          }
        },
        catch: unreadable,
      });
      if (!data) return yield* unreadable();
      const item: PortableAttachment = { type, name, mimeType, data: data.toString("base64") };
      const issue = validateBytes(item, data);
      if (issue) return yield* issue;
      return item;
    });
}

/** Fresh, exclusive names on each attempt. The caller holds the receipt lock
 * until commit or cleanup, so a failed attempt cannot erase a successful one. */
export function attachmentWriter(attachmentsDir: string, threadId: ThreadId) {
  const paths: string[] = [];
  const write = (item: PortableAttachment) =>
    Effect.gen(function* () {
      if (paths.length >= CONTINUATION_MAX_ATTACHMENTS) return yield* tooLarge();
      const bytes = Buffer.from(item.data, "base64");
      const issue = validateBytes(item, bytes);
      if (issue) return yield* issue;
      const { type, name, mimeType } = item;
      const id = createAttachmentId(
        threadId,
        type === "file" ? attachmentFileExtension(name) : undefined,
      );
      const attachment = { type, name, mimeType, id, sizeBytes: bytes.length };
      if (!isImage(attachment) && !isFile(attachment)) return yield* unsafe();
      const path = resolveAttachmentPath({ attachmentsDir, attachment });
      if (!path) return yield* unsafe();
      yield* Effect.tryPromise({
        try: async () => {
          await NodeFSP.mkdir(attachmentsDir, { recursive: true, mode: 0o700 });
          const file = await NodeFSP.open(path, "wx", 0o600);
          paths.push(path);
          try {
            await file.writeFile(bytes);
          } finally {
            await file.close();
          }
        },
        catch: () =>
          refused(
            "Could not save an attachment. Check available space and retry.",
            "storage_failed",
          ),
      });
      return attachment;
    });
  const cleanup = Effect.promise(async () => {
    for (const path of paths) await NodeFSP.unlink(path).catch(() => undefined);
  });
  return { write, cleanup };
}
