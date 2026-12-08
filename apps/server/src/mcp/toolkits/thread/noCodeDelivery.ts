// @effect-diagnostics nodeBuiltinImport:off - pure path checks with the host home and temp folders.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * What `studio_thread_record_delivery` may set aside when it checks a
 * `no_code` claim. A provider's own scratch and cache folders and the OS temp
 * folder are not the repository, and a review or research run that saved its
 * report under an increment's `reports/` folder or a SpecWithCode evidence
 * folder did no code work. Everything else a run wrote still counts.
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

const toPosix = (value: string) => value.replace(/\\/g, "/");

const within = (file: string, folder: string) => {
  const root = toPosix(NodePath.normalize(folder)).replace(/\/+$/, "");
  return root.length > 0 && (file === root || file.startsWith(`${root}/`));
};

/** An increment's reports folder, or `.specwithcode/<machine>/evidence/`. */
const REPORT_PATH =
  /(?:^|\/)\.specweave\/increments\/[^/]+\/reports\/[^/]|(?:^|\/)\.specwithcode\/[^/]+\/evidence\/[^/]/;

export const isNonRepositoryWrite = (
  fileName: string,
  context: NoCodePathContext = defaultNoCodePathContext(),
): boolean => {
  const raw = fileName.trim();
  const expanded = raw === "~" || raw.startsWith("~/") ? `${context.home}${raw.slice(1)}` : raw;
  const file = toPosix(NodePath.normalize(expanded));
  // A path that climbs out of its folder is not trusted as a report.
  if (file.split("/").includes("..")) return false;
  if (REPORT_PATH.test(file)) return true;
  if (!NodePath.isAbsolute(expanded)) return false;
  return (
    PROVIDER_SCRATCH.some((folder) => within(file, NodePath.join(context.home, folder))) ||
    context.tempDirs.some((folder) => within(file, folder))
  );
};

/** A shell command that commits, pushes or opens or merges a pull request. */
const REPOSITORY_PUBLISH =
  /\bgit\b(?:\s+-[Cc]\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+(?:commit|push)\b|\bgh\s+pr\s+(?:create|merge)\b/;

export const isRepositoryPublishCommand = (command: string): boolean =>
  REPOSITORY_PUBLISH.test(command);
