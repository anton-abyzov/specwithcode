/**
 * Pure rules behind the open model selector in the Add open model dialog
 * (increment 1775): which models start checked, search, selection order
 * (the first checked model is the instance's default), and the row labels.
 *
 * @module openModelSelector.logic
 */
import type {
  OpenModelKeyStatus,
  OpenModelListEntry,
  OpenModelListResult,
} from "@specweave-studio/contracts";
import type { OpenModelPreset } from "@specweave-studio/shared/openModelPresets";

/** The ids that start checked for a preset once its list arrives. */
export function defaultOpenModelSelection(
  preset: OpenModelPreset,
  models: ReadonlyArray<OpenModelListEntry>,
): ReadonlyArray<string> {
  const listed = new Set(models.map((model) => model.id));
  if (preset.models) {
    const main = preset.models.main;
    const known = preset.knownModels?.some((model) => model.id === main) ?? false;
    return listed.has(main) || known ? [main] : [];
  }
  if (preset.kind === "local") return models[0] ? [models[0].id] : [];
  const preferred = preset.preferredModels?.find((id) => listed.has(id));
  return preferred ? [preferred] : [];
}

/** The bundled list for a preset, used before any reply and when the request fails. */
export function bundledOpenModelList(
  preset: OpenModelPreset,
  message?: string,
): OpenModelListResult {
  return {
    source: "bundled",
    keyStatus: "unverified",
    ...(message ? { message } : {}),
    models: (preset.knownModels ?? []).map((model) => ({
      id: model.id,
      name: model.name,
      ...(model.contextLength !== undefined ? { contextLength: model.contextLength } : {}),
    })),
  };
}

/**
 * The rows to show: the listed models matching every search word in their id
 * or name, plus chosen ids the list does not carry (Custom IDs), first.
 */
export function visibleOpenModels(
  models: ReadonlyArray<OpenModelListEntry>,
  selected: ReadonlyArray<string>,
  search: string,
): ReadonlyArray<OpenModelListEntry> {
  const listed = new Set(models.map((model) => model.id));
  const custom = selected.filter((id) => !listed.has(id)).map((id) => ({ id }));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (model: OpenModelListEntry) => {
    const haystack = `${model.id} ${model.name ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  };
  return [...custom, ...models].filter(matches);
}

/** Checks or unchecks an id; a newly checked id goes last, so the default stays. */
export function toggleOpenModel(
  selected: ReadonlyArray<string>,
  id: string,
): ReadonlyArray<string> {
  return selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id];
}

/** Makes a checked id the default by moving it to the front. */
export function makeDefaultOpenModel(
  selected: ReadonlyArray<string>,
  id: string,
): ReadonlyArray<string> {
  return selected.includes(id) ? [id, ...selected.filter((entry) => entry !== id)] : selected;
}

/** Checks a typed id. Blank input changes nothing; an id already checked stays where it is. */
export function addCustomOpenModel(
  selected: ReadonlyArray<string>,
  typed: string,
): ReadonlyArray<string> {
  const id = typed.trim();
  if (!id || selected.includes(id)) return selected;
  return [...selected, id];
}

/** "256K ctx", "1M ctx", or nothing when the vendor gives no size. */
export function formatOpenModelContext(tokens: number | undefined): string | null {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 1_048_576) return `${trimNumber(tokens / 1_048_576)}M ctx`;
  if (tokens >= 1024) return `${Math.round(tokens / 1024)}K ctx`;
  return `${tokens} ctx`;
}

/** "$0.60 / $2.50 per M" (input / output per million tokens), "Free", or nothing. */
export function formatOpenModelPrice(
  model: Pick<OpenModelListEntry, "inputPricePerMillion" | "outputPricePerMillion">,
): string | null {
  const input = model.inputPricePerMillion;
  const output = model.outputPricePerMillion;
  if (input === undefined || output === undefined) return null;
  if (input === 0 && output === 0) return "Free";
  return `$${input.toFixed(2)} / $${output.toFixed(2)} per M`;
}

function trimNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
}

/**
 * Whether Add model may run: a keyed preset needs a key the vendor did not
 * refuse and at least one model; a local runtime may leave every model
 * unchecked, which means every model it lists.
 */
export function canAddOpenModel(input: {
  readonly preset: OpenModelPreset;
  readonly key: string;
  readonly keyStatus: OpenModelKeyStatus | null;
  readonly selected: ReadonlyArray<string>;
}): boolean {
  if (input.preset.kind === "local") return true;
  if (input.key.trim().length === 0 || input.keyStatus === "invalid") return false;
  return input.selected.length > 0;
}
