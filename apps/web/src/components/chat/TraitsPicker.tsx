import { useTx } from "../../i18n";
import { Code2Icon, LightbulbIcon } from "lucide-react";
import { isProviderAllowAllOption } from "@specweave-studio/shared/providerPermissions";
import {
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ScopedThreadRef,
  type ServerProviderModel,
} from "@specweave-studio/contracts";
import {
  applyClaudePromptEffortPrefix,
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
  isClaudeUltrathinkPrompt,
  normalizeModelSlug,
} from "@specweave-studio/shared/model";
import { findEffortDescriptor } from "@specweave-studio/shared/effortLevel";
import { Fragment, lazy, memo, Suspense, useCallback } from "react";
import {
  Menu,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator as MenuDivider,
  MenuTrigger,
} from "../ui/menu";
import { useComposerDraftStore, DraftId } from "../../composerDraftStore";
import { getProviderModelCapabilities } from "../../providerModels";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  ComposerControl,
  ComposerControlChevron,
  type ComposerControlSize,
} from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import {
  EffortGlyph,
  effortGlyphLevel,
  effortLevelDescription,
  effortLevelLabel,
} from "./EffortGlyph";
import { useComposerMenuState } from "./useComposerMenuState";
import { getTraitsSpeedDisplay, TraitsSpeedIcon } from "./TraitsSpeed";
import { CodexSpeedAvailability, CodexUnavailableSpeedSection } from "./CodexSpeedAvailability";
import type { ModelPickerEffort } from "./ModelPickerEffortStrip";

// Loaded on first open: the row reads thread and machine state, and a static
// import would pull those stores into every module that reaches this picker.
const ThreadAdvisorMenu = lazy(() =>
  import("./ThreadAdvisorMenu").then((module) => ({ default: module.ThreadAdvisorMenu })),
);

type ProviderOptions = ReadonlyArray<ProviderOptionSelection>;

const SAVED_OPTION_LABELS: Readonly<Record<string, string>> = {
  agent: "Agent",
  effort: "Effort",
  reasoningEffort: "Reasoning effort",
  variant: "Reasoning",
};

function savedOptionLabel(id: string): string {
  return (
    SAVED_OPTION_LABELS[id] ??
    id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase())
  );
}

/** Read-only descriptors for saved values whose OpenCode model metadata is unavailable. */
export function buildUnavailableModelOptionDescriptors(
  selections: ProviderOptions | null | undefined,
): ReadonlyArray<ProviderOptionDescriptor> {
  return (selections ?? []).map((selection) =>
    typeof selection.value === "boolean"
      ? {
          id: selection.id,
          label: savedOptionLabel(selection.id),
          type: "boolean" as const,
          currentValue: selection.value,
        }
      : {
          id: selection.id,
          label: savedOptionLabel(selection.id),
          type: "select" as const,
          options: [{ id: selection.value, label: selection.value }],
          currentValue: selection.value,
        },
  );
}

type TraitsPersistence =
  | {
      threadRef?: ScopedThreadRef;
      draftId?: DraftId;
      onModelOptionsChange?: never;
    }
  | {
      threadRef?: undefined;
      onModelOptionsChange: (nextOptions: ProviderOptions | undefined) => void;
    };

const ULTRATHINK_PROMPT_PREFIX = "Ultrathink:\n";

function DefaultBadge() {
  const tx = useTx();
  return (
    <Badge variant="outline" size="sm" className="min-w-0">
      {tx("Default")}
    </Badge>
  );
}

function RecommendedBadge() {
  const tx = useTx();
  return (
    <Badge variant="info" size="sm" className="min-w-0">
      {tx("Recommended")}
    </Badge>
  );
}

/** Badges beside an option: the provider's default, and the value advised for this use. */
export function traitOptionBadges(
  descriptorId: string,
  option: { readonly id: string; readonly isDefault?: boolean | undefined },
  recommendedOptionValues: Readonly<Record<string, string>> | undefined,
): ReadonlyArray<"Default" | "Recommended"> {
  const badges: Array<"Default" | "Recommended"> = [];
  if (option.isDefault) badges.push("Default");
  if (recommendedOptionValues?.[descriptorId] === option.id) badges.push("Recommended");
  return badges;
}

function replaceDescriptorCurrentValue(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  descriptorId: string,
  currentValue: string | boolean | undefined,
): ReadonlyArray<ProviderOptionDescriptor> {
  return descriptors.map((descriptor) =>
    descriptor.id !== descriptorId
      ? descriptor
      : descriptor.type === "boolean"
        ? {
            ...descriptor,
            ...(typeof currentValue === "boolean" ? { currentValue } : {}),
          }
        : {
            ...descriptor,
            ...(typeof currentValue === "string" ? { currentValue } : {}),
          },
  );
}

function getDescriptorStringValue(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> | null,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
): string | null {
  if (!descriptor) {
    return null;
  }
  const value = getProviderOptionCurrentValue(descriptor, selection, reportedSelection);
  return typeof value === "string" ? value : null;
}

function getSelectedTraits(
  provider: ProviderDriverKind,
  models: ReadonlyArray<ServerProviderModel>,
  model: string | null | undefined,
  prompt: string,
  modelOptions: ProviderOptions | null | undefined,
  allowPromptInjectedEffort: boolean,
  planModeEnabled: boolean,
) {
  const caps = getProviderModelCapabilities(models, model, provider, planModeEnabled);
  const modelIsUnavailable =
    provider === "opencode" &&
    !models.some((candidate) => candidate.slug === normalizeModelSlug(model, provider));
  const descriptors = (
    modelIsUnavailable
      ? buildUnavailableModelOptionDescriptors(
          planModeEnabled
            ? modelOptions
            : modelOptions?.filter((option) => option.id !== "agent" || option.value !== "plan"),
        )
      : getProviderOptionDescriptors({
          caps,
          selections: modelOptions,
        })
  ).filter((option) => !isProviderAllowAllOption(option.id));
  const selectDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> =>
      descriptor.type === "select",
  );
  const booleanDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "boolean" }> =>
      descriptor.type === "boolean",
  );
  const primarySelectDescriptor = selectDescriptors[0] ?? null;
  const contextWindowDescriptor =
    selectDescriptors.find((descriptor) => descriptor.id === "contextWindow") ?? null;
  const agentDescriptor = selectDescriptors.find((descriptor) => descriptor.id === "agent") ?? null;
  const fastModeDescriptor =
    booleanDescriptors.find((descriptor) => descriptor.id === "fastMode") ?? null;
  const thinkingDescriptor =
    booleanDescriptors.find((descriptor) => descriptor.id === "thinking") ?? null;

  // Prompt-controlled effort (e.g. ultrathink in prompt text)
  const ultrathinkPromptControlled =
    allowPromptInjectedEffort &&
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    isClaudeUltrathinkPrompt(prompt);

  // Check if "ultrathink" appears in the body text (not just our prefix)
  const ultrathinkInBodyText =
    ultrathinkPromptControlled && isClaudeUltrathinkPrompt(prompt.replace(/^Ultrathink:\s*/i, ""));
  const effort =
    (ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(primarySelectDescriptor)) ?? null;
  const thinkingEnabled =
    typeof thinkingDescriptor?.currentValue === "boolean" ? thinkingDescriptor.currentValue : null;
  const contextWindow = getDescriptorStringValue(contextWindowDescriptor);
  const selectedAgent = getDescriptorStringValue(agentDescriptor);
  const selectedAgentLabel = agentDescriptor
    ? getProviderOptionCurrentLabel(agentDescriptor)
    : null;

  return {
    caps,
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    contextWindowDescriptor,
    agentDescriptor,
    fastModeDescriptor,
    thinkingDescriptor,
    effort,
    thinkingEnabled,
    contextWindow,
    ultrathinkPromptControlled,
    ultrathinkInBodyText,
    selectedAgent,
    selectedAgentLabel,
    modelIsUnavailable,
  };
}

function getTraitsSectionVisibility(input: {
  provider: ProviderDriverKind;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  prompt: string;
  modelOptions: ProviderOptions | null | undefined;
  allowPromptInjectedEffort?: boolean;
  planModeEnabled: boolean;
}) {
  const selected = getSelectedTraits(
    input.provider,
    input.models,
    input.model,
    input.prompt,
    input.modelOptions,
    input.allowPromptInjectedEffort ?? true,
    input.planModeEnabled,
  );

  const showEffort = selected.primarySelectDescriptor !== null;
  const showThinking = selected.thinkingDescriptor !== null;
  const showFastMode = selected.fastModeDescriptor !== null;
  const showContextWindow = selected.contextWindowDescriptor !== null;
  const showAgent = selected.agentDescriptor !== null;

  return {
    ...selected,
    showEffort,
    showThinking,
    showFastMode,
    showContextWindow,
    showAgent,
    hasAnyControls:
      showEffort ||
      showThinking ||
      showFastMode ||
      showContextWindow ||
      showAgent ||
      (input.provider === "codex" && input.models.some(({ slug }) => slug === input.model)) ||
      (selected.modelIsUnavailable && selected.descriptors.length > 0),
  };
}

export function shouldRenderTraitsControls(input: {
  provider: ProviderDriverKind;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  prompt: string;
  modelOptions: ProviderOptions | null | undefined;
  allowPromptInjectedEffort?: boolean;
  planModeEnabled: boolean;
}): boolean {
  return getTraitsSectionVisibility(input).hasAnyControls;
}

function useUpdateTraitsModelOptions(input: {
  provider: ProviderDriverKind;
  instanceId: ProviderInstanceId | undefined;
  model: string | null | undefined;
  persistence: TraitsPersistence;
}) {
  const { provider, instanceId, model, persistence } = input;
  const setProviderModelOptions = useComposerDraftStore((store) => store.setProviderModelOptions);
  return useCallback(
    (nextOptions: ProviderOptions | undefined) => {
      // A full props object may carry the key as undefined; only a function persists.
      if (
        "onModelOptionsChange" in persistence &&
        typeof persistence.onModelOptionsChange === "function"
      ) {
        persistence.onModelOptionsChange(nextOptions);
        return;
      }
      const threadTarget =
        persistence.threadRef ?? ("draftId" in persistence ? persistence.draftId : undefined);
      if (!threadTarget) {
        return;
      }
      setProviderModelOptions(threadTarget, provider, nextOptions, {
        ...(instanceId ? { instanceId } : {}),
        model,
        persistSticky: true,
      });
    },
    [instanceId, model, persistence, provider, setProviderModelOptions],
  );
}

/** Set one select option, routing ultrathink through the prompt as the menu does. */
function selectTraitValue(input: {
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>;
  value: string;
  descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  primarySelectDescriptorId: string | null;
  prompt: string;
  onPromptChange: (prompt: string) => void;
  ultrathinkInBodyText: boolean;
  ultrathinkPromptControlled: boolean;
  updateDescriptors: (next: ReadonlyArray<ProviderOptionDescriptor>) => void;
}) {
  const { descriptor, value, prompt, onPromptChange } = input;
  if (!value) return;
  if (descriptor.promptInjectedValues?.includes(value)) {
    const nextPrompt =
      prompt.trim().length === 0
        ? ULTRATHINK_PROMPT_PREFIX
        : applyClaudePromptEffortPrefix(prompt, "ultrathink");
    onPromptChange(nextPrompt);
    return;
  }
  const isPrimary = descriptor.id === input.primarySelectDescriptorId;
  if (input.ultrathinkInBodyText && isPrimary) return;
  if (input.ultrathinkPromptControlled && isPrimary) {
    onPromptChange(prompt.replace(/^Ultrathink:\s*/i, ""));
  }
  input.updateDescriptors(replaceDescriptorCurrentValue(input.descriptors, descriptor.id, value));
}

/**
 * The effort and Fast mode of one model, for the model picker's effort strip. It reads and
 * writes the same options as the effort menu; null when the model has neither, or when
 * `enabled` is false (hooks run on every render, so callers switch it off instead).
 */
export function useTraitsEffortControl(
  input: (TraitsMenuContentProps & TraitsPersistence) | null,
): ModelPickerEffort | null {
  const provider = input?.provider ?? ("codex" as ProviderDriverKind);
  const updateModelOptions = useUpdateTraitsModelOptions({
    provider,
    instanceId: input?.instanceId,
    model: input?.model,
    persistence: input ?? { onModelOptionsChange: () => {} },
  });
  if (!input) return null;
  const selected = getTraitsSectionVisibility({
    provider: input.provider,
    models: input.models,
    model: input.model,
    prompt: input.prompt,
    modelOptions: input.modelOptions,
    allowPromptInjectedEffort: input.allowPromptInjectedEffort ?? true,
    planModeEnabled: input.planModeEnabled,
  });
  if (selected.modelIsUnavailable) return null;
  const effortDescriptor = findEffortDescriptor(selected.selectDescriptors) ?? null;
  const fastDescriptor = selected.fastModeDescriptor;
  if (!effortDescriptor && !fastDescriptor) return null;
  const updateDescriptors = (next: ReadonlyArray<ProviderOptionDescriptor>) =>
    updateModelOptions(buildProviderOptionSelectionsFromDescriptors(next));
  const isPrimary = effortDescriptor?.id === selected.primarySelectDescriptor?.id;
  const modelSelection =
    input.instanceId && input.model
      ? { instanceId: input.instanceId, model: input.model, options: input.modelOptions ?? [] }
      : null;
  return {
    options: effortDescriptor?.options.map(({ id, label }) => ({ id, label })) ?? [],
    value:
      isPrimary && selected.ultrathinkPromptControlled
        ? "ultrathink"
        : getDescriptorStringValue(effortDescriptor, modelSelection, input.reportedModelSelection),
    locked:
      isPrimary && selected.ultrathinkInBodyText
        ? 'Your prompt contains "ultrathink" in the text. Remove it to change the effort.'
        : null,
    select: (id) => {
      if (!effortDescriptor) return;
      selectTraitValue({
        descriptor: effortDescriptor,
        value: id,
        descriptors: selected.descriptors,
        primarySelectDescriptorId: selected.primarySelectDescriptor?.id ?? null,
        prompt: input.prompt,
        onPromptChange: input.onPromptChange,
        ultrathinkInBodyText: selected.ultrathinkInBodyText,
        ultrathinkPromptControlled: selected.ultrathinkPromptControlled,
        updateDescriptors,
      });
    },
    fast: fastDescriptor
      ? {
          on: fastDescriptor.currentValue === true,
          toggle: () =>
            updateDescriptors(
              replaceDescriptorCurrentValue(
                selected.descriptors,
                fastDescriptor.id,
                fastDescriptor.currentValue !== true,
              ),
            ),
        }
      : null,
  };
}

export interface TraitsMenuContentProps {
  provider: ProviderDriverKind;
  instanceId?: ProviderInstanceId;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  prompt: string;
  onPromptChange: (prompt: string) => void;
  modelOptions?: ProviderOptions | null | undefined;
  reportedModelSelection?: ModelSelection | null | undefined;
  allowPromptInjectedEffort?: boolean;
  planModeEnabled: boolean;
  triggerClassName?: string;
  isComposerOwned?: boolean;
  /** Option id advised per descriptor id, shown with a Recommended badge. */
  recommendedOptionValues?: Readonly<Record<string, string>> | undefined;
}

export const TraitsMenuContent = memo(function TraitsMenuContentImpl({
  provider,
  instanceId,
  models,
  model,
  prompt,
  onPromptChange,
  modelOptions,
  reportedModelSelection,
  allowPromptInjectedEffort = true,
  planModeEnabled,
  recommendedOptionValues,
  ...persistence
}: TraitsMenuContentProps & TraitsPersistence) {
  const tx = useTx();
  const modelSelection =
    instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null;
  const updateModelOptions = useUpdateTraitsModelOptions({
    provider,
    instanceId,
    model,
    persistence,
  });
  const {
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    ultrathinkPromptControlled,
    ultrathinkInBodyText,
    hasAnyControls,
    modelIsUnavailable,
  } = getTraitsSectionVisibility({
    provider,
    models,
    model,
    prompt,
    modelOptions,
    allowPromptInjectedEffort,
    planModeEnabled,
  });
  const effortDescriptorId = findEffortDescriptor(selectDescriptors)?.id ?? null;
  const unavailableSpeed =
    provider === "codex"
      ? models.find(({ slug }) => slug === model)?.capabilities?.unavailableSpeed
      : undefined;
  const updateDescriptors = (nextDescriptors: ReadonlyArray<ProviderOptionDescriptor>) => {
    updateModelOptions(buildProviderOptionSelectionsFromDescriptors(nextDescriptors));
  };

  const handleSelectChange = (
    descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
    value: string,
  ) =>
    selectTraitValue({
      descriptor,
      value,
      descriptors,
      primarySelectDescriptorId: primarySelectDescriptor?.id ?? null,
      prompt,
      onPromptChange,
      ultrathinkInBodyText,
      ultrathinkPromptControlled,
      updateDescriptors,
    });

  const threadRef = persistence.threadRef;
  if (!hasAnyControls) {
    return threadRef ? (
      <Suspense fallback={null}>
        <ThreadAdvisorMenu threadRef={threadRef} separated={false} />
      </Suspense>
    ) : null;
  }

  if (modelIsUnavailable) {
    return (
      <>
        {descriptors.map((descriptor, index) => {
          const value = getProviderOptionCurrentLabel(
            descriptor,
            modelSelection,
            reportedModelSelection,
          );
          if (!value) return null;
          return (
            <div key={descriptor.id}>
              {index > 0 ? <MenuDivider /> : null}
              <MenuGroup>
                <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                  {descriptor.label}
                </div>
                <div className="px-2 pb-1.5 text-muted-foreground text-xs">{value}</div>
              </MenuGroup>
            </div>
          );
        })}
        {threadRef ? (
          <Suspense fallback={null}>
            <ThreadAdvisorMenu threadRef={threadRef} separated />
          </Suspense>
        ) : null}
      </>
    );
  }

  return (
    <>
      {selectDescriptors.map((descriptor, index) => {
        const selectedValue =
          ultrathinkPromptControlled && descriptor.id === primarySelectDescriptor?.id
            ? "ultrathink"
            : (getDescriptorStringValue(descriptor, modelSelection, reportedModelSelection) ?? "");

        return (
          <div key={descriptor.id}>
            {index > 0 ? <MenuDivider /> : null}
            <MenuGroup>
              <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                {descriptor.label}
              </div>
              {provider === "codex" && descriptor.id === "serviceTier" ? (
                <CodexSpeedAvailability
                  descriptors={descriptors}
                  className="px-2 pb-1.5 text-muted-foreground text-xs"
                />
              ) : null}
              {ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id ? (
                <div className="px-2 pb-1.5 text-muted-foreground text-xs">
                  {tx(
                    'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
                  )}
                </div>
              ) : null}
              <MenuRadioGroup
                value={selectedValue}
                onValueChange={(value) => handleSelectChange(descriptor, value)}
              >
                {descriptor.options.map((option) => {
                  const isEffort = descriptor.id === effortDescriptorId;
                  const showGlyph = isEffort && effortGlyphLevel(option.id) !== null;
                  const optionSpeed = isEffort
                    ? null
                    : (getTraitsSpeedDisplay(provider, {
                        ...descriptor,
                        currentValue: option.id,
                      })?.speedIcon ?? null);
                  // Standard lines up with the bolted tiers beside it.
                  const speedGroup =
                    !isEffort &&
                    descriptor.options.some(
                      ({ id }) =>
                        getTraitsSpeedDisplay(provider, { ...descriptor, currentValue: id })
                          ?.speedIcon,
                    );
                  const description =
                    (isEffort ? effortLevelDescription(option.id) : null) ?? option.description;
                  return (
                    <MenuRadioItem
                      key={option.id}
                      value={option.id}
                      hideIndicator
                      // Base UI keeps radio menus open by default. Close on pick so
                      // the traits menu behaves like the model picker.
                      closeOnClick
                      disabled={
                        ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id
                      }
                    >
                      <span className="flex w-full min-w-0 items-start gap-2">
                        {showGlyph ? (
                          <EffortGlyph
                            value={option.id}
                            className="mt-0.5 size-4 text-muted-foreground in-data-checked:text-foreground"
                          />
                        ) : optionSpeed ? (
                          <span
                            data-trait-speed-glyph={optionSpeed}
                            className="mt-0.5 inline-flex shrink-0"
                          >
                            <TraitsSpeedIcon
                              announce={false}
                              provider={provider}
                              speedIcon={optionSpeed}
                              className="text-muted-foreground in-data-checked:text-foreground"
                            />
                          </span>
                        ) : speedGroup ? (
                          // Menu icons sit in 12px (size-4 with -mx-0.5), so the spacer matches.
                          <span aria-hidden className="w-3 shrink-0" />
                        ) : null}
                        <span className="flex w-full min-w-0 flex-col">
                          <span className="flex w-full min-w-0 items-center justify-between gap-3">
                            <span className="min-w-0 truncate">
                              {isEffort ? effortLevelLabel(option.id, option.label) : option.label}
                              {traitOptionBadges(
                                descriptor.id,
                                option,
                                recommendedOptionValues,
                              ).map((badge) => (
                                <Fragment key={badge}>
                                  {" "}
                                  {badge === "Default" ? <DefaultBadge /> : <RecommendedBadge />}
                                </Fragment>
                              ))}
                            </span>
                          </span>
                          {description ? (
                            <span className="max-w-56 text-pretty text-muted-foreground text-xs">
                              {description}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </MenuRadioItem>
                  );
                })}
              </MenuRadioGroup>
            </MenuGroup>
          </div>
        );
      })}
      {booleanDescriptors.map((descriptor, index) => {
        // An unset Ultracode follows the Claude workflow mode, so neither choice is marked.
        const selectedValue =
          descriptor.currentValue === true
            ? "on"
            : descriptor.id === "ultracode" && descriptor.currentValue === undefined
              ? ""
              : "off";

        return (
          <div key={descriptor.id}>
            {index > 0 || selectDescriptors.length > 0 ? <MenuDivider /> : null}
            <MenuGroup>
              <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
                {descriptor.label}
                {descriptor.id === "ultracode" && descriptor.description ? (
                  <div className="font-normal">{descriptor.description}</div>
                ) : null}
                {selectedValue === "" ? (
                  <div className="font-normal">
                    {tx("Not set: follows the Claude workflow mode")}
                  </div>
                ) : null}
              </div>
              <MenuRadioGroup
                value={selectedValue}
                onValueChange={(value) => {
                  updateDescriptors(
                    replaceDescriptorCurrentValue(descriptors, descriptor.id, value === "on"),
                  );
                }}
              >
                {(["on", "off"] as const).map((value) => (
                  <MenuRadioItem key={value} value={value} hideIndicator closeOnClick>
                    <span className="flex w-full min-w-0 items-center gap-2">
                      {descriptor.id === "fastMode" ? (
                        value === "on" ? (
                          <span data-trait-speed-glyph="fast" className="inline-flex shrink-0">
                            <TraitsSpeedIcon
                              announce={false}
                              provider={provider}
                              speedIcon="fast"
                              className="text-muted-foreground in-data-checked:text-foreground"
                            />
                          </span>
                        ) : (
                          // Menu icons sit in 12px (size-4 with -mx-0.5), so the spacer matches.
                          <span aria-hidden className="w-3 shrink-0" />
                        )
                      ) : null}
                      <span>{value === "on" ? tx("On") : tx("Off")}</span>
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </div>
        );
      })}
      {provider === "codex" &&
      models.some(({ slug }) => slug === model) &&
      !selectDescriptors.some(({ id }) => id === "serviceTier") ? (
        unavailableSpeed ? (
          <CodexUnavailableSpeedSection
            speed={unavailableSpeed}
            separated={selectDescriptors.length > 0}
          />
        ) : (
          <CodexSpeedAvailability className="px-2 py-1.5 text-muted-foreground text-xs" />
        )
      ) : null}
      {threadRef ? (
        <Suspense fallback={null}>
          <ThreadAdvisorMenu threadRef={threadRef} separated />
        </Suspense>
      ) : null}
    </>
  );
});

/** Pair speed with reasoning while keeping other traits separated. */
export function buildTraitsTriggerDisplay(input: {
  provider: ProviderDriverKind;
  descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  primarySelectDescriptorId: string | null;
  ultrathinkPromptControlled: boolean;
  modelSelection?: ModelSelection | null;
  reportedModelSelection?: ModelSelection | null | undefined;
}): { label: string } {
  let fastModeFallbackLabel: string | null = null;
  let speedLabel: string | null = null;
  let reasoningLabelIndex = -1;
  const labels: Array<string> = [];
  for (const descriptor of input.descriptors) {
    if (descriptor.id === "fastMode" && descriptor.type === "boolean") {
      speedLabel = descriptor.currentValue === true ? "Fast" : null;
      fastModeFallbackLabel = speedLabel ?? "Normal";
      continue;
    }
    const speed = getTraitsSpeedDisplay(input.provider, descriptor);
    if (speed) {
      speedLabel = speed.speedIcon ? speed.label : null;
      fastModeFallbackLabel = speed.label;
      continue;
    }
    const label =
      input.ultrathinkPromptControlled && descriptor.id === input.primarySelectDescriptorId
        ? "Ultrathink"
        : descriptor.id === "ultracode" && descriptor.type === "boolean"
          ? descriptor.currentValue === true
            ? "Ultracode"
            : null
          : descriptor.type === "boolean"
            ? `${descriptor.label} ${descriptor.currentValue === true ? "On" : "Off"}`
            : getProviderOptionCurrentLabel(
                descriptor,
                input.modelSelection,
                input.reportedModelSelection,
              );
    if (typeof label === "string" && label.length > 0) {
      // Custom models retain descriptor order, so the primary select can be context.
      if (
        reasoningLabelIndex === -1 &&
        descriptor.type === "select" &&
        ["reasoningEffort", "reasoning", "effort", "variant", "thinking"].includes(descriptor.id)
      ) {
        reasoningLabelIndex = labels.length;
      }
      labels.push(label);
    }
  }

  // Only fall back to text when fast mode is genuinely the sole trait. Keying
  // off an empty label list alone would also catch descriptors that resolved to
  // no label at all, printing a bogus "Normal" for a model without fast mode.
  if (labels.length === 0 && fastModeFallbackLabel !== null) {
    return { label: fastModeFallbackLabel };
  }
  if (speedLabel) {
    if (reasoningLabelIndex >= 0) {
      labels[reasoningLabelIndex] = `${labels[reasoningLabelIndex]} ${speedLabel}`;
    } else {
      labels.push(speedLabel);
    }
  }
  return { label: labels.join(" · ") };
}

export interface TraitsTriggerParts {
  /** The full trait summary, for the tooltip and accessible name. */
  readonly label: string;
  /** The effort level, shown with its meter and kept visible in a narrow composer. */
  readonly effort: { readonly value: string; readonly label: string } | null;
  /** Context window and thinking, shortened; hidden first when space runs out. */
  readonly details: string;
  /** A faster speed than standard, drawn as a bolt; its words go in the tooltip and name. */
  readonly speed: { readonly icon: "fast" | "ultrafast"; readonly label: string } | null;
  /** Claude's Ultracode toggle is on; named beside the effort, not folded into it. */
  readonly ultracode: boolean;
}

/** The selected faster speed, named the way the menu names it. */
function triggerSpeed(
  provider: ProviderDriverKind,
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): TraitsTriggerParts["speed"] {
  for (const descriptor of descriptors) {
    const display = getTraitsSpeedDisplay(provider, descriptor);
    if (!display?.speedIcon) continue;
    return {
      icon: display.speedIcon,
      label: descriptor.id === "fastMode" ? "Fast mode" : `${display.label} service tier`,
    };
  }
  return null;
}

/** The trigger's tooltip and accessible name: effort, the other traits, then speed in words. */
export function traitsTriggerDescription(parts: TraitsTriggerParts): string {
  // Without an effort level the label already names the speed ("1M · Fast").
  if (!parts.effort) return parts.label;
  return [
    `${parts.effort.label} effort`,
    parts.ultracode ? "Ultracode" : null,
    parts.details,
    parts.speed?.label,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Split the trigger into the effort level and a compact summary of the other traits. */
export function buildTraitsTriggerParts(
  input: Parameters<typeof buildTraitsTriggerDisplay>[0],
): TraitsTriggerParts {
  const { label } = buildTraitsTriggerDisplay(input);
  const speed = triggerSpeed(input.provider, input.descriptors);
  const ultracode = input.descriptors.some(
    (candidate) =>
      candidate.id === "ultracode" &&
      candidate.type === "boolean" &&
      candidate.currentValue === true,
  );
  const descriptor = findEffortDescriptor(input.descriptors);
  const ultrathink =
    input.ultrathinkPromptControlled && descriptor?.id === input.primarySelectDescriptorId;
  const value = !descriptor
    ? null
    : ultrathink
      ? "ultrathink"
      : getProviderOptionCurrentValue(
          descriptor,
          input.modelSelection,
          input.reportedModelSelection,
        );
  const effortLabel = !descriptor
    ? null
    : ultrathink
      ? "Ultrathink"
      : getProviderOptionCurrentLabel(
          descriptor,
          input.modelSelection,
          input.reportedModelSelection,
        );
  if (!descriptor || typeof value !== "string" || !effortLabel || !effortGlyphLevel(value)) {
    return { label, effort: null, details: "", speed, ultracode };
  }
  const details: Array<string> = [];
  for (const other of input.descriptors) {
    if (other.id === descriptor.id) continue;
    if (other.type === "boolean") {
      // A faster speed is drawn as a bolt, not a word.
      if (other.id === "fastMode") {
        if (other.currentValue === true && !speed) details.push("Fast");
      } else if (other.id === "ultracode") {
        // Drawn beside the effort, so it stays visible when details collapse.
      } else if (other.id === "thinking") {
        details.push(other.currentValue === true ? "Thinking" : "No thinking");
      } else {
        details.push(`${other.label} ${other.currentValue === true ? "On" : "Off"}`);
      }
      continue;
    }
    const current = getProviderOptionCurrentValue(other);
    // A standard service tier is the normal speed, not worth a word.
    if (
      other.id === "serviceTier" &&
      (current === "default" || other.options.find(({ id }) => id === current)?.isDefault)
    ) {
      continue;
    }
    const otherLabel = getProviderOptionCurrentLabel(
      other,
      input.modelSelection,
      input.reportedModelSelection,
    );
    if (
      other.id === "serviceTier" &&
      speed &&
      getTraitsSpeedDisplay(input.provider, other)?.speedIcon
    ) {
      continue;
    }
    if (typeof otherLabel === "string" && otherLabel.length > 0) details.push(otherLabel);
  }
  return {
    label,
    effort: { value, label: effortLevelLabel(value, effortLabel) },
    details: details.join(" · "),
    speed,
    ultracode,
  };
}

export const TraitsPicker = memo(function TraitsPicker({
  provider,
  instanceId,
  models,
  model,
  prompt,
  onPromptChange,
  modelOptions,
  reportedModelSelection,
  allowPromptInjectedEffort = true,
  planModeEnabled,
  triggerClassName,
  triggerAriaLabelPrefix,
  isComposerOwned,
  size = "sm",
  hidden = false,
  disabled = false,
  advisorRowAvailable = false,
  ...persistence
}: TraitsMenuContentProps &
  TraitsPersistence & {
    size?: ComposerControlSize;
    hidden?: boolean;
    disabled?: boolean;
    /** Names what the value belongs to where the surroundings do not. */
    triggerAriaLabelPrefix?: string;
    /**
     * The thread can show the Advisor row, so the menu opens even for a model
     * with no options of its own; it then holds the Advisor group alone.
     */
    advisorRowAvailable?: boolean;
  }) {
  const tx = useTx();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [isMenuOpen, setIsMenuOpen] = useComposerMenuState(hidden || disabled);
  const { descriptors, primarySelectDescriptor, ultrathinkPromptControlled } =
    getTraitsSectionVisibility({
      provider,
      models,
      model,
      prompt,
      modelOptions,
      allowPromptInjectedEffort,
      planModeEnabled,
    });
  if (
    !shouldRenderTraitsControls({
      provider,
      models,
      model,
      prompt,
      modelOptions,
      allowPromptInjectedEffort,
      planModeEnabled,
    })
  ) {
    const threadRef = persistence.threadRef;
    if (!advisorRowAvailable || !threadRef) return null;
    return (
      <Menu
        open={isMenuOpen}
        onOpenChange={(open) => {
          setIsMenuOpen(open && !disabled);
        }}
      >
        <MenuTrigger
          render={
            <ComposerControl
              disabled={disabled}
              aria-label={
                triggerAriaLabelPrefix
                  ? `${triggerAriaLabelPrefix}: ${tx("Advisor")}`
                  : tx("Advisor")
              }
              data-composer-advisor-only-trigger=""
              size={size}
              className={cn("shrink-0 whitespace-nowrap", triggerClassName)}
            />
          }
        >
          {/* The mark stays when a tight toolbar hides labels, as the consult row draws it. */}
          <LightbulbIcon
            aria-hidden
            className={size === "xs" ? "size-3.5" : "size-4"}
            data-composer-control-icon
          />
          <span data-composer-control-label>{tx("Advisor")}</span>
          <ComposerControlChevron size={size} />
        </MenuTrigger>
        <MenuPopup align="start" {...(isComposerOwned ? composerFloatingLayerProps : {})}>
          <Suspense fallback={null}>
            <ThreadAdvisorMenu threadRef={threadRef} separated={false} />
          </Suspense>
        </MenuPopup>
      </Menu>
    );
  }

  const triggerParts = buildTraitsTriggerParts({
    provider,
    descriptors,
    primarySelectDescriptorId: primarySelectDescriptor?.id ?? null,
    ultrathinkPromptControlled,
    modelSelection: instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null,
    reportedModelSelection,
  });
  const {
    label: triggerLabel,
    effort: triggerEffort,
    details: triggerDetails,
    speed: triggerSpeedPart,
    ultracode: triggerUltracode,
  } = triggerParts;
  const triggerDescription = traitsTriggerDescription(triggerParts);
  const speedIcon = triggerSpeedPart ? (
    <span data-composer-control-speed className="inline-flex shrink-0">
      <TraitsSpeedIcon
        announce={false}
        provider={provider}
        speedIcon={triggerSpeedPart.icon}
        size={size}
        // Neutral, so it never reads as the amber fallback mark beside it.
        className="text-foreground"
      />
      {/* The bolt alone when the toolbar is tight; its word joins it when there is room. */}
      <span data-composer-control-label className="ms-1 font-normal">
        {triggerSpeedPart.icon === "ultrafast" ? "Ultrafast" : "Fast"}
      </span>
    </span>
  ) : null;
  const ultracodeMark =
    triggerEffort && triggerUltracode ? (
      <span
        data-composer-control-ultracode
        className="inline-flex shrink-0 items-center gap-1 font-normal"
      >
        {/* The mark carries the accent; the word stays in the text color, which keeps contrast. */}
        <Code2Icon className="size-3.5 text-primary" aria-hidden data-composer-control-icon />
        <span data-composer-control-label>Ultracode</span>
      </span>
    ) : null;
  const isCodexStyle = provider === "codex";

  return (
    <Menu
      open={isMenuOpen}
      onOpenChange={(open) => {
        setIsMenuOpen(open && !disabled);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  disabled={disabled}
                  aria-label={
                    triggerAriaLabelPrefix
                      ? `${triggerAriaLabelPrefix}: ${triggerDescription}`
                      : triggerDescription
                  }
                  data-composer-shortcut={isComposerOwned ? "composer.effort" : undefined}
                  size={size}
                  className={cn(
                    isCodexStyle
                      ? "min-w-0 max-w-40 shrink justify-start overflow-hidden whitespace-nowrap sm:max-w-48"
                      : "shrink-0 whitespace-nowrap",
                    triggerClassName,
                  )}
                />
              }
            />
          }
        >
          {isCodexStyle ? (
            // The label truncates itself; clipping the wrapper too would cut off
            // the chevron, whose negative end margin overhangs the wrapper edge.
            <span
              className={cn(
                "flex min-w-0 w-full items-center",
                size === "xs" ? "gap-1" : "gap-1.5",
              )}
            >
              {triggerEffort ? (
                <>
                  <EffortGlyph
                    value={triggerEffort.value}
                    className={size === "xs" ? "size-3.5" : "size-4"}
                    data-composer-control-icon
                  />
                  <span
                    data-composer-control-effort
                    data-composer-control-label
                    className="shrink-0"
                  >
                    {triggerEffort.label}
                  </span>
                  {speedIcon}
                  {ultracodeMark}
                  {triggerDetails ? (
                    <span
                      data-composer-control-label
                      className="min-w-0 truncate font-normal text-muted-foreground"
                    >
                      {triggerDetails}
                    </span>
                  ) : null}
                </>
              ) : (
                <>
                  <EffortGlyph
                    value="off"
                    className={size === "xs" ? "size-3.5" : "size-4"}
                    data-composer-control-icon
                  />
                  <span data-composer-control-label className="min-w-0 truncate">
                    {triggerLabel}
                  </span>
                  {speedIcon}
                </>
              )}
              <ComposerControlChevron size={size} />
            </span>
          ) : triggerEffort ? (
            <>
              <EffortGlyph
                value={triggerEffort.value}
                className={size === "xs" ? "size-3.5" : "size-4"}
                data-composer-control-icon
              />
              <span data-composer-control-effort data-composer-control-label>
                {triggerEffort.label}
              </span>
              {speedIcon}
              {ultracodeMark}
              {triggerDetails ? (
                <span data-composer-control-label className="font-normal text-muted-foreground">
                  {triggerDetails}
                </span>
              ) : null}
              <ComposerControlChevron size={size} />
            </>
          ) : (
            <>
              <EffortGlyph
                value="off"
                className={size === "xs" ? "size-3.5" : "size-4"}
                data-composer-control-icon
              />
              <span data-composer-control-label>{triggerLabel}</span>
              {speedIcon}
              <ComposerControlChevron size={size} />
            </>
          )}
        </TooltipTrigger>
        <TooltipPopup side="top">{triggerDescription}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" {...(isComposerOwned ? composerFloatingLayerProps : {})}>
        <TraitsMenuContent
          provider={provider}
          {...(instanceId ? { instanceId } : {})}
          models={models}
          model={model}
          prompt={prompt}
          onPromptChange={onPromptChange}
          modelOptions={modelOptions}
          reportedModelSelection={reportedModelSelection}
          allowPromptInjectedEffort={allowPromptInjectedEffort}
          planModeEnabled={planModeEnabled}
          {...persistence}
        />
      </MenuPopup>
    </Menu>
  );
});
