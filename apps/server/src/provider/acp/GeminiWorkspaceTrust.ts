import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- match the CLI's host-platform folder comparison.
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import { parse, type ParseError } from "jsonc-parser";

/** Mirror Gemini's longest matching folder rule. Never override an explicit choice. */
export const geminiWorkspaceTrust = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  cwd: string,
  env: Readonly<NodeJS.ProcessEnv>,
) {
  if (env.GEMINI_RESTRICTED_MODE === "true" || env.GEMINI_CLI_TRUST_WORKSPACE === "false")
    return "denied" as const;
  if (env.GEMINI_CLI_TRUST_WORKSPACE === "true") return "trusted" as const;
  const home = env.GEMINI_CLI_HOME?.trim() || env.HOME || env.USERPROFILE || NodeOS.homedir();
  const file =
    env.GEMINI_CLI_TRUSTED_FOLDERS_PATH ||
    NodePath.join(
      home,
      ...(env.SANDBOX === "sandbox-exec" ? [".cache"] : []),
      ".gemini",
      "trustedFolders.json",
    );
  const source = yield* fs
    .readFileString(file)
    .pipe(
      Effect.catch((error) => Effect.succeed(error.reason._tag === "NotFound" ? "{}" : undefined)),
    );
  if (source === undefined) return "unknown" as const;
  const errors: ParseError[] = [];
  const rules: unknown = parse(source, errors);
  if (errors.length || !rules || typeof rules !== "object" || Array.isArray(rules))
    return "unknown" as const;
  const canonical = (path: string) => fs.realPath(path).pipe(Effect.orElseSucceed(() => path));
  const root = yield* canonical(cwd);
  let longest = -1;
  let result: "denied" | "trusted" | "unset" = "unset";
  for (const [path, rule] of Object.entries(rules)) {
    if (rule !== "TRUST_FOLDER" && rule !== "TRUST_PARENT" && rule !== "DO_NOT_TRUST")
      return "unknown" as const;
    if (path.length <= longest) continue;
    const anchor = yield* canonical(rule === "TRUST_PARENT" ? NodePath.dirname(path) : path);
    const relative = NodePath.relative(anchor, root);
    if (
      NodePath.isAbsolute(relative) ||
      relative === ".." ||
      relative.startsWith(".." + NodePath.sep)
    )
      continue;
    result = rule === "DO_NOT_TRUST" ? "denied" : "trusted";
    longest = path.length;
  }
  return result;
});
