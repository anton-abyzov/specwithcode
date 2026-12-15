import { type UserInputAttachmentAnswerPayload } from "@specweave-studio/contracts";
import {
  questionAnswerLabels,
  type RecommendationQuestionLike,
} from "@specweave-studio/shared/questionRecommendation";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function getQuestionAnswerText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(getQuestionAnswerText).filter(Boolean).join(", ");
  const nested = record(value);
  return nested ? getQuestionAnswerText(nested.answers) : "";
}

export function getQuestionTextPreview(answer: UserInputAttachmentAnswerPayload): string {
  return Object.values(answer.questionTextById ?? {})
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ");
}

/**
 * One line for an answered card. With the card's questions, each chosen value
 * reads by the label that was pressed, not the value stored for it.
 */
export function getQuestionAnswerPreview(
  answer: UserInputAttachmentAnswerPayload,
  questions?: ReadonlyArray<RecommendationQuestionLike & { readonly id: string }> | undefined,
): string {
  const questionById = new Map((questions ?? []).map((question) => [question.id, question]));
  const answers = Object.entries(answer.answers)
    .map(([id, value]) =>
      questionById.has(id)
        ? questionAnswerLabels(questionById.get(id), value).join(", ")
        : getQuestionAnswerText(value),
    )
    .filter(Boolean);
  const attachments = Object.values(answer.attachmentsByQuestionId)
    .flat()
    .map((attachment) => attachment.name);
  return (
    answers.length > 0
      ? answers.join(" · ")
      : attachments.length > 0
        ? attachments.join(", ")
        : Object.values(answer.questionTextById ?? {}).join(" · ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function hasQuestionAnswer(answer: UserInputAttachmentAnswerPayload): boolean {
  return (
    Object.values(answer.answers).some(getQuestionAnswerText) ||
    Object.values(answer.attachmentsByQuestionId).some((attachments) => attachments.length > 0)
  );
}
