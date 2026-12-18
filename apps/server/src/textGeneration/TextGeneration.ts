import {
  teamRulesHoldRefusal,
  teamRulesSelectionRefusal,
  teamRulesFolderLaunchRefusal,
  teamRulesInstanceHasLaunchValues,
} from "@specweave-studio/shared/teamRules";
import * as ServerSettings from "../serverSettings.ts";
import { currentTeamRules, teamRulesForFolder } from "../teamRules/TeamRules.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type {
  BranchNamingOptions,
  ChatAttachment,
  ModelSelection,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import { TextGenerationError } from "@specweave-studio/contracts";

import * as StudioCapacity from "../studio/Capacity.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "../provider/ProviderDriver.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import type { TextGenerationPolicy } from "./TextGenerationPolicy.ts";

export interface CommitMessageGenerationInput {
  cwd: string;
  branch: string | null;
  stagedSummary: string;
  stagedPatch: string;
  /** When true, the model also returns a semantic branch name for the change. */
  includeBranch?: boolean;
  policy?: TextGenerationPolicy | undefined;
  /** What model and provider to use for generation. */
  modelSelection: ModelSelection;
}

export interface CommitMessageGenerationResult {
  subject: string;
  body: string;
  /** Only present when `includeBranch` was set on the input. */
  branch?: string | undefined;
}

export interface PrContentGenerationInput {
  cwd: string;
  baseBranch: string;
  headBranch: string;
  commitSummary: string;
  diffSummary: string;
  diffPatch: string;
  changeRequestTemplate?: string | undefined;
  policy?: TextGenerationPolicy | undefined;
  /** What model and provider to use for generation. */
  modelSelection: ModelSelection;
}

export interface PrContentGenerationResult {
  title: string;
  body: string;
}

export interface BranchNameGenerationInput {
  naming?: BranchNamingOptions | undefined;
  cwd: string;
  message: string;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  /** What model and provider to use for generation. */
  modelSelection: ModelSelection;
}

export interface BranchNameGenerationResult {
  branch: string;
}

export interface ThreadTitleGenerationInput {
  linkedContext?: string | undefined;
  cwd: string;
  message: string;
  /** Present when replacing an existing title from the current thread history. */
  previousTitle?: string | undefined;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  /** What model and provider to use for generation. */
  modelSelection: ModelSelection;
}

export interface ThreadTitleGenerationResult {
  title: string;
  needsRefinement?: boolean | undefined;
}

export interface HandoffNoteGenerationInput {
  cwd: string;
  /** The latest turns, oldest first. */
  transcript: string;
  maxWords: number;
  modelSelection: ModelSelection;
}

export interface PromptSuggestionGenerationInput {
  cwd: string;
  /** The person's latest message and the agent's reply. */
  transcript: string;
  modelSelection: ModelSelection;
}

export interface PromptSuggestionGenerationResult {
  /** Empty when the model sees no clear next step. */
  suggestion: string;
}

export interface EvalCasesGenerationInput {
  cwd: string;
  /** The drafting brief: the skill's description and seed cases, never the skill body. */
  prompt: string;
  /** How many cases to draft. */
  count: number;
  modelSelection: ModelSelection;
}

export interface GeneratedEvalCase {
  prompt: string;
  expected: string;
  tags: ReadonlyArray<string>;
  /** The seed label this case varies, when it is a variant of a seed. */
  group?: string | undefined;
}

export interface EvalCasesGenerationResult {
  cases: ReadonlyArray<GeneratedEvalCase>;
}

export interface HandoffNoteGenerationResult {
  done: string;
  next: string;
  openQuestions: string;
}

/**
 * TextGeneration - Service tag for commit and change request text generation.
 */
export class TextGeneration extends Context.Service<
  TextGeneration,
  {
    /** Generate editable standalone skill content on the explicitly selected provider. */
    readonly generateSkill?: (input: {
      cwd: string;
      prompt: string;
      modelSelection: ModelSelection;
    }) => Effect.Effect<
      { name: string; description: string; instructions: string },
      TextGenerationError
    >;
    /**
     * Draft skill eval cases (prompt and one exact expected answer each).
     * Optional: a provider without it cannot draft cases.
     */
    readonly generateEvalCases?: (
      input: EvalCasesGenerationInput,
    ) => Effect.Effect<EvalCasesGenerationResult, TextGenerationError>;
    /**
     * Generate a commit message from staged change context.
     */
    readonly generateCommitMessage: (
      input: CommitMessageGenerationInput,
    ) => Effect.Effect<CommitMessageGenerationResult, TextGenerationError>;

    /**
     * Generate change request title/body from branch and diff context.
     */
    readonly generatePrContent: (
      input: PrContentGenerationInput,
    ) => Effect.Effect<PrContentGenerationResult, TextGenerationError>;

    /**
     * Generate a concise branch name from a user message.
     */
    readonly generateBranchName: (
      input: BranchNameGenerationInput,
    ) => Effect.Effect<BranchNameGenerationResult, TextGenerationError>;

    /** Generate a concise thread title from a first message or thread history. */
    readonly generateThreadTitle: (
      input: ThreadTitleGenerationInput,
    ) => Effect.Effect<ThreadTitleGenerationResult, TextGenerationError>;

    /**
     * Generate a handoff note (done, next, open questions). Optional: a
     * provider without it leaves handoff mode on its plain fallback note.
     */
    readonly generateHandoffNote?: (
      input: HandoffNoteGenerationInput,
    ) => Effect.Effect<HandoffNoteGenerationResult, TextGenerationError>;

    /**
     * Predict the person's next prompt after a reply. Optional: a provider
     * without it leaves the run without a suggestion.
     */
    readonly generatePromptSuggestion?: (
      input: PromptSuggestionGenerationInput,
    ) => Effect.Effect<PromptSuggestionGenerationResult, TextGenerationError>;
  }
>()("specweave-studio/textGeneration/TextGeneration") {}

type TextGenerationOp =
  | "generateSkill"
  | "generateEvalCases"
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateHandoffNote"
  | "generatePromptSuggestion";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const capacity = yield* StudioCapacity.Capacity;
  const settings = yield* ServerSettings.ServerSettingsService;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  /** Titles, commit text and notes send code to a model too, so rules apply. */
  const refuseByTeamRules = (
    operation: TextGenerationOp,
    input: { modelSelection: ModelSelection; cwd?: string },
  ) =>
    Effect.gen(function* () {
      const rules = yield* teamRulesForFolder(input.cwd);
      if (rules.status === "none") return;
      const driver =
        (yield* registry.getInstance(input.modelSelection.instanceId))?.driverKind ??
        input.modelSelection.instanceId;
      const refused =
        teamRulesHoldRefusal(rules) ??
        teamRulesSelectionRefusal(rules, { driver, model: input.modelSelection.model }) ??
        teamRulesFolderLaunchRefusal(
          rules,
          yield* currentTeamRules,
          driver,
          teamRulesInstanceHasLaunchValues(
            yield* settings.getSettings.pipe(Effect.orDie),
            input.modelSelection.instanceId,
            driver,
            process.env,
          ),
        );
      if (refused !== null) {
        return yield* new TextGenerationError({ operation, detail: refused.message });
      }
    });
  const admittedInstance = (
    operation: TextGenerationOp,
    input: { modelSelection: ModelSelection; cwd: string },
  ) =>
    refuseByTeamRules(operation, input).pipe(
      Effect.andThen(
        capacity.assertNativeStart(
          input.modelSelection.instanceId,
          input.cwd,
          undefined,
          input.modelSelection.model,
        ),
      ),
      Effect.mapError((error) => new TextGenerationError({ operation, detail: error.detail })),
      Effect.flatMap(() => resolveInstance(registry, operation, input.modelSelection.instanceId)),
    );
  return TextGeneration.of({
    generateSkill: (input) =>
      Effect.gen(function* () {
        const instance = yield* registry.getInstance(input.modelSelection.instanceId);
        const snapshot = instance ? yield* instance.snapshot.getSnapshot : null;
        if (
          !instance?.enabled ||
          !snapshot?.models.some((model) => model.slug === input.modelSelection.model)
        ) {
          return yield* new TextGenerationError({
            operation: "generateSkill",
            detail: "Select an available model on an enabled provider.",
          });
        }
        const service = yield* admittedInstance("generateSkill", input);
        if (!service.generateSkill)
          return yield* new TextGenerationError({
            operation: "generateSkill",
            detail: "This provider cannot generate skills.",
          });
        return yield* service.generateSkill(input);
      }),
    generateEvalCases: (input) =>
      admittedInstance("generateEvalCases", input).pipe(
        Effect.flatMap((textGeneration) =>
          textGeneration.generateEvalCases === undefined
            ? Effect.fail(
                new TextGenerationError({
                  operation: "generateEvalCases",
                  detail: "This provider cannot draft eval cases.",
                }),
              )
            : textGeneration.generateEvalCases(input),
        ),
      ),
    generateCommitMessage: (input) =>
      admittedInstance("generateCommitMessage", input).pipe(
        Effect.flatMap((textGeneration) => textGeneration.generateCommitMessage(input)),
      ),
    generatePrContent: (input) =>
      admittedInstance("generatePrContent", input).pipe(
        Effect.flatMap((textGeneration) => textGeneration.generatePrContent(input)),
      ),
    generateBranchName: (input) =>
      admittedInstance("generateBranchName", input).pipe(
        Effect.flatMap((textGeneration) => textGeneration.generateBranchName(input)),
      ),
    generateThreadTitle: (input) =>
      admittedInstance("generateThreadTitle", input).pipe(
        Effect.flatMap((textGeneration) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({ ...input, linkedContext });
          }),
        ),
      ),
    generateHandoffNote: (input) =>
      admittedInstance("generateHandoffNote", input).pipe(
        Effect.flatMap((textGeneration) =>
          textGeneration.generateHandoffNote === undefined
            ? Effect.fail(
                new TextGenerationError({
                  operation: "generateHandoffNote",
                  detail: "This provider cannot write handoff notes.",
                }),
              )
            : textGeneration.generateHandoffNote(input),
        ),
      ),
    generatePromptSuggestion: (input) =>
      admittedInstance("generatePromptSuggestion", input).pipe(
        Effect.flatMap((textGeneration) =>
          textGeneration.generatePromptSuggestion === undefined
            ? Effect.fail(
                new TextGenerationError({
                  operation: "generatePromptSuggestion",
                  detail: "This provider cannot suggest prompts.",
                }),
              )
            : textGeneration.generatePromptSuggestion(input),
        ),
      ),
  });
});

export const layer = Layer.effect(TextGeneration, make);
