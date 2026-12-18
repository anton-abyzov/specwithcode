/**
 * The personal assistant (Persi) belongs to its owner's Persi
 * account (1448): it is the same assistant on each machine where the owner
 * turned "Use my Persi on this machine" on, and those machines keep its memory
 * and settings in step. A chat stays on the machine it was started on, and no
 * other project, person or work grant reaches the assistant. Projects of every
 * other kind may be linked, handed off and copied as before.
 */
export interface PersonalAssistantCandidate {
  readonly id?: string | undefined;
  readonly projectId?: string | undefined;
  readonly createdAt: string;
  readonly deletedAt?: string | null | undefined;
  readonly workspaceSettings?: { readonly kind?: string | undefined } | null | undefined;
  readonly kind?: string | undefined;
}

/** Whether `project` is a personal assistant (settings kind "personal"). */
export function isPersonalAssistantProject(
  project:
    | {
        readonly kind?: string | undefined;
        readonly workspaceSettings?: { readonly kind?: string | undefined } | null | undefined;
      }
    | null
    | undefined,
): boolean {
  return (project?.workspaceSettings?.kind ?? project?.kind) === "personal";
}

const idOf = (project: PersonalAssistantCandidate) => project.projectId ?? project.id ?? "";

/**
 * The machine's assistant among one machine's projects: the earliest-created
 * personal project that is not deleted, archived or not. A later duplicate
 * from before the one-per-machine rule keeps its data and is an earlier
 * assistant's sibling, never merged into it.
 */
export function machineAssistantOf<P extends PersonalAssistantCandidate>(
  projects: ReadonlyArray<P>,
): P | undefined {
  let chosen: P | undefined;
  for (const project of projects) {
    if (project.deletedAt || !isPersonalAssistantProject(project)) continue;
    if (
      chosen === undefined ||
      project.createdAt < chosen.createdAt ||
      (project.createdAt === chosen.createdAt && idOf(project) < idOf(chosen))
    )
      chosen = project;
  }
  return chosen;
}

/**
 * The words every refusal uses, so the user hears one rule: whose Persi it is,
 * and that a Persi chat stays where it started (Away, hand off, thread move,
 * limit handoff and remote launch all refuse with it).
 */
export const PERSONAL_ASSISTANT_PRIVATE_MESSAGE =
  "The original Persi chat stays on the machine it was started on. Use Continue on… to open a separate topic on another linked machine. Project handoff and other projects cannot access this chat.";

/**
 * Patterns for secrets that must never leave a machine during personal
 * assistant memory sync (API keys, OAuth tokens, private keys, and `.env`
 * secret assignments).
 */
const MEMORY_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bxox[baprse]-[A-Za-z0-9-]{10,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bya29\.[0-9A-Za-z_-]{20,}\b/,
  /\b1\/\/[0-9A-Za-z_-]{20,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i,
  /^[ \t]*(?:export[ \t]+)?[A-Z0-9_]{0,64}(?:SECRET|TOKEN|API_KEY|PASSWORD|PRIVATE_KEY|CLIENT_SECRET|ACCESS_KEY)[A-Z0-9_]{0,64}[ \t]*=[ \t]*['"]?[^\s'"#]{8,}/m,
  // JSON / YAML / key-value secret fields in snake, kebab or camel case:
  // "refresh_token": "...", clientSecret: ..., api-key = "...". The value needs 12+
  // characters with letters and digits, so prose like "password: ask Anna" stays shared.
  // The key prefix starts at a non-key character and is bounded, so long runs of
  // key characters cannot backtrack catastrophically.
  /(?:^|[^A-Za-z0-9_-])["']?[A-Za-z0-9_-]{0,40}?(?:refresh[_-]?token|access[_-]?token|id[_-]?token|auth[_-]?token|client[_-]?secret|api[_-]?key|private[_-]?key|access[_-]?key|secret[_-]?key|password|passwd)["']?[ \t]*[:=][ \t]*["'](?=[^\s"']*\d)(?=[^\s"']*[A-Za-z])[^\s"']{12,}["']/i,
  // Also markdown list items ("- api_key: ...") and `key = value`.
  /^[ \t]*(?:[-*+][ \t]+)?[A-Za-z0-9_-]{0,40}?(?:refresh[_-]?token|access[_-]?token|id[_-]?token|auth[_-]?token|client[_-]?secret|api[_-]?key|private[_-]?key|access[_-]?key|secret[_-]?key|password|passwd)[ \t]*[:=][ \t]*['"]?(?=[^\s'"#]*\d)(?=[^\s'"#]*[A-Za-z])[^\s'"#]{12,}/im,
  // URL query-string bearer/magic-link/OTP tokens (e.g. ?token=..., &access_token=..., &sig=...).
  /[?&](?:token|access_token|id_token|refresh_token|auth_token|code|key|api_key|secret|sig|signature)=[A-Za-z0-9._~%-]{16,}/i,
];

/** Returns true when memory file content matches a known secret pattern. */
export function containsMemorySecret(content: string): boolean {
  return MEMORY_SECRET_PATTERNS.some((pattern) => pattern.test(content));
}
