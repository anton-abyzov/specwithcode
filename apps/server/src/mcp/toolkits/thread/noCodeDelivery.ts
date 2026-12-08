// @effect-diagnostics nodeBuiltinImport:off - pure path checks with the host home and temp folders.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * What `studio_thread_record_delivery` may set aside when it checks a
 * `no_code` claim. A provider's own scratch and cache folders and the OS temp
 * folder are not the repository, and a review or research run that saved its
 * report under an increment's `reports/` folder, `.specweave/reports/threads/`
 * or `~/.specwithcode/<machine>/evidence/` did no code work. Everything else a
 * run wrote still counts, and so does a commit, push or pull request.
 */
export interface NoCodePathContext {
  readonly home: string;
  readonly tempDirs: ReadonlyArray<string>;
}

export const defaultNoCodePathContext = (): NoCodePathContext => ({
  home: NodeOS.homedir(),
  tempDirs: [NodeOS.tmpdir(), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"],
});

const PROVIDER_SCRATCH = [".gemini/tmp", ".codex", ".claude"];

/** Forward slashes, `..` resolved, and a drive-letter path compared case-insensitively. */
const canonical = (value: string) => {
  const posix = NodePath.posix.normalize(value.replace(/\\/g, "/"));
  return /^[a-z]:\//i.test(posix) ? posix.toLowerCase() : posix;
};

const within = (file: string, folder: string) => {
  const root = canonical(folder).replace(/\/+$/, "");
  return root.length > 0 && file.startsWith(`${root}/`);
};

const isAbsolute = (file: string) => file.startsWith("/") || /^[a-z]:\//i.test(file);

/** Inside a project: an increment's reports folder or the thread reports folder. */
const PROJECT_REPORT_PATH =
  /(?:^|\/)\.specweave\/(?:increments\/[^/]+\/reports|reports\/threads)\/[^/]/;

export const isNonRepositoryWrite = (
  fileName: string,
  context: NoCodePathContext = defaultNoCodePathContext(),
): boolean => {
  const raw = fileName.trim();
  const expanded = /^~(?:$|[\\/])/.test(raw) ? `${context.home}${raw.slice(1)}` : raw;
  const file = canonical(expanded);
  // A path that climbs out of its folder is never set aside.
  if (file.split("/").includes("..")) return false;
  if (PROJECT_REPORT_PATH.test(file)) return true;
  if (!isAbsolute(file)) return false;
  const home = canonical(context.home).replace(/\/+$/, "");
  const specwithcode = `${home}/.specwithcode`;
  return (
    PROVIDER_SCRATCH.some((folder) => within(file, `${home}/${folder}`)) ||
    (within(file, specwithcode) &&
      /^\/[^/]+\/evidence\/[^/]/.test(file.slice(specwithcode.length))) ||
    context.tempDirs.some((folder) => within(file, folder))
  );
};

/** git global options that take the next word as their value. */
const GIT_OPTION_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env",
  "--super-prefix",
]);
const GIT_HISTORY_COMMANDS = new Set([
  "commit",
  "push",
  "merge",
  "cherry-pick",
  "revert",
  "rebase",
  "am",
]);
const GH_OPTION_WITH_VALUE = new Set(["-R", "--repo", "--hostname"]);
const COMMAND_WRAPPERS = new Set(["env", "sudo", "command", "exec", "nohup", "time"]);
const SEPARATORS = new Set(["\n", ";", "&", "|", "(", ")"]);

/** The command's words per shell segment; quoted text stays one word, heredoc bodies are dropped. */
const segmentsOf = (command: string): ReadonlyArray<ReadonlyArray<string>> => {
  const text = command
    .replace(/\\\r?\n/g, " ")
    // A heredoc body is data, not a command.
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, "");
  const segments: string[][] = [];
  let words: string[] = [];
  let word = "";
  let quoted = false;
  let quote: string | null = null;
  const endWord = () => {
    if (word.length > 0 || quoted) words.push(word);
    word = "";
    quoted = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };
  for (const char of text) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      quoted = true;
    } else if (SEPARATORS.has(char)) endSegment();
    else if (/\s/.test(char)) endWord();
    else word += char;
  }
  endSegment();
  return segments;
};

const programName = (word: string) =>
  (word.replace(/\\/g, "/").split("/").pop() ?? "").replace(/\.exe$/i, "").toLowerCase();

/** The words after a program's global options: its subcommand and arguments. */
const afterGlobalOptions = (
  words: ReadonlyArray<string>,
  withValue: ReadonlySet<string>,
): ReadonlyArray<string> => {
  let index = 0;
  while (index < words.length && words[index]!.startsWith("-"))
    index += withValue.has(words[index]!) ? 2 : 1;
  return words.slice(index);
};

const publishes = (segment: ReadonlyArray<string>): boolean => {
  let start = 0;
  while (
    start < segment.length &&
    (/^\w+=/.test(segment[start]!) || COMMAND_WRAPPERS.has(segment[start]!))
  )
    start++;
  const program = segment[start];
  if (program === undefined) return false;
  const rest = segment.slice(start + 1);
  switch (programName(program)) {
    case "sh":
    case "bash":
    case "zsh": {
      // `zsh -lc "git commit ..."`: check the script it runs.
      const flag = rest.findIndex((word) => /^-[a-z]*c[a-z]*$/.test(word));
      const script = flag === -1 ? undefined : rest[flag + 1];
      return script !== undefined && isRepositoryPublishCommand(script);
    }
    case "git": {
      const [subcommand] = afterGlobalOptions(rest, GIT_OPTION_WITH_VALUE);
      return subcommand !== undefined && GIT_HISTORY_COMMANDS.has(subcommand);
    }
    case "gh": {
      const [group, action] = afterGlobalOptions(rest, GH_OPTION_WITH_VALUE);
      return group === "pr" && (action === "create" || action === "merge");
    }
    default:
      return false;
  }
};

/** A shell command that commits, pushes, rewrites history or opens or merges a pull request. */
export const isRepositoryPublishCommand = (command: string): boolean =>
  segmentsOf(command).some(publishes);

/** Minimal shapes of the run's recorded items that the check reads. */
type RecordedItem =
  | {
      readonly type: "file_change";
      readonly fileName: string;
      readonly changes?: ReadonlyArray<{ readonly path: string; readonly oldPath?: string }>;
    }
  | { readonly type: "command_execution"; readonly input: string }
  | { readonly type: string };

/**
 * The repository files a run changed (every path a patch touched, including a
 * move's source, less scratch and report files) and whether it committed,
 * pushed or opened or merged a pull request.
 */
export const repositoryWorkIn = (
  items: ReadonlyArray<RecordedItem>,
  context: NoCodePathContext = defaultNoCodePathContext(),
): { readonly files: ReadonlyArray<string>; readonly published: boolean } => {
  const files: string[] = [];
  let published = false;
  for (const item of items) {
    if (item.type === "file_change" && "fileName" in item) {
      const paths = [item.fileName];
      for (const change of item.changes ?? []) {
        paths.push(change.path);
        if (change.oldPath !== undefined) paths.push(change.oldPath);
      }
      files.push(...paths.filter((file) => !isNonRepositoryWrite(file, context)));
    } else if (item.type === "command_execution" && "input" in item) {
      published ||= isRepositoryPublishCommand(item.input);
    }
  }
  return { files, published };
};
