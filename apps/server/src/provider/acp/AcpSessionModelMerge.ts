import type { ServerProviderModel } from "@specweave-studio/contracts";

/**
 * One session's model list never replaces the instance's catalog. A thread's
 * ACP session reports the models it was offered when it opened (or none, at a
 * usage limit), and every thread on the instance shares this snapshot, so
 * replacing the catalog hid models released since an old thread started
 * (Gemini 4 Neon on GH Enterprise, December 4, 2026). The probed catalog is
 * the list: a session only refreshes entries it shares (their options and
 * which one is current), and adds nothing the probe did not list, so a model
 * the provider drops goes away with the next probe. Only when no probe has
 * listed anything does the session's own list stand in.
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
  const sessionDefault = fromSession.find(
    (model) => model.isDefault === true && listed.some((entry) => entry.slug === model.slug),
  );
  const merged = listed.map((model) => {
    const live = sessionBySlug.get(model.slug);
    const base = live ?? model;
    // One default: the session's current model when the catalog lists it, else the catalog's.
    const isDefault = sessionDefault
      ? model.slug === sessionDefault.slug
      : model.isDefault === true;
    const { isDefault: _previous, ...rest } = base;
    return isDefault ? { ...rest, isDefault: true } : rest;
  });
  const seen = new Set(merged.map((model) => model.slug));
  for (const model of session) {
    if (model.isCustom && !seen.has(model.slug)) {
      seen.add(model.slug);
      merged.push(model);
    }
  }
  return merged;
}
