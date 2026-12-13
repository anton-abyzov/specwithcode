/**
 * GeminiMultimodalToolUse — makes Gemini CLI send an image a tool read inside
 * the function response instead of beside it.
 *
 * Gemini CLI (0.70 to 0.73) decides the shape of an image tool result from the
 * model id: `gemini-3*` gets `functionResponse.parts`, every other id gets a
 * `functionResponse` part followed by a sibling `inlineData` part. Vertex AI
 * rejects that second shape for the Gemini 4 models with HTTP 400 "Requests
 * ending with a model turn are not supported.", so every `read_file` on an
 * image ended the run (M5, December 8 and 9, 2026).
 *
 * The CLI takes the first shape for any model whose definition says
 * `features.multimodalToolUse`, once `experimental.dynamicModelConfiguration`
 * is on. Both are user settings: the CLI skips a system settings file that is
 * not root-owned, and a workspace file needs a trusted folder. So the app adds
 * the two keys to the settings file it already edits for skill switches, and
 * keeps everything else in it.
 *
 * Only for Vertex AI sign-ins: the old shape works on the Gemini API key
 * route (48 of 48 image reads on M5 before it moved to Vertex AI), and the new
 * one is unproven there for Gemini 4.
 *
 * @module provider/acp/GeminiMultimodalToolUse
 */
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { applyEdits, modify, parse as parseJsonc, type ParseError } from "jsonc-parser";

import { nativeSkillSwitchFile } from "../../project/nativeSkillSwitches.ts";
import { selectedGeminiAuthMethod } from "./GeminiAuthSource.ts";

/**
 * Official Cloud coding models accepted by Gemini CLI's unrestricted
 * session/set_model, but missing from its bundled catalog (0.68 and 0.70).
 * Google Cloud's Gemini 4 guide and publisher metadata confirm these IDs.
 * This is model existence, not the selected account's inference entitlement.
 */
export const GEMINI_UNLISTED_MODELS: ReadonlyArray<{
  readonly id: string;
  readonly name: string;
}> = [
  { id: "gemini-4-argon", name: "Gemini 4 Argon" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { id: "gemini-4-neon", name: "Gemini 4 Neon" },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
];

const VERTEX_AUTH_METHOD = "vertex-ai";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The ids that need a model definition: Gemini families after 3. The CLI's own
 * check covers `gemini-3*`, and older families never took the new shape.
 */
export function geminiModelsNeedingMultimodalDefinition(
  models: ReadonlyArray<string | undefined>,
): ReadonlyArray<string> {
  const ids = new Set<string>();
  for (const model of models) {
    const id = model?.trim();
    if (!id) continue;
    const family = /^gemini-(\d+)(?:[.-]|$)/.exec(id);
    if (family !== null && Number(family[1]) >= 4) ids.add(id);
  }
  return [...ids];
}

const FORMATTING = { formattingOptions: { insertSpaces: true, tabSize: 2 } } as const;

/**
 * The settings text with dynamic model configuration on and a multimodal
 * tool-use definition for each of `models`, or undefined when nothing is to
 * change: the sign-in is not Vertex AI, the values are already there, the
 * user turned dynamic model configuration off, or the text is not a JSON
 * object this can edit safely.
 * A model whose definition already says either way is left as the user set it.
 */
export function geminiMultimodalToolUseEdit(
  text: string,
  models: ReadonlyArray<string | undefined>,
  options: { readonly vertexWhenUnset?: boolean } = {},
): string | undefined {
  const ids = geminiModelsNeedingMultimodalDefinition(models);
  if (ids.length === 0) return undefined;
  const source = text.trim() === "" ? "{}" : text;
  const errors: Array<ParseError> = [];
  const document: unknown = parseJsonc(source, errors, { allowTrailingComma: true });
  if (errors.length > 0 || !isRecord(document)) return undefined;
  // The sign-in the file names decides; a file that names none follows the
  // instance (its own auth method, or GOOGLE_GENAI_USE_VERTEXAI).
  const method = selectedGeminiAuthMethod(document);
  if (method === null ? options.vertexWhenUnset !== true : method !== VERTEX_AUTH_METHOD)
    return undefined;

  const experimental = document.experimental;
  if (experimental !== undefined && !isRecord(experimental)) return undefined;
  const dynamic = experimental?.dynamicModelConfiguration;
  if (dynamic !== undefined && dynamic !== true) return undefined;

  const modelConfigs = document.modelConfigs;
  if (modelConfigs !== undefined && !isRecord(modelConfigs)) return undefined;
  const definitions = modelConfigs?.modelDefinitions;
  if (definitions !== undefined && !isRecord(definitions)) return undefined;

  let next = source;
  const set = (path: ReadonlyArray<string>, value: unknown) => {
    next = applyEdits(next, modify(next, [...path], value, FORMATTING));
  };
  for (const id of ids) {
    const definition = definitions?.[id];
    if (definition === undefined) {
      set(["modelConfigs", "modelDefinitions", id], { features: { multimodalToolUse: true } });
      continue;
    }
    if (!isRecord(definition)) return undefined;
    const features = definition.features;
    if (features === undefined) {
      set(["modelConfigs", "modelDefinitions", id, "features"], { multimodalToolUse: true });
      continue;
    }
    if (!isRecord(features)) return undefined;
    if (features.multimodalToolUse === undefined)
      set(["modelConfigs", "modelDefinitions", id, "features", "multimodalToolUse"], true);
  }
  // The definitions only count while dynamic model configuration is on. When
  // every listed model already says no, the flag stays as it is.
  const wanted = ids.some((id) => {
    const definition = definitions?.[id];
    const features = isRecord(definition) ? definition.features : undefined;
    const value = isRecord(features) ? features.multimodalToolUse : undefined;
    return value === undefined || value === true;
  });
  if (dynamic === undefined && wanted) set(["experimental", "dynamicModelConfiguration"], true);
  return next === source ? undefined : next;
}

let temporaryWrites = 0;

/**
 * Brings the Gemini CLI settings file the spawned agent will read up to date
 * before its process starts. Never fails: a file that cannot be read, edited
 * or written leaves the session to start as before.
 */
export const ensureGeminiMultimodalToolUse = Effect.fn("ensureGeminiMultimodalToolUse")(
  function* (input: {
    readonly environment: NodeJS.ProcessEnv;
    readonly home: string;
    readonly models: ReadonlyArray<string | undefined>;
    readonly vertexWhenUnset: boolean;
    readonly fileSystem: FileSystem.FileSystem;
  }) {
    const { fileSystem } = input;
    const file = nativeSkillSwitchFile("gemini", input.environment, input.home);
    const write = Effect.gen(function* () {
      const exists = yield* fileSystem.exists(file);
      const text = exists ? yield* fileSystem.readFileString(file) : "";
      const next = geminiMultimodalToolUseEdit(text, input.models, {
        vertexWhenUnset: input.vertexWhenUnset,
      });
      if (next === undefined) return false;
      const directory = file.slice(0, Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")));
      if (!exists && directory.length > 0)
        yield* fileSystem.makeDirectory(directory, { recursive: true });
      // One name per write: two sessions starting together must never share a
      // half-written file, and each renames a complete one into place.
      temporaryWrites += 1;
      const temporary = `${file}.${process.pid}-${temporaryWrites}.tmp`;
      yield* fileSystem
        .writeFileString(temporary, next.endsWith("\n") ? next : `${next}\n`)
        .pipe(
          Effect.andThen(fileSystem.rename(temporary, file)),
          Effect.ensuring(fileSystem.remove(temporary, { force: true }).pipe(Effect.ignore)),
        );
      return true;
    });
    return yield* write.pipe(
      Effect.tap((changed) =>
        changed
          ? Effect.logInfo("gemini-cli.multimodal-tool-use.settings-updated", { file })
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("gemini-cli.multimodal-tool-use.settings-skipped", { file, cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
  },
);

/**
 * The step a Gemini CLI spawn runs first: the settings file is the one that
 * process will read, from the environment it will get. Other agents pass
 * through untouched.
 */
export const ensureGeminiMultimodalToolUseForSpawn = Effect.fn(
  "ensureGeminiMultimodalToolUseForSpawn",
)(function* (input: {
  readonly agentId: string | undefined;
  readonly spawn: { readonly env?: NodeJS.ProcessEnv | undefined; readonly extendEnv?: boolean };
  readonly environment: NodeJS.ProcessEnv;
  readonly model: string | undefined;
  readonly authMethodId: string | undefined;
  readonly fileSystem: FileSystem.FileSystem;
}) {
  if (input.agentId !== "gemini") return false;
  const environment: NodeJS.ProcessEnv = {
    ...(input.spawn.extendEnv === false ? {} : input.environment),
    ...input.spawn.env,
  };
  // Node's os.homedir(), which the CLI uses, reads USERPROFILE on Windows
  // and HOME elsewhere. The server's own home stands in when the spawn
  // replaces the environment without naming one.
  const variables =
    (yield* HostProcessPlatform) === "win32"
      ? (["USERPROFILE", "HOME"] as const)
      : (["HOME", "USERPROFILE"] as const);
  const home =
    variables.map((name) => environment[name]?.trim()).find(Boolean) ||
    variables.map((name) => input.environment[name]?.trim()).find(Boolean);
  // A relative GEMINI_CLI_HOME would resolve against the server's folder,
  // not the agent's, and "~" needs a home to stand for.
  const cliHome = environment.GEMINI_CLI_HOME?.trim();
  const named = cliHome
    ? /^(?:[/\\]|[A-Za-z]:[/\\])/u.test(cliHome) || (Boolean(home) && cliHome.startsWith("~"))
    : Boolean(home);
  if (!named) return false;
  // An instance that names its sign-in decides; otherwise the environment
  // does, in the CLI's own order (Google account before Vertex AI).
  const isTrue = (name: string) => /^(?:true|1)$/iu.test(environment[name]?.trim() ?? "");
  const authMethod = input.authMethodId?.trim();
  return yield* ensureGeminiMultimodalToolUse({
    environment,
    home: home ?? "",
    models: [input.model, ...GEMINI_UNLISTED_MODELS.map((model) => model.id)],
    vertexWhenUnset: authMethod
      ? authMethod === VERTEX_AUTH_METHOD
      : isTrue("GOOGLE_GENAI_USE_VERTEXAI") && !isTrue("GOOGLE_GENAI_USE_GCA"),
    fileSystem: input.fileSystem,
  });
});
