import type {
  EnvironmentId,
  UserInputAttachmentAnswerPayload,
  UserInputAttachments,
} from "@specweave-studio/contracts";
import { Image, Linking, Pressable, View } from "react-native";
import { getQuestionAnswerText } from "@specweave-studio/client-runtime/work-log/user-input";
import {
  questionAnswerLabels,
  questionRecommendation,
  type RecommendationQuestionLike,
} from "@specweave-studio/shared/questionRecommendation";
import { AppText as Text } from "../../components/AppText";
import { useAssetUrl } from "../../state/assets";

function AnswerFile(props: {
  environmentId: EnvironmentId;
  attachment: UserInputAttachments[string][number];
}) {
  const url = useAssetUrl(props.environmentId, {
    _tag: "attachment",
    attachmentId: props.attachment.id,
  });
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.attachment.name}
      disabled={!url}
      onPress={() => {
        if (url) void Linking.openURL(url);
      }}
      className="gap-1"
    >
      {props.attachment.type === "image" && url ? (
        <Image source={{ uri: url }} style={{ width: 160, height: 96 }} resizeMode="contain" />
      ) : null}
      <Text className="text-sm text-foreground underline">{props.attachment.name}</Text>
    </Pressable>
  );
}

function DifferedRecommendation(props: {
  recommendation: ReturnType<typeof questionRecommendation>;
}) {
  // A typed answer may qualify the recommendation, so it is named there too.
  if (props.recommendation.status !== "differed" && props.recommendation.status !== "typed") {
    return null;
  }
  return (
    <Text className="ml-3 text-xs text-foreground-subtle">
      {`Recommended: ${props.recommendation.recommended
        .map((option) => `${option.letter}, ${option.label}`)
        .join(" · ")}`}
    </Text>
  );
}

export function QuestionAnswerHistory(props: {
  environmentId: EnvironmentId;
  answer: UserInputAttachmentAnswerPayload;
  /** The card's questions, to name a recommendation the answer went against (1746). */
  questions?: ReadonlyArray<RecommendationQuestionLike & { readonly id: string }> | undefined;
}) {
  const questionById = new Map((props.questions ?? []).map((question) => [question.id, question]));
  return (
    <View className="gap-2">
      {[
        ...new Set([
          ...Object.keys(props.answer.questionTextById ?? {}),
          ...Object.keys(props.answer.answers),
          ...Object.keys(props.answer.attachmentsByQuestionId),
        ]),
      ].map((questionId) => (
        <View key={questionId} className="gap-1">
          {props.answer.questionTextById?.[questionId] ? (
            <Text className="text-sm text-foreground-muted">
              {props.answer.questionTextById[questionId]}
            </Text>
          ) : null}
          {getQuestionAnswerText(props.answer.answers[questionId]) ? (
            // The labels the person pressed, not the values stored for them.
            <Text className="ml-3 text-sm text-foreground-muted">
              {questionAnswerLabels(
                questionById.get(questionId),
                props.answer.answers[questionId],
              ).join(", ")}
            </Text>
          ) : null}
          <DifferedRecommendation
            recommendation={questionRecommendation(
              questionById.get(questionId),
              props.answer.answers[questionId],
            )}
          />
          {(props.answer.attachmentsByQuestionId[questionId] ?? []).map((attachment) => (
            <AnswerFile
              key={attachment.id}
              environmentId={props.environmentId}
              attachment={attachment}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
