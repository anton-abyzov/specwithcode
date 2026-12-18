import { ShareEntryType, type ShareBundleErrorCode } from "@specweave-studio/contracts";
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
    includeFlagged: choices.includeFlagged.filter((p) => p !== path && !isPagePath(p)),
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
    includeFlagged: choices.includeFlagged.filter((p) => !isPagePath(p)),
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

export const scans = {
  checked: "Fully scanned",
  "partly-checked": "Partly checked",
  "not-checked-binary": "Not checked (binary)",
  "not-checked-budget": "Not checked (limit)",
};
export const findings = {
  token: "Token",
  "home-path": "Names your home folder",
  "user-name": "Names your user account",
};
export const reasons = {
  link: "Symbolic link",
  "hard-link": "Hard link",
  "version-control": "Version control",
  "tool-settings": "Tool settings",
  rebuildable: "Rebuildable",
  "system-file": "System file",
  "working-notes": "Working notes",
  "secret-name": "Sensitive name",
  protected: "Protected",
  "form-responses": "Form responses",
  token: "Token",
  "unsafe-name": "Unsafe name",
  "special-file": "Special file",
  unreadable: "Unreadable",
  removed: "Left out by you",
};
export const fileScans = {
  checked: "File scanned in full",
  "partly-checked": "File partly scanned",
  "not-checked-binary": "Binary file, not scanned",
  "not-checked-budget": "Scan limit reached",
};

export const errors = {
  invalid: "Check the selection and zip destination.",
  not_found: "A selected item is missing.",
  outside_project: "Choose files inside this project.",
  personal_project: "Personal projects cannot share files.",
  too_many_entries: "Choose fewer files.",
  too_large: "The bundle exceeds 4 GB.",
  reserved_name: "Rename the top-level persi-share.json file.",
  changed: "A file changed while being read. Try again.",
  preview_mismatch: "The files changed. Check the new list and save again.",
  path_conflict: "Resolve conflicting file names.",
  quota: "Bundle storage is full.",
  "not-yet-supported": "This item cannot be shared yet.",
  "not-available": "Sharing is unavailable.",
  integrity: "The zip could not be verified.",
  person_only: "Open Persi on this computer to save the zip.",
  failed: "Could not share these files. Try again.",
} satisfies Record<ShareBundleErrorCode, string>;

export const isPagePath = (path: string) => /^page-\d+\.html$/.test(path);
export const channels = ["Private link", "Public link", "Share with a person"];
export const noticeLabels = {
  noImage: "No image",
  noView: "No preview",
  conflict: "Name conflict",
  drawing: "Drawing…",
};
export const tokenKinds = [
  "private key",
  "AWS access key",
  "GitHub token",
  "GitLab token",
  "Slack token",
  "Stripe key",
  "Google API key",
  "Anthropic key",
  "OpenAI key",
  "npm token",
  "PyPI token",
  "secret-like text",
];
export const sharePhrases = [
  ...[errors, reasons, scans, findings, fileScans, noticeLabels].flatMap((map) =>
    Object.values(map),
  ),
  ...ShareEntryType.literals.filter((type) => type !== "file"),
  ...channels,
  ...tokenKinds,
];
