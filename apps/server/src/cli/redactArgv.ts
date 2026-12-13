/**
 * Hides secret-looking values in a command line before `checks run` writes it
 * to a receipt or the heavy-check lock, or prints it in a status line.
 *
 * Replaced with `[redacted]`:
 * - the value of `NAME=value` when NAME contains TOKEN, KEY, SECRET,
 *   PASSWORD, PASSWD, AUTH or CREDENTIAL, as an argument of its own, inside
 *   one (`bash -c "GITHUB_TOKEN=... pnpm test"`) or in a URL query;
 * - the argument after a flag such as `--token`, `--password` or `--api-key`,
 *   camelCase ones (`--accessToken`, `--apiKey`) included;
 * - any token that starts with a known secret prefix (`ghp_`, `gho_`, `ghs_`,
 *   `github_pat_`, `sk-`, `xoxb-`, `AIza` and a few relatives);
 * - the user and password of a URL (`https://user:pass@host`).
 *
 * It over-redacts rather than misses: `AUTHOR=x` loses its value too.
 */
export const REDACTED = "[redacted]";

const SECRET_NAME = /token|key|secret|passw(?:or)?d|auth|credential/i;

/** Flags whose next argument is the secret: `--token`, `--api-key`, `--github-token`. */
const SECRET_FLAG =
  /^-{1,2}(?:[a-z0-9_-]*[-_])?(?:token|password|passwd|secret|api[-_]?key|key|auth|credentials?)$/i;

/** `--accessToken` reads as `--access-Token`, so camelCase flags match too. */
const isSecretFlag = (flag: string) =>
  SECRET_FLAG.test(flag.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));

/** A double-quoted value, `\"` inside it included, or a single-quoted one. */
const QUOTED = String.raw`"(?:[^"\\]|\\.)*"|'[^']*'`;

const SECRET_PREFIX =
  /(?<![A-Za-z0-9_-])(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|sk-[A-Za-z0-9_-]{8,}|xox[abeoprs]-[A-Za-z0-9-]{8,}|AIza[A-Za-z0-9_-]{8,})/g;

/** `NAME=value`, where value may be quoted; group 2 is NAME, group 3 the value. */
const ASSIGNMENT = new RegExp(
  String.raw`(^|[^A-Za-z0-9_.-])(-{0,2}[A-Za-z_][A-Za-z0-9_.-]*)=(${QUOTED}|[^\s"'&;|]+)`,
  "g",
);

/** `--flag value` inside one argument; group 2 is the flag, group 4 the value. */
const FLAG_VALUE = new RegExp(
  String.raw`(^|\s)(-{1,2}[A-Za-z][A-Za-z0-9_-]*)(\s+)(${QUOTED}|[^\s"'&;|-][^\s"'&;|]*)`,
  "g",
);

const URL_CREDENTIALS = /(:\/\/)[^/\s:@]+:[^/\s@]+@/g;

/** Redacts the secrets inside one argument or command text. */
export function redactCommandText(text: string): string {
  return text
    .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
    .replace(ASSIGNMENT, (whole, lead: string, name: string, value: string) =>
      SECRET_NAME.test(name) && value !== REDACTED ? `${lead}${name}=${REDACTED}` : whole,
    )
    .replace(FLAG_VALUE, (whole, lead: string, flag: string, gap: string) =>
      isSecretFlag(flag) ? `${lead}${flag}${gap}${REDACTED}` : whole,
    )
    .replace(SECRET_PREFIX, REDACTED);
}

/** A whole argument that is `NAME=value`; group 1 is NAME. */
const WHOLE_ASSIGNMENT = /^(-{0,2}[A-Za-z_][A-Za-z0-9_.-]*)=/;

/** `-c`, `-lc`, `-ec`: the next argument is shell text (`bash -c "TOKEN=x pnpm test"`). */
const SHELL_TEXT_FLAG = /^-[A-Za-z]*c$/;

/**
 * Redacts every argument; a secret flag's own value is the next argument.
 * An argument that is itself `SECRET_NAME=value` loses everything after the
 * first `=`: in argv, spaces, quotes, `;`, `&` and `|` are part of the value,
 * not shell syntax, so the shell-text rules would leave its tail behind.
 * The script after `-c` is shell text and keeps the rest of its command.
 */
export function redactArgv(argv: ReadonlyArray<string>): Array<string> {
  return argv.map((arg, index) => {
    const previous = index > 0 ? argv[index - 1] : undefined;
    if (previous !== undefined && isSecretFlag(previous) && !arg.startsWith("-")) return REDACTED;
    const assignment = WHOLE_ASSIGNMENT.exec(arg);
    const shellText = previous !== undefined && SHELL_TEXT_FLAG.test(previous);
    if (assignment !== null && !shellText && SECRET_NAME.test(assignment[1]!))
      return `${assignment[1]}=${REDACTED}`;
    return redactCommandText(arg);
  });
}
