import type {
  SharePreviewExcluded,
  ShareSelectionChoices,
  SharePreviewInput,
  SharePreview,
} from "@specweave-studio/contracts";
export const initialChoices: ShareSelectionChoices = {
  remove: [],
  addBack: [],
  includeFlagged: [],
};
export function removeFile(choices: ShareSelectionChoices, path: string) {
  return {
    ...choices,
    remove: [...choices.remove, path],
    includeFlagged: choices.includeFlagged.filter((p) => p !== path),
  };
}
export function restoreFile(choices: ShareSelectionChoices, row: SharePreviewExcluded, typed = "") {
  const { path, override } = row;
  if (override === "never") return choices;
  if (override === "type-name") {
    if (!typed || typed !== path.split("/").at(-1)) return choices;
    return { ...choices, includeFlagged: [...choices.includeFlagged, path] };
  }
  return {
    ...choices,
    remove: choices.remove.filter((p) => p !== path),
    addBack: row.reason === "removed" ? choices.addBack : [...choices.addBack, path],
  };
}
export function confirmedPreview(
  input: SharePreviewInput & { title: string },
  preview: SharePreview,
) {
  return { ...input, digest: preview.digest };
}
