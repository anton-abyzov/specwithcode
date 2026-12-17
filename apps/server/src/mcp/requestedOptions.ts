import type {
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@specweave-studio/contracts";
import {
  requestedCodexSpeedUnavailable,
  withoutUnlistedCodexStandard,
} from "@specweave-studio/shared/codexSpeed";
import { upgradeLegacyUltracodeEffort } from "@specweave-studio/shared/model";

/**
 * Checks requested option selections for duplicates and, when the model
 * advertises option descriptors, against those descriptors. Models without
 * descriptors skip the descriptor checks (mirroring how model slugs are only
 * validated when the provider advertises models), but duplicate ids always
 * fail: downstream consumers disagree on whether the first or last value of
 * a duplicated id wins.
 */
export function invalidOptionSelections(
  selections: ReadonlyArray<ProviderOptionSelection>,
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined,
): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const seen = new Set<string>();
  for (const selection of selections) {
    if (seen.has(selection.id)) {
      problems.push(`Option ${selection.id} was specified more than once.`);
      continue;
    }
    seen.add(selection.id);
    if (descriptors === undefined) continue;
    const descriptor = descriptors.find((candidate) => candidate.id === selection.id);
    if (descriptor === undefined) {
      const known = descriptors.map((candidate) => candidate.id).join(", ");
      problems.push(`Unknown option ${selection.id}; supported options: ${known || "none"}.`);
      continue;
    }
    if (descriptor.type === "boolean" && typeof selection.value !== "boolean") {
      problems.push(`Option ${selection.id} expects a boolean value.`);
      continue;
    }
    if (
      descriptor.type === "select" &&
      !descriptor.options.some((choice) => choice.id === selection.value)
    ) {
      const choices = descriptor.options.map((choice) => choice.id).join(", ");
      problems.push(`Option ${selection.id} must be one of: ${choices}.`);
    }
  }
  return problems;
}

/**
 * Why options a caller named cannot run on this model, or undefined when they
 * can. An explicit Codex speed the catalog does not list is refused, not
 * fitted (1570). Shared by delegate_task, launches and studio_thread_configure.
 */
export function requestedOptionsRefusal(input: {
  readonly driver: string;
  readonly instanceId: string;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined;
}): string | undefined {
  const unsupportedSpeed =
    input.driver === "codex"
      ? requestedCodexSpeedUnavailable(input.options, input.descriptors)
      : undefined;
  if (unsupportedSpeed !== undefined)
    return `Codex speed "${unsupportedSpeed}" is unavailable for ${input.model} on ${input.instanceId}.`;
  if (input.options === undefined) return undefined;
  const invalid = invalidOptionSelections(input.options, input.descriptors);
  return invalid.length > 0
    ? `Model ${input.model} on provider ${input.instanceId} rejected options: ${invalid.join(" ")}`
    : undefined;
}

/**
 * The same check for options named as a whole: legacy Ultracode effort is read
 * as the switch and an unlisted Codex Standard is ignored, as on a launch.
 */
export function namedOptionsRefusal(input: {
  readonly driver: string;
  readonly instanceId: string;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor> | undefined;
}): string | undefined {
  const upgraded =
    input.options === undefined || input.descriptors === undefined
      ? input.options
      : (upgradeLegacyUltracodeEffort(input.descriptors, input.options) ?? undefined);
  return requestedOptionsRefusal({
    ...input,
    options:
      input.driver === "codex"
        ? withoutUnlistedCodexStandard(upgraded, input.descriptors)
        : upgraded,
  });
}
