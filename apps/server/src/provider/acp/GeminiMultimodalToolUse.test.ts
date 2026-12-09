import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { parse as parseJsonc } from "jsonc-parser";

import {
  ensureGeminiMultimodalToolUseForSpawn,
  geminiModelsNeedingMultimodalDefinition,
  geminiMultimodalToolUseEdit,
  GEMINI_UNLISTED_MODELS,
} from "./GeminiMultimodalToolUse.ts";

const DEFINITION = { features: { multimodalToolUse: true } };

describe("Gemini CLI multimodal tool-use settings", () => {
  it("picks Gemini families after 3 and nothing else", () => {
    assert.deepStrictEqual(
      geminiModelsNeedingMultimodalDefinition([
        "gemini-4-neon",
        " gemini-4-neon ",
        "gemini-4.5-flash",
        "gemini-10-pro",
        "gemini-3.8-flash",
        "gemini-3-pro-preview",
        "gemini-2.5-pro",
        "gemini-40x",
        "gemma-4-31b-it",
        "auto",
        "",
        undefined,
      ]),
      ["gemini-4-neon", "gemini-4.5-flash", "gemini-10-pro"],
    );
  });

  it("adds the flag and one definition per model to an empty or missing file", () => {
    for (const text of ["", "  \n", "{}"]) {
      const next = geminiMultimodalToolUseEdit(text, ["gemini-4-neon", "gemini-4-argon"]);
      assert.deepStrictEqual(parseJsonc(next!), {
        modelConfigs: {
          modelDefinitions: { "gemini-4-neon": DEFINITION, "gemini-4-argon": DEFINITION },
        },
        experimental: { dynamicModelConfiguration: true },
      });
    }
  });

  it("keeps the rest of the file, comments included", () => {
    const text = `{
  // signed in on Vertex AI
  "security": { "auth": { "selectedType": "vertex-ai" } },
  "experimental": { "adk": true },
  "modelConfigs": { "customAliases": { "mine": { "modelConfig": { "model": "gemini-4-neon" } } } },
  "mcpServers": { "higgsfield": { "url": "https://mcp.higgsfield.ai/mcp", "type": "http" } },
}
`;
    const next = geminiMultimodalToolUseEdit(text, ["gemini-4-neon"])!;
    assert.include(next, "// signed in on Vertex AI");
    const errors: Array<unknown> = [];
    assert.deepStrictEqual(parseJsonc(next, errors as never, { allowTrailingComma: true }), {
      security: { auth: { selectedType: "vertex-ai" } },
      experimental: { adk: true, dynamicModelConfiguration: true },
      modelConfigs: {
        customAliases: { mine: { modelConfig: { model: "gemini-4-neon" } } },
        modelDefinitions: { "gemini-4-neon": DEFINITION },
      },
      mcpServers: { higgsfield: { url: "https://mcp.higgsfield.ai/mcp", type: "http" } },
    });
    assert.deepStrictEqual(errors, []);
  });

  it("is a no-op once the values are there", () => {
    const first = geminiMultimodalToolUseEdit("{}", ["gemini-4-neon"])!;
    assert.isUndefined(geminiMultimodalToolUseEdit(first, ["gemini-4-neon"]));
    const second = geminiMultimodalToolUseEdit(first, ["gemini-4-neon", "gemini-4-carbon"])!;
    assert.deepStrictEqual(
      Object.keys(
        (parseJsonc(second) as { modelConfigs: { modelDefinitions: object } }).modelConfigs
          .modelDefinitions,
      ),
      ["gemini-4-neon", "gemini-4-carbon"],
    );
  });

  it("leaves the user's own choices alone", () => {
    // Dynamic model configuration turned off by hand.
    assert.isUndefined(
      geminiMultimodalToolUseEdit(
        JSON.stringify({ experimental: { dynamicModelConfiguration: false } }),
        ["gemini-4-neon"],
      ),
    );
    // A definition that already says no keeps saying no, and the flag is not
    // switched on for it alone.
    const refused = JSON.stringify({
      modelConfigs: {
        modelDefinitions: { "gemini-4-neon": { features: { multimodalToolUse: false } } },
      },
    });
    assert.isUndefined(geminiMultimodalToolUseEdit(refused, ["gemini-4-neon"]));
    // A definition without the feature gains only the feature.
    const partial = JSON.stringify({
      experimental: { dynamicModelConfiguration: true },
      modelConfigs: {
        modelDefinitions: { "gemini-4-neon": { tier: "pro", features: { thinking: true } } },
      },
    });
    assert.deepStrictEqual(
      (
        parseJsonc(geminiMultimodalToolUseEdit(partial, ["gemini-4-neon"])!) as {
          modelConfigs: { modelDefinitions: Record<string, unknown> };
        }
      ).modelConfigs.modelDefinitions["gemini-4-neon"],
      { tier: "pro", features: { thinking: true, multimodalToolUse: true } },
    );
  });

  it("does not touch models the CLI handles or text it cannot edit safely", () => {
    assert.isUndefined(geminiMultimodalToolUseEdit("{}", ["gemini-3.8-flash", "auto", undefined]));
    for (const text of [
      "not json",
      "[]",
      '{ "experimental": "on" }',
      '{ "modelConfigs": [] }',
      '{ "modelConfigs": { "modelDefinitions": "x" } }',
      '{ "modelConfigs": { "modelDefinitions": { "gemini-4-neon": 1 } } }',
      '{ "modelConfigs": { "modelDefinitions": { "gemini-4-neon": { "features": 1 } } } }',
    ])
      assert.isUndefined(geminiMultimodalToolUseEdit(text, ["gemini-4-neon"]), text);
  });
});

// A new private home per test; the real ~/.gemini is never read or written.
const home = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "gemini-multimodal-unit-" });
  return { fs, root, file: path.join(root, ".gemini", "settings.json") };
});

it.layer(NodeServices.layer)("Gemini CLI settings before a spawn", (it) => {
  it.effect("creates the file for a Gemini CLI spawn and then leaves it alone", () =>
    Effect.gen(function* () {
      const { fs, root, file } = yield* home;
      const input = {
        agentId: "gemini",
        spawn: { env: { GEMINI_CLI_HOME: root }, extendEnv: false },
        environment: { HOME: "/nowhere" },
        model: "gemini-4-neon",
        fileSystem: fs,
      };
      assert.isTrue(yield* ensureGeminiMultimodalToolUseForSpawn(input));
      const written = yield* fs.readFileString(file);
      const settings = parseJsonc(written) as {
        experimental: unknown;
        modelConfigs: { modelDefinitions: Record<string, unknown> };
      };
      assert.deepStrictEqual(settings.experimental, { dynamicModelConfiguration: true });
      assert.deepStrictEqual(
        Object.keys(settings.modelConfigs.modelDefinitions).toSorted(),
        GEMINI_UNLISTED_MODELS.map((model) => model.id).toSorted(),
      );
      assert.isFalse(yield* ensureGeminiMultimodalToolUseForSpawn(input));
      assert.strictEqual(yield* fs.readFileString(file), written);
      assert.deepStrictEqual(
        (yield* fs.readDirectory(`${root}/.gemini`)).filter((name) => name.endsWith(".tmp")),
        [],
      );
    }),
  );

  it.effect("reads the home from the inherited environment and keeps existing settings", () =>
    Effect.gen(function* () {
      const { fs, root, file } = yield* home;
      yield* fs.makeDirectory(`${root}/.gemini`, { recursive: true });
      yield* fs.writeFileString(file, '{ "skills": { "disabled": ["x"] } }\n');
      assert.isTrue(
        yield* ensureGeminiMultimodalToolUseForSpawn({
          agentId: "gemini",
          spawn: {},
          environment: { HOME: root },
          model: undefined,
          fileSystem: fs,
        }),
      );
      const settings = parseJsonc(yield* fs.readFileString(file)) as Record<string, unknown>;
      assert.deepStrictEqual(settings.skills, { disabled: ["x"] });
      assert.deepStrictEqual(settings.experimental, { dynamicModelConfiguration: true });
    }),
  );

  it.effect("uses the home Gemini CLI itself resolves on each platform", () =>
    Effect.gen(function* () {
      const { fs, root } = yield* home;
      const windowsHome = `${root}/windows`;
      const shellHome = `${root}/shell`;
      const environment = { HOME: shellHome, USERPROFILE: windowsHome };
      const run = (platform: NodeJS.Platform) =>
        ensureGeminiMultimodalToolUseForSpawn({
          agentId: "gemini",
          spawn: {},
          environment,
          model: "gemini-4-neon",
          fileSystem: fs,
        }).pipe(Effect.provideService(HostProcessPlatform, platform));
      assert.isTrue(yield* run("win32"));
      assert.isTrue(yield* fs.exists(`${windowsHome}/.gemini/settings.json`));
      assert.isFalse(yield* fs.exists(`${shellHome}/.gemini/settings.json`));
      assert.isTrue(yield* run("darwin"));
      assert.isTrue(yield* fs.exists(`${shellHome}/.gemini/settings.json`));
      // No home and no absolute GEMINI_CLI_HOME: nothing names the file.
      for (const spawn of [{}, { env: { GEMINI_CLI_HOME: "~/elsewhere" } }])
        assert.isFalse(
          yield* ensureGeminiMultimodalToolUseForSpawn({
            agentId: "gemini",
            spawn: { ...spawn, extendEnv: false },
            environment: {},
            model: "gemini-4-neon",
            fileSystem: fs,
          }),
        );
    }),
  );

  it.effect("keeps a whole file when sessions start together", () =>
    Effect.gen(function* () {
      const { fs, root, file } = yield* home;
      yield* fs.makeDirectory(`${root}/.gemini`, { recursive: true });
      yield* fs.writeFileString(
        file,
        '{ "security": { "auth": { "selectedType": "vertex-ai" } } }',
      );
      const input = {
        agentId: "gemini",
        spawn: {},
        environment: { HOME: root },
        model: "gemini-4-neon",
        fileSystem: fs,
      };
      yield* Effect.all(
        Array.from({ length: 8 }, () => ensureGeminiMultimodalToolUseForSpawn(input)),
        { concurrency: "unbounded" },
      );
      const settings = parseJsonc(yield* fs.readFileString(file)) as Record<string, unknown>;
      assert.deepStrictEqual(settings.security, { auth: { selectedType: "vertex-ai" } });
      assert.deepStrictEqual(settings.experimental, { dynamicModelConfiguration: true });
      assert.deepStrictEqual(
        (yield* fs.readDirectory(`${root}/.gemini`)).filter((name) => name.endsWith(".tmp")),
        [],
      );
    }),
  );

  it.effect("skips other agents and a file it cannot edit, without failing", () =>
    Effect.gen(function* () {
      const { fs, root, file } = yield* home;
      const spawn = { env: { GEMINI_CLI_HOME: root }, extendEnv: false };
      assert.isFalse(
        yield* ensureGeminiMultimodalToolUseForSpawn({
          agentId: "github-copilot-cli",
          spawn,
          environment: {},
          model: "gemini-4-neon",
          fileSystem: fs,
        }),
      );
      assert.isFalse(yield* fs.exists(file));
      yield* fs.makeDirectory(`${root}/.gemini`, { recursive: true });
      yield* fs.writeFileString(file, "{ broken");
      assert.isFalse(
        yield* ensureGeminiMultimodalToolUseForSpawn({
          agentId: "gemini",
          spawn,
          environment: {},
          model: "gemini-4-neon",
          fileSystem: fs,
        }),
      );
      assert.strictEqual(yield* fs.readFileString(file), "{ broken");
    }),
  );
});
