import type { ProviderDriverKind } from "@specweave-studio/contracts";

interface ListedModel {
  readonly slug: string;
  readonly isCustom: boolean;
}

/**
 * A model added by hand that the agent's own probed list does not contain.
 * An ACP registry agent's list is what the signed-in account's session offers,
 * so such a model may be refused when a thread starts on it. "Default" alone
 * means the agent has not been probed, which proves nothing either way.
 */
export function isUnlistedCustomModel(
  provider:
    | { readonly driverKind: ProviderDriverKind; readonly models: ReadonlyArray<ListedModel> }
    | undefined,
  model: ListedModel | undefined,
): boolean {
  if (provider === undefined || model === undefined) return false;
  if (provider.driverKind !== "acpRegistry" || !model.isCustom) return false;
  return provider.models.some((listed) => !listed.isCustom && listed.slug !== "default");
}

/** Why a connected registry agent offers only "Default", when its machine says so. */
export function noModelsReason(provider: {
  readonly driver: ProviderDriverKind;
  readonly status: string;
  readonly message?: string | undefined;
  readonly models: ReadonlyArray<ListedModel>;
}): string | null {
  if (provider.driver !== "acpRegistry" || provider.status !== "ready") return null;
  if (provider.models.some((model) => !model.isCustom && model.slug !== "default")) return null;
  return provider.message?.trim() || null;
}
