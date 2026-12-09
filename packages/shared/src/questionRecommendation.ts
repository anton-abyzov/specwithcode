/**
 * What an asker recommended on a question card, and whether the answer
 * followed it. Shared by the answered card on every client and by the text
 * the asking agent reads, so they always agree (1746).
 */

export interface RecommendationOptionLike {
  readonly label: string;
  readonly value?: string | undefined;
  readonly recommended?: boolean | undefined;
}

export interface RecommendationQuestionLike {
  readonly options: ReadonlyArray<RecommendationOptionLike>;
  readonly multiSelect?: boolean | undefined;
}

/** Claude's AskUserQuestion convention marks the suggested choice in its label. */
export const RECOMMENDED_LABEL_SUFFIX = /\s*[([]\s*recommended\s*[)\]]\s*$/i;

export function isRecommendedOption(option: RecommendationOptionLike): boolean {
  return option.recommended === true || RECOMMENDED_LABEL_SUFFIX.test(option.label);
}

/** The label without a "(Recommended)" suffix; a label that is only the suffix stays. */
export function stripRecommendedSuffix(label: string): string {
  return label.replace(RECOMMENDED_LABEL_SUFFIX, "") || label;
}

/** A, B, C … Z, then the 1-based number for anything past the alphabet. */
export function recommendationOptionLetter(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

/** The answer values of one question: a string, a list, or `{ answers }`. */
export function questionAnswerValues(value: unknown): string[] {
  if (typeof value === "string") return value.trim().length > 0 ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(questionAnswerValues);
  if (value !== null && typeof value === "object") {
    return questionAnswerValues((value as { readonly answers?: unknown }).answers);
  }
  return [];
}

export interface RecommendedOption {
  readonly index: number;
  readonly letter: string;
  readonly label: string;
}

/**
 * `followed`: the choice is a recommended option; on a multi-select, the
 * chosen set is exactly the recommended set. `differed`: another option was
 * chosen, or a multi-select left a recommended option out (unticking every
 * pre-ticked one included). `typed`: the answer is the person's own words,
 * which may accept or qualify the recommendation, so it is never called a
 * disagreement. `none`: nothing was recommended, or nothing was answered.
 */
export type QuestionRecommendationStatus = "followed" | "differed" | "typed" | "none";

export interface QuestionRecommendation {
  readonly status: QuestionRecommendationStatus;
  readonly recommended: ReadonlyArray<RecommendedOption>;
}

export function questionRecommendation(
  question: RecommendationQuestionLike | undefined,
  answer: unknown,
): QuestionRecommendation {
  const recommended: RecommendedOption[] = (question?.options ?? []).flatMap((option, index) =>
    isRecommendedOption(option)
      ? [
          {
            index,
            letter: recommendationOptionLetter(index),
            label: stripRecommendedSuffix(option.label),
          },
        ]
      : [],
  );
  if (recommended.length === 0) return { status: "none", recommended };
  const values = questionAnswerValues(answer);
  const multiSelect = question?.multiSelect === true;
  if (values.length === 0) {
    // An optional multi-select sent with nothing ticked left every recommendation out.
    return { status: multiSelect && Array.isArray(answer) ? "differed" : "none", recommended };
  }
  const indexes = values.map(
    (text) =>
      question?.options.findIndex((option) => (option.value ?? option.label) === text) ?? -1,
  );
  const chosen = indexes.filter((index) => index !== -1);
  const recommendedIndexes = new Set(recommended.map((option) => option.index));
  if (chosen.some((index) => !recommendedIndexes.has(index))) {
    return { status: "differed", recommended };
  }
  if (chosen.length < indexes.length) return { status: "typed", recommended };
  const followed = multiSelect ? new Set(chosen).size === recommendedIndexes.size : true;
  return { status: followed ? "followed" : "differed", recommended };
}
