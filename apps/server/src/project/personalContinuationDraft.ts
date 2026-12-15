import * as NodeCrypto from "@effect/platform-node-shared/NodeCrypto";
import {
  COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES,
  COMPOSER_DRAFT_MAX_PROMPT_LENGTH,
  ComposerContextId,
  ComposerDraftKey,
  PersonalContinuationDraft,
  type PersonalLinkError,
  type ThreadId,
} from "@specweave-studio/contracts";
import {
  formatComposerContextReference,
  replaceComposerContextReferences,
} from "@specweave-studio/shared/composerContextReferences";
import { collectComposerInlineTokens } from "@specweave-studio/shared/composerInlineTokens";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  acquireDraftLease,
  hasProtectedDraft,
  stageDraftCreation,
  type PutDraftInput,
} from "../composerDrafts/draftFiles.ts";
import { containsMemorySecret } from "./memorySecretScan.ts";
import { refused } from "./personalContinuationAccess.ts";
import { validateBytes } from "./personalContinuationAttachments.ts";
import { hasLocalContinuationReference } from "./personalContinuationReferences.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid = () =>
  refused("Reattach or remove unavailable files in the original draft and try again.");
const secret = () =>
  refused("Remove any credentials from the draft or its attachments and try again.");
const local = () => refused("Remove local references from the draft or attach the files instead.");
const decodeDraft = Schema.decodeUnknownEffect(PersonalContinuationDraft, {
  onExcessProperty: "error",
});
const isKey = Schema.is(ComposerDraftKey);

function checkedDraft(raw: PersonalContinuationDraft, freshIds: boolean) {
  return Effect.gen(function* () {
    const draft = yield* decodeDraft(raw).pipe(Effect.mapError(invalid));
    if (!draft.prompt.trim() && !draft.attachments.length) return yield* invalid();
    if (containsMemorySecret(draft.prompt)) return yield* secret();
    if (
      /(?:^|[\s("'\x60])(?:file:\/\/|~\/|\.{1,2}\/|\/(?:Users|Volumes|home|tmp|private|mnt)\/|[a-z]:[\\/]|\\\\)/i.test(
        draft.prompt,
      ) ||
      /(?:^|\s)@[\w.-]+\/[^\s]+\.[a-z0-9]+(?:$|\s)/i.test(draft.prompt)
    )
      return yield* local();

    const ids = new Set<string>();
    const replacements = new Map<string, { type: "image" | "file"; id: string }>();
    const attachments: Array<PutDraftInput["attachments"][number]> = [];

    const total = draft.attachments.reduce((n, item) => n + item.sizeBytes, 0);
    if (total > COMPOSER_DRAFT_MAX_ATTACHMENT_BYTES)
      return yield* refused("Reduce draft attachments to 25 MiB in total and try again.");
    for (const item of draft.attachments) {
      const { type, name, mimeType, id, sizeBytes, dataBase64 } = item;
      if (
        !uuid.test(id) ||
        ids.has(id.toLowerCase()) ||
        hasLocalContinuationReference(name) ||
        dataBase64.length !== 4 * Math.ceil(sizeBytes / 3)
      )
        return yield* invalid();
      ids.add(id.toLowerCase());
      const data = Buffer.from(dataBase64, "base64");
      if (data.length !== sizeBytes) return yield* invalid();
      const issue = validateBytes({ type, name, mimeType, data: dataBase64 }, data);
      if (issue)
        return yield* refused(
          "Remove credentials and use supported images, text files or PDFs in the draft.",
        );
      const next = freshIds
        ? yield* NodeCrypto.make.randomUUIDv4.pipe(Effect.mapError(invalid))
        : id;
      replacements.set(type + "_" + id, { type, id: next });
      // Deliberately do not spread client fields, handles, paths or capture details.
      attachments.push({ id: next, type, name, mimeType, sizeBytes, data });
    }

    // Reject unresolved references, including malformed ones that our Markdown
    // parser does not recognize. Rewrite only the kind-scoped ID of each match.
    let unresolved = false;
    // A chip separates the text nodes on its two sides. Erasing it could
    // join a following local path to a preceding word or web address.
    const unbound = replaceComposerContextReferences(draft.prompt, () => " ");
    if (
      hasLocalContinuationReference(unbound) ||
      /studio-(?:context|citation):/i.test(unbound) ||
      collectComposerInlineTokens(unbound + " ").length
    )
      return yield* local();
    const prompt = replaceComposerContextReferences(
      draft.prompt,
      ({ kind, contextId, label, image }) => {
        const next = replacements.get(contextId);
        if (
          !next ||
          next.type !== kind ||
          image !== (kind === "image") ||
          /studio-context:/i.test(label) ||
          hasLocalContinuationReference(label)
        ) {
          unresolved = true;
          return "";
        }
        return formatComposerContextReference({
          kind,
          label,
          contextId: ComposerContextId.make(kind + "_" + next.id),
        });
      },
    );
    if (unresolved || prompt.length > COMPOSER_DRAFT_MAX_PROMPT_LENGTH) return yield* local();
    return { prompt, attachments };
  });
}

export const validatePersonalContinuationDraft = (
  draft: PersonalContinuationDraft,
): Effect.Effect<void, PersonalLinkError> => Effect.asVoid(checkedDraft(draft, false));

export function savePersonalContinuationDraft({
  dir,
  threadId,
  draft,
  beforePublish,
  guard,
}: {
  dir: string;
  threadId: ThreadId;
  draft: PersonalContinuationDraft;
  beforePublish: Effect.Effect<void, PersonalLinkError>;
  guard: Effect.Effect<void, PersonalLinkError>;
}): Effect.Effect<boolean, PersonalLinkError> {
  return Effect.gen(function* () {
    const key = "thread:" + threadId;
    if (!isKey(key)) return yield* invalid();
    const checked = yield* checkedDraft(draft, true);
    const now = yield* Clock.currentTimeMillis;
    const staged = yield* Effect.acquireRelease(
      Effect.tryPromise(() =>
        stageDraftCreation(dir, { ...checked, key, createOnly: true, editedAt: now }, now),
      ).pipe(Effect.orElseSucceed(() => null)),
      (staged) => (staged ? Effect.promise(staged.discard) : Effect.void),
    );
    if (!staged) return false;
    // The reverse confirmation may cross a network. Do not hold any lease
    // until it has completed. Only the final local check runs under the lease.
    yield* beforePublish;
    yield* Effect.acquireRelease(
      Effect.promise(() => acquireDraftLease(dir, key)),
      (release) => Effect.sync(release),
    );
    const protectedDraft = yield* Effect.tryPromise(() => hasProtectedDraft(dir, key)).pipe(
      Effect.orElseSucceed(() => true),
    );
    if (protectedDraft) return false;
    yield* guard;
    return yield* Effect.tryPromise(staged.publish).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  }).pipe(Effect.scoped);
}
