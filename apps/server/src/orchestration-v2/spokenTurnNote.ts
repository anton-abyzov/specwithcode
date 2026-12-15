import type { SpokenMessageOrigin, VoiceSurface } from "@specweave-studio/contracts";

/**
 * Words said aloud reach Persi as the words alone; the provider turn gets one
 * short instruction so the answer suits the ear (1886). Only the text sent to
 * the provider carries it; the stored message keeps the person's words.
 */

const SURFACE_NAME: Record<VoiceSurface, string> = {
  phone: "iPhone",
  carplay: "CarPlay",
  siri: "Siri",
  watch: "Apple Watch",
};

/**
 * The instruction for a short spoken reply, about 25 tokens, in the language
 * of the words so the answer comes back in it. It keeps the find-a-thread
 * rule the long note carried (1702 AC-06).
 */
export const spokenTurnNote = (surface: VoiceSurface, russian = false) =>
  russian
    ? `(Сказано голосом с ${SURFACE_NAME[surface]}; ответь двумя-тремя короткими простыми фразами. Тред назови по лучшему совпадению или спроси один раз.)`
    : `(Spoken on ${SURFACE_NAME[surface]}; reply in two or three short plain sentences. To find a thread, name the best match or ask once.)`;

/** Mostly Cyrillic letters: the same rule the phone used for its note. */
export const saidInRussian = (words: string): boolean => {
  const letters = words.match(/\p{L}/gu) ?? [];
  const cyrillic = letters.filter((letter) => /[\u0400-\u04FF]/.test(letter)).length;
  return cyrillic * 2 > letters.length;
};

/**
 * Words that ask for the full answer: such a message gets no instruction, so
 * the detail is not cut short again (1702 AC-07). The same phrases as
 * `SpokenText.detailPhrases` in `SWCWatchCore/VoiceText.swift`.
 */
const DETAIL_PHRASES = [
  "tell me more",
  "more detail",
  "in detail",
  "full answer",
  "whole answer",
  "explain",
  "elaborate",
  "подробнее",
  "подробно",
  "расскажи больше",
  "объясни",
  "полный ответ",
];

export const asksForDetail = (text: string): boolean => {
  const lowered = text.toLowerCase();
  return DETAIL_PHRASES.some((phrase) => lowered.includes(phrase));
};

const LEGACY_TAIL =
  "Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)";
const LEGACY_TAIL_RU =
  "Сначала ответь двумя-тремя короткими фразами, которые удобно слушать; подробности давай, только когда попросят. Если просят найти тред или проект, найди его и назови лучшее совпадение или задай один уточняющий вопрос.)";

/**
 * The notes phones and this machine wrote into the message before 1886, byte
 * for byte (`PhoneVoiceNote` and `SpokenText.listeningNote` on the phone, and
 * this machine's own voice link). Older phones still send them.
 */
export const LEGACY_LISTENING_NOTES: ReadonlyArray<{
  readonly note: string;
  readonly surface: VoiceSurface;
}> = [
  ...(["phone", "carplay", "siri", "watch"] as const).map((surface) => ({
    note: `(Sent by voice from ${SURFACE_NAME[surface]}. ${LEGACY_TAIL}`,
    surface,
  })),
  { note: `(Сказано голосом с iPhone. ${LEGACY_TAIL_RU}`, surface: "phone" },
  { note: `(Сказано голосом с Apple Watch. ${LEGACY_TAIL_RU}`, surface: "watch" },
];

/** The words without an exact legacy note at their end, and where they were said. */
export function withoutLegacyListeningNote(
  text: string,
): { readonly words: string; readonly surface: VoiceSurface } | null {
  const trimmed = text.trimEnd();
  for (const { note, surface } of LEGACY_LISTENING_NOTES) {
    if (trimmed.endsWith(note)) {
      return { words: trimmed.slice(0, -note.length).trimEnd(), surface };
    }
  }
  return null;
}

/**
 * The provider text for a message said aloud: the words, then one short
 * instruction unless the person asked for the full answer. A legacy note at
 * the end is replaced, never doubled. Any other message is returned unchanged.
 */
export function withSpokenTurnNote(
  message: { readonly spoken?: SpokenMessageOrigin | undefined },
  text: string,
): string {
  const legacy = withoutLegacyListeningNote(text);
  const words = legacy?.words ?? text;
  const surface = message.spoken?.surface ?? legacy?.surface;
  if (surface === undefined) return text;
  // A legacy message without a note asked for detail already.
  const short = message.spoken === undefined || message.spoken.reply === "short";
  if (!short || asksForDetail(words)) return words;
  const note = spokenTurnNote(surface, saidInRussian(words));
  return words.length === 0 ? note : `${words}\n\n${note}`;
}
