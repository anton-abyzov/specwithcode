// Preserve the existing client API. The server checks these same path rules
// before carrying a message to a different filesystem.
export {
  looksLikeHostname,
  inlineCodeFilePathCandidate,
  safeDecodeURIComponent,
  normalizeMarkdownLinkDestination,
  stripSlashPrefixedWindowsDrive,
  splitMarkdownLinkSearchAndHash,
  parseFileUrlHref,
  type FilePathPosition,
  splitFilePathPosition,
  formatFilePathPosition,
  isMarkdownFileLinkLabel,
  isRelativeFilePath,
  parseMarkdownFileLink,
  fileBasename,
  workspaceRelativeFilePath,
} from "@specweave-studio/shared/markdownFilePaths";
