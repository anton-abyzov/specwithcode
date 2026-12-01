import {
  ClaudeSettings,
  ProviderInstanceId,
  type ModelSelection,
} from "@specweave-studio/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { BUNDLED_CLAUDE_MODEL_CATALOG } from "../../provider/ClaudeModelCatalog.ts";
import { mergeClaudeNativeModels } from "../../provider/ClaudeNativeModels.ts";
import * as ClaudeAdapterV2 from "./ClaudeAdapterV2.ts";

const DEFAULT_CLAUDE_SETTINGS = Schema.decodeSync(ClaudeSettings)({});

const selection = (model: string, contextWindow?: "200k" | "1m"): ModelSelection => ({
  instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
  model,
  options: [
    { id: "effort", value: "medium" },
    ...(contextWindow === undefined ? [] : [{ id: "contextWindow", value: contextWindow }]),
  ],
});

const sessionWindow = (modelSelection: ModelSelection, autoCompactWindow = "") => {
  const options = ClaudeAdapterV2.makeClaudeQueryOptions({
    modelSelection,
    nativeThreadId: `native-thread-window-${modelSelection.model}`,
    resume: false,
    cwd: "/workspace",
    settings: { ...DEFAULT_CLAUDE_SETTINGS, autoCompactWindow },
  });
  const settings = options.settings as { autoCompactWindow?: number } | string | undefined;
  return typeof settings === "object" ? settings.autoCompactWindow : undefined;
};

const meter = (modelSelection: ModelSelection, autoCompactWindow = "") =>
  ClaudeAdapterV2.claudeProviderTurnTokenUsage(
    { input_tokens: 1_000, output_tokens: 100 },
    modelSelection,
    "2026-12-01T00:00:00.000Z",
    undefined,
    { settings: { autoCompactWindow }, environment: {} },
  );

describe("ClaudeAdapterV2 selected context window", () => {
  // Claude Code runs Sonnet 5.5 at 1M on its bare id; the app's default
  // choice is 200K. Before this fix the session compacted at 400K while the
  // meter said 200K, and a thread reached 323K of "200K" without compacting.
  it("holds a 200K Sonnet 5.5 session to 200K and the meter says the same", () => {
    const sonnet = selection("claude-sonnet-5-5");
    assert.equal(sessionWindow(sonnet), 200_000);
    const usage = meter(sonnet);
    assert.equal(usage.maxTokens, 200_000);
    assert.equal(usage.autoCompactThreshold, 200_000);
  });

  it("keeps Studio's 400K setting when 1M is selected or is the default", () => {
    for (const modelSelection of [
      selection("claude-sonnet-5-5", "1m"),
      selection("claude-opus-5-5"),
      selection("claude-fable-5-2"),
    ]) {
      assert.equal(sessionWindow(modelSelection), 400_000);
      const usage = meter(modelSelection);
      assert.equal(usage.maxTokens, 1_000_000);
      assert.equal(usage.autoCompactThreshold, 400_000);
    }
  });

  it("caps a custom setting at the selected window and keeps a smaller one", () => {
    assert.equal(sessionWindow(selection("claude-opus-5-5", "200k"), "600000"), 200_000);
    assert.equal(sessionWindow(selection("claude-sonnet-5-5"), "150000"), 150_000);
    assert.equal(
      meter(selection("claude-opus-5-5", "200k"), "600000").autoCompactThreshold,
      200_000,
    );
  });

  it("holds 200K through the catalog Claude Code reported, as the app runs it", () => {
    const catalog = mergeClaudeNativeModels(BUNDLED_CLAUDE_MODEL_CATALOG, [
      {
        value: "claude-sonnet-5-5",
        resolvedModel: "claude-sonnet-5-5",
        displayName: "Sonnet 5.5",
        description: "Native model",
      },
    ]);
    const sonnet = selection("claude-sonnet-5-5");
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: sonnet,
      modelCatalog: catalog,
      nativeThreadId: "native-thread-window-native-catalog",
      resume: false,
      cwd: "/workspace",
      settings: DEFAULT_CLAUDE_SETTINGS,
    });
    assert.equal((options.settings as { autoCompactWindow?: number }).autoCompactWindow, 200_000);
    const usage = ClaudeAdapterV2.claudeProviderTurnTokenUsage(
      { input_tokens: 1_000, output_tokens: 100 },
      sonnet,
      "2026-12-01T00:00:00.000Z",
      catalog,
      { settings: DEFAULT_CLAUDE_SETTINGS, environment: {} },
    );
    assert.equal(usage.maxTokens, 200_000);
    assert.equal(usage.autoCompactThreshold, 200_000);
  });

  it("leaves Claude Code in charge on auto", () => {
    assert.isUndefined(sessionWindow(selection("claude-sonnet-5-5"), "auto"));
    assert.isUndefined(meter(selection("claude-sonnet-5-5"), "auto").autoCompactThreshold);
  });

  it("reads fixed windows from the catalog instead of a model list", () => {
    assert.equal(
      ClaudeAdapterV2.claudeSelectedContextWindow(selection("claude-opus-4-8")),
      1_000_000,
    );
    assert.equal(meter(selection("claude-opus-4-8")).maxTokens, 1_000_000);
    assert.equal(meter(selection("claude-opus-4-7")).maxTokens, 1_000_000);
    // Opus 4.6 offers both; its 200K choice is no longer shown as 1M.
    assert.equal(meter(selection("claude-opus-4-6")).maxTokens, 1_000_000);
    assert.equal(meter(selection("claude-opus-4-6", "200k")).maxTokens, 200_000);
  });

  it("enforces no guessed window for a model the catalog does not size", () => {
    assert.isUndefined(ClaudeAdapterV2.claudeSelectedContextWindow(selection("claude-haiku-4-5")));
    assert.equal(sessionWindow(selection("claude-haiku-4-5")), 400_000);
    assert.equal(meter(selection("claude-haiku-4-5")).maxTokens, 200_000);
  });
});
