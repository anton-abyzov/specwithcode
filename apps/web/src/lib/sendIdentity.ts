/**
 * One press, one message (increment 1681).
 *
 * On a loaded machine a send takes seconds. A key typed into the box meanwhile
 * used to make the sent text look like a new draft: it stayed in the box, Send
 * came back on, and the next press delivered the same message again under a
 * new id. These helpers say what a message is, apart from the whitespace after
 * it, and keep the ids of a send whose answer never came, so pressing Send
 * again asks the host about the same message instead of making a second one.
 */

/** A message as it goes out: whitespace after its last character is not part of it. */
export function outgoingText(text: string): string {
  return text.replace(/\s+$/u, "");
}

/**
 * What the box should hold once `sent` is confirmed. The sent text leaves, and
 * what was typed after it stays. Null when the box no longer starts with the
 * sent text: then it is another draft and is left as it is.
 */
export function remainderAfterSent(current: string, sent: string): string | null {
  const body = outgoingText(sent);
  if (!current.startsWith(body)) return null;
  const rest = current.slice(body.length);
  return rest.trim() ? rest.replace(/^\s+/u, "") : "";
}

/** Identifies a draft's content for a resend: the text as it goes out, and what is attached. */
export function draftSendFingerprint(draft: {
  readonly text: string;
  readonly attachmentIds?: ReadonlyArray<string>;
  /** Anything else the message carries (contexts, annotations), as a count. */
  readonly extras?: number;
}): string {
  return JSON.stringify([outgoingText(draft.text), draft.attachmentIds ?? [], draft.extras ?? 0]);
}

/**
 * The ids of sends that ended without an answer, by the draft they belong to.
 * A send of the same content takes them back, so the host sees a repeat of the
 * first command and answers with its result. Any other content gets new ids:
 * a host given an old id with new words would answer for the old ones.
 */
export function createUnconfirmedSends<Ids>(limit = 64) {
  const kept = new Map<string, { readonly fingerprint: string; readonly ids: Ids }>();
  return {
    remember(key: string, fingerprint: string, ids: Ids) {
      kept.delete(key);
      kept.set(key, { fingerprint, ids });
      // The oldest goes first; a forgotten id only means a resend is a new message.
      for (const oldest of kept.keys()) {
        if (kept.size <= limit) break;
        kept.delete(oldest);
      }
    },
    /** The ids to send this content under again, or null when it is a new message. */
    reuse(key: string, fingerprint: string): Ids | null {
      const found = kept.get(key);
      if (!found) return null;
      if (found.fingerprint === fingerprint) return found.ids;
      kept.delete(key);
      return null;
    },
    /** The send was answered, either way. */
    settle(key: string) {
      kept.delete(key);
    },
  };
}

/**
 * What a message carries besides its text, as one key per item, made from the
 * item's content. Pass a file or image as its draft id alone (`{ id }`): its
 * preview address changes when a failed send puts it back. Pass a context card
 * whole, so a card edited under the same id is another message. Null when an
 * item has no content to tell it by, and then the message never keeps its ids.
 */
export function carriedKeys(items: ReadonlyArray<unknown>): ReadonlyArray<string> | null {
  const keys: string[] = [];
  for (const item of items) {
    try {
      const content = JSON.stringify(item);
      if (typeof content !== "string") return null;
      keys.push(content);
    } catch {
      return null;
    }
  }
  return keys;
}

/**
 * The ids one thread message goes out under. A message whose last send ended
 * without an answer keeps its ids when it is sent again with the same words and
 * the same files and context cards, so the host answers a repeat with the first
 * result. The host takes a copy of each upload and keeps the original for such
 * a retry, and it never compares a repeat's payload with the first.
 */
export function sendIdentityFor<Ids>(input: {
  readonly sends: ReturnType<typeof createUnconfirmedSends<Ids>>;
  /** The thread the message belongs to. */
  readonly key: string;
  readonly text: string;
  /** The files, images and context cards that go with the text ({@link carriedKeys}). */
  readonly carried?: ReadonlyArray<string> | null;
  readonly allocate: () => Ids;
}): {
  readonly ids: Ids;
  readonly reused: boolean;
  /**
   * How the send ended. `unconfirmed`: the host never answered, so the message
   * may or may not have landed. Anything else is an answer and ends the identity.
   */
  readonly settle: (outcome: "confirmed" | "refused" | "unconfirmed") => void;
} {
  const carried = input.carried === undefined ? [] : input.carried;
  const fingerprint =
    carried === null ? null : draftSendFingerprint({ text: input.text, attachmentIds: carried });
  const kept = fingerprint === null ? null : input.sends.reuse(input.key, fingerprint);
  const ids = kept ?? input.allocate();
  return {
    ids,
    reused: kept !== null,
    settle: (outcome) => {
      if (outcome === "unconfirmed" && fingerprint !== null)
        input.sends.remember(input.key, fingerprint, ids);
      else input.sends.settle(input.key);
    },
  };
}
