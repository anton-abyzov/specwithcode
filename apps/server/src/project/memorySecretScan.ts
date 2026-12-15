export { containsMemorySecret } from "@specweave-studio/shared/personalAssistant";

/** Set of memory file names marked local-only in the project's workspace settings. */
export function localOnlyMemorySet(
  settings: { readonly localOnlyMemoryFiles?: readonly string[] | undefined } | null | undefined,
): ReadonlySet<string> {
  return new Set(settings?.localOnlyMemoryFiles ?? []);
}
