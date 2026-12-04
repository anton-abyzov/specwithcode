import type { ServerProviderModel } from "@specweave-studio/contracts";

/**
 * One session's model list adds to the instance's catalog and never replaces
 * it. A thread's ACP session reports the models it was offered when it opened
 * (or none, at a usage limit), and every thread on the instance shares this
 * snapshot, so replacing the catalog hid models released since an old thread
 * started (Gemini 4 Neon on GH Enterprise, December 4, 2026). The next probe
 * publishes the fresh catalog, so a model the provider drops goes away then.
 */
export function mergeSessionModelsIntoCatalog(
  session: ReadonlyArray<ServerProviderModel>,
  sessionListedModels: boolean,
  catalog: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<ServerProviderModel> {
  const isPlaceholder = (model: ServerProviderModel) =>
    !model.isCustom && model.slug === "default" && model.name === "Default";
  const listed = catalog.filter((model) => !model.isCustom && !isPlaceholder(model));
  if (listed.length === 0) return session;
  const fromSession = sessionListedModels ? session.filter((model) => !model.isCustom) : [];
  const sessionBySlug = new Map(fromSession.map((model) => [model.slug, model]));
  const sessionHasDefault = fromSession.some((model) => model.isDefault === true);
  const merged = listed.map((model) => {
    const live = sessionBySlug.get(model.slug);
    if (live) return live;
    if (!sessionHasDefault || model.isDefault !== true) return model;
    const { isDefault: _catalogDefault, ...rest } = model;
    return rest;
  });
  const seen = new Set(merged.map((model) => model.slug));
  for (const model of fromSession) {
    if (!seen.has(model.slug)) {
      seen.add(model.slug);
      merged.push(model);
    }
  }
  for (const model of session) {
    if (model.isCustom && !seen.has(model.slug)) {
      seen.add(model.slug);
      merged.push(model);
    }
  }
  return merged;
}
