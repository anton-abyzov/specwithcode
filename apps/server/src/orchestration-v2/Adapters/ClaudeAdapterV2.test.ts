import { stopTeardownPending } from "../../process/stopTeardowns.ts";
import { DesignScreenshotToolkit, DesignToolkit } from "../../mcp/toolkits/design/tools.ts";
import { ProjectPlanToolkit } from "../../mcp/toolkits/projectPlan/tools.ts";
import { ProjectMemoryToolkit } from "../../mcp/toolkits/projectMemory/tools.ts";
import { ProjectKnowledgeToolkit } from "../../mcp/toolkits/projectKnowledge/tools.ts";
import * as NodeOS from "node:os";

import type {
  PermissionMode,
  Query as ClaudeQuery,
  SDKMessage,
  SDKResultMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { AskUserQuestionInput } from "@anthropic-ai/claude-agent-sdk/sdk-tools";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  ChatAttachmentId,
  ChatFileAttachment,
  ChatImageAttachment,
  CheckpointId,
  ClaudeSettings,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  NodeId,
  NonNegativeInt,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderThread,
  ProjectId,
  ProviderInstanceId,
  type ProviderApprovalDecision,
  ProviderSessionId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Tool } from "effect/ai";
import { formatClaudeResumeCompactionQuestion } from "@specweave-studio/shared/claudeCompaction";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { BACKGROUND_WORK_BLOCKS_CHANGE_FAILURE_CODE } from "@specweave-studio/shared/orchestrationV2ThreadError";
import { SpawnExecutableResolution } from "@specweave-studio/shared/shell";
import { makeProviderFailure } from "../ProviderFailure.ts";

import { attachmentRelativePath } from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import * as McpProviderSession from "../../mcp/McpProviderSession.ts";
import { PreviewControlsToolkit } from "../../mcp/toolkits/previewControls/tools.ts";
import { HtmlToolkit } from "../../mcp/toolkits/html/tools.ts";
import { OfficeToolkit } from "../../mcp/toolkits/office/tools.ts";
import { FormToolkit } from "../../mcp/toolkits/office/form.ts";
import { WhiteboardToolkit } from "../../mcp/toolkits/office/whiteboard.ts";
import { DocumentToolkit } from "../../mcp/toolkits/office/document.ts";
import { DecisionToolkit } from "../../mcp/toolkits/decision/tools.ts";
import { MachinesToolkit } from "../../mcp/toolkits/machines/tools.ts";
import { EnvironmentToolkit } from "../../mcp/toolkits/environment/tools.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import { WorktreeToolkit } from "../../mcp/toolkits/worktree/tools.ts";
import { ThreadToolkit } from "../../mcp/toolkits/thread/tools.ts";
import { OrchestratorToolkit } from "../../mcp/toolkits/orchestrator/tools.ts";
import { SpecweaveToolkit } from "../../mcp/toolkits/specweave/tools.ts";
import { CLAUDE_PROVIDER_HOSTED_DOCUMENT_TOOLS } from "../../provider/ClaudeWorkflowPolicy.ts";
import { ClaudeExecutableFileCheck } from "../../provider/Drivers/ClaudeExecutable.ts";
import type { EventNdjsonLogger } from "../../provider/EventNdjsonLogger.ts";
import {
  ProviderAdapterV2RuntimePolicy,
  type ProviderAdapterV2Event,
  type ProviderAdapterV2TurnInput,
} from "../ProviderAdapter.ts";
import type { ProviderContinuationRequest } from "../ProviderContinuationRequests.ts";
import type { PromptSuggestionOffer } from "../PromptSuggestions.ts";
import * as ClaudeAdapterV2 from "./ClaudeAdapterV2.ts";
import { CLAUDE_SHELL_TOOLS } from "./ClaudeNoShellHook.ts";
import type { AdvisorRoute } from "@specweave-studio/shared/advisor";
import {
  CLAUDE_DISABLE_ADVISOR_ENV,
  type ClaudeSessionAdvisorOutcome,
  resolveClaudeSessionAdvisor,
} from "../../claudeModelOptions.ts";
import {
  CLAUDE_TOOL_RESULT_FIXTURES,
  type ClaudeToolResultFixture,
} from "./ClaudeAdapterV2.toolResults.fixture.ts";
import * as IdAllocator from "../IdAllocator.ts";

const DEFAULT_CLAUDE_SETTINGS = Schema.decodeSync(ClaudeSettings)({});
const AUTO_COMPACT_CLAUDE_SETTINGS = Schema.decodeSync(ClaudeSettings)({
  autoCompactWindow: "300000",
});
const CLAUDE_TEST_MODEL_SELECTION = {
  instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
  model: "claude-sonnet-4-6",
  options: [{ id: "effort", value: "ultrathink" }],
} satisfies ModelSelection;
// The 1M choice, so Studio's compaction setting is not capped by a 200K window.
const CLAUDE_1M_TEST_MODEL_SELECTION = {
  ...CLAUDE_TEST_MODEL_SELECTION,
  options: [...CLAUDE_TEST_MODEL_SELECTION.options, { id: "contextWindow", value: "1m" }],
} satisfies ModelSelection;
const CLAUDE_TEST_RUNTIME_POLICY = ProviderAdapterV2RuntimePolicy.make({
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: "/workspace",
});

function makeClaudeTestAppThread(input: {
  readonly threadId: ThreadId;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly now: DateTime.Utc;
}): OrchestrationV2AppThread {
  return {
    createdBy: "user",
    creationSource: "web",
    id: input.threadId,
    projectId: ProjectId.make(`project-${input.threadId}`),
    title: "Claude attachment test",
    providerInstanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
    modelSelection: CLAUDE_TEST_MODEL_SELECTION,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: input.providerThread.id,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: input.threadId,
    },
    forkedFrom: null,
    createdAt: input.now,
    updatedAt: input.now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

function makeClaudeTestTurnInput(input: {
  readonly threadId: ThreadId;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly now: DateTime.Utc;
  readonly attemptId: RunAttemptId;
  readonly text: string;
  readonly attachments: ProviderAdapterV2TurnInput["message"]["attachments"];
  readonly providerTurnOrdinal?: number;
  readonly nativeThreadHasTurns?: boolean;
  readonly messageCreatedBy?: ProviderAdapterV2TurnInput["message"]["createdBy"];
  readonly messageCreationSource?: ProviderAdapterV2TurnInput["message"]["creationSource"];
  readonly modelSelection?: ModelSelection;
  readonly runtimePolicy?: ProviderAdapterV2RuntimePolicy;
}): ProviderAdapterV2TurnInput {
  return {
    appThread: makeClaudeTestAppThread(input),
    threadId: input.threadId,
    runId: RunId.make(`run-${input.attemptId}`),
    runOrdinal: 1,
    providerTurnOrdinal: input.providerTurnOrdinal ?? 1,
    ...(input.nativeThreadHasTurns === undefined
      ? {}
      : { nativeThreadHasTurns: input.nativeThreadHasTurns }),
    attemptId: input.attemptId,
    rootNodeId: NodeId.make(`node-${input.attemptId}`),
    providerThread: input.providerThread,
    message: {
      createdBy: input.messageCreatedBy ?? "user",
      creationSource: input.messageCreationSource ?? "web",
      messageId: MessageId.make(`message-${input.attemptId}`),
      text: input.text,
      attachments: input.attachments,
    },
    modelSelection: input.modelSelection ?? CLAUDE_TEST_MODEL_SELECTION,
    runtimePolicy: input.runtimePolicy ?? CLAUDE_TEST_RUNTIME_POLICY,
  };
}

describe("ClaudeAdapterV2 runtime query policy", () => {
  it("makeClaudeQueryOptions shares mandatory and effective instructions with workflow workers", () => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "workflow-context",
      resume: true,
      cwd: "/workspace",
      agentInstructions: "Environment marker\nProject marker",
      claudeWorkflowMode: "automatic",
    });
    assert.isObject(options.systemPrompt);
    if (
      options.systemPrompt === undefined ||
      typeof options.systemPrompt !== "object" ||
      Array.isArray(options.systemPrompt) ||
      options.systemPrompt.type !== "preset"
    )
      throw new Error("Expected native Claude preset prompt");
    assert.include(options.systemPrompt.append, "Environment marker\nProject marker");
    assert.include(options.systemPrompt.append, "headless: true");
    assert.equal(options.extraArgs?.["append-subagent-system-prompt"], options.systemPrompt.append);
    // Sonnet 4.6 offers no Ultracode, so Automatic leaves it off (1745).
    assert.include(options.settings, { enableWorkflows: true, ultracode: false });
    assert.equal(options.systemPrompt.snapshot, false);
    assert.deepEqual(options.settingSources, ["user", "project", "local"]);
  });

  // Loaded project or local settings could hand a no-shell session hooks and
  // commands a narrow conversation wrote earlier; a discovered .mcp.json, tools.
  it("makeClaudeQueryOptions narrows settings and MCP discovery under noShell", () => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "no-shell",
      resume: false,
      cwd: "/workspace",
      noShell: true,
    });
    assert.deepEqual(options.settingSources, ["user"]);
    assert.equal(options.strictMcpConfig, true);
    const open = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "no-shell-off",
      resume: false,
      cwd: "/workspace",
    });
    assert.deepEqual(open.settingSources, ["user", "project", "local"]);
    assert.isUndefined(open.strictMcpConfig);
  });

  it("makeClaudeQueryOptions keeps per-session sections out of a worker's system prompt", () => {
    const preset = (sharedSystemPromptCache?: boolean) => {
      const prompt = ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        nativeThreadId: "shared-cache",
        resume: false,
        cwd: "/workspace",
        ...(sharedSystemPromptCache === undefined ? {} : { sharedSystemPromptCache }),
      }).systemPrompt;
      if (typeof prompt !== "object" || Array.isArray(prompt) || prompt.type !== "preset")
        throw new Error("Expected native Claude preset prompt");
      return prompt;
    };
    assert.equal(preset(true).excludeDynamicSections, true);
    // The coordinator and user threads keep Claude Code's default prompt.
    assert.notProperty(preset(), "excludeDynamicSections");
    assert.notProperty(preset(false), "excludeDynamicSections");
    // Instructions are unchanged either way.
    assert.equal(preset(true).append, preset().append);
  });

  it("makeClaudeQueryOptions writes concisely by default and in detail when chosen", () => {
    const append = (responseStyle?: "concise" | "detailed") => {
      const options = ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        nativeThreadId: "response-style",
        resume: false,
        cwd: "/workspace",
        ...(responseStyle === undefined ? {} : { responseStyle }),
      });
      const prompt = options.systemPrompt;
      if (typeof prompt !== "object" || Array.isArray(prompt) || prompt.type !== "preset")
        throw new Error("Expected native Claude preset prompt");
      assert.equal(options.extraArgs?.["append-subagent-system-prompt"], prompt.append);
      return prompt.append ?? "";
    };
    assert.include(append(), '<response_style mode="concise">');
    assert.include(append(), "Lead with the result");
    assert.include(append("concise"), '<response_style mode="concise">');
    assert.include(append("detailed"), '<response_style mode="detailed">');
    assert.notInclude(append("detailed"), '<response_style mode="concise">');
  });

  describe("Claude's own advisor", () => {
    const advisorOptions = (input: {
      readonly claudeAdvisor?: ClaudeSessionAdvisorOutcome;
      readonly advisorGuidance?: string;
      readonly withStudioTools?: boolean;
    }) =>
      ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        nativeThreadId: "claude-advisor",
        resume: false,
        cwd: "/workspace",
        // Never the runner's shell: "no variable" must not depend on it.
        environment: {},
        ...(input.claudeAdvisor === undefined ? {} : { claudeAdvisor: input.claudeAdvisor }),
        ...(input.advisorGuidance === undefined ? {} : { advisorGuidance: input.advisorGuidance }),
        ...(input.withStudioTools === true
          ? {
              mcpServers: {
                "studio-code": { type: "http" as const, url: "http://127.0.0.1:1/mcp" },
              },
            }
          : {}),
      });
    const appendOf = (options: ReturnType<typeof advisorOptions>) => {
      const prompt = options.systemPrompt;
      if (typeof prompt !== "object" || Array.isArray(prompt) || prompt.type !== "preset")
        throw new Error("Expected native Claude preset prompt");
      return prompt.append ?? "";
    };
    const resolve = (contextTokens: number | null, previousRoute: AdvisorRoute | null) =>
      resolveClaudeSessionAdvisor({
        claudeAdvisor: { kind: "model", model: "claude-fable-5-2", contextLimit: 1_000 },
        contextTokens,
        previousRoute,
      });

    it("passes nothing when the policy has no advisor", () => {
      const options = advisorOptions({});
      assert.notProperty(options.settings, "advisorModel");
      assert.notProperty(options.env, CLAUDE_DISABLE_ADVISOR_ENV);
    });

    it("switches Claude's advisor off with the variable", () => {
      const options = advisorOptions({ claudeAdvisor: { kind: "disable" } });
      assert.equal(options.env?.[CLAUDE_DISABLE_ADVISOR_ENV], "1");
      assert.notProperty(options.settings, "advisorModel");
    });

    it("names the advisor model in the flag settings and sets no variable", () => {
      const options = advisorOptions({
        claudeAdvisor: { kind: "model", model: "claude-fable-5-2" },
      });
      assert.include(options.settings, { advisorModel: "claude-fable-5-2" });
      assert.notProperty(options.env, CLAUDE_DISABLE_ADVISOR_ENV);
    });

    it("moves past the limit to the app's advisor and back only under half of it", () => {
      const over = resolve(1_200, "built-in");
      assert.deepEqual(over, { outcome: { kind: "disable" }, route: "studio" });
      const switchedOff = advisorOptions({ claudeAdvisor: over.outcome! });
      assert.equal(switchedOff.env?.[CLAUDE_DISABLE_ADVISOR_ENV], "1");
      assert.notProperty(switchedOff.settings, "advisorModel");
      // Under the limit but over half of it: still the app's advisor.
      assert.deepEqual(resolve(700, "studio").route, "studio");
      const back = resolve(400, "studio");
      assert.deepEqual(back, {
        outcome: { kind: "model", model: "claude-fable-5-2" },
        route: "built-in",
      });
      assert.include(advisorOptions({ claudeAdvisor: back.outcome! }).settings, {
        advisorModel: "claude-fable-5-2",
      });
      // An unknown size keeps the previous route.
      assert.equal(resolve(null, "studio").route, "studio");
      assert.equal(resolve(null, null).route, "built-in");
    });

    it("tells the session when to consult only when it has an advisor to call", () => {
      const guidance = "## Advisor\nConsult before substantive work.";
      const withTools = advisorOptions({ advisorGuidance: guidance, withStudioTools: true });
      assert.equal(appendOf(withTools).split("<advisor>").length - 1, 1);
      assert.include(appendOf(withTools), guidance);
      // Agent workers are not told to consult; the parent decides.
      assert.notInclude(withTools.extraArgs?.["append-subagent-system-prompt"] ?? "", "<advisor>");
      assert.include(
        appendOf(
          advisorOptions({
            advisorGuidance: guidance,
            claudeAdvisor: { kind: "model", model: "claude-fable-5-2" },
          }),
        ),
        guidance,
      );
      assert.notInclude(appendOf(advisorOptions({ advisorGuidance: guidance })), "<advisor>");
      assert.notInclude(appendOf(advisorOptions({ withStudioTools: true })), "<advisor>");
    });

    it("keys the live query on the guidance the session gets", () => {
      const policy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
        CLAUDE_TEST_RUNTIME_POLICY,
      );
      assert.notEqual(
        ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { advisorGuidance: "x" }),
        ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, {}),
      );
      assert.equal(
        ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { advisorGuidance: undefined }),
        ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, {}),
      );
    });

    it("gives the session one advisor tool: Claude's own bans the studio-code one", () => {
      const builtIn = advisorOptions({
        claudeAdvisor: { kind: "model", model: "claude-fable-5-2" },
        withStudioTools: true,
      });
      assert.include(builtIn.disallowedTools ?? [], ClaudeAdapterV2.CLAUDE_STUDIO_ADVISOR_TOOL);
      const studio = advisorOptions({ claudeAdvisor: { kind: "disable" }, withStudioTools: true });
      assert.notInclude(studio.disallowedTools ?? [], ClaudeAdapterV2.CLAUDE_STUDIO_ADVISOR_TOOL);
      assert.notInclude(
        advisorOptions({ withStudioTools: true }).disallowedTools ?? [],
        ClaudeAdapterV2.CLAUDE_STUDIO_ADVISOR_TOOL,
      );
      // The process key carries the same ban, so a route flip reopens the process.
      assert.deepEqual(
        ClaudeAdapterV2.claudeSessionDisallowedTools(["Bash"], {
          kind: "model",
          model: "claude-fable-5-2",
        }),
        ["Bash", ClaudeAdapterV2.CLAUDE_STUDIO_ADVISOR_TOOL],
      );
      assert.deepEqual(
        ClaudeAdapterV2.claudeSessionDisallowedTools(["Bash"], { kind: "disable" }),
        ["Bash"],
      );
      assert.isUndefined(ClaudeAdapterV2.claudeSessionDisallowedTools(undefined, undefined));
    });
  });

  it("makeClaudeQueryOptions sends the thread's Ultracode toggle beside its effort", () => {
    const settings = (
      claudeWorkflowMode: "on-request" | "automatic",
      options: NonNullable<ModelSelection["options"]>,
    ) =>
      ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: { ...CLAUDE_TEST_MODEL_SELECTION, model: "claude-opus-5-5", options },
        nativeThreadId: "ultracode-toggle",
        resume: false,
        cwd: "/workspace",
        claudeWorkflowMode,
      });
    const onRequest = settings("on-request", [
      { id: "effort", value: "medium" },
      { id: "ultracode", value: true },
    ]);
    assert.equal(onRequest.effort, "medium");
    assert.include(onRequest.settings, { enableWorkflows: true, ultracode: true });
    assert.include(settings("automatic", [{ id: "ultracode", value: false }]).settings, {
      ultracode: false,
    });
    assert.include(settings("on-request", [{ id: "effort", value: "high" }]).settings, {
      ultracode: false,
    });
    // Unset on a model that offers Ultracode follows Automatic.
    assert.include(settings("automatic", [{ id: "effort", value: "medium" }]).settings, {
      ultracode: true,
    });
  });

  it("makeClaudeQueryOptions enforces disabled workflow despite advanced native launch flags", () => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "workflow-disabled",
      resume: false,
      cwd: "/workspace",
      claudeWorkflowMode: "disabled",
      allowedTools: ["Read", "Workflow"],
      settings: {
        ...DEFAULT_CLAUDE_SETTINGS,
        launchArgs: "--effort ultracode --settings '{\"ultracode\":true}'",
      },
      environment: { CLAUDE_CODE_DISABLE_WORKFLOWS: "0" },
    });
    assert.include(options.disallowedTools ?? [], "Workflow");
    assert.deepEqual(options.allowedTools, ["Read"]);
    assert.equal(options.env?.CLAUDE_CODE_DISABLE_WORKFLOWS, "1");
    assert.include(options.settings, { enableWorkflows: false, ultracode: false });
    assert.equal(options.extraArgs?.effort, "xhigh");
  });

  it("makeClaudeQueryOptions keeps Claude from publishing provider-hosted documents in every workflow mode", () => {
    // Replays recorded before 1320 tolerate this set, so this is what fails when it is dropped.
    for (const claudeWorkflowMode of ["disabled", "on-request", "automatic"] as const) {
      const options = ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        nativeThreadId: `hosted-documents-${claudeWorkflowMode}`,
        resume: false,
        cwd: "/workspace",
        claudeWorkflowMode,
      });
      for (const tool of CLAUDE_PROVIDER_HOSTED_DOCUMENT_TOOLS) {
        assert.include(options.disallowedTools ?? [], tool);
      }
      assert.notInclude(options.disallowedTools ?? [], "mcp__claude_ai_Claude_Docs__read");
    }
  });

  it("makeClaudeQueryOptions starts Claude Code with the headless browser environment", () => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "headless-env",
      resume: false,
      cwd: "/workspace",
      environment: { KEEP: "1", PWDEBUG: "1", PLAYWRIGHT_HTML_OPEN: "always" },
    });
    assert.include(options.env, { KEEP: "1", PWDEBUG: "0", PLAYWRIGHT_HTML_OPEN: "never" });
  });

  it("workflow context participates in query reuse identity", () => {
    const policy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      CLAUDE_TEST_RUNTIME_POLICY,
    );
    // Turning Use worktrees on drops the git shim, which lives in the process environment.
    assert.notEqual(
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { manualWorktreesBlocked: true }),
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { manualWorktreesBlocked: false }),
    );
    assert.equal(
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}),
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { manualWorktreesBlocked: false }),
    );
    const first = ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
      policy,
      {},
      { agentInstructions: "first" },
    );
    assert.notEqual(
      first,
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { agentInstructions: "second" }),
    );
    assert.notEqual(
      first,
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        policy,
        {},
        { agentInstructions: "first", claudeWorkflowMode: "automatic" },
      ),
    );
    assert.notEqual(
      first,
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        policy,
        {},
        { agentInstructions: "first", responseStyle: "detailed" },
      ),
    );
    assert.equal(
      first,
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        policy,
        {},
        { agentInstructions: "first", responseStyle: "concise" },
      ),
    );
    assert.notEqual(
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        policy,
        {},
        { subagentPromptFileContents: "old rules" },
      ),
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        policy,
        {},
        { subagentPromptFileContents: "new rules" },
      ),
    );
    // Gaining or losing the coordinator role reopens the process: the role
    // sets the system prompt and the native tool bans at launch.
    assert.notEqual(
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { isCoordinator: true }),
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { isCoordinator: false }),
    );
    assert.equal(
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}),
      ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(policy, {}, { isCoordinator: false }),
    );
  });

  it("preserves human origin in the native message envelope", () => {
    assert.deepEqual(
      ClaudeAdapterV2.makeClaudeUserMessage({ text: "ultracode: audit", origin: { kind: "human" } })
        .origin,
      { kind: "human" },
    );
    assert.isUndefined(
      ClaudeAdapterV2.makeClaudeUserMessage({ text: "ultracode: delivered job" }).origin,
    );
  });
  it.each([false, true])("requests thinking summaries with resume=%s", (resume) => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "thinking-thread",
      resume,
      cwd: "/workspace",
    });
    assert.deepEqual(options.thinking, { type: "adaptive", display: "summarized" });
    assert.equal(options.extraArgs?.["thinking-display"], "summarized");
    assert.include(options.settings, { showThinkingSummaries: true });
  });

  it("loads Claude in Chrome when the user's Claude Code default is on", () => {
    const base = {
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "chrome-thread",
      resume: false,
      cwd: "/workspace",
    };
    const on = ClaudeAdapterV2.makeClaudeQueryOptions({ ...base, claudeInChromeDefault: true });
    assert.isTrue(Object.hasOwn(on.extraArgs ?? {}, "chrome"));
    assert.isNull(on.extraArgs?.chrome);
    const off = ClaudeAdapterV2.makeClaudeQueryOptions({ ...base, claudeInChromeDefault: false });
    assert.isFalse(Object.hasOwn(off.extraArgs ?? {}, "chrome"));
    const optedOut = ClaudeAdapterV2.makeClaudeQueryOptions({
      ...base,
      claudeInChromeDefault: true,
      settings: { ...DEFAULT_CLAUDE_SETTINGS, launchArgs: "--no-chrome" },
    });
    assert.isFalse(Object.hasOwn(optedOut.extraArgs ?? {}, "chrome"));
    assert.isTrue(Object.hasOwn(optedOut.extraArgs ?? {}, "no-chrome"));
  });

  it("starts without Claude in Chrome while SpecWithCode Browser is paired and preferred", () => {
    const base = {
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "chrome-thread",
      resume: false,
      cwd: "/workspace",
      claudeInChromeDefault: true,
    };
    const hidden = ClaudeAdapterV2.makeClaudeQueryOptions({ ...base, hideClaudeInChrome: true });
    assert.isFalse(Object.hasOwn(hidden.extraArgs ?? {}, "chrome"));
    assert.isTrue(Object.hasOwn(hidden.extraArgs ?? {}, "no-chrome"));
    assert.isNull(hidden.extraArgs?.["no-chrome"]);
    // Claude in Chrome off by default: still pinned off, so auto-enable cannot add it.
    const hiddenDefaultOff = ClaudeAdapterV2.makeClaudeQueryOptions({
      ...base,
      claudeInChromeDefault: false,
      hideClaudeInChrome: true,
    });
    assert.isTrue(Object.hasOwn(hiddenDefaultOff.extraArgs ?? {}, "no-chrome"));
    // Not paired, or the switch is off: unchanged from before.
    const kept = ClaudeAdapterV2.makeClaudeQueryOptions({ ...base, hideClaudeInChrome: false });
    assert.isTrue(Object.hasOwn(kept.extraArgs ?? {}, "chrome"));
    assert.isFalse(Object.hasOwn(kept.extraArgs ?? {}, "no-chrome"));
    // An explicit --chrome launch arg still wins.
    const explicit = ClaudeAdapterV2.makeClaudeQueryOptions({
      ...base,
      hideClaudeInChrome: true,
      settings: { ...DEFAULT_CLAUDE_SETTINGS, launchArgs: "--chrome" },
    });
    assert.isTrue(Object.hasOwn(explicit.extraArgs ?? {}, "chrome"));
    assert.isFalse(Object.hasOwn(explicit.extraArgs ?? {}, "no-chrome"));
  });

  it("drops an explicit --chrome launch arg when team rules refuse Claude in Chrome", () => {
    const refused = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "chrome-thread",
      resume: false,
      cwd: "/workspace",
      claudeInChromeDefault: true,
      claudeInChromeRefused: true,
      settings: { ...DEFAULT_CLAUDE_SETTINGS, launchArgs: "--chrome" },
    });
    assert.isFalse(Object.hasOwn(refused.extraArgs ?? {}, "chrome"));
    assert.isTrue(Object.hasOwn(refused.extraArgs ?? {}, "no-chrome"));
    assert.isNull(refused.extraArgs?.["no-chrome"]);
  });

  it("preserves an explicit omitted thinking display", () => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "thinking-thread",
      resume: false,
      cwd: "/workspace",
      settings: { ...DEFAULT_CLAUDE_SETTINGS, launchArgs: "--thinking-display omitted" },
    });
    assert.isUndefined(options.thinking);
    assert.equal(options.extraArgs?.["thinking-display"], "omitted");
    assert.notInclude(options.settings ?? {}, { showThinkingSummaries: true });
  });

  it("does not enable thinking when the model option disables it", () => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: {
        ...CLAUDE_TEST_MODEL_SELECTION,
        model: "claude-haiku-4-5",
        options: [{ id: "thinking", value: false }],
      },
      nativeThreadId: "thinking-thread",
      resume: false,
      cwd: "/workspace",
    });
    assert.isUndefined(options.thinking);
    assert.isUndefined(options.extraArgs?.["thinking-display"]);
    assert.include(options.settings, { alwaysThinkingEnabled: false });
  });

  it.each([
    ["--permission-mode acceptEdits", "acceptEdits"],
    ["--dangerously-skip-permissions", "bypassPermissions"],
    ["--dangerously-skip-permissions --permission-mode plan", "plan"],
  ])("folds %s into the SDK permission mode", (launchArgs, expected) => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_TEST_MODEL_SELECTION,
      nativeThreadId: "native-permission-override",
      resume: false,
      cwd: "/workspace",
      permissionMode: "default",
      settings: { ...AUTO_COMPACT_CLAUDE_SETTINGS, launchArgs },
    });
    assert.equal(options.permissionMode, expected);
    assert.isUndefined(options.extraArgs?.["permission-mode"]);
    assert.isUndefined(options.extraArgs?.["dangerously-skip-permissions"]);
  });

  it("passes automatic compaction and resume-dialog controls to the SDK", () => {
    const onUserDialog = async () => ({
      behavior: "completed" as const,
      result: "continue" as const,
    });
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_1M_TEST_MODEL_SELECTION,
      nativeThreadId: "native-thread-auto-compact",
      resume: true,
      cwd: "/workspace",
      settings: AUTO_COMPACT_CLAUDE_SETTINGS,
      onUserDialog,
      supportedDialogKinds: ["resume_return"],
    });

    assert.equal((options.settings as { autoCompactWindow?: number }).autoCompactWindow, 300_000);
    assert.equal(options.onUserDialog, onUserDialog);
    assert.deepEqual(options.supportedDialogKinds, ["resume_return"]);
  });

  it("asks for the 1-hour prompt cache by default and 5-minute for ephemeral sessions unless the environment picks a TTL", () => {
    const open = (environment: NodeJS.ProcessEnv, promptCacheTtl?: "1h" | "5m") =>
      ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        nativeThreadId: "native-thread-cache-ttl",
        resume: false,
        cwd: "/workspace",
        environment,
        ...(promptCacheTtl === undefined ? {} : { promptCacheTtl }),
      }).env;

    assert.equal(open({ PATH: "/bin" })?.CLAUDE_CODE_PROMPT_CACHE_TTL, "1h");
    assert.equal(open({ PATH: "/bin" }, "5m")?.CLAUDE_CODE_PROMPT_CACHE_TTL, "5m");
    const forced = open({ PATH: "/bin", FORCE_PROMPT_CACHING_5M: "1" });
    assert.equal(forced?.CLAUDE_CODE_PROMPT_CACHE_TTL, undefined);
    assert.equal(forced?.FORCE_PROMPT_CACHING_5M, "1");
    const explicit1h = open({ PATH: "/bin", CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" }, "5m");
    assert.equal(explicit1h?.CLAUDE_CODE_PROMPT_CACHE_TTL, "1h");
  });

  it.each([
    ["", 400_000],
    ["auto", undefined],
    ["1000000", 1_000_000],
  ] as const)("compacts Claude sessions with the setting %j at %s tokens", (value, expected) => {
    const options = ClaudeAdapterV2.makeClaudeQueryOptions({
      modelSelection: CLAUDE_1M_TEST_MODEL_SELECTION,
      nativeThreadId: `native-thread-auto-compact-${value || "default"}`,
      resume: false,
      cwd: "/workspace",
      settings: { ...DEFAULT_CLAUDE_SETTINGS, autoCompactWindow: value },
    });

    const settings = options.settings as { autoCompactWindow?: number } | string | undefined;
    assert.equal(typeof settings === "object" ? settings.autoCompactWindow : undefined, expected);
  });

  it("projects AskUserQuestion input with question text as the answer key", () => {
    assert.deepEqual(
      ClaudeAdapterV2.claudeUserInputQuestions({
        questions: [
          {
            header: "Approach",
            question: "Which approach?",
            options: [{ label: "Simple", description: "Use fewer moving parts" }],
            multiSelect: true,
          },
        ],
      }),
      [
        {
          id: "Which approach?",
          header: "Approach",
          question: "Which approach?",
          options: [{ label: "Simple", description: "Use fewer moving parts" }],
          multiSelect: true,
        },
      ],
    );
    const sdkAnswers: NonNullable<AskUserQuestionInput["answers"]> =
      ClaudeAdapterV2.claudeSdkUserInputAnswers({
        "Which approach?": ["Simple", "Safe"],
        "Deploy now?": "Yes",
      });
    assert.deepEqual(sdkAnswers, {
      "Which approach?": "Simple, Safe",
      "Deploy now?": "Yes",
    });
    assert.isTrue(
      ClaudeAdapterV2.ClaudeProviderCapabilitiesV2.planning.supportsStructuredQuestions,
    );
  });

  it("normalizes Claude todo and proposed-plan tool input", () => {
    assert.deepEqual(
      ClaudeAdapterV2.claudeTodoSteps({
        todos: [
          { content: "Inspect", status: "completed" },
          { content: "Implement", status: "in_progress" },
        ],
      }),
      [
        { id: "todo-0", text: "Inspect", status: "completed" },
        { id: "todo-1", text: "Implement", status: "running" },
      ],
    );
    assert.equal(
      ClaudeAdapterV2.claudeProposedPlan({ plan: "  # Plan\nShip it  " }),
      "# Plan\nShip it",
    );
    assert.isTrue(ClaudeAdapterV2.ClaudeProviderCapabilitiesV2.planning.emitsTodoList);
    assert.isTrue(ClaudeAdapterV2.ClaudeProviderCapabilitiesV2.planning.emitsProposedPlan);
  });

  it("maps canonical read-only never policy to Claude dontAsk with read-only tools", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: "/workspace",
        approvalPolicy: "never",
        sandboxPolicy: {
          type: "readOnly",
          access: { type: "fullAccess" },
          networkAccess: false,
        },
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "dontAsk",
      tools: ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
      allowedTools: ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
      installPermissionCallback: false,
    });
  });

  it("maps canonical read-only on-request policy to Claude default with callbacks", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: "/workspace",
        approvalPolicy: "on-request",
        sandboxPolicy: {
          type: "readOnly",
          access: { type: "fullAccess" },
          networkAccess: false,
        },
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "default",
      tools: ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
      allowedTools: ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
      installPermissionCallback: true,
    });
  });

  it("does not auto-allow reads for canonical restricted read-only never policy", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: "/workspace",
        approvalPolicy: "never",
        sandboxPolicy: {
          type: "readOnly",
          access: {
            type: "restricted",
            includePlatformDefaults: false,
            readableRoots: [],
          },
          networkAccess: false,
        },
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "dontAsk",
      tools: ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
      installPermissionCallback: false,
    });
  });

  it("maps default full-access policy to Claude bypass permissions", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "full-access",
        interactionMode: "default",
        cwd: "/workspace",
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      installPermissionCallback: false,
    });
  });

  it("removes the shell tools from a narrow conversation in every permission mode", () => {
    const policyFor = (runtimeMode: "full-access" | "approval-required") =>
      ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
        ProviderAdapterV2RuntimePolicy.make({
          runtimeMode,
          interactionMode: "default",
          cwd: "/assistant",
          noShell: { writableRoot: "/assistant" },
        }),
      );

    // Full access still bypasses prompts, yet the shell tools are gone.
    assert.deepEqual(policyFor("full-access"), {
      permissionMode: "bypassPermissions",
      disallowedTools: CLAUDE_SHELL_TOOLS,
      allowDangerouslySkipPermissions: true,
      installPermissionCallback: false,
    });
    assert.deepEqual(policyFor("approval-required"), {
      permissionMode: "default",
      disallowedTools: CLAUDE_SHELL_TOOLS,
      installPermissionCallback: true,
    });
  });

  it("maps Auto runtime mode to Claude's AI-reviewed permission mode", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "auto",
        interactionMode: "default",
        cwd: "/workspace",
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "auto",
      installPermissionCallback: false,
    });
  });

  it("keeps approval-required mode interactive with danger-full-access sandboxing", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
        sandboxPolicy: {
          type: "dangerFullAccess",
        },
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "default",
      installPermissionCallback: true,
    });
  });

  it("installs the permission callback for approval-required plan mode", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "plan",
        cwd: "/workspace",
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "plan",
      installPermissionCallback: true,
    });
  });

  it("honors never approvals for approval-required workspace-write policy", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
        approvalPolicy: "never",
        sandboxPolicy: {
          type: "workspaceWrite",
        },
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "dontAsk",
      installPermissionCallback: false,
    });
  });

  it("honors never approvals for externally sandboxed policy", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
        approvalPolicy: "never",
        sandboxPolicy: {
          type: "externalSandbox",
        },
      }),
    );

    assert.deepEqual(queryPolicy, {
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      installPermissionCallback: false,
    });
  });
});

describe("ClaudeAdapterV2 MCP query overrides", () => {
  const STUDIO_MCP_SERVERS = {
    "studio-code": {
      type: "http",
      url: "http://127.0.0.1:43123/mcp",
      headers: {
        Authorization: "${SPECWITHCODE_STUDIO_MCP_AUTHORIZATION}",
      },
      timeout: ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_TIMEOUT_MS,
    },
  } as const;
  const STUDIO_MCP_ENVIRONMENT = {
    SPECWITHCODE_STUDIO_MCP_AUTHORIZATION: "Bearer secret-claude-token",
  } as const;

  const withMcpSession = (threadId: ThreadId, run: () => void) => {
    McpProviderSession.setMcpProviderSession({
      environmentId: EnvironmentId.make(`environment-${threadId}`),
      threadId,
      providerSessionId: `mcp-session-${threadId}`,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: "Bearer secret-claude-token",
      browserToolsAvailable: true,
    });
    try {
      run();
    } finally {
      McpProviderSession.clearMcpProviderSession(threadId);
    }
  };

  it("leaves an absent allowlist absent when no MCP session exists", () => {
    const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
      threadId: ThreadId.make("thread-claude-no-mcp-no-allowlist"),
      readOnlySandbox: false,
    });

    assert.deepEqual(overrides, {});
  });

  it("preserves an explicit allowlist when no MCP session exists", () => {
    const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
      threadId: ThreadId.make("thread-claude-no-mcp-with-allowlist"),
      readOnlySandbox: false,
      allowedTools: ["Read"],
    });

    assert.deepEqual(overrides, { allowedTools: ["Read"] });
  });

  it("pre-approves all studio-code tools when attaching an MCP session without an allowlist", () => {
    const threadId = ThreadId.make("thread-claude-mcp-no-allowlist");
    withMcpSession(threadId, () => {
      const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        readOnlySandbox: false,
      });

      assert.deepEqual(overrides, {
        allowedTools: [ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_WILDCARD],
        mcpServers: STUDIO_MCP_SERVERS,
        mcpEnvironment: STUDIO_MCP_ENVIRONMENT,
      });
    });
  });

  it("extends an explicit allowlist with the studio-code wildcard", () => {
    const threadId = ThreadId.make("thread-claude-mcp-with-allowlist");
    withMcpSession(threadId, () => {
      const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        readOnlySandbox: false,
        allowedTools: ["Read", "mcp__studio-code__*"],
      });

      assert.deepEqual(overrides, {
        allowedTools: ["Read", "mcp__studio-code__*"],
        mcpServers: STUDIO_MCP_SERVERS,
        mcpEnvironment: STUDIO_MCP_ENVIRONMENT,
      });
    });
  });

  it("pre-approves only read-only studio-code tools in a read-only sandbox", () => {
    const threadId = ThreadId.make("thread-claude-mcp-read-only");
    withMcpSession(threadId, () => {
      const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        readOnlySandbox: true,
        allowedTools: [...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS],
      });

      assert.deepEqual(overrides, {
        allowedTools: [
          ...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
          ...ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS,
        ],
        mcpServers: STUDIO_MCP_SERVERS,
        mcpEnvironment: STUDIO_MCP_ENVIRONMENT,
      });
      assert.isFalse(
        overrides.allowedTools?.includes(ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_WILDCARD),
      );
    });
  });

  it("pre-approves only read-only studio-code tools in a read-only sandbox without an allowlist", () => {
    const threadId = ThreadId.make("thread-claude-mcp-read-only-no-allowlist");
    withMcpSession(threadId, () => {
      const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        readOnlySandbox: true,
      });

      assert.deepEqual(overrides.allowedTools, [
        ...ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS,
      ]);
    });
  });

  it("gives an advisor child a read-only session without Claude's own advisor", () => {
    const threadId = ThreadId.make("thread-claude-advisor-child");
    withMcpSession(threadId, () => {
      // As RuntimePolicy makes it for a thread whose purpose is "advisor".
      const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
        runtimeMode: "approval-required",
        interactionMode: "default",
        cwd: "/workspace",
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
        claudeAdvisor: { kind: "disable" },
      });
      const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(runtimePolicy);
      const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        readOnlySandbox: true,
        ...(queryPolicy.allowedTools === undefined
          ? {}
          : { allowedTools: queryPolicy.allowedTools }),
      });
      const options = ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        nativeThreadId: "advisor-child",
        resume: false,
        cwd: "/workspace",
        environment: {},
        ...overrides,
        permissionMode: queryPolicy.permissionMode,
        claudeAdvisor: resolveClaudeSessionAdvisor({
          claudeAdvisor: runtimePolicy.claudeAdvisor,
          contextTokens: null,
          previousRoute: null,
        }).outcome,
      });
      // Only a recognised read-only policy gets the read-only tool list.
      assert.deepEqual(queryPolicy.allowedTools, ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS);
      assert.equal(options.permissionMode, "dontAsk");
      assert.equal(options.env?.[CLAUDE_DISABLE_ADVISOR_ENV], "1");
      assert.notProperty(options.settings, "advisorModel");
      assert.includeMembers(
        [...(options.allowedTools ?? [])],
        [...ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS],
      );
      assert.notInclude(
        options.allowedTools ?? [],
        ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_WILDCARD,
      );
    });
  });

  it("keys live-query reuse on the MCP-derived pre-approvals", () => {
    const threadId = ThreadId.make("thread-claude-mcp-query-key");
    withMcpSession(threadId, () => {
      const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
        ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: "/workspace",
          approvalPolicy: "on-request",
          sandboxPolicy: {
            type: "readOnly",
            access: { type: "fullAccess" },
            networkAccess: false,
          },
        }),
      );

      const readOnlyKey = ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        queryPolicy,
        ClaudeAdapterV2.claudeMcpQueryOverrides({ threadId, readOnlySandbox: true }),
      );
      const fullAccessKey = ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        queryPolicy,
        ClaudeAdapterV2.claudeMcpQueryOverrides({ threadId, readOnlySandbox: false }),
      );
      const detachedKey = ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(queryPolicy, {});

      assert.notEqual(readOnlyKey, fullAccessKey);
      assert.notEqual(fullAccessKey, detachedKey);
    });
  });

  it("invalidates live-query reuse when MCP credentials rotate", () => {
    const threadId = ThreadId.make("thread-claude-mcp-credential-rotation");
    withMcpSession(threadId, () => {
      const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
        ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: "/workspace",
        }),
      );
      const initialKey = ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        queryPolicy,
        ClaudeAdapterV2.claudeMcpQueryOverrides({ threadId, readOnlySandbox: false }),
      );

      McpProviderSession.setMcpProviderSession({
        environmentId: EnvironmentId.make(`environment-${threadId}`),
        threadId,
        providerSessionId: `mcp-session-${threadId}`,
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        endpoint: "http://127.0.0.1:43123/mcp",
        authorizationHeader: "Bearer rotated-claude-token",
        browserToolsAvailable: true,
      });

      const rotatedKey = ClaudeAdapterV2.claudeEffectiveQueryPolicyKey(
        queryPolicy,
        ClaudeAdapterV2.claudeMcpQueryOverrides({ threadId, readOnlySandbox: false }),
      );
      assert.notEqual(rotatedKey, initialKey);
      assert.notInclude(rotatedKey, "rotated-claude-token");
      assert.notInclude(initialKey, "secret-claude-token");
    });
  });

  it("matches the read-only allowlist to the orchestrator toolkit annotations", () => {
    const readOnlyToolNames = [
      ...Object.values(OrchestratorToolkit.tools),
      ...Object.values(ThreadToolkit.tools),
      ...Object.values(WorktreeToolkit.tools),
      ...Object.values(ProjectToolkit.tools),
      ...Object.values(ProjectMemoryToolkit.tools),
      ...Object.values(ProjectKnowledgeToolkit.tools),
      ...Object.values(ProjectPlanToolkit.tools),
      ...Object.values(EnvironmentToolkit.tools),
      ...Object.values(PreviewControlsToolkit.tools),
      ...Object.values(HtmlToolkit.tools),
      ...Object.values(OfficeToolkit.tools),
      ...Object.values(WhiteboardToolkit.tools),
      ...Object.values(FormToolkit.tools),
      ...Object.values(DocumentToolkit.tools),
      ...Object.values(MachinesToolkit.tools),
      ...Object.values(DecisionToolkit.tools),
      ...Object.values(DesignToolkit.tools),
      ...Object.values(DesignScreenshotToolkit.tools),
      ...Object.values(SpecweaveToolkit.tools),
    ]
      .filter((tool) => Context.get(tool.annotations, Tool.Readonly))
      .map((tool) => `mcp__studio-code__${tool.name}`)
      .sort();

    assert.deepEqual(
      [...ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS].sort(),
      readOnlyToolNames,
    );
  });
});

describe("ClaudeAdapterV2 native protocol logging", () => {
  it("injects thread-scoped MCP configuration without logging the credential", () => {
    const threadId = ThreadId.make("thread-claude-mcp");
    McpProviderSession.setMcpProviderSession({
      environmentId: EnvironmentId.make("environment-claude-mcp"),
      threadId,
      providerSessionId: "mcp-session-claude",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: "Bearer secret-claude-token",
      browserToolsAvailable: true,
    });

    try {
      const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        readOnlySandbox: false,
        allowedTools: ["Read"],
      });
      assert.deepEqual(overrides, {
        allowedTools: ["Read", "mcp__studio-code__*"],
        mcpServers: {
          "studio-code": {
            type: "http",
            url: "http://127.0.0.1:43123/mcp",
            headers: {
              Authorization: "${SPECWITHCODE_STUDIO_MCP_AUTHORIZATION}",
            },
            timeout: ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_TIMEOUT_MS,
          },
        },
        mcpEnvironment: {
          SPECWITHCODE_STUDIO_MCP_AUTHORIZATION: "Bearer secret-claude-token",
        },
      });

      const options = ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-sonnet-4-6",
        },
        nativeThreadId: "native-thread-claude-mcp",
        resume: false,
        cwd: "/workspace",
        ...overrides,
      });
      assert.isObject(options.systemPrompt);
      const systemPrompt = options.systemPrompt as {
        readonly type: string;
        readonly preset: string;
        readonly append?: string;
      };
      assert.equal(systemPrompt.type, "preset");
      assert.equal(systemPrompt.preset, "claude_code");
      assert.include(systemPrompt.append ?? "", "otherwise `delegate_task`");
      const logged = ClaudeAdapterV2.loggedClaudeQueryOptions(options);
      assert.equal(logged.hasMcpServers, true);
      assert.notInclude(JSON.stringify(logged), "secret-claude-token");
      // The SDK turns mcpServers into a --mcp-config argument that ps shows;
      // the credential travels only in Claude Code's environment.
      assert.notInclude(JSON.stringify(options.mcpServers), "secret-claude-token");
      assert.equal(
        options.env?.SPECWITHCODE_STUDIO_MCP_AUTHORIZATION,
        "Bearer secret-claude-token",
      );
    } finally {
      McpProviderSession.clearMcpProviderSession(threadId);
    }
  });

  it("carries only its own instance's MCP credential when another provider was prepared last", () => {
    const threadId = ThreadId.make("thread-claude-mcp-own-instance");
    const claude = ProviderInstanceId.make("claudeAgent");
    const config = (providerInstanceId: ProviderInstanceId, token: string) => ({
      environmentId: EnvironmentId.make("environment-claude-mcp"),
      threadId,
      providerSessionId: `mcp-session-${providerInstanceId}`,
      providerInstanceId,
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: `Bearer ${token}`,
      browserToolsAvailable: true,
    });
    const authorization = (providerInstanceId: ProviderInstanceId) =>
      ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        providerInstanceId,
        readOnlySandbox: false,
      }).mcpEnvironment?.SPECWITHCODE_STUDIO_MCP_AUTHORIZATION;
    try {
      McpProviderSession.setMcpProviderSession(config(claude, "claude-token"));
      // A routine or a limit switch ran the thread on Copilot meanwhile.
      McpProviderSession.setMcpProviderSession(
        config(ProviderInstanceId.make("acpRegistry_copilot"), "copilot-token"),
      );
      assert.equal(authorization(claude), "Bearer claude-token");
      // An instance with no credential of its own gets none, never another's.
      assert.isUndefined(authorization(ProviderInstanceId.make("claudeAgent-2")));
    } finally {
      McpProviderSession.clearMcpProviderSession(threadId);
    }
  });

  it.effect("reconnects SpecWithCode's MCP server only when the process gave up on it", () =>
    Effect.gen(function* () {
      const reconnect = (status: "connected" | "failed" | "needs-auth" | "pending") =>
        Effect.promise(async () => {
          const reconnected: Array<string> = [];
          const result = await ClaudeAdapterV2.reconnectClaudeMcpServerIfDown(
            {
              mcpServerStatus: async () =>
                [
                  { name: "other", status: "failed" },
                  { name: "studio-code", status },
                ] as never,
              reconnectMcpServer: async (name: string) => {
                reconnected.push(name);
              },
            },
            "studio-code",
          );
          return { result, reconnected };
        });
      assert.deepEqual(yield* reconnect("connected"), { result: undefined, reconnected: [] });
      assert.deepEqual(yield* reconnect("pending"), { result: undefined, reconnected: [] });
      assert.deepEqual(yield* reconnect("failed"), {
        result: "failed",
        reconnected: ["studio-code"],
      });
      assert.deepEqual(yield* reconnect("needs-auth"), {
        result: "needs-auth",
        reconnected: ["studio-code"],
      });
    }),
  );

  it.effect("writes Claude Agent SDK protocol frames to the native provider log", () =>
    Effect.gen(function* () {
      const writes: Array<{
        readonly event: unknown;
        readonly threadId: ThreadId | null;
      }> = [];
      const logger: EventNdjsonLogger = {
        filePath: "/tmp/events.log",
        write: (event, threadId) =>
          Effect.sync(() => {
            writes.push({ event, threadId });
          }),
        close: () => Effect.void,
      };
      const threadId = ThreadId.make("thread-1");
      const providerSessionId = ProviderSessionId.make("provider-session-1");
      const protocolLogger = ClaudeAdapterV2.makeClaudeAgentSdkProtocolLogger({
        nativeEventLogger: logger,
        threadId,
        providerSessionId,
      });

      assert.notEqual(protocolLogger, undefined);
      if (protocolLogger === undefined) {
        return;
      }

      yield* protocolLogger({
        direction: "incoming",
        stage: "decoded",
        payload: {
          type: "stream_event",
          uuid: "00000000-0000-0000-0000-000000000001",
          session_id: "native-thread",
          parent_tool_use_id: null,
          event: {
            type: "content_block_delta",
            index: 0,
            delta: {
              type: "text_delta",
              get text(): string {
                throw new Error("streaming text must not be inspected");
              },
            },
          },
        },
      });
      yield* protocolLogger({
        direction: "outgoing",
        stage: "decoded",
        payload: {
          type: "query.interrupt",
        },
      });

      assert.equal(writes.length, 1);
      assert.equal(writes[0]?.threadId, threadId);
      assert.deepEqual(writes[0]?.event, {
        provider: "claudeAgent",
        protocol: ClaudeAdapterV2.CLAUDE_AGENT_SDK_QUERY_PROTOCOL,
        kind: "protocol",
        providerSessionId,
        event: {
          direction: "outgoing",
          stage: "decoded",
          payload: {
            type: "query.interrupt",
          },
        },
      });
    }),
  );

  it("logs query options without leaking environment values or callback functions", () => {
    const options: ClaudeAdapterV2.ClaudeAgentSdkQueryOptions = {
      model: "claude-sonnet-4-6",
      tools: {
        type: "preset",
        preset: "claude_code",
      },
      permissionMode: "default",
      sessionId: "native-thread-1",
      cwd: "/workspace",
      env: {
        ANTHROPIC_API_KEY: "secret",
      },
      extraArgs: {
        "append-system-prompt": "secret launch prompt",
      },
      canUseTool: (_toolName, input, callbackOptions) =>
        Promise.resolve({
          behavior: "allow",
          updatedInput: input,
          toolUseID: callbackOptions.toolUseID,
          decisionClassification: "user_temporary",
        }),
    };

    assert.deepEqual(ClaudeAdapterV2.loggedClaudeQueryOptions(options), {
      model: "claude-sonnet-4-6",
      tools: {
        type: "preset",
        preset: "claude_code",
      },
      permissionMode: "default",
      sessionId: "native-thread-1",
      cwd: "/workspace",
      hasCanUseTool: true,
      hasEnvironment: true,
      hasExtraArgs: true,
    });
    assert.notInclude(
      JSON.stringify(ClaudeAdapterV2.loggedClaudeQueryOptions(options)),
      "secret launch prompt",
    );
  });
});

describe("ClaudeAdapterV2 context usage", () => {
  it("projects assistant usage against the selected context window", () => {
    const usage = ClaudeAdapterV2.claudeProviderTurnTokenUsage(
      {
        input_tokens: 42_000,
        cache_creation_input_tokens: 2_000,
        cache_read_input_tokens: 5_000,
        output_tokens: 1_000,
      },
      CLAUDE_TEST_MODEL_SELECTION,
      "2026-08-29T00:00:00.000Z",
    );

    assert.deepEqual(usage, {
      usedTokens: 50_000,
      maxTokens: 200_000,
      inputTokens: 49_000,
      cachedInputTokens: 5_000,
      outputTokens: 1_000,
      reasoningOutputTokens: 0,
      updatedAt: "2026-08-29T00:00:00.000Z",
    });
  });

  it("reports where Claude Code compacts, capped at the model's window", () => {
    const usage = (autoCompactWindow: string, environment: NodeJS.ProcessEnv = {}) =>
      ClaudeAdapterV2.claudeProviderTurnTokenUsage(
        { input_tokens: 1_000, output_tokens: 100 },
        CLAUDE_TEST_MODEL_SELECTION,
        "2026-08-29T00:00:00.000Z",
        undefined,
        { settings: { autoCompactWindow }, environment },
      ).autoCompactThreshold;

    // The test model has a 200K window, so Studio's 400K default caps there.
    assert.equal(usage(""), 200_000);
    assert.equal(usage("150000"), 150_000);
    assert.equal(usage("auto"), undefined);
    assert.equal(usage("", { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "120000" }), 120_000);
    assert.equal(
      ClaudeAdapterV2.claudeAutoCompactThreshold({ autoCompactWindow: "" }, {}, 1_000_000),
      400_000,
    );
    assert.equal(
      ClaudeAdapterV2.claudeAutoCompactThreshold({ autoCompactWindow: "" }, {}, null),
      400_000,
    );
  });
});

describe("ClaudeAdapterV2 session permissions", () => {
  it("keeps explicit user refusals classified as user_reject", () => {
    const result = ClaudeAdapterV2.permissionResultFromDecision({
      toolName: "Bash",
      decision: "decline",
      toolInput: { command: "make" },
      toolUseID: "denied-build",
    });
    assert.equal(result.behavior, "deny");
    if (result.behavior !== "deny") return;
    assert.equal(result.decisionClassification, "user_reject");
    assert.equal(result.message, "User declined tool execution.");
    assert.equal(result.interrupt, undefined);
  });

  it("forces suggested permission updates to session scope", () => {
    const result = ClaudeAdapterV2.permissionResultFromDecision({
      toolName: "Bash",
      decision: "acceptForSession",
      toolInput: { command: "git status" },
      toolUseID: "tool-1",
      suggestions: [
        {
          type: "addRules",
          rules: [{ toolName: "Bash", ruleContent: "git status" }],
          behavior: "allow",
          destination: "localSettings",
        },
      ],
    });

    assert.equal(result.behavior, "allow");
    if (result.behavior !== "allow") {
      return;
    }
    assert.deepEqual(result.updatedPermissions, [
      {
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "git status" }],
        behavior: "allow",
        destination: "session",
      },
    ]);
  });

  it("adds a whole-tool session rule when Claude offers no suggestion", () => {
    const result = ClaudeAdapterV2.permissionResultFromDecision({
      toolName: "mcp__studio__custom_tool",
      decision: "acceptForSession",
      toolInput: {},
      toolUseID: "tool-2",
    });

    assert.equal(result.behavior, "allow");
    if (result.behavior !== "allow") {
      return;
    }
    assert.deepEqual(result.updatedPermissions, [
      {
        type: "addRules",
        rules: [{ toolName: "mcp__studio__custom_tool" }],
        behavior: "allow",
        destination: "session",
      },
    ]);
  });
});

describe("ClaudeAdapterV2 Auto-accept edits", () => {
  it.effect("asks before a command instead of allowing it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-accept-edits-",
        });
        let openedOptions: ClaudeAdapterV2.ClaudeAgentSdkQueryOptions | undefined;
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed("native-thread-claude-accept-edits"),
            open: (input) =>
              Effect.sync(() => {
                openedOptions = input.options;
                return {
                  messages: Stream.never,
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Effect.void,
                };
              }),
            forkSession: () => Effect.die("unused"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "auto-accept-edits",
          interactionMode: "default",
          cwd: "/workspace",
        });
        const threadId = ThreadId.make("thread-claude-accept-edits");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-claude-accept-edits"),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy,
        });
        const now = yield* DateTime.now;
        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-accept-edits"),
            text: "Run node.",
            attachments: [],
            runtimePolicy,
          }),
        );
        assert.equal(openedOptions?.permissionMode, "acceptEdits");
        const canUseTool = openedOptions?.canUseTool;
        assert.isFunction(canUseTool);

        const requestEvent = yield* runtime.events.pipe(
          Stream.takeUntil(
            (event) =>
              event.type === "turn_item.updated" && event.turnItem.type === "approval_request",
          ),
          Stream.runCollect,
          Effect.forkScoped,
        );
        const command = { command: "node -e 'console.log(42)'" };
        const decision = yield* Effect.promise(() =>
          canUseTool!("Bash", command, {
            signal: new AbortController().signal,
            toolUseID: "tool-bash-accept-edits",
            requestId: "request-bash-accept-edits",
            description: "Check the Node runtime",
          }),
        ).pipe(Effect.forkScoped);
        // Without a callback that asks, the command is allowed before any
        // request is raised.
        const first = yield* Effect.raceFirst(
          Fiber.join(requestEvent).pipe(
            Effect.map((event) => ({ type: "request", event }) as const),
          ),
          Fiber.join(decision).pipe(
            Effect.map((result) => ({ type: "decision", result }) as const),
          ),
        );
        assert.equal(first.type, "request", "the command ran without asking");
        if (first.type !== "request") return;
        const event = first.event.find((event) => event.type === "runtime_request.updated");
        assert.equal(event?.runtimeRequest.kind, "command");
        // The approval shows the command, not Claude's description of it.
        const approval = first.event.findLast((event) => event.type === "turn_item.updated");
        assert.equal(
          approval?.turnItem.type === "approval_request" ? approval.turnItem.prompt : undefined,
          command.command,
        );

        yield* runtime.respondToRuntimeRequest({
          requestId: event!.runtimeRequest.id,
          decision: "accept",
        });
        assert.equal((yield* Fiber.join(decision))?.behavior, "allow");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );
});

describe("ClaudeAdapterV2 approval cancellation", () => {
  it.effect("observes an approval signal that was already aborted", () =>
    Effect.gen(function* () {
      const decision = yield* Deferred.make<ProviderApprovalDecision>();
      const controller = new AbortController();
      controller.abort();

      const result = yield* ClaudeAdapterV2.awaitClaudeApprovalDecision(
        decision,
        controller.signal,
      );

      assert.equal(result, "cancel");
    }),
  );

  it.effect("removes the cancellation listener after approval resolves", () =>
    Effect.gen(function* () {
      const decision = yield* Deferred.make<ProviderApprovalDecision>();
      const controller = new AbortController();
      let removes = 0;
      const removeEventListener = controller.signal.removeEventListener.bind(controller.signal);
      controller.signal.removeEventListener = (...args) => {
        removes += 1;
        return removeEventListener(...args);
      };
      const fiber = yield* Effect.forkChild(
        ClaudeAdapterV2.awaitClaudeApprovalDecision(decision, controller.signal),
      );
      yield* Effect.yieldNow;
      yield* Deferred.succeed(decision, "accept");
      const result = yield* Fiber.join(fiber);

      assert.equal(result, "accept");
      assert.equal(removes, 1);
    }),
  );
});

// Opens a session with the given configured binary path, runs one turn, and
// returns the executable paths the SDK was asked to spawn.
const captureSdkExecutablePaths = Effect.fn("captureSdkExecutablePaths")(function* (
  binaryPath: string,
) {
  const executablePaths: Array<string | undefined> = [];
  const adapter = yield* ClaudeAdapterV2.createClaudeAdapterV2(
    {
      instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
      displayName: undefined,
      environment: [],
      enabled: true,
      config: { ...DEFAULT_CLAUDE_SETTINGS, binaryPath },
    },
    {},
  ).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), {
        prefix: "studio-claude-binary-path-",
      }),
    ),
    Effect.provideService(ClaudeAdapterV2.ClaudeAgentSdkQueryRunner, {
      allocateSessionId: Effect.succeed("native-thread-claude-binary-path"),
      open: (input) =>
        Effect.sync(() => {
          executablePaths.push(input.options.pathToClaudeCodeExecutable);
          return {
            messages: Stream.never,
            offer: () => Effect.void,
            setModel: () => Effect.void,
            setPermissionMode: () => Effect.void,
            interrupt: Effect.void,
            close: Effect.void,
          };
        }),
      forkSession: () => Effect.die("unused"),
      subagentLaunchToolUseId: () => Effect.succeed(null),
      assertComplete: Effect.void,
    }),
  );
  const threadId = ThreadId.make("thread-claude-binary-path");
  const runtime = yield* adapter.openSession({
    threadId,
    providerSessionId: ProviderSessionId.make("provider-session-claude-binary-path"),
    modelSelection: CLAUDE_TEST_MODEL_SELECTION,
    runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
  });
  const providerThread = yield* runtime.ensureThread({
    threadId,
    modelSelection: CLAUDE_TEST_MODEL_SELECTION,
    runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
  });
  yield* runtime.startTurn(
    makeClaudeTestTurnInput({
      threadId,
      providerThread,
      now: yield* DateTime.now,
      attemptId: RunAttemptId.make("attempt-claude-binary-path"),
      text: "hello",
      attachments: [],
    }),
  );
  return executablePaths;
});

describe("ClaudeAdapterV2 executable path", () => {
  it.effect("expands ~ in the configured binary path for the SDK", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const executablePaths = yield* captureSdkExecutablePaths("~/bin/claude");

        assert.deepEqual(executablePaths, [path.join(NodeOS.homedir(), "bin", "claude")]);
      }),
    ).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect("follows a bare claude on Windows to the npm package executable", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const npmDir = "C:\\Users\\dev\\AppData\\Roaming\\npm";
        const packageExe = `${npmDir}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
        const executablePaths = yield* captureSdkExecutablePaths("claude").pipe(
          Effect.provideService(HostProcessPlatform, "win32"),
          Effect.provideService(SpawnExecutableResolution, () => `${npmDir}\\claude.cmd`),
          Effect.provideService(ClaudeExecutableFileCheck, (filePath) => filePath === packageExe),
        );

        assert.deepEqual(executablePaths, [packageExe]);
      }),
    ).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );
});

describe("ClaudeAdapterV2 resume compaction", () => {
  it.effect("resolves and cancels the SDK resume dialog through structured runtime input", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-resume-",
        });
        let openedOptions: ClaudeAdapterV2.ClaudeAgentSdkQueryOptions | undefined;
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed("native-thread-claude-resume"),
            open: (input) =>
              Effect.sync(() => {
                openedOptions = input.options;
                return {
                  messages: Stream.never,
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Effect.void,
                };
              }),
            forkSession: () => Effect.die("unused"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-resume");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-claude-resume"),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const now = yield* DateTime.now;
        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-resume"),
            text: "continue",
            attachments: [],
          }),
        );
        const callback = openedOptions?.onUserDialog;
        assert.isFunction(callback);
        const canUseTool = openedOptions?.canUseTool;
        assert.isFunction(canUseTool);
        const ordinaryToolResult = yield* Effect.promise(() =>
          canUseTool!(
            "Bash",
            { command: "pwd" },
            {
              signal: new AbortController().signal,
              toolUseID: "tool-bash-full-access",
              requestId: "request-bash-full-access",
            },
          ),
        );
        assert.deepEqual(ordinaryToolResult, {
          behavior: "allow",
          updatedInput: { command: "pwd" },
          toolUseID: "tool-bash-full-access",
        });
        const longQuestion = `Choose a deployment target: ${"region ".repeat(80)}`;
        const questionRequestEvent = yield* runtime.events.pipe(
          Stream.filter((event) => event.type === "runtime_request.updated"),
          Stream.runHead,
          Effect.forkScoped,
        );
        const questionResult = yield* Effect.promise(() =>
          canUseTool!(
            "AskUserQuestion",
            {
              questions: [
                {
                  header: "Target",
                  question: longQuestion,
                  options: [
                    { label: "Production", description: "Deploy to production." },
                    { label: "Staging", description: "Deploy to staging." },
                  ],
                  multiSelect: true,
                },
              ],
            },
            {
              signal: new AbortController().signal,
              toolUseID: "tool-question-full-access",
              requestId: "request-question-full-access",
            },
          ),
        ).pipe(Effect.forkScoped);
        const questionEvent = yield* Fiber.join(questionRequestEvent);
        assert.isTrue(Option.isSome(questionEvent));
        if (
          Option.isNone(questionEvent) ||
          questionEvent.value.type !== "runtime_request.updated"
        ) {
          return;
        }
        yield* runtime.respondToRuntimeRequest({
          requestId: questionEvent.value.runtimeRequest.id,
          answers: { [longQuestion]: ["Production", "Staging"] },
        });
        assert.deepEqual(yield* Fiber.join(questionResult), {
          behavior: "allow",
          updatedInput: {
            questions: [
              {
                header: "Target",
                question: longQuestion,
                options: [
                  { label: "Production", description: "Deploy to production." },
                  { label: "Staging", description: "Deploy to staging." },
                ],
                multiSelect: true,
              },
            ],
            answers: { [longQuestion]: "Production, Staging" },
          },
          toolUseID: "tool-question-full-access",
        });
        const longPlan = `# Deployment plan\n\n${"Validate every region before promotion.\n".repeat(120)}`;
        const proposedPlanEvent = yield* runtime.events.pipe(
          Stream.filter((event) => event.type === "plan.updated"),
          Stream.runHead,
          Effect.forkScoped,
        );
        const exitPlanResult = yield* Effect.promise(() =>
          canUseTool!(
            "ExitPlanMode",
            { plan: longPlan },
            {
              signal: new AbortController().signal,
              toolUseID: "tool-exit-plan-full-access",
              requestId: "request-exit-plan-full-access",
            },
          ),
        );
        assert.deepEqual(exitPlanResult, {
          behavior: "deny",
          message:
            "The client captured your proposed plan. Stop here and wait for the user's feedback or implementation request in a later turn.",
          toolUseID: "tool-exit-plan-full-access",
        });
        const planEvent = yield* Fiber.join(proposedPlanEvent);
        assert.isTrue(Option.isSome(planEvent));
        if (Option.isSome(planEvent) && planEvent.value.type === "plan.updated") {
          assert.equal(planEvent.value.plan.kind, "proposed_plan");
          if (planEvent.value.plan.kind === "proposed_plan") {
            assert.equal(planEvent.value.plan.markdown, longPlan.trim());
          }
        }
        const requestEvent = yield* runtime.events
          .pipe(
            Stream.filter((event) => event.type === "runtime_request.updated"),
            Stream.runHead,
          )
          .pipe(Effect.forkScoped);
        const controller = new AbortController();
        const dialog = yield* Effect.promise(() =>
          callback!(
            {
              dialogKind: "resume_return",
              payload: { sessionAgeMinutes: 90, estimatedTokens: 120000 },
            },
            { signal: controller.signal, requestId: "dialog-resume-1" },
          ),
        ).pipe(Effect.forkScoped);
        const event = yield* Fiber.join(requestEvent);
        assert.isTrue(Option.isSome(event));
        if (Option.isNone(event) || event.value.type !== "runtime_request.updated") return;
        const question = formatClaudeResumeCompactionQuestion({
          ageMinutes: 90,
          estimatedTokens: 120000,
        });
        yield* runtime.respondToRuntimeRequest({
          requestId: event.value.runtimeRequest.id,
          answers: { [question]: "Compact and continue" },
        });
        assert.deepEqual(yield* Fiber.join(dialog), { behavior: "completed", result: "compact" });

        const cancelledController = new AbortController();
        cancelledController.abort();
        assert.deepEqual(
          yield* Effect.promise(() =>
            callback!(
              {
                dialogKind: "resume_return",
                payload: { sessionAgeMinutes: 90, estimatedTokens: 120000 },
              },
              { signal: cancelledController.signal, requestId: "dialog-resume-2" },
            ),
          ),
          { behavior: "cancelled" },
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );
});

describe("ClaudeAdapterV2 attachments", () => {
  it.effect("forwards images and references generic files on sends and steering", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const path = yield* Path.Path;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-attachments-",
        });
        const offeredMessages: Array<SDKUserMessage> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed("native-thread-claude-attachments"),
            open: () =>
              Effect.succeed({
                messages: Stream.never,
                offer: (message) =>
                  Effect.sync(() => {
                    offeredMessages.push(message);
                  }),
                setModel: () => Effect.void,
                setPermissionMode: () => Effect.void,
                interrupt: Effect.void,
                close: Effect.void,
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-attachments");
        const providerSessionId = ProviderSessionId.make("provider-session-claude-attachments");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const attachment = ChatImageAttachment.make({
          type: "image",
          id: ChatAttachmentId.make(
            "thread-claude-attachments-12345678-1234-1234-1234-123456789abc",
          ),
          name: "diagram.png",
          mimeType: "image/png",
          sizeBytes: 4,
        });
        const document = ChatFileAttachment.make({
          type: "file",
          id: ChatAttachmentId.make(
            "thread-claude-attachments-abcdefab-1234-1234-1234-123456789abc",
          ),
          name: "requirements.pdf",
          mimeType: "application/pdf",
          sizeBytes: 4,
        });
        yield* fileSystem.writeFile(
          path.join(attachmentsDir, attachmentRelativePath(attachment)!),
          Uint8Array.from([1, 2, 3, 4]),
        );
        yield* fileSystem.writeFile(
          path.join(attachmentsDir, attachmentRelativePath(document)!),
          Uint8Array.from([5, 6, 7, 8]),
        );
        const attemptId = RunAttemptId.make("attempt-claude-attachments");
        const now = yield* DateTime.now;

        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId,
            text: "What's in this image?",
            attachments: [attachment, document],
          }),
        );

        const expectedImageBlock = {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/png",
            data: "AQIDBA==",
          },
        } as const;
        const expectedAttachmentPath = path.join(
          attachmentsDir,
          attachmentRelativePath(attachment)!,
        );
        const expectedDocumentPath = path.join(attachmentsDir, attachmentRelativePath(document)!);
        assert.deepEqual(offeredMessages[0]?.message.content, [
          expectedImageBlock,
          {
            type: "text",
            text: `Ultrathink:\nWhat's in this image?\n\n[Attached image "diagram.png" is saved at: ${expectedAttachmentPath}]\n\n[Attached file "requirements.pdf" is saved at: ${expectedDocumentPath}]`,
          },
        ]);

        const providerTurnId = idAllocator.derive.providerTurn({
          driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
          nativeTurnId: `turn:${attemptId}`,
        });
        yield* runtime.steerTurn({
          threadId,
          runId: RunId.make("run-claude-attachments"),
          providerThread,
          providerTurnId,
          message: {
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("message-claude-attachments-steer"),
            text: "Focus on the diagram labels.",
            attachments: [attachment, document],
          },
        });

        assert.equal(offeredMessages[1]?.priority, "now");
        assert.deepEqual(offeredMessages[1]?.message.content, [
          expectedImageBlock,
          {
            type: "text",
            text: `Ultrathink:\nFocus on the diagram labels.\n\n[Attached image "diagram.png" is saved at: ${expectedAttachmentPath}]\n\n[Attached file "requirements.pdf" is saved at: ${expectedDocumentPath}]`,
          },
        ]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("rejects unsupported image types before opening a provider query", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-unsupported-attachment-",
        });
        let openCount = 0;
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed("native-thread-claude-unsupported-attachment"),
            open: () =>
              Effect.sync(() => {
                openCount += 1;
                return {
                  messages: Stream.never,
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Effect.void,
                };
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-unsupported-attachment");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(
            "provider-session-claude-unsupported-attachment",
          ),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const attachment = ChatImageAttachment.make({
          type: "image",
          id: ChatAttachmentId.make(
            "thread-claude-unsupported-12345678-1234-1234-1234-123456789abc",
          ),
          name: "diagram.svg",
          mimeType: "image/svg+xml",
          sizeBytes: 4,
        });
        const now = yield* DateTime.now;

        const error = yield* runtime
          .startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-unsupported-attachment"),
              text: "Inspect this image.",
              attachments: [attachment],
            }),
          )
          .pipe(Effect.flip);

        assert.equal(error._tag, "ProviderAdapterTurnStartError");
        assert.include(String(error.cause), "Unsupported Claude image attachment type");
        assert.equal(openCount, 0);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );
});

describe("ClaudeAdapterV2 native fork", () => {
  it.effect("forks at the source assistant cursor and resumes the forked session", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-fork-attachments-",
        });
        const openedQueries: Array<ClaudeAdapterV2.ClaudeAgentSdkQueryOpenInput> = [];
        const forkCalls: Array<{
          readonly sessionId: string;
          readonly options: unknown;
          readonly threadId: ThreadId;
          readonly providerSessionId: ProviderSessionId;
        }> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed("source-native-session"),
            open: (input) =>
              Effect.sync(() => {
                openedQueries.push(input);
                return {
                  messages: Stream.empty,
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Effect.void,
                };
              }),
            forkSession: (input) =>
              Effect.sync(() => {
                forkCalls.push(input);
                return { sessionId: "forked-native-session" };
              }),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const providerSessionId = ProviderSessionId.make("provider-session-claude-fork");
        const sourceThreadId = ThreadId.make("thread-claude-fork-source");
        const targetThreadId = ThreadId.make("thread-claude-fork-target");
        const runtime = yield* adapter.openSession({
          threadId: sourceThreadId,
          providerSessionId,
          modelSelection: {
            instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
            model: "claude-sonnet-4-6",
          },
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: "/workspace",
          }),
        });
        const sourceProviderThread = yield* runtime.ensureThread({
          threadId: sourceThreadId,
          modelSelection: {
            instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
            model: "claude-sonnet-4-6",
          },
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: "/workspace",
          }),
        });
        const now = yield* DateTime.now;
        const providerTurnId = ProviderTurnId.make("provider-turn-claude-source");
        const forkedProviderThread = yield* runtime.forkThread({
          sourceProviderThread,
          sourceProviderTurns: [
            {
              id: providerTurnId,
              providerThreadId: sourceProviderThread.id,
              nodeId: NodeId.make("node-claude-source"),
              runAttemptId: RunAttemptId.make("run-attempt-claude-source"),
              nativeTurnRef: {
                driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
                nativeId: "assistant-message-cursor",
                strength: "weak",
              },
              ordinal: 1,
              status: "completed",
              startedAt: now,
              completedAt: now,
            },
          ],
          providerTurnId,
          targetThreadId,
        });

        assert.deepEqual(forkCalls, [
          {
            sessionId: "source-native-session",
            options: {
              dir: "/workspace",
              upToMessageId: "assistant-message-cursor",
            },
            threadId: targetThreadId,
            providerSessionId,
          },
        ]);
        assert.equal(forkedProviderThread.nativeThreadRef?.nativeId, "forked-native-session");
        assert.equal(forkedProviderThread.forkedFrom?.providerThreadId, sourceProviderThread.id);
        assert.equal(forkedProviderThread.forkedFrom?.providerTurnId, providerTurnId);

        yield* runtime.startTurn({
          appThread: {
            createdBy: "user",
            creationSource: "web",
            id: targetThreadId,
            projectId: ProjectId.make("project-claude-fork-target"),
            title: "Claude fork target",
            providerInstanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
            modelSelection: {
              instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
              model: "claude-sonnet-4-6",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: forkedProviderThread.id,
            lineage: {
              parentThreadId: sourceThreadId,
              relationshipToParent: "fork",
              rootThreadId: sourceThreadId,
            },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
          threadId: targetThreadId,
          runId: RunId.make("run-claude-fork-target"),
          runOrdinal: 1,
          providerTurnOrdinal: 1,
          attemptId: RunAttemptId.make("run-attempt-claude-fork-target"),
          rootNodeId: NodeId.make("node-claude-fork-target-root"),
          providerThread: forkedProviderThread,
          message: {
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make("message-claude-fork-target"),
            text: "Respond with fork ok",
            attachments: [],
          },
          modelSelection: {
            instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
            model: "claude-sonnet-4-6",
          },
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: "/workspace",
          }),
        });

        assert.equal(openedQueries[0]?.options.resume, "forked-native-session");
        assert.equal(openedQueries[0]?.options.sessionId, undefined);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );
});

describe("ClaudeAdapterV2 native session identity", () => {
  const openTurnWithOrdinal = (providerTurnOrdinal: number, nativeThreadHasTurns?: boolean) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-session-identity-",
        });
        const openedQueries: Array<ClaudeAdapterV2.ClaudeAgentSdkQueryOpenInput> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed("native-session-identity"),
            open: (input) =>
              Effect.sync(() => {
                openedQueries.push(input);
                return {
                  messages: Stream.empty,
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Effect.void,
                };
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-session-identity");
        const providerSessionId = ProviderSessionId.make("provider-session-claude-identity");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const now = yield* DateTime.now;
        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("run-attempt-claude-session-identity"),
            text: "Respond with identity ok",
            attachments: [],
            providerTurnOrdinal,
            ...(nativeThreadHasTurns === undefined ? {} : { nativeThreadHasTurns }),
          }),
        );
        return openedQueries;
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    );

  it.effect("creates the native session on the first provider turn", () =>
    Effect.gen(function* () {
      const openedQueries = yield* openTurnWithOrdinal(1);
      assert.equal(openedQueries.length, 1);
      assert.equal(openedQueries[0]?.options.sessionId, "native-session-identity");
      assert.equal(openedQueries[0]?.options.resume, undefined);
    }),
  );

  it.effect(
    "resumes the native session on a fresh session instance when prior provider turns exist",
    () =>
      Effect.gen(function* () {
        const openedQueries = yield* openTurnWithOrdinal(2);
        assert.equal(openedQueries.length, 1);
        assert.equal(openedQueries[0]?.options.resume, "native-session-identity");
        assert.equal(openedQueries[0]?.options.sessionId, undefined);
      }),
  );

  it.effect("creates a fresh native session despite earlier provider-thread turns", () =>
    Effect.gen(function* () {
      const openedQueries = yield* openTurnWithOrdinal(4, false);
      assert.equal(openedQueries[0]?.options.sessionId, "native-session-identity");
      assert.equal(openedQueries[0]?.options.resume, undefined);
    }),
  );

  const MISSING_NATIVE_ID = "native-session-identity";

  const resumeInClaudeHome = (input: {
    readonly projectsFolder: boolean;
    readonly transcriptFolder?: string;
    readonly nativeThreadHasTurns?: boolean;
    readonly conversationHead?: boolean;
    /** Sets HOME instead of CLAUDE_CONFIG_DIR; "other" names a HOME the CLI would not use. */
    readonly home?: "configDir" | "other";
    /** Runs a turn first; "missing" ends it the way the CLI answers a resume of a gone session. */
    readonly turn?: "ok" | "missing";
    readonly via?: "resume" | "verify";
    readonly unreadableProjects?: boolean;
  }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const root = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-missing-session-",
        });
        const home = input.home === "other" ? path.join(root, ".claude") : root;
        if (input.projectsFolder) {
          yield* fileSystem.makeDirectory(path.join(home, "projects", "-workspace"), {
            recursive: true,
          });
        }
        if (input.transcriptFolder !== undefined) {
          const folder = path.join(home, "projects", input.transcriptFolder);
          yield* fileSystem.makeDirectory(folder, { recursive: true });
          yield* fileSystem.writeFileString(
            path.join(folder, `${MISSING_NATIVE_ID}.jsonl`),
            "{}\n",
          );
        }
        if (input.unreadableProjects === true) {
          const projects = path.join(home, "projects");
          yield* fileSystem.chmod(projects, 0o000);
          yield* Effect.addFinalizer(() => fileSystem.chmod(projects, 0o755).pipe(Effect.ignore));
        }
        const sdkMessages = yield* Queue.unbounded<SDKMessage, Cause.Done>();
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: input.home === "other" ? { HOME: root } : { CLAUDE_CONFIG_DIR: home },
          attachmentsDir: root,
          fileSystem,
          path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          queryRunner: {
            allocateSessionId: Effect.succeed(MISSING_NATIVE_ID),
            open: () =>
              Effect.succeed({
                messages: Stream.fromQueue(sdkMessages),
                offer: () => Effect.void,
                setModel: () => Effect.void,
                setPermissionMode: () => Effect.void,
                interrupt: Effect.void,
                close: Effect.void,
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-missing-session");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-claude-missing-session"),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const created = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread =
          input.conversationHead === true
            ? {
                ...created,
                nativeConversationHeadRef: {
                  driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
                  nativeId: "00000000-0000-4000-8000-000000000301",
                  strength: "strong" as const,
                },
              }
            : created;
        const check = () => {
          const threadInput = {
            providerThread,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
            ...(input.nativeThreadHasTurns === undefined
              ? {}
              : { nativeThreadHasTurns: input.nativeThreadHasTurns }),
          };
          return Effect.result(
            input.via === "verify"
              ? runtime.verifyNativeThread!(threadInput).pipe(Effect.as(providerThread))
              : runtime.resumeThread(threadInput),
          );
        };
        if (input.turn !== undefined) {
          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: created,
              now: yield* DateTime.now,
              attemptId: RunAttemptId.make("attempt-claude-missing-session"),
              text: "Continue",
              attachments: [],
            }),
          );
        }
        if (input.turn === "missing") {
          yield* Queue.offer(sdkMessages, {
            type: "result",
            subtype: "error_during_execution",
            duration_ms: 1,
            duration_api_ms: 0,
            is_error: true,
            num_turns: 0,
            stop_reason: null,
            total_cost_usd: 0,
            usage: {
              input_tokens: 0,
              output_tokens: 0,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
            },
            modelUsage: {},
            permission_denials: [],
            errors: [`No conversation found with session ID: ${MISSING_NATIVE_ID}`],
            uuid: "00000000-0000-4000-8000-000000000302",
            session_id: MISSING_NATIVE_ID,
          } as unknown as SDKMessage);
          // The process exits after its answer; output held for a prompt
          // echo is released then.
          yield* Queue.end(sdkMessages);
          // The turn settles on a forked fiber; the check fails once it has.
          for (let attempt = 0; attempt < 5000; attempt++) {
            const result = yield* check();
            if (result._tag === "Failure") return result;
            yield* Effect.yieldNow;
          }
        }
        return yield* check();
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    );

  it.effect("fails the resume of a native session whose transcript is gone", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({
        projectsFolder: true,
        nativeThreadHasTurns: true,
      });
      assert.equal(result._tag, "Failure");
      if (result._tag === "Failure") {
        assert.equal(result.failure._tag, "ProviderAdapterResumeThreadError");
      }
    }),
  );

  it.effect("checks a native session with a conversation head even without known turns", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({ projectsFolder: true, conversationHead: true });
      assert.equal(result._tag, "Failure");
    }),
  );

  it.effect("verifies a thread the session already loaded", () =>
    Effect.gen(function* () {
      const gone = yield* resumeInClaudeHome({
        projectsFolder: true,
        nativeThreadHasTurns: true,
        via: "verify",
      });
      assert.equal(gone._tag, "Failure");
      if (gone._tag === "Failure") {
        assert.equal(gone.failure._tag, "ProviderAdapterResumeThreadError");
      }
      const present = yield* resumeInClaudeHome({
        projectsFolder: true,
        transcriptFolder: "-workspace",
        nativeThreadHasTurns: true,
        via: "verify",
      });
      assert.equal(present._tag, "Success");
    }),
  );

  it.effect("trusts a native session this process opened", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({
        projectsFolder: true,
        nativeThreadHasTurns: true,
        turn: "ok",
        via: "verify",
      });
      assert.equal(result._tag, "Success");
    }),
  );

  it.effect("checks again once the CLI reports the conversation is gone", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({
        projectsFolder: true,
        nativeThreadHasTurns: true,
        turn: "missing",
        via: "verify",
      });
      assert.equal(result._tag, "Failure");
    }),
  );

  it.effect("resumes a native session whose transcript is under any project folder", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({
        projectsFolder: true,
        transcriptFolder: "-Users-someone-moved-project",
        nativeThreadHasTurns: true,
      });
      assert.equal(result._tag, "Success");
    }),
  );

  it.effect("resumes a native session that has not taken a turn yet", () =>
    Effect.gen(function* () {
      const noTurn = yield* resumeInClaudeHome({
        projectsFolder: true,
        nativeThreadHasTurns: false,
      });
      assert.equal(noTurn._tag, "Success");
      const unknown = yield* resumeInClaudeHome({ projectsFolder: true });
      assert.equal(unknown._tag, "Success");
    }),
  );

  it.effect("resumes when the Claude home is not one the CLI reads", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({
        projectsFolder: true,
        nativeThreadHasTurns: true,
        home: "other",
      });
      assert.equal(result._tag, "Success");
    }),
  );

  // chmod cannot take read access away from a folder on Windows.
  it.effect.skipIf(process.platform === "win32")(
    "resumes when the projects folder cannot be listed",
    () =>
      Effect.gen(function* () {
        const result = yield* resumeInClaudeHome({
          projectsFolder: true,
          nativeThreadHasTurns: true,
          unreadableProjects: true,
        });
        assert.equal(result._tag, "Success");
      }),
  );

  it.effect("resumes when the Claude home has no projects folder to check", () =>
    Effect.gen(function* () {
      const result = yield* resumeInClaudeHome({
        projectsFolder: false,
        nativeThreadHasTurns: true,
      });
      assert.equal(result._tag, "Success");
    }),
  );
});

const encodeJsonString = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

describe("ClaudeAdapterV2 background wake turns", () => {
  const WAKE_NATIVE_SESSION = "native-thread-claude-wake";
  // Background Bash ids and texts follow the claude_background_task_wake
  // recording, so the frames below have the shapes the CLI really sends.
  const WAKE_TASK_ID = "bdqirlcyw";
  const WAKE_TOOL_USE_ID = "toolu_01Rs6JNNf5SqHRxpq5DeJHrW";
  const WAKE_TASK_DESCRIPTION = "Background sleep test";
  const WAKE_SUMMARY = 'Background command "Background sleep test" completed (exit code 0)';
  const WAKE_ASSISTANT_TEXT = "WAKE_DONE";
  const WAKE_RESULT_TEXT = "WAKE_DONE";

  function claudeSdkFrame(frame: unknown): SDKMessage {
    if (
      typeof frame !== "object" ||
      frame === null ||
      typeof Reflect.get(frame, "type") !== "string"
    ) {
      throw new Error("Frame is not a Claude Agent SDK message.");
    }
    return frame as SDKMessage;
  }

  const wakeTaskStarted = claudeSdkFrame({
    type: "system",
    subtype: "task_started",
    task_id: WAKE_TASK_ID,
    tool_use_id: WAKE_TOOL_USE_ID,
    description: WAKE_TASK_DESCRIPTION,
    is_backgrounded: true,
    task_type: "local_bash",
    uuid: "00000000-0000-4000-8000-000000000101",
    session_id: WAKE_NATIVE_SESSION,
  });
  const makeAssistantTextFrame = (input: { readonly uuid: string; readonly text: string }) =>
    claudeSdkFrame({
      type: "assistant",
      message: {
        model: "claude-sonnet-4-6",
        id: `msg_${input.uuid}`,
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: input.text }],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
      parent_tool_use_id: null,
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
    });
  const makeAssistantErrorFrame = (input: {
    readonly uuid: string;
    readonly error:
      | "authentication_failed"
      | "billing_error"
      | "rate_limit"
      | "server_error"
      | undefined;
    readonly parentToolUseId?: string | null;
    readonly text?: string;
  }) =>
    claudeSdkFrame({
      type: "assistant",
      message: {
        model: "claude-sonnet-4-6",
        id: `msg_${input.uuid}`,
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: input.text ?? "Claude could not complete this request." }],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
      parent_tool_use_id: input.parentToolUseId ?? null,
      ...(input.error === undefined ? {} : { error: input.error }),
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
    });
  const makeResultFrame = (input: {
    readonly uuid: string;
    readonly result: string;
    readonly numTurns?: number;
    readonly origin?: { readonly kind: "task-notification" };
    readonly subtype?: string;
    readonly isError?: boolean;
    readonly errors?: ReadonlyArray<string>;
    readonly apiErrorStatus?: number;
    // null omits the field, as the CLI does on a zero-turn result.
    readonly terminalReason?: SDKResultMessage["terminal_reason"] | null;
  }) =>
    claudeSdkFrame({
      type: "result",
      subtype: input.subtype ?? "success",
      duration_ms: 10,
      duration_api_ms: 10,
      is_error: input.isError ?? false,
      num_turns: input.numTurns ?? 1,
      result: input.result,
      stop_reason: "end_turn",
      total_cost_usd: 0,
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
      modelUsage: {},
      permission_denials: [],
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
      ...(input.origin === undefined ? {} : { origin: input.origin }),
      ...(input.errors === undefined ? {} : { errors: input.errors }),
      ...(input.apiErrorStatus === undefined ? {} : { api_error_status: input.apiErrorStatus }),
      ...(input.terminalReason === null
        ? {}
        : { terminal_reason: input.terminalReason ?? "completed" }),
    });
  const turnOneResult = makeResultFrame({
    uuid: "00000000-0000-4000-8000-000000000102",
    result: "Kicked off the build in the background.",
  });
  const wakeNotification = claudeSdkFrame({
    type: "system",
    subtype: "task_notification",
    task_id: WAKE_TASK_ID,
    tool_use_id: WAKE_TOOL_USE_ID,
    status: "completed",
    output_file: `/tmp/claude-replay/tasks/${WAKE_TASK_ID}.output`,
    summary: WAKE_SUMMARY,
    uuid: "00000000-0000-4000-8000-000000000103",
    session_id: WAKE_NATIVE_SESSION,
  });
  const wakeAssistant = makeAssistantTextFrame({
    uuid: "00000000-0000-4000-8000-000000000107",
    text: WAKE_ASSISTANT_TEXT,
  });
  // The CLI opens the wake turn with `init`, seconds before its first output.
  const wakeTurnInit = claudeSdkFrame({
    type: "system",
    subtype: "init",
    uuid: "00000000-0000-4000-8000-000000000110",
    session_id: WAKE_NATIVE_SESSION,
  });
  const wakeResult = makeResultFrame({
    uuid: "00000000-0000-4000-8000-000000000104",
    result: WAKE_RESULT_TEXT,
    origin: { kind: "task-notification" },
  });
  const STALE_TASK_NOTIFICATION_RESULT_TEXT =
    "Stale task-notification origin text that must not appear.";
  // Shape seen live after interrupt recovery: zero turns, no terminal_reason.
  const staleTaskNotificationResult = makeResultFrame({
    uuid: "00000000-0000-4000-8000-000000000106",
    result: STALE_TASK_NOTIFICATION_RESULT_TEXT,
    numTurns: 0,
    origin: { kind: "task-notification" },
    terminalReason: null,
  });

  const awaitUntil = (predicate: () => boolean, label: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      for (let attempt = 0; attempt < 5000; attempt++) {
        if (predicate()) {
          return;
        }
        yield* Effect.yieldNow;
      }
      return yield* Effect.die(`Timed out waiting for ${label}.`);
    });

  const makeWakeHarnessWithOptions = (options?: {
    readonly settings?: ClaudeSettings;
    readonly close?: (sdkMessages: Queue.Queue<SDKMessage>) => Effect.Effect<void>;
    readonly interrupt?: Effect.Effect<void, ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError>;
    readonly rememberProcessTree?: Effect.Effect<void>;
    readonly endProcessTree?: Effect.Effect<void>;
    readonly environment?: NodeJS.ProcessEnv;
    readonly browserExtensionPairingFile?: string;
    /** The mode the CLI reports after setPermissionMode; nothing by default (older CLIs). */
    readonly appliedPermissionMode?: (requested: string) => PermissionMode | void;
  }) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "studio-claude-v2-wake-",
      });
      let openCount = 0;
      const sdkMessages = yield* Queue.unbounded<SDKMessage>();
      const processedMessages = new WeakMap<SDKMessage, Deferred.Deferred<void>>();
      const offerAndWait = Effect.fnUntraced(function* (message: SDKMessage) {
        const processed = yield* Deferred.make<void>();
        processedMessages.set(message, processed);
        yield* Queue.offer(sdkMessages, message);
        yield* Deferred.await(processed);
      });
      const offeredMessages: Array<SDKUserMessage> = [];
      const permissionModeChanges: Array<string> = [];
      const continuationRequests: Array<ProviderContinuationRequest> = [];
      const promptSuggestionOffers: Array<PromptSuggestionOffer> = [];
      const promptSuggestionsWanted = { current: true };
      const terminalReceipts =
        yield* Queue.unbounded<Extract<ProviderAdapterV2Event, { type: "turn.terminal" }>>();
      const providerThreadReceipts =
        yield* Queue.unbounded<
          Extract<ProviderAdapterV2Event, { type: "provider_thread.updated" }>
        >();
      const systemNoticeReceipts =
        yield* Queue.unbounded<Extract<ProviderAdapterV2Event, { type: "turn_item.updated" }>>();
      let openedOptions: ClaudeAdapterV2.ClaudeAgentSdkQueryOptions | undefined;
      const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
        instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
        settings: options?.settings ?? DEFAULT_CLAUDE_SETTINGS,
        environment: options?.environment ?? {},
        attachmentsDir,
        ...(options?.browserExtensionPairingFile === undefined
          ? {}
          : { browserExtensionPairingFile: options.browserExtensionPairingFile }),
        fileSystem,
        path: yield* Path.Path,
        crypto: yield* Crypto.Crypto,
        idAllocator,
        continuationRequests: {
          offer: (request) =>
            Effect.sync(() => {
              continuationRequests.push(request);
            }),
        },
        promptSuggestions: {
          offer: (offer) =>
            Effect.sync(() => {
              promptSuggestionOffers.push(offer);
            }),
          wanted: Effect.sync(() => promptSuggestionsWanted.current),
        },
        queryRunner: {
          allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
          open: (input) =>
            Effect.sync(() => {
              openedOptions = input.options;
              openCount += 1;
              return {
                messages: Stream.fromQueue(sdkMessages).pipe(
                  Stream.flatMap((message) =>
                    Stream.make(message).pipe(
                      // The next pull happens after runForEach finishes handling this frame.
                      Stream.concat(
                        Stream.fromEffect(
                          Effect.suspend(() => {
                            const processed = processedMessages.get(message);
                            return processed === undefined
                              ? Effect.void
                              : Deferred.succeed(processed, undefined);
                          }),
                        ).pipe(Stream.drain),
                      ),
                    ),
                  ),
                ),
                offer: (message) =>
                  Effect.sync(() => {
                    offeredMessages.push(message);
                  }),
                setModel: () => Effect.void,
                setPermissionMode: (mode) =>
                  Effect.sync(() => {
                    permissionModeChanges.push(mode);
                    return options?.appliedPermissionMode?.(mode);
                  }),
                interrupt: options?.interrupt ?? Effect.void,
                close: options?.close?.(sdkMessages) ?? Effect.void,
                ...(options?.rememberProcessTree === undefined
                  ? {}
                  : { rememberProcessTree: options.rememberProcessTree }),
                ...(options?.endProcessTree === undefined
                  ? {}
                  : { endProcessTree: options.endProcessTree }),
              };
            }),
          forkSession: () => Effect.die("unused forkSession"),
          subagentLaunchToolUseId: () => Effect.succeed(null),
          assertComplete: Effect.void,
        },
      });
      const threadId = ThreadId.make("thread-claude-wake");
      const runtime = yield* adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("provider-session-claude-wake"),
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
      });
      const providerThread = yield* runtime.ensureThread({
        threadId,
        modelSelection: CLAUDE_TEST_MODEL_SELECTION,
        runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
      });
      const events: Array<ProviderAdapterV2Event> = [];
      yield* runtime.events.pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            events.push(event);
            if (event.type === "turn.terminal") {
              yield* Queue.offer(terminalReceipts, event);
            }
            if (event.type === "provider_thread.updated") {
              yield* Queue.offer(providerThreadReceipts, event);
            }
            if (event.type === "turn_item.updated" && event.turnItem.type === "system_notice") {
              yield* Queue.offer(systemNoticeReceipts, event);
            }
          }),
        ),
        Effect.forkScoped,
      );
      if (runtime.hasPendingBackgroundWork === undefined) {
        throw new Error("Claude adapter runtime must expose hasPendingBackgroundWork.");
      }
      const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
      const terminalEvents = () =>
        events.filter(
          (event): event is Extract<ProviderAdapterV2Event, { type: "turn.terminal" }> =>
            event.type === "turn.terminal",
        );
      return {
        runtime,
        providerThread,
        threadId,
        sdkMessages,
        offerAndWait,
        offeredMessages,
        permissionModeChanges,
        continuationRequests,
        promptSuggestionOffers,
        promptSuggestionsWanted,
        events,
        terminalReceipts,
        providerThreadReceipts,
        systemNoticeReceipts,
        getOpenedOptions: () => openedOptions,
        getOpenCount: () => openCount,
        terminalEvents,
        hasPendingBackgroundWork,
      };
    });
  const makeWakeHarness = makeWakeHarnessWithOptions();

  it.effect("asks for prompt suggestions and offers the one after result for that run", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const input = makeClaudeTestTurnInput({
        threadId: harness.threadId,
        providerThread: harness.providerThread,
        now: yield* DateTime.now,
        attemptId: RunAttemptId.make("prompt-suggestion"),
        text: "Fix the build",
        attachments: [],
      });
      yield* harness.runtime.startTurn(input);
      assert.equal(harness.getOpenedOptions()?.promptSuggestions, true);
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({ uuid: "suggestion-terminal", result: "Fixed" }),
      );
      yield* Queue.take(harness.terminalReceipts);
      yield* harness.offerAndWait(
        claudeSdkFrame({
          type: "prompt_suggestion",
          suggestion: "run the tests",
          uuid: "suggestion-after-result",
          session_id: WAKE_NATIVE_SESSION,
        }),
      );
      // One per finished turn: a repeat has nothing left to attach to.
      yield* harness.offerAndWait(
        claudeSdkFrame({
          type: "prompt_suggestion",
          suggestion: "again",
          uuid: "suggestion-repeat",
          session_id: WAKE_NATIVE_SESSION,
        }),
      );
      assert.deepEqual(harness.promptSuggestionOffers, [
        { threadId: harness.threadId, runId: input.runId, text: "run the tests" },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect("does not ask for prompt suggestions when the setting is off", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      harness.promptSuggestionsWanted.current = false;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId: RunAttemptId.make("prompt-suggestion-off"),
          text: "Fix the build",
          attachments: [],
        }),
      );
      assert.equal(harness.getOpenedOptions()?.promptSuggestions, undefined);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([
    { name: "paired and preferred", paired: true, prefer: undefined, browser: true, hidden: true },
    { name: "paired, switch off", paired: true, prefer: false, browser: true, hidden: false },
    {
      name: "code shown but never connected",
      paired: false,
      prefer: true,
      browser: true,
      hidden: false,
    },
    { name: "no pairing file", paired: null, prefer: true, browser: true, hidden: false },
    // Without SpecWithCode's chrome_* tools the thread keeps Claude in Chrome.
    {
      name: "paired, browser access off",
      paired: true,
      prefer: true,
      browser: false,
      hidden: false,
    },
    { name: "paired, no studio MCP", paired: true, prefer: true, browser: null, hidden: false },
  ] as const)("hides Claude in Chrome only when SpecWithCode Browser is paired ($name)", (c) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const stateDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-pairing-" });
      const pairingFile = path.join(stateDir, "pairing.json");
      if (c.paired !== null)
        yield* fileSystem.writeFileString(
          pairingFile,
          JSON.stringify({
            token: "t".repeat(43),
            ...(c.paired ? { connectedAt: "2026-10-23T12:00:00.000Z" } : {}),
          }),
        );
      const harness = yield* makeWakeHarnessWithOptions({
        browserExtensionPairingFile: pairingFile,
      });
      if (c.browser !== null) {
        McpProviderSession.setMcpProviderSession({
          environmentId: EnvironmentId.make(`environment-${harness.threadId}`),
          threadId: harness.threadId,
          providerSessionId: `mcp-session-${harness.threadId}`,
          providerInstanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          endpoint: "http://127.0.0.1:43123/mcp",
          authorizationHeader: "Bearer secret-claude-token",
          browserToolsAvailable: c.browser,
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => McpProviderSession.clearMcpProviderSession(harness.threadId)),
        );
      }
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId: RunAttemptId.make("chrome-routing"),
          text: "Hello",
          attachments: [],
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            ...CLAUDE_TEST_RUNTIME_POLICY,
            ...(c.prefer === undefined ? {} : { preferSpecWithCodeBrowser: c.prefer }),
          }),
        }),
      );
      const extraArgs = harness.getOpenedOptions()?.extraArgs ?? {};
      assert.equal(Object.hasOwn(extraArgs, "no-chrome"), c.hidden);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect("starts Claude Code with its thread's SpecWeave variables over inherited ones", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarnessWithOptions({
        environment: {
          SPECWEAVE_STUDIO_THREAD_ID: "thread-of-the-server",
          SPECWEAVE_TOOL: "codex",
          SPECWEAVE_MODEL: "gpt-5",
        },
      });
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId: RunAttemptId.make("specweave-environment"),
          text: "Hello",
          attachments: [],
        }),
      );
      const options = harness.getOpenedOptions();
      assert.include(options?.env, {
        SPECWEAVE_STUDIO_THREAD_ID: harness.threadId,
        SPECWEAVE_TOOL: "claude",
        SPECWEAVE_MODEL: options?.model,
      });
      assert.equal(options?.model, "claude-sonnet-4-6");
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([
    { isError: false, title: "Check weather" },
    { isError: true, title: "Check weather" },
    { isError: false, title: undefined },
  ])("keeps late MCP display metadata with %j", ({ isError, title }) =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId: RunAttemptId.make("mcp-presentation"),
          text: "Check the weather",
          attachments: [],
        }),
      );
      const toolName = "mcp__weather__get_weather";
      const id = "weather-call";
      yield* Effect.promise(() =>
        harness.getOpenedOptions()!.canUseTool!(
          toolName,
          { city: "Berlin" },
          {
            signal: new AbortController().signal,
            toolUseID: id,
            requestId: "weather-request",
          },
        ),
      );
      yield* harness.offerAndWait(
        claudeSdkFrame({
          type: "assistant",
          uuid: "weather-assistant",
          session_id: WAKE_NATIVE_SESSION,
          parent_tool_use_id: null,
          message: {
            id: "weather-message",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-6",
            content: [{ type: "tool_use", id, name: toolName, input: { city: "Berlin" } }],
          },
          tool_use_meta: [
            {
              id,
              display_name: title,
              server_display_name: "Weather",
              icon_url: "https://example.com/weather.png",
            },
          ],
        }),
      );
      yield* harness.offerAndWait(
        claudeSdkFrame({
          type: "user",
          uuid: "weather-result",
          session_id: WAKE_NATIVE_SESSION,
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: id,
                content: "Weather result",
                is_error: isError,
              },
            ],
          },
        }),
      );
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({ uuid: "weather-terminal", result: "Weather checked" }),
      );
      yield* Queue.take(harness.terminalReceipts);
      const items = harness.events.flatMap((event) =>
        event.type === "turn_item.updated" && event.turnItem.type === "dynamic_tool"
          ? [event.turnItem]
          : [],
      );
      assert.deepEqual(
        items.map((item) => item.status),
        ["running", "running", isError ? "failed" : "completed"],
      );
      assert.isNull(items[0]?.title);
      for (const item of items.slice(1)) {
        assert.equal(item.title, title ?? "get weather");
        assert.deepEqual(item.toolIcon, {
          _tag: "themed-logo",
          logoUrl: "https://example.com/weather.png",
        });
        assert.deepEqual(item.toolSource, {
          key: "mcp:weather",
          name: "Weather",
          kind: "integration",
          icon: { _tag: "themed-logo", logoUrl: "https://example.com/weather.png" },
        });
        assert.deepEqual(item.input, { city: "Berlin" });
      }
      assert.equal(new Set(items.map((item) => item.id)).size, 1);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  const advisorPolicy = (contextLimit: number) =>
    ProviderAdapterV2RuntimePolicy.make({
      ...CLAUDE_TEST_RUNTIME_POLICY,
      claudeAdvisor: { kind: "model", model: "claude-fable-5-2", contextLimit },
    });
  const advisorFrame = (input: {
    readonly uuid: string;
    readonly content?: unknown;
    readonly inputTokens?: number;
    readonly cacheCreationInputTokens?: number;
    readonly cacheReadInputTokens?: number;
    /** The model Claude reports in `usage.iterations` for the advisor's answer. */
    readonly answeredBy?: string;
  }) =>
    claudeSdkFrame({
      type: "assistant",
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
      parent_tool_use_id: null,
      message: {
        id: `msg_${input.uuid}`,
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-6",
        content:
          input.content === undefined
            ? [{ type: "text", text: "Done" }]
            : [
                {
                  type: "server_tool_use",
                  id: `advisor-${input.uuid}`,
                  name: "advisor",
                  input: {},
                },
                {
                  type: "advisor_tool_result",
                  tool_use_id: `advisor-${input.uuid}`,
                  content: input.content,
                },
              ],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: input.inputTokens ?? 1,
          output_tokens: 1,
          cache_creation_input_tokens: input.cacheCreationInputTokens ?? 0,
          cache_read_input_tokens: input.cacheReadInputTokens ?? 0,
          ...(input.answeredBy === undefined
            ? {}
            : {
                iterations: [
                  { type: "message", input_tokens: 1, output_tokens: 1 },
                  { type: "advisor_message", model: input.answeredBy, output_tokens: 1 },
                ],
              }),
        },
      },
    });

  it.effect.each([
    {
      name: "in pass-through, where the app passed no advisor",
      policy: CLAUDE_TEST_RUNTIME_POLICY,
      answeredBy: "claude-fable-5-2",
      title: "Asked the advisor (claude-fable-5-2) from Claude's settings",
    },
    {
      name: "over the model the app passed",
      policy: advisorPolicy(100_000),
      answeredBy: "claude-opus-5-5",
      title: "Asked the advisor (claude-opus-5-5)",
    },
    {
      name: "and says nothing when neither names one",
      policy: CLAUDE_TEST_RUNTIME_POLICY,
      answeredBy: undefined,
      title: "Asked the advisor",
    },
  ])(
    "names the model Claude reports for its advisor's answer $name",
    ({ policy, answeredBy, title }) =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("claude-advisor-usage"),
            text: "Plan the change",
            attachments: [],
            runtimePolicy: policy,
          }),
        );
        yield* harness.offerAndWait(
          advisorFrame({
            uuid: "advisor-usage",
            content: { type: "advisor_result", text: "Fine.", stop_reason: "end_turn" },
            ...(answeredBy === undefined ? {} : { answeredBy }),
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "advisor-usage-terminal", result: "Planned" }),
        );
        yield* Queue.take(harness.terminalReceipts);
        const items = harness.events.flatMap((event) =>
          event.type === "turn_item.updated" && event.turnItem.type === "dynamic_tool"
            ? [event.turnItem]
            : [],
        );
        assert.isAbove(items.length, 0);
        for (const item of items) assert.equal(item.title, title);
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([
    {
      content: {
        type: "advisor_result",
        text: "Check the migration first.",
        stop_reason: "end_turn",
      },
      output: "Check the migration first.",
      status: "completed",
    },
    {
      content: {
        type: "advisor_redacted_result",
        encrypted_content: "opaque",
        stop_reason: "end_turn",
      },
      output: "Advice applied (hidden by Claude)",
      status: "completed",
    },
    {
      content: { type: "advisor_tool_result_error", error_code: "overloaded" },
      output: "Advisor unavailable (overloaded)",
      status: "failed",
    },
  ])("stores a consult of Claude's own advisor readably: $output", ({ content, output, status }) =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId: RunAttemptId.make("claude-advisor-item"),
          text: "Plan the change",
          attachments: [],
          runtimePolicy: advisorPolicy(100_000),
        }),
      );
      assert.include(harness.getOpenedOptions()?.settings, { advisorModel: "claude-fable-5-2" });
      yield* harness.offerAndWait(advisorFrame({ uuid: "advisor-consult", content }));
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({ uuid: "advisor-terminal", result: "Planned" }),
      );
      yield* Queue.take(harness.terminalReceipts);
      const items = harness.events.flatMap((event) =>
        event.type === "turn_item.updated" && event.turnItem.type === "dynamic_tool"
          ? [event.turnItem]
          : [],
      );
      const last = items.at(-1);
      assert.equal(last?.toolName, "advisor");
      assert.equal(last?.status, status);
      assert.equal(last?.output, output);
      for (const item of items) assert.equal(item.title, "Asked the advisor (claude-fable-5-2)");
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect(
    "keeps Claude's advisor while the prompt cache is warm and moves it once the cache expires",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const turn = (ordinal: number) =>
            Effect.gen(function* () {
              return makeClaudeTestTurnInput({
                threadId: harness.threadId,
                providerThread: harness.providerThread,
                now: yield* DateTime.now,
                attemptId: RunAttemptId.make(`claude-advisor-route:${ordinal}`),
                text: `Request ${ordinal}`,
                attachments: [],
                providerTurnOrdinal: ordinal,
                runtimePolicy: advisorPolicy(1_000),
              });
            });
          const finish = (
            ordinal: number,
            tokens: {
              readonly inputTokens?: number;
              readonly cacheCreationInputTokens?: number;
              readonly cacheReadInputTokens?: number;
            },
          ) =>
            Effect.gen(function* () {
              yield* harness.offerAndWait(
                advisorFrame({ uuid: `advisor-route-${ordinal}`, ...tokens }),
              );
              yield* Queue.offer(
                harness.sdkMessages,
                makeResultFrame({ uuid: `advisor-route-result-${ordinal}`, result: "ok" }),
              );
              yield* Queue.take(harness.terminalReceipts);
            });
          const builtIn = (options: ReturnType<typeof harness.getOpenedOptions>) => {
            assert.include(options?.settings, { advisorModel: "claude-fable-5-2" });
            assert.notProperty(options?.env, CLAUDE_DISABLE_ADVISOR_ENV);
          };
          const studio = (options: ReturnType<typeof harness.getOpenedOptions>) => {
            assert.notProperty(options?.settings, "advisorModel");
            assert.equal(options?.env?.[CLAUDE_DISABLE_ADVISOR_ENV], "1");
          };

          yield* harness.runtime.startTurn(yield* turn(1));
          const first = harness.getOpenedOptions();
          builtIn(first);
          yield* finish(1, { inputTokens: 100, cacheCreationInputTokens: 200 });
          // An unchanged value keeps the process.
          yield* harness.runtime.startTurn(yield* turn(2));
          assert.strictEqual(harness.getOpenedOptions(), first);
          // The context passes the limit during the turn with real prompt cache reads; the process keeps its advisor.
          yield* finish(2, { inputTokens: 200, cacheReadInputTokens: 1_000 });
          assert.strictEqual(harness.getOpenedOptions(), first);

          // While the 1-hour prompt cache is still warm, the next turn keeps the
          // live process and its built-in advisor so the tool list does not bust cache.
          yield* TestClock.adjust("20 minutes");
          yield* harness.runtime.startTurn(yield* turn(3));
          assert.strictEqual(harness.getOpenedOptions(), first);
          builtIn(harness.getOpenedOptions());
          yield* finish(3, { inputTokens: 200, cacheReadInputTokens: 1_100 });

          // Once the 1-hour prompt cache expires, the next turn opens on the app's advisor.
          yield* TestClock.adjust("61 minutes");
          yield* harness.runtime.startTurn(yield* turn(4));
          const fourth = harness.getOpenedOptions();
          assert.notStrictEqual(fourth, first);
          studio(fourth);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect(
    "moves Claude's advisor immediately when prior turns had zero prompt cache activity",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const turn = (ordinal: number) =>
            Effect.gen(function* () {
              return makeClaudeTestTurnInput({
                threadId: harness.threadId,
                providerThread: harness.providerThread,
                now: yield* DateTime.now,
                attemptId: RunAttemptId.make(`claude-advisor-uncached:${ordinal}`),
                text: `Request ${ordinal}`,
                attachments: [],
                providerTurnOrdinal: ordinal,
                runtimePolicy: advisorPolicy(1_000),
              });
            });

          yield* harness.runtime.startTurn(yield* turn(1));
          const first = harness.getOpenedOptions();
          assert.include(first?.settings, { advisorModel: "claude-fable-5-2" });
          // Uncached response above the context limit (zero cache read and write tokens).
          yield* harness.offerAndWait(
            advisorFrame({
              uuid: "advisor-uncached-1",
              inputTokens: 1_200,
              cacheCreationInputTokens: 0,
              cacheReadInputTokens: 0,
            }),
          );
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({ uuid: "advisor-uncached-result-1", result: "ok" }),
          );
          yield* Queue.take(harness.terminalReceipts);

          // Even 1 minute later, with no warm cache to protect, the next turn switches to Studio.
          yield* TestClock.adjust("1 minute");
          yield* harness.runtime.startTurn(yield* turn(2));
          const second = harness.getOpenedOptions();
          assert.notStrictEqual(second, first);
          assert.notProperty(second?.settings, "advisorModel");
          assert.equal(second?.env?.[CLAUDE_DISABLE_ADVISOR_ENV], "1");
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect(
    "clears warm advisor route and cache state when a checkpoint rollback rewinds the thread",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarnessWithOptions({
            close: (sdkMessages) => Queue.shutdown(sdkMessages),
          });
          const now = yield* DateTime.now;
          const turn = (ordinal: number, providerThread = harness.providerThread) =>
            Effect.gen(function* () {
              return makeClaudeTestTurnInput({
                threadId: harness.threadId,
                providerThread,
                now: yield* DateTime.now,
                attemptId: RunAttemptId.make(`claude-advisor-rollback:${ordinal}`),
                text: `Request ${ordinal}`,
                attachments: [],
                providerTurnOrdinal: ordinal,
                runtimePolicy: advisorPolicy(1_000),
              });
            });

          // Turn 1 starts below the limit -> built-in, warms the prompt cache and ends above the limit.
          yield* harness.runtime.startTurn(yield* turn(1));
          const first = harness.getOpenedOptions();
          assert.include(first?.settings, { advisorModel: "claude-fable-5-2" });
          yield* harness.offerAndWait(
            advisorFrame({
              uuid: "advisor-rollback-1",
              inputTokens: 200,
              cacheCreationInputTokens: 1_500,
            }),
          );
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({ uuid: "advisor-rollback-result-1", result: "ok" }),
          );
          yield* Queue.take(harness.terminalReceipts);

          // Roll back to turn 1 on the same nativeThreadId.
          const rollbackTurn = {
            id: ProviderTurnId.make("provider-turn-advisor-rollback"),
            providerThreadId: harness.providerThread.id,
            nodeId: NodeId.make("node-advisor-rollback"),
            runAttemptId: RunAttemptId.make("run-attempt-advisor-rollback"),
            nativeTurnRef: {
              driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
              nativeId: "advisor-rollback-1",
              strength: "weak" as const,
            },
            ordinal: 1,
            status: "completed" as const,
            startedAt: now,
            completedAt: now,
          };
          const rolledBack = yield* harness.runtime.rollbackThread({
            providerThread: harness.providerThread,
            providerThreadTurns: [rollbackTurn],
            target: {
              type: "provider_turn",
              checkpointId: CheckpointId.make("checkpoint-advisor-rollback"),
              appRunOrdinal: 1,
              providerTurn: rollbackTurn,
            },
          });

          // Even 1 minute later, rollback cleared the warm built-in route and cache
          // timestamp, so a turn whose context is above the limit opens on Studio
          // instead of latching onto the discarded tail's warm built-in route.
          yield* TestClock.adjust("1 minute");
          yield* harness.runtime.startTurn(
            yield* turn(2, {
              ...rolledBack.providerThread,
              contextUsage: { usedTokens: NonNegativeInt.make(1_500) },
            }),
          );
          const afterRollback = harness.getOpenedOptions();
          assert.notProperty(afterRollback?.settings, "advisorModel");
          assert.equal(afterRollback?.env?.[CLAUDE_DISABLE_ADVISOR_ENV], "1");
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("uses the 5-minute prompt cache TTL on advisor-purpose threads", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const base = makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId: RunAttemptId.make("claude-advisor-ttl"),
          text: "Review this design",
          attachments: [],
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "approval-required",
            interactionMode: "default",
            cwd: "/workspace",
            approvalPolicy: "never",
            sandboxPolicy: {
              type: "readOnly",
              access: { type: "fullAccess" },
              networkAccess: false,
            },
            claudeAdvisor: { kind: "disable" },
          }),
        });
        yield* harness.runtime.startTurn({
          ...base,
          appThread: { ...base.appThread, purpose: "advisor" },
        });
        const opened = harness.getOpenedOptions();
        assert.equal(opened?.env?.CLAUDE_CODE_PROMPT_CACHE_TTL, "5m");
        assert.equal(opened?.env?.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
        assert.include(opened?.tools as ReadonlyArray<string>, "ToolSearch");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect(
    "reuses a background shell's query for omitted and explicit Normal, and makes Fast wait",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const now = yield* DateTime.now;
          const normal = {
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            model: "claude-opus-5-5",
          } satisfies ModelSelection;
          const turn = (ordinal: number, modelSelection: ModelSelection) =>
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make(`attempt-normal-background:${ordinal}`),
              text: `Request ${ordinal}`,
              attachments: [],
              providerTurnOrdinal: ordinal,
              modelSelection,
            });
          yield* harness.runtime.startTurn(turn(1, normal));
          const originalOptions = harness.getOpenedOptions();
          yield* harness.offerAndWait(wakeTaskStarted);
          yield* harness.offerAndWait(turnOneResult);
          yield* Queue.take(harness.terminalReceipts);
          assert.isTrue(yield* harness.hasPendingBackgroundWork);

          yield* harness.runtime.startTurn(
            turn(2, {
              ...normal,
              options: [{ id: "fastMode", value: false }],
            }),
          );
          assert.strictEqual(harness.getOpenedOptions(), originalOptions);
          assert.lengthOf(harness.offeredMessages, 2);
          yield* harness.offerAndWait(turnOneResult);
          yield* Queue.take(harness.terminalReceipts);

          yield* harness.runtime.startTurn(
            turn(3, {
              ...normal,
              options: [{ id: "fastMode", value: true }],
            }),
          );
          const notice = yield* Queue.take(harness.systemNoticeReceipts);
          assert.equal(
            notice.turnItem.type === "system_notice" ? notice.turnItem.message : null,
            'Fast mode on applies when command "Background sleep test" finishes.',
          );
          assert.strictEqual(harness.getOpenedOptions(), originalOptions);
          assert.lengthOf(harness.offeredMessages, 3);
          assert.isTrue(yield* harness.hasPendingBackgroundWork);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("saves an effort change made during background work and applies it afterwards", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const selection = (effort: string) =>
          ({
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            model: "claude-opus-5-5",
            options: [{ id: "effort", value: effort }],
          }) satisfies ModelSelection;
        const turn = (ordinal: number, effort: string) =>
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-effort-waits:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
            modelSelection: selection(effort),
          });
        const notices = () =>
          harness.events.flatMap((event) =>
            event.type === "turn_item.updated" && event.turnItem.type === "system_notice"
              ? [event.turnItem.message]
              : [],
          );
        yield* harness.runtime.startTurn(turn(1, "high"));
        const originalOptions = harness.getOpenedOptions();
        yield* harness.offerAndWait(wakeTaskStarted);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // The turn starts on the running process; nothing fails.
        yield* harness.runtime.startTurn(turn(2, "xhigh"));
        yield* Queue.take(harness.systemNoticeReceipts);
        assert.deepEqual(notices(), [
          'Effort xhigh applies when command "Background sleep test" finishes.',
        ]);
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        assert.lengthOf(harness.offeredMessages, 2);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // The same pending choice is announced once.
        yield* harness.runtime.startTurn(turn(3, "xhigh"));
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.lengthOf(notices(), 1);

        // Once the background work ends, the next prompt runs at the saved effort.
        yield* harness.offerAndWait(wakeNotification);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
        yield* harness.runtime.startTurn(turn(4, "xhigh"));
        const reopened = harness.getOpenedOptions();
        assert.notStrictEqual(reopened, originalOptions);
        assert.equal(originalOptions?.effort, "high");
        assert.equal(reopened?.effort, "xhigh");
        assert.lengthOf(notices(), 1);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("keeps the opened effort keyword on a turn whose selection waits", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const turn = (ordinal: number, effort: string) =>
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-keyword-waits:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
            modelSelection: {
              instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
              model: "claude-opus-5-5",
              options: [{ id: "effort", value: effort }],
            },
          });
        const prompt = (index: number) =>
          JSON.stringify(harness.offeredMessages[index]?.message.content);
        yield* harness.runtime.startTurn(turn(1, "low"));
        const originalOptions = harness.getOpenedOptions();
        yield* harness.offerAndWait(wakeTaskStarted);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.notInclude(prompt(0), "Ultrathink:");

        // The note says the choice waits, so its keyword waits with it.
        yield* harness.runtime.startTurn(turn(2, "ultrathink"));
        yield* Queue.take(harness.systemNoticeReceipts);
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        assert.notInclude(prompt(1), "Ultrathink:");
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);

        yield* harness.offerAndWait(wakeNotification);
        yield* harness.runtime.startTurn(turn(3, "ultrathink"));
        assert.notStrictEqual(harness.getOpenedOptions(), originalOptions);
        assert.include(prompt(2), "Ultrathink:");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("keeps a background worker's launch context when saved rules change", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const normal = {
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          model: "claude-opus-5-5",
        } satisfies ModelSelection;
        const turn = (
          ordinal: number,
          rules: { readonly agentInstructions?: string; readonly claudeWorkflowMode?: "automatic" },
          modelSelection: ModelSelection = normal,
        ) =>
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-saved-rules:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
            modelSelection,
            runtimePolicy: { ...CLAUDE_TEST_RUNTIME_POLICY, ...rules },
          });
        yield* harness.runtime.startTurn(turn(1, { agentInstructions: "Original rules" }));
        const originalOptions = harness.getOpenedOptions();
        yield* harness.offerAndWait(wakeTaskStarted);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // A Settings > Agents edit changes the resolved rules for every thread.
        yield* harness.runtime.startTurn(
          turn(2, { agentInstructions: "Edited rules", claudeWorkflowMode: "automatic" }),
        );
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        assert.lengthOf(harness.offeredMessages, 2);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // A model option change waits too: the process and its work stay.
        yield* harness.runtime.startTurn(
          turn(
            3,
            { agentInstructions: "Edited rules" },
            { ...normal, options: [{ id: "fastMode", value: true }] },
          ),
        );
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        assert.lengthOf(harness.offeredMessages, 3);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("refuses to reuse a background worker's process after it becomes coordinator", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const turn = (ordinal: number, isCoordinator: boolean) =>
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-role-change:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
            modelSelection: {
              instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
              model: "claude-opus-5-5",
            },
            runtimePolicy: { ...CLAUDE_TEST_RUNTIME_POLICY, isCoordinator },
          });
        yield* harness.runtime.startTurn(turn(1, false));
        const workerOptions = harness.getOpenedOptions();
        assert.notInclude(workerOptions?.disallowedTools ?? [], "Bash");
        yield* harness.offerAndWait(wakeTaskStarted);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // The thread became its project's coordinator while a background
        // shell runs: the worker process (native tools, worker prompt) must
        // not take the coordinator's turn.
        const promoted = yield* harness.runtime.startTurn(turn(2, true)).pipe(Effect.flip);
        assert.instanceOf(
          promoted.cause,
          ClaudeAdapterV2.ClaudeBackgroundWorkBlocksQueryReplacementError,
        );
        assert.strictEqual(harness.getOpenedOptions(), workerOptions);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // Once the work ends, the next turn opens a coordinator process.
        yield* harness.offerAndWait(wakeNotification);
        yield* harness.runtime.startTurn(turn(3, true));
        const coordinatorOptions = harness.getOpenedOptions();
        assert.notStrictEqual(coordinatorOptions, workerOptions);
        assert.include(coordinatorOptions?.disallowedTools ?? [], "Bash");
        assert.include(coordinatorOptions?.disallowedTools ?? [], "Workflow");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("keeps a background worker's process when project folders are only added", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const normal = {
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          model: "claude-opus-5-5",
        } satisfies ModelSelection;
        const turn = (
          ordinal: number,
          projectAdditionalDirectories: ReadonlyArray<string>,
          modelSelection: ModelSelection = normal,
        ) => ({
          ...makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-added-folders:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
            modelSelection,
          }),
          projectAdditionalDirectories,
        });
        yield* harness.runtime.startTurn(turn(1, ["/approved/docs"]));
        const originalOptions = harness.getOpenedOptions();
        yield* harness.offerAndWait(wakeTaskStarted);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // The user approved another folder while the background shell runs.
        yield* harness.runtime.startTurn(turn(2, ["/approved/docs", "/approved/app"]));
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        assert.notInclude(originalOptions?.additionalDirectories ?? [], "/approved/app");
        assert.lengthOf(harness.offeredMessages, 2);
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // A removed folder narrows access, which cannot wait.
        const removed = yield* harness.runtime
          .startTurn(turn(3, ["/approved/app"]))
          .pipe(Effect.flip);
        assert.instanceOf(
          removed.cause,
          ClaudeAdapterV2.ClaudeBackgroundWorkBlocksQueryReplacementError,
        );
        assert.include(
          removed.cause.message,
          'Claude is still running command "Background sleep test", and this folder or permission change would end that work.',
        );
        const refusal = makeProviderFailure({ cause: removed, class: "provider_error" });
        assert.equal(refusal.code, BACKGROUND_WORK_BLOCKS_CHANGE_FAILURE_CODE);
        assert.equal(refusal.message, removed.cause.message);

        // A model change never carries a removed folder along with it.
        const modelAndFolders = yield* harness.runtime
          .startTurn(
            turn(4, ["/approved/app"], { ...normal, options: [{ id: "fastMode", value: true }] }),
          )
          .pipe(Effect.flip);
        assert.instanceOf(
          modelAndFolders.cause,
          ClaudeAdapterV2.ClaudeBackgroundWorkBlocksQueryReplacementError,
        );
        assert.include(
          modelAndFolders.cause.message,
          "this model, folder or permission change would end that work",
        );
        assert.strictEqual(harness.getOpenedOptions(), originalOptions);
        assert.lengthOf(harness.offeredMessages, 2);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // Once the background work ends, the next prompt gets the new folder.
        yield* harness.offerAndWait(wakeNotification);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
        yield* harness.runtime.startTurn(turn(5, ["/approved/docs", "/approved/app"]));
        const reopened = harness.getOpenedOptions();
        assert.notStrictEqual(reopened, originalOptions);
        assert.include(reopened?.additionalDirectories ?? [], "/approved/app");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("opens a new process with added project folders when no background work runs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const turn = (ordinal: number, projectAdditionalDirectories: ReadonlyArray<string>) => ({
          ...makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-added-folders-idle:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
          }),
          projectAdditionalDirectories,
        });
        yield* harness.runtime.startTurn(turn(1, ["/approved/docs"]));
        const originalOptions = harness.getOpenedOptions();
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
        yield* harness.runtime.startTurn(turn(2, ["/approved/docs", "/approved/app"]));
        const reopened = harness.getOpenedOptions();
        assert.notStrictEqual(reopened, originalOptions);
        assert.include(reopened?.additionalDirectories ?? [], "/approved/app");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("opens a new process for changed saved rules when no background work runs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const turn = (ordinal: number, agentInstructions: string) =>
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-saved-rules-idle:${ordinal}`),
            text: `Request ${ordinal}`,
            attachments: [],
            providerTurnOrdinal: ordinal,
            runtimePolicy: { ...CLAUDE_TEST_RUNTIME_POLICY, agentInstructions },
          });
        yield* harness.runtime.startTurn(turn(1, "Original rules"));
        const originalOptions = harness.getOpenedOptions();
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
        yield* harness.runtime.startTurn(turn(2, "Edited rules"));
        const reopened = harness.getOpenedOptions();
        assert.notStrictEqual(reopened, originalOptions);
        const prompt = reopened?.systemPrompt;
        assert.isTrue(
          typeof prompt === "object" &&
            prompt !== null &&
            !Array.isArray(prompt) &&
            prompt.type === "preset" &&
            (prompt.append ?? "").includes("Edited rules"),
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect.each(["completed", "interrupted"] as const)(
    "projects Claude thinking blocks when %s",
    (status) =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("reasoning-attempt"),
            text: "Check the plan",
            attachments: [],
          }),
        );
        const stream = (event: unknown, parent: string | null = null) =>
          claudeSdkFrame({
            type: "stream_event",
            event,
            parent_tool_use_id: parent,
            session_id: WAKE_NATIVE_SESSION,
            uuid: "stream-frame",
          });
        const snapshot = (id: string, uuid: string, thinking: string) =>
          claudeSdkFrame({
            type: "assistant",
            uuid,
            session_id: WAKE_NATIVE_SESSION,
            parent_tool_use_id: null,
            message: {
              id,
              model: "claude-sonnet-4-6",
              content: [{ type: "thinking", thinking, signature: "secret-signature" }],
            },
          });
        const frames = [
          stream({ type: "message_start", message: { id: "thought-message" } }),
          stream({
            type: "content_block_start",
            index: 2,
            content_block: { type: "thinking", thinking: "" },
          }),
          stream({
            type: "content_block_delta",
            index: 2,
            delta: { type: "thinking_delta", thinking: "First " },
          }),
          stream({
            type: "content_block_delta",
            index: 2,
            delta: { type: "thinking_delta", thinking: "thought" },
          }),
          stream({
            type: "content_block_delta",
            index: 2,
            delta: { type: "signature_delta", signature: "secret-signature" },
          }),
          stream({ type: "content_block_stop", index: 2 }),
          snapshot("thought-message", "first-snapshot", "Authoritative first thought"),
          snapshot("thought-message", "first-snapshot", "Authoritative first thought"),
          stream({
            type: "content_block_start",
            index: 4,
            content_block: { type: "thinking", thinking: "Second thought" },
          }),
          stream({ type: "content_block_stop", index: 4 }),
          snapshot("thought-message", "second-snapshot", ""),
          snapshot("completion-only", "third-snapshot", "Completion only"),
          snapshot("redacted", "empty-snapshot", ""),
          stream({ type: "message_start", message: { id: "child-message" } }, "child-tool"),
          stream(
            {
              type: "content_block_start",
              index: 0,
              content_block: { type: "thinking", thinking: "Child thought" },
            },
            "child-tool",
          ),
          stream({ type: "message_start", message: { id: "partial-message" } }),
          stream({
            type: "content_block_start",
            index: 0,
            content_block: { type: "thinking", thinking: "Partial thought" },
          }),
          makeResultFrame({
            uuid: "reasoning-result",
            result: "",
            ...(status === "interrupted" ? { terminalReason: "aborted_streaming" as const } : {}),
          }),
        ];
        for (const frame of frames) yield* Queue.offer(harness.sdkMessages, frame);
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, status);
        const latest = new Map(
          harness.events.flatMap((event) =>
            event.type === "turn_item.updated" && event.turnItem.type === "reasoning"
              ? [[event.turnItem.id, event.turnItem] as const]
              : [],
          ),
        );
        assert.deepEqual(
          [...latest.values()].map((item) => item.text),
          ["Authoritative first thought", "Second thought", "Completion only", "Partial thought"],
        );
        assert.equal(new Set([...latest.values()].map((item) => item.ordinal)).size, 4);
        for (const item of latest.values()) {
          assert.equal(item.streaming, false);
          assert.isNotNull(item.completedAt);
        }
        assert.isFalse(
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.role === "assistant",
          ),
        );
        for (const item of latest.values()) assert.notInclude(item.text, "secret-signature");
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each(["cancelled", "denied", "permission_denied", undefined])(
    "preserves native tool non-execution metadata %s without inferring a denial from text",
    (kind) =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now: yield* DateTime.now,
              attemptId: RunAttemptId.make("attempt-tool-non-execution"),
              text: "Run the tool.",
              attachments: [],
            }),
          );
          // Same error text can describe a cancellation or a real refusal.
          // Each result must use its own metadata, even in a multi-result frame.
          yield* harness.offerAndWait(
            claudeSdkFrame({
              type: "user",
              uuid: "tool-non-execution",
              session_id: WAKE_NATIVE_SESSION,
              parent_tool_use_id: null,
              message: {
                role: "user",
                content: [
                  {
                    type: "tool_result",
                    tool_use_id: "tool-error",
                    is_error: true,
                    content: "STOP and wait for the user.",
                  },
                  { type: "tool_result", tool_use_id: "tool-ok", is_error: false, content: "OK" },
                ],
              },
              ...(kind === undefined
                ? {}
                : {
                    tool_result_meta: [
                      { id: "tool-error", non_execution_kind: kind },
                      { id: "tool-ok", non_execution_kind: null },
                    ],
                  }),
            }),
          );
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({ uuid: "result-non-execution", result: "Done" }),
          );
          yield* Queue.take(harness.terminalReceipts);
          const items = harness.events.flatMap((event) =>
            event.type === "turn_item.updated" && event.turnItem.type === "dynamic_tool"
              ? [event.turnItem]
              : [],
          );
          const failed = items.findLast((item) => item.nativeItemRef?.nativeId === "tool-error")!;
          assert.equal(failed.status, kind === "cancelled" ? "cancelled" : "failed");
          assert.equal(failed.toolNonExecutionKind, kind);
          const ok = items.findLast((item) => item.nativeItemRef?.nativeId === "tool-ok")!;
          assert.equal(ok.status, "completed");
          assert.equal(ok.toolNonExecutionKind, undefined);
          const node = harness.events.findLast(
            (event) =>
              event.type === "node.updated" && event.node.nativeItemRef?.nativeId === "tool-error",
          );
          assert.equal(node?.type === "node.updated" ? node.node.status : undefined, failed.status);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect.each(
    (["aborted_tools", "aborted_streaming"] as const).flatMap((terminalReason) =>
      [true, false].map((steered) => ({ terminalReason, steered })),
    ),
  )("handles $terminalReason with active steering=$steered", ({ terminalReason, steered }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attemptId = RunAttemptId.make("attempt-steering-abort");
        const input = makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now: yield* DateTime.now,
          attemptId,
          text: "Audit the settings pages.",
          attachments: [],
        });
        yield* harness.runtime.startTurn(input);
        if (steered) {
          yield* harness.runtime.steerTurn({
            threadId: harness.threadId,
            runId: input.runId,
            providerThread: harness.providerThread,
            providerTurnId: idAllocator.derive.providerTurn({
              driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
              nativeTurnId: `turn:${attemptId}`,
            }),
            message: {
              createdBy: "user",
              creationSource: "web",
              messageId: MessageId.make("message-steering-abort"),
              text: "Include the hierarchy mock.",
              attachments: [],
            },
          });
          assert.equal(harness.offeredMessages[1]?.priority, "now");
        }
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000901",
            result: "",
            terminalReason,
          }),
        );
        if (steered) {
          yield* Queue.offer(harness.sdkMessages, wakeAssistant);
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000902",
              result: "Audit finished after the steer.",
            }),
          );
        }
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, steered ? "completed" : "interrupted");
        if (steered) {
          assert.isTrue(
            harness.events.some(
              (event) =>
                event.type === "turn_item.updated" &&
                event.turnItem.type === "assistant_message" &&
                event.turnItem.text === WAKE_ASSISTANT_TEXT,
            ),
          );
        }
        assert.lengthOf(harness.terminalEvents(), 1);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("announces usage-limit pauses once per window and again on a new turn", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      const resetsAt = Math.floor(DateTime.toEpochMillis(now) / 1000) + 7_200;
      const limit = (rateLimitType: "five_hour" | "seven_day" = "five_hour") =>
        claudeSdkFrame({
          type: "rate_limit_event",
          rate_limit_info: { status: "rejected", rateLimitType, resetsAt },
          uuid: "00000000-0000-4000-8000-000000000601",
          session_id: WAKE_NATIVE_SESSION,
        });
      const start = (ordinal: number) =>
        harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make(`attempt-claude-limit-${ordinal}`),
            providerTurnOrdinal: ordinal,
            text: "Continue.",
            attachments: [],
          }),
        );
      yield* start(1);
      yield* Queue.offer(harness.sdkMessages, limit());
      const pause = (yield* Queue.take(harness.systemNoticeReceipts)).turnItem;
      assert.equal(pause.type, "system_notice");
      if (pause.type !== "system_notice") return;
      assert.equal(
        pause.message,
        "Claude usage limit reached. This turn is paused until the 5-hour limit resets in 2h.",
      );
      assert.lengthOf(harness.terminalEvents(), 0);
      yield* Queue.offerAll(harness.sdkMessages, [
        limit(),
        limit("seven_day"),
        limit(),
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000602",
          result: "Recovered.",
        }),
      ]);
      yield* Queue.take(harness.terminalReceipts);
      const notices = () =>
        harness.events.flatMap((event) =>
          event.type === "turn_item.updated" && event.turnItem.type === "system_notice"
            ? [event.turnItem]
            : [],
        );
      assert.lengthOf(notices(), 2);
      yield* start(2);
      yield* Queue.offerAll(harness.sdkMessages, [
        limit(),
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000603",
          result: "Done.",
        }),
      ]);
      yield* Queue.take(harness.terminalReceipts);
      assert.lengthOf(notices(), 3);
      assert.notEqual(notices()[0]?.id, notices()[2]?.id);
    }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect("keeps usage warnings and provisioned overage silent", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make("attempt-claude-overage"),
          text: "Continue.",
          attachments: [],
        }),
      );
      for (const rate_limit_info of [
        { status: "allowed_warning" },
        { status: "rejected", overageStatus: "allowed" },
        { status: "rejected", overageStatus: "allowed_warning" },
        { status: "rejected", isUsingOverage: true },
        { status: "rejected", overageInUse: true },
      ]) {
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "rate_limit_event",
            rate_limit_info,
            session_id: WAKE_NATIVE_SESSION,
            uuid: "00000000-0000-4000-8000-000000000604",
          }),
        );
      }
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000605",
          result: "Done.",
        }),
      );
      yield* Queue.take(harness.terminalReceipts);
      assert.isFalse(
        harness.events.some(
          (event) => event.type === "turn_item.updated" && event.turnItem.type === "system_notice",
        ),
      );
    }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect("names an expired Claude login instead of the terminal API error", () =>
    Effect.gen(function* () {
      const configDir = "/synthetic/Claude config";
      const cwd = "/synthetic/project";
      const harness = yield* makeWakeHarnessWithOptions({
        environment: { CLAUDE_CONFIG_DIR: configDir },
      });
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make("attempt-claude-auth-failure"),
          text: "Continue.",
          attachments: [],
          runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd,
          }),
        }),
      );
      yield* Queue.offerAll(harness.sdkMessages, [
        makeAssistantErrorFrame({
          uuid: "00000000-0000-4000-8000-000000000606",
          error: "authentication_failed",
        }),
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000607",
          result: "API Error",
          terminalReason: "api_error",
        }),
      ]);

      const terminal = yield* Queue.take(harness.terminalReceipts);
      assert.equal(terminal.status, "failed");
      if (terminal.status !== "failed") return;
      assert.include(terminal.failure.message, "run `claude auth login`");
      assert.include(terminal.failure.message, configDir);
      // The message names the resolved, JSON-quoted folder; on Windows that
      // carries a drive letter and escaped backslashes.
      const path = yield* Path.Path;
      assert.include(terminal.failure.message, JSON.stringify(path.resolve(cwd)));
      assert.notInclude(terminal.failure.message, "repeated API errors");
    }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([
    { recovered: false, expected: "Claude usage limit reached" },
    { recovered: true, expected: "Claude gave up after repeated API errors" },
  ])("tracks whether a rejected usage window recovered ($recovered)", ({ recovered, expected }) =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make(`attempt-claude-window-${recovered}`),
          text: "Continue.",
          attachments: [],
        }),
      );
      yield* Queue.offer(
        harness.sdkMessages,
        claudeSdkFrame({
          type: "rate_limit_event",
          rate_limit_info: { status: "rejected", rateLimitType: "five_hour" },
          uuid: "00000000-0000-4000-8000-000000000608",
          session_id: WAKE_NATIVE_SESSION,
        }),
      );
      if (recovered) {
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "rate_limit_event",
            rate_limit_info: { status: "allowed", rateLimitType: "five_hour" },
            uuid: "00000000-0000-4000-8000-000000000609",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
      }
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000610",
          result: "API Error",
          terminalReason: "api_error",
        }),
      );

      const terminal = yield* Queue.take(harness.terminalReceipts);
      assert.equal(terminal.status, "failed");
      if (terminal.status !== "failed") return;
      assert.include(terminal.failure.message, expected);
      assert.equal(terminal.failure.class, recovered ? "provider_error" : "usage_limit");
    }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([
    { source: "the CLI's limit message", earlierEvent: false },
    { source: "an earlier event for the same window", earlierEvent: true },
  ])("keeps the reset time from $source when the rejection has none", ({ earlierEvent }) =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      // A whole minute, as the CLI's message states it.
      const resetsAt = (Math.floor(DateTime.toEpochMillis(now) / 60_000) + 180) * 60;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make(`attempt-claude-reset-${earlierEvent}`),
          text: "Continue.",
          attachments: [],
        }),
      );
      if (earlierEvent)
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "rate_limit_event",
            rate_limit_info: { status: "allowed_warning", rateLimitType: "five_hour", resetsAt },
            uuid: "00000000-0000-4000-8000-000000000640",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
      const resetClock = DateTime.toPartsUtc(DateTime.makeUnsafe(resetsAt * 1000));
      const hour12 = resetClock.hour % 12 || 12;
      const meridiem = resetClock.hour < 12 ? "am" : "pm";
      const minutes = String(resetClock.minute).padStart(2, "0");
      yield* Queue.offerAll(harness.sdkMessages, [
        claudeSdkFrame({
          type: "rate_limit_event",
          rate_limit_info: { status: "rejected", rateLimitType: "five_hour" },
          uuid: "00000000-0000-4000-8000-000000000641",
          session_id: WAKE_NATIVE_SESSION,
        }),
        makeAssistantErrorFrame({
          uuid: "00000000-0000-4000-8000-000000000642",
          error: "rate_limit",
          text: earlierEvent
            ? "Claude could not complete this request."
            : `You've hit your session limit · resets ${hour12}:${minutes}${meridiem} (UTC)`,
        }),
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000643",
          result: "API Error",
          isError: true,
          terminalReason: "api_error",
        }),
      ]);
      const terminal = yield* Queue.take(harness.terminalReceipts);
      assert.equal(terminal.status, "failed");
      if (terminal.status !== "failed") return;
      assert.equal(terminal.failure.class, "usage_limit");
      assert.equal(
        terminal.failure.resetAt,
        DateTime.formatIso(DateTime.makeUnsafe(resetsAt * 1000)),
      );
    }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([
    { name: "parent limit", parentErrors: ["rate_limit"], expectedLimit: true },
    {
      name: "parent limit then nested response",
      parentErrors: ["rate_limit", "nested-ok"],
      expectedLimit: true,
    },
    { name: "nested limit", parentErrors: ["nested-limit"], expectedLimit: false },
    {
      name: "parent limit then parent response",
      parentErrors: ["rate_limit", "ok"],
      expectedLimit: false,
    },
  ])("classifies retried terminal API failures after $name", ({ parentErrors, expectedLimit }) =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make(`attempt-claude-retry-${parentErrors.join("-")}`),
          text: "Continue.",
          attachments: [],
        }),
      );
      for (const [index, evidence] of parentErrors.entries()) {
        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantErrorFrame({
            uuid: `00000000-0000-4000-8000-00000000062${index}`,
            error: evidence.includes("limit") ? "rate_limit" : undefined,
            parentToolUseId: evidence.startsWith("nested") ? "nested-tool" : null,
          }),
        );
      }
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000629",
          result: "API Error",
          isError: true,
          terminalReason: "api_error",
        }),
      );

      const terminal = yield* Queue.take(harness.terminalReceipts);
      assert.equal(terminal.status, "failed");
      if (terminal.status !== "failed") return;
      assert.equal(terminal.failure.class, expectedLimit ? "usage_limit" : "provider_error");
      assert.equal(
        terminal.failure.message,
        expectedLimit
          ? "Claude usage limit reached. Send the message again once the limit resets."
          : "Claude gave up after repeated API errors.",
      );
    }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect.each([429, 401, 529])(
    "classifies the current Claude API status %s after rate-limit evidence",
    (apiErrorStatus) =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make(`attempt-status-${apiErrorStatus}`),
            text: "Continue.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantErrorFrame({
            uuid: "00000000-0000-4000-8000-000000000650",
            error: "rate_limit",
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000651",
            result: "API Error",
            terminalReason: "api_error",
            isError: true,
            apiErrorStatus,
          }),
        );
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, "failed");
        if (terminal.status !== "failed") return;
        assert.equal(
          terminal.failure.class,
          apiErrorStatus === 429 ? "usage_limit" : "provider_error",
        );
        if (apiErrorStatus !== 429)
          assert.notInclude(terminal.failure.message.toLowerCase(), "usage limit");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect("surfaces a Claude safety model fallback without failing the turn", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make("claude-safety-fallback-attempt"),
          text: "Continue the audit",
          attachments: [],
        }),
      );
      const notice = "Safeguards flagged this message. Switched to Opus 4.8.";
      const uuid = "00000000-0000-4000-8000-000000000301";
      yield* Queue.offer(
        harness.sdkMessages,
        claudeSdkFrame({
          type: "system",
          subtype: "model_refusal_fallback",
          trigger: "refusal",
          direction: "retry",
          original_model: "claude-fable-5",
          fallback_model: "claude-opus-4-8",
          request_id: "request-safety-fallback",
          api_refusal_category: "cyber",
          api_refusal_explanation: null,
          content: notice,
          session_id: WAKE_NATIVE_SESSION,
          uuid,
        }),
      );
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({
          uuid: "00000000-0000-4000-8000-000000000302",
          result: "Audit complete.",
        }),
      );
      yield* Queue.take(harness.terminalReceipts);
      const notices = harness.events.flatMap((event) =>
        event.type === "turn_item.updated" && event.turnItem.type === "system_notice"
          ? [event.turnItem]
          : [],
      );
      assert.lengthOf(notices, 1);
      assert.equal(notices[0]?.message, notice);
      assert.equal(notices[0]?.status, "completed");
      assert.equal(notices[0]?.nativeItemRef?.nativeId, uuid);
      assert.equal(harness.terminalEvents()[0]?.status, "completed");
      assert.isFalse(
        harness.events.some(
          (event) => event.type === "turn_item.updated" && event.turnItem.type === "error",
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, IdAllocator.layer))),
  );

  it.effect(
    "runs native compaction and keeps its context watermark separate from billed usage",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const compact = harness.runtime.compactThread;
        assert.isDefined(compact);
        if (compact === undefined) return;
        yield* compact(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("claude-native-compact-attempt"),
            text: " /COMPACT ",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "compact_boundary",
            compact_metadata: { trigger: "manual", pre_tokens: 1500, post_tokens: 400 },
            uuid: "00000000-0000-4000-8000-000000000201",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000202",
            result: "Compacted conversation.",
          }),
        );
        yield* Queue.take(harness.terminalReceipts);

        assert.deepEqual(harness.offeredMessages[0]?.message.content, "/compact");
        const compaction = harness.events.find(
          (event) => event.type === "turn_item.updated" && event.turnItem.type === "compaction",
        );
        assert.isDefined(compaction);
        if (compaction?.type === "turn_item.updated" && compaction.turnItem.type === "compaction") {
          assert.equal(compaction.turnItem.beforeTokenCount, 1500);
          assert.equal(compaction.turnItem.afterTokenCount, 400);
          assert.equal(compaction.turnItem.status, "completed");
        }
        const watermark = harness.events.find(
          (event) =>
            event.type === "provider_turn.updated" &&
            event.providerTurn.tokenUsage?.usedTokens === 400,
        );
        assert.isDefined(watermark);
        const completed = harness.events.findLast(
          (event) => event.type === "provider_turn.updated",
        );
        assert.equal(completed?.type, "provider_turn.updated");
        if (completed?.type === "provider_turn.updated") {
          assert.deepEqual(completed.providerTurn.turnTokenUsage, {
            usageScope: "main_agent",
            usageStatus: "complete",
            hasSubagents: false,
            inputTokens: 1,
            outputTokens: 1,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
          });
        }
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, IdAllocator.layer))),
  );

  it.effect("titles Claude reads, searches, and skills on tool completion", () =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarness;
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make("attempt-read-images"),
          text: "Read the files",
          attachments: [],
        }),
      );
      const tools = [
        { id: "image", name: "Read", input: { file_path: " /workspace/reference.png " } },
        { id: "text", name: "Read", input: { file_path: "/workspace/README.md" } },
        { id: "search", name: "Grep", input: { pattern: "TODO", path: "/workspace/src" } },
        { id: "skill", name: "Skill", input: { skill: "full-send" } },
        {
          id: "write",
          name: "Write",
          input: { file_path: "/workspace/output.png", content: "text" },
        },
        // A trailing no-break space can be part of a file name.
        {
          id: "write-spaced",
          name: "Write",
          input: { file_path: "/workspace/notes.txt\u00a0", content: "text\n" },
        },
      ];
      yield* Queue.offer(
        harness.sdkMessages,
        claudeSdkFrame({
          type: "assistant",
          uuid: "00000000-0000-4000-8000-000000000601",
          session_id: WAKE_NATIVE_SESSION,
          parent_tool_use_id: null,
          message: {
            id: "msg_image_reads",
            model: "claude-sonnet-4-6",
            type: "message",
            role: "assistant",
            content: tools.map((tool) => ({ type: "tool_use", ...tool })),
            stop_reason: "tool_use",
            stop_sequence: null,
            usage: {
              input_tokens: 1,
              output_tokens: 1,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
            },
          },
        }),
      );
      yield* Queue.offer(
        harness.sdkMessages,
        claudeSdkFrame({
          type: "user",
          uuid: "00000000-0000-4000-8000-000000000602",
          session_id: WAKE_NATIVE_SESSION,
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: tools.map((tool) => ({
              type: "tool_result",
              tool_use_id: tool.id,
              content: "ok",
            })),
          },
        }),
      );
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000603", result: "Read files" }),
      );
      yield* Queue.take(harness.terminalReceipts);
      const items = harness.events.flatMap((event) =>
        event.type === "turn_item.updated" && event.turnItem.status === "completed"
          ? [event.turnItem]
          : [],
      );
      const image = items.find((item) => item.nativeItemRef?.nativeId === "image");
      assert.equal(image?.type, "dynamic_tool");
      if (image?.type === "dynamic_tool")
        assert.equal(image.viewedImagePath, "/workspace/reference.png");
      assert.equal(image?.title, "Read /workspace/reference.png");
      assert.equal(
        items.find((item) => item.nativeItemRef?.nativeId === "text")?.title,
        "Read /workspace/README.md",
      );
      assert.equal(
        items.find((item) => item.nativeItemRef?.nativeId === "search")?.title,
        "Searched TODO in src",
      );
      assert.equal(
        items.find((item) => item.nativeItemRef?.nativeId === "skill")?.title,
        "Skill: full-send",
      );
      const spaced = items.find((item) => item.nativeItemRef?.nativeId === "write-spaced");
      assert.equal(
        spaced?.type === "file_change" ? spaced.fileName : null,
        "/workspace/notes.txt\u00a0",
      );
      for (const item of items.filter((item) => item.nativeItemRef?.nativeId !== "image"))
        assert.notProperty(item, "viewedImagePath");
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, IdAllocator.layer))),
  );

  it.effect("preserves typed Claude plans and todos through generic tool completion", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const assistantTools = (
          uuid: string,
          tools: ReadonlyArray<Record<string, unknown>>,
          parentToolUseId: string | null = null,
        ) =>
          claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: `msg_${uuid}`,
              type: "message",
              role: "assistant",
              content: tools.map((tool) => ({ type: "tool_use", ...tool })),
              stop_reason: "tool_use",
              stop_sequence: null,
              usage: {
                input_tokens: 1,
                output_tokens: 1,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
              },
            },
            parent_tool_use_id: parentToolUseId,
            uuid,
            session_id: WAKE_NATIVE_SESSION,
          });
        const toolResults = (uuid: string, toolUseIds: ReadonlyArray<string>) =>
          claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: toolUseIds.map((toolUseId) => ({
                type: "tool_result",
                tool_use_id: toolUseId,
                content: "ok",
              })),
            },
            parent_tool_use_id: null,
            uuid,
            session_id: WAKE_NATIVE_SESSION,
          });

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-plan-lifecycle-1"),
            text: "Plan the work.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          assistantTools("00000000-0000-4000-8000-000000000501", [
            {
              id: "tool-todo-1",
              name: "TodoWrite",
              input: { todos: [{ content: "Inspect", status: "in_progress" }] },
            },
          ]),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          assistantTools("00000000-0000-4000-8000-000000000501", [
            {
              id: "tool-todo-1",
              name: "TodoWrite",
              input: { todos: [{ content: "Inspect", status: "in_progress" }] },
            },
          ]),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          toolResults("00000000-0000-4000-8000-000000000502", ["tool-todo-1"]),
        );
        // Claude entered plan mode on its own (EnterPlanMode).
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "status",
            status: null,
            permissionMode: "plan",
            uuid: "00000000-0000-4000-8000-000000000508",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000503",
            result: "Todo recorded.",
          }),
        );
        yield* Queue.take(harness.terminalReceipts);

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-plan-lifecycle-2"),
            providerTurnOrdinal: 2,
            text: "Finish the plan.",
            attachments: [],
          }),
        );
        const canUseTool = harness.getOpenedOptions()?.canUseTool;
        assert.isFunction(canUseTool);
        const planMarkdown = "# Ready to implement\n\n1. Ship it.";
        yield* Effect.promise(() =>
          canUseTool!(
            "ExitPlanMode",
            { plan: planMarkdown },
            {
              signal: new AbortController().signal,
              toolUseID: "tool-exit-plan-1",
              requestId: "request-exit-plan-1",
            },
          ),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          assistantTools("00000000-0000-4000-8000-000000000504", [
            {
              id: "tool-todo-2",
              name: "TodoWrite",
              input: { todos: [{ content: "Inspect", status: "completed" }] },
            },
            { id: "tool-exit-plan-1", name: "ExitPlanMode", input: { plan: planMarkdown } },
          ]),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          assistantTools(
            "00000000-0000-4000-8000-000000000507",
            [
              {
                id: "tool-subagent-todo",
                name: "TodoWrite",
                input: { todos: [{ content: "Child-only work", status: "in_progress" }] },
              },
            ],
            "tool-parent-agent",
          ),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          toolResults("00000000-0000-4000-8000-000000000505", ["tool-todo-2", "tool-exit-plan-1"]),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000506",
            result: "Plan captured.",
          }),
        );
        yield* Queue.take(harness.terminalReceipts);

        const items = new Map(
          harness.events.flatMap((event) =>
            event.type === "turn_item.updated" ? [[String(event.turnItem.id), event.turnItem]] : [],
          ),
        );
        const plans = new Map(
          harness.events.flatMap((event) =>
            event.type === "plan.updated" ? [[String(event.plan.id), event.plan]] : [],
          ),
        );
        const todoItems = [...items.values()].filter((item) => item.type === "todo_list");
        const proposedItems = [...items.values()].filter((item) => item.type === "proposed_plan");
        assert.lengthOf(todoItems, 2);
        assert.lengthOf(proposedItems, 1);
        assert.equal(
          proposedItems[0]?.type === "proposed_plan" && proposedItems[0].markdown,
          planMarkdown,
        );
        assert.isTrue(
          [...items.values()].some(
            (item) =>
              item.type === "dynamic_tool" && item.nativeItemRef?.nativeId === "tool-todo-2",
          ),
        );
        assert.isTrue(
          [...items.values()].some(
            (item) =>
              item.type === "dynamic_tool" && item.nativeItemRef?.nativeId === "tool-exit-plan-1",
          ),
        );
        assert.deepEqual(
          [...plans.values()]
            .filter((plan) => plan.kind === "todo_list")
            .map((plan) => plan.status),
          ["superseded", "completed"],
        );
        const proposedPlan = [...plans.values()].find((plan) => plan.kind === "proposed_plan");
        assert.equal(proposedPlan?.status, "active");
        // The second prompt reuses the live process, which is still in the
        // plan mode Claude entered, so it is put back in the thread's mode.
        assert.deepEqual(harness.permissionModeChanges, ["bypassPermissions"]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  // SDK 0.3.332 resolves setPermissionMode with the mode the CLI put in effect.
  const reuseAfterSelfEnteredPlan = (
    appliedPermissionMode: (requested: string) => PermissionMode,
  ) =>
    Effect.gen(function* () {
      const harness = yield* makeWakeHarnessWithOptions({ appliedPermissionMode });
      const now = yield* DateTime.now;
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make("attempt-claude-mode-restore-1"),
          text: "Plan the work.",
          attachments: [],
        }),
      );
      // Claude entered plan mode on its own (EnterPlanMode).
      yield* Queue.offer(
        harness.sdkMessages,
        claudeSdkFrame({
          type: "system",
          subtype: "status",
          status: null,
          permissionMode: "plan",
          uuid: "00000000-0000-4000-8000-000000000601",
          session_id: WAKE_NATIVE_SESSION,
        }),
      );
      yield* Queue.offer(
        harness.sdkMessages,
        makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000602", result: "Planned." }),
      );
      yield* Queue.take(harness.terminalReceipts);
      yield* harness.runtime.startTurn(
        makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: harness.providerThread,
          now,
          attemptId: RunAttemptId.make("attempt-claude-mode-restore-2"),
          providerTurnOrdinal: 2,
          text: "Go on.",
          attachments: [],
        }),
      );
      assert.deepEqual(harness.permissionModeChanges, ["bypassPermissions"]);
      return harness.getOpenCount();
    });

  it.effect("reuses the live process when the CLI confirms the thread's mode", () =>
    Effect.scoped(
      Effect.gen(function* () {
        assert.equal(
          yield* reuseAfterSelfEnteredPlan((requested) => requested as PermissionMode),
          1,
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("replaces the live process when the CLI stays in another mode", () =>
    Effect.scoped(
      Effect.gen(function* () {
        assert.equal(yield* reuseAfterSelfEnteredPlan(() => "plan"), 2);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("resolves API retries on resumed assistant activity", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-api-retry"),
            text: "Open github.com.",
            attachments: [],
          }),
        );

        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "api_retry",
            attempt: 2,
            max_retries: 10,
            retry_delay_ms: 1_500,
            error_status: 529,
            error: "overloaded",
            uuid: "00000000-0000-4000-8000-000000000201",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        const retryItems = () =>
          harness.events.flatMap((event) =>
            event.type === "turn_item.updated" &&
            event.turnItem.type === "error" &&
            event.turnItem.retry !== undefined
              ? [event.turnItem]
              : [],
          );
        yield* awaitUntil(() => retryItems().length === 1, "Claude retry item");
        const runningRetry = retryItems()[0];
        assert.equal(runningRetry?.status, "running");
        assert.equal(runningRetry?.failure.code, "api_error_529");
        assert.deepEqual(runningRetry?.retry, {
          attempt: 2,
          maxAttempts: 10,
          retryDelayMs: 1_500,
        });

        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantTextFrame({
            uuid: "00000000-0000-4000-8000-000000000202",
            text: "Opening GitHub.",
          }),
        );
        yield* awaitUntil(() => retryItems().length === 2, "resolved Claude retry item");
        assert.lengthOf(harness.terminalEvents(), 0);
        const recoveredRetry = retryItems()[1];
        assert.equal(recoveredRetry?.id, runningRetry?.id);
        assert.equal(recoveredRetry?.status, "completed");
        assert.equal(recoveredRetry?.title, "Provider recovered");

        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000203",
            result: "Opened GitHub.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "recovered Claude turn");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("keeps a bare 429 a provider error, not the plan's usage limit", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-bare-429"),
            text: "Open github.com.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000429",
            result: "Rate limited.",
            isError: true,
            apiErrorStatus: 429,
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "failed Claude turn");
        const terminal = harness.terminalEvents()[0];
        assert.equal(terminal?.status, "failed");
        if (terminal?.status !== "failed") return;
        assert.equal(terminal.failure.class, "provider_error");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("carries exhausted retry progress into the terminal provider error", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-api-retry-exhausted"),
            text: "Open github.com.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "api_retry",
            attempt: 10,
            max_retries: 10,
            retry_delay_ms: 38_010,
            error_status: 529,
            error: "overloaded",
            uuid: "00000000-0000-4000-8000-000000000203",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000204",
            result: "Claude is temporarily overloaded.",
            isError: true,
            apiErrorStatus: 529,
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "failed Claude turn");

        const terminal = harness.terminalEvents()[0];
        assert.equal(terminal?.status, "failed");
        if (terminal?.status !== "failed") return;
        assert.deepEqual(terminal.retry, {
          attempt: 10,
          maxAttempts: 10,
          retryDelayMs: 38_010,
        });
        assert.isDefined(terminal.retryStartedAt);
        assert.equal(terminal.failure.code, "api_error_529");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect.each([
    "api_error",
    "malformed_tool_use_exhausted",
    "budget_exhausted",
    "structured_output_retry_exhausted",
    "tool_deferred_unavailable",
    "turn_setup_failed",
    "blocking_limit",
    "rapid_refill_breaker",
    "prompt_too_long",
    "image_error",
    "model_error",
    "overloaded_status",
  ] as const)("fails a success-shaped Claude result with %s", (terminalReason) =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-structured-terminal-failure"),
            text: "Complete the task.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000205",
            result: "Provider failure details.",
            isError: false,
            ...(terminalReason === "overloaded_status"
              ? { apiErrorStatus: 529 }
              : { terminalReason }),
          }),
        );
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, "failed");
        if (terminal.status !== "failed") return;
        assert.isNotEmpty(terminal.failure.message);
        assert.equal(
          terminal.failure.class,
          terminalReason === "blocking_limit" ? "usage_limit" : "provider_error",
        );
        assert.isFalse(
          harness.events.some(
            (event) =>
              event.type === "message.updated" &&
              event.message.text === "Provider failure details.",
          ),
        );
        assert.equal(
          terminal.failure.code,
          terminalReason === "overloaded_status" ? "api_error_529" : terminalReason,
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect.each([
    {
      label: "an error result",
      subtype: "error_during_execution",
      terminalReason: "prompt_too_long",
    },
    {
      label: "an HTTP 400 result",
      apiErrorStatus: 400,
      isError: true,
      terminalReason: "prompt_too_long",
    },
    {
      label: "an error result after compaction",
      subtype: "error_during_execution",
      terminalReason: "rapid_refill_breaker",
    },
  ] as const)("keeps the overflow reason as the code of $label", (input) =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-overflow-terminal-code"),
            text: "Complete the task.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000215",
            result: "Prompt is too long",
            terminalReason: input.terminalReason,
            ...("subtype" in input ? { subtype: input.subtype, errors: [] } : {}),
            ...("apiErrorStatus" in input
              ? { apiErrorStatus: input.apiErrorStatus, isError: input.isError }
              : {}),
          }),
        );
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, "failed");
        if (terminal.status !== "failed") return;
        assert.equal(terminal.failure.class, "provider_error");
        assert.equal(terminal.failure.code, input.terminalReason);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("stops like a usage limit when the API key's account has no credits left", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-credit-balance-too-low"),
            text: "Complete the task.",
            attachments: [],
          }),
        );
        const cliText =
          "Credit balance too low · Add funds: https://platform.claude.com/settings/billing";
        yield* Queue.offerAll(harness.sdkMessages, [
          makeAssistantErrorFrame({
            uuid: "00000000-0000-4000-8000-000000000207",
            error: "billing_error",
            text: cliText,
          }),
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000206",
            result: cliText,
            terminalReason: "api_error",
            isError: true,
            apiErrorStatus: 400,
          }),
        ]);
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, "failed");
        if (terminal.status !== "failed") return;
        assert.equal(terminal.failure.class, "usage_limit");
        assert.equal(terminal.failure.code, "credit_balance_too_low");
        assert.equal(terminal.failure.message, cliText);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("stops on the exact billing frame Claude Code 2.1.302 sends for an empty account", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-credit-balance-is-too-low"),
            text: "Complete the task.",
            attachments: [],
          }),
        );
        // Captured from a real key with no credits (2026-10-18).
        const cliText = "Credit balance is too low";
        yield* Queue.offerAll(harness.sdkMessages, [
          makeAssistantErrorFrame({
            uuid: "00000000-0000-4000-8000-000000000217",
            error: "billing_error",
            text: cliText,
          }),
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000216",
            result: cliText,
            terminalReason: "api_error",
            isError: true,
            apiErrorStatus: 400,
          }),
        ]);
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, "failed");
        if (terminal.status !== "failed") return;
        assert.equal(terminal.failure.class, "usage_limit");
        assert.equal(terminal.failure.code, "credit_balance_too_low");
        assert.equal(terminal.failure.message, cliText);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  const providerThreadRosterEvents = (events: ReadonlyArray<ProviderAdapterV2Event>) =>
    events.filter(
      (event): event is Extract<ProviderAdapterV2Event, { type: "provider_thread.updated" }> =>
        event.type === "provider_thread.updated",
    );

  it.effect(
    "normalizes realistic inline/file workflow launch additions before opening the native query",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "studio-worker-launch-" });
        yield* fs.writeFileString(
          path.join(cwd, "worker rules.txt"),
          "Preserved worker file addition\n",
        );
        const harness = yield* makeWakeHarnessWithOptions({
          settings: {
            ...DEFAULT_CLAUDE_SETTINGS,
            launchArgs:
              '--append-subagent-system-prompt "Preserved inline worker addition" --append-subagent-system-prompt-file "worker rules.txt"',
          },
        });
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("workflow-prompt-flags"),
            text: "Use a workflow",
            attachments: [],
            runtimePolicy: {
              ...CLAUDE_TEST_RUNTIME_POLICY,
              cwd,
              agentInstructions: "Effective global/project addition",
            },
          }),
        );
        const options = harness.getOpenedOptions();
        assert.isDefined(options);
        const prompt = options?.systemPrompt;
        if (
          prompt === undefined ||
          typeof prompt !== "object" ||
          Array.isArray(prompt) ||
          prompt.type !== "preset"
        )
          throw new Error("Expected native preset prompt");
        for (const addition of [
          "Preserved inline worker addition",
          "Preserved worker file addition",
          "Effective global/project addition",
          "headless: true",
        ]) {
          assert.include(prompt.append, addition);
        }
        assert.equal(options?.extraArgs?.["append-subagent-system-prompt"], prompt.append);
        assert.notProperty(options?.extraArgs, "append-subagent-system-prompt-file");
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect(
    "keeps a native workflow pending after the root result and tracks native phase progress",
    () =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("workflow-background"),
            text: "Use a workflow",
            attachments: [],
          }),
        );
        assert.deepEqual(harness.offeredMessages[0]?.origin, { kind: "human" });
        const frame = (subtype: string, fields: Record<string, unknown>) =>
          claudeSdkFrame({
            type: "system",
            subtype,
            session_id: WAKE_NATIVE_SESSION,
            uuid: "00000000-0000-4000-8000-000000009892",
            task_id: "workflow-task",
            ...fields,
          });
        yield* harness.offerAndWait(
          frame("task_started", { task_type: "local_workflow", description: "Context audit" }),
        );
        yield* harness.offerAndWait(turnOneResult);
        yield* Queue.take(harness.terminalReceipts);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);
        assert.equal(
          providerThreadRosterEvents(harness.events).at(-1)?.providerThread
            .pendingBackgroundTasks?.[0]?.kind,
          "workflow",
        );
        yield* harness.offerAndWait(frame("task_progress", { description: "Verify: worker one" }));
        let task;
        do {
          task = (yield* Queue.take(harness.providerThreadReceipts)).providerThread
            .pendingBackgroundTasks?.[0];
        } while (task?.kind !== "workflow" || task.progress !== "Verify: worker one");
        assert.equal(task?.kind, "workflow");
        if (task?.kind === "workflow") assert.equal(task.progress, "Verify: worker one");
        assert.isFalse(harness.events.some((event) => event.type === "subagent.updated"));
        // A repeated tick of the same phase republishes nothing; the next phase does.
        const rosterUpdates = providerThreadRosterEvents(harness.events).length;
        yield* harness.offerAndWait(frame("task_progress", { description: "Verify: worker one" }));
        yield* harness.offerAndWait(frame("task_progress", { description: "Verify: worker two" }));
        do {
          task = (yield* Queue.take(harness.providerThreadReceipts)).providerThread
            .pendingBackgroundTasks?.[0];
        } while (task?.kind !== "workflow" || task.progress !== "Verify: worker two");
        assert.lengthOf(providerThreadRosterEvents(harness.events), rosterUpdates + 1);
        yield* harness.offerAndWait(
          frame("task_notification", {
            status: "completed",
            output_file: "/scratch/workflow-result",
            summary: "Workflow completed",
          }),
        );
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(IdAllocator.layer, NodeServices.layer))),
  );

  it.effect(
    "uses task_started as an incremental roster fallback and clears on empty snapshot",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const now = yield* DateTime.now;
          const emptyRoster = claudeSdkFrame({
            type: "system",
            subtype: "background_tasks_changed",
            tasks: [],
            uuid: "00000000-0000-4000-8000-000000000202",
            session_id: WAKE_NATIVE_SESSION,
          });

          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-roster-fallback"),
              text: "Run the build in the background.",
              attachments: [],
            }),
          );
          yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
          yield* Queue.offer(harness.sdkMessages, turnOneResult);
          yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

          const afterStart = providerThreadRosterEvents(harness.events).filter(
            (event) => (event.providerThread.pendingBackgroundTasks?.length ?? 0) > 0,
          );
          assert.isAtLeast(afterStart.length, 1);
          assert.equal(
            (afterStart.at(-1)?.providerThread.pendingBackgroundTasks ?? [])[0]?.taskId,
            WAKE_TASK_ID,
          );

          yield* Queue.offer(harness.sdkMessages, emptyRoster);
          yield* awaitUntil(
            () =>
              providerThreadRosterEvents(harness.events).some(
                (event) =>
                  event.providerThread.status === "idle" &&
                  (event.providerThread.pendingBackgroundTasks?.length ?? 0) === 0,
              ),
            "empty roster clear",
          );
          assert.isFalse(yield* harness.hasPendingBackgroundWork);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  // Frame shapes follow the claude_background_monitor_wake recording: Claude
  // runs a Monitor as a local_bash task, linked to its call by tool_use_id.
  it.effect("keeps a running Claude monitor typed after many newer monitors end", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        let frameNumber = 0;
        const nextUuid = () => `00000000-0000-4000-8000-${String(++frameNumber).padStart(12, "0")}`;
        const monitorFrames = (index: number) => {
          const taskId = `monitor-task-${index}`;
          const toolUseId = `toolu_monitor_${index}`;
          const description = `Monitor ${index}`;
          return {
            taskId,
            start: [
              claudeSdkFrame({
                type: "assistant",
                message: {
                  model: "claude-sonnet-4-6",
                  id: `msg_monitor_${index}`,
                  type: "message",
                  role: "assistant",
                  content: [
                    {
                      type: "tool_use",
                      id: toolUseId,
                      name: "Monitor",
                      input: { description, command: "sleep 8 && echo MONITOR_DONE" },
                    },
                  ],
                  stop_reason: null,
                  stop_sequence: null,
                  usage: { input_tokens: 1, output_tokens: 1 },
                },
                parent_tool_use_id: null,
                uuid: nextUuid(),
                session_id: WAKE_NATIVE_SESSION,
              }),
              claudeSdkFrame({
                type: "system",
                subtype: "task_started",
                task_id: taskId,
                tool_use_id: toolUseId,
                description,
                is_backgrounded: true,
                task_type: "local_bash",
                uuid: nextUuid(),
                session_id: WAKE_NATIVE_SESSION,
              }),
              claudeSdkFrame({
                type: "user",
                message: {
                  role: "user",
                  content: [
                    {
                      type: "tool_result",
                      tool_use_id: toolUseId,
                      content: `Monitor started (task ${taskId}).`,
                    },
                  ],
                },
                parent_tool_use_id: null,
                uuid: nextUuid(),
                session_id: WAKE_NATIVE_SESSION,
                tool_use_result: { taskId, persistent: false },
              }),
            ],
            end: claudeSdkFrame({
              type: "system",
              subtype: "task_notification",
              task_id: taskId,
              tool_use_id: toolUseId,
              status: "completed",
              output_file: `/tmp/claude-replay/tasks/${taskId}.output`,
              summary: `Monitor "${description}" stream ended`,
              uuid: nextUuid(),
              session_id: WAKE_NATIVE_SESSION,
            }),
          };
        };

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-many-monitors"),
            text: "Watch the deploy, then re-arm short watches.",
            attachments: [],
          }),
        );
        const longRunning = monitorFrames(0);
        for (const frame of longRunning.start) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        // More newer monitors start and end than any fixed id cap would hold.
        for (let index = 1; index <= 65; index++) {
          const monitor = monitorFrames(index);
          for (const frame of monitor.start) {
            yield* Queue.offer(harness.sdkMessages, frame);
          }
          yield* Queue.offer(harness.sdkMessages, monitor.end);
        }
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "background_tasks_changed",
            tasks: [
              {
                task_id: longRunning.taskId,
                task_type: "local_bash",
                description: "Monitor 0",
              },
            ],
            uuid: nextUuid(),
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: nextUuid(), result: "Watching." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "turn terminal");

        const roster = providerThreadRosterEvents(harness.events).at(-1)?.providerThread
          .pendingBackgroundTasks;
        assert.deepEqual(roster, [
          { taskId: longRunning.taskId, kind: "monitor", description: "Monitor 0" },
        ]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("stops background work after the turn settled", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let closes = 0;
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) =>
            Effect.sync(() => {
              closes++;
            }).pipe(Effect.andThen(Queue.shutdown(sdkMessages))),
        });
        const now = yield* DateTime.now;
        const attemptId = RunAttemptId.make("attempt-claude-settled-stop");
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId,
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        const settledThread = providerThreadRosterEvents(harness.events).at(-1)?.providerThread;
        assert.equal(settledThread?.pendingBackgroundTasks?.[0]?.taskId, WAKE_TASK_ID);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        // The Waiting strip's Stop reaches the adapter as an interrupt of the
        // settled turn with requestRuntimeRestart.
        yield* harness.runtime.interruptTurn({
          providerThread: settledThread ?? harness.providerThread,
          providerTurnId: harness.terminalEvents()[0]!.providerTurnId,
          requestRuntimeRestart: true,
        });

        assert.equal(closes, 1, "Stop must close the CLI process that owns the task");
        yield* awaitUntil(
          () =>
            (providerThreadRosterEvents(harness.events).at(-1)?.providerThread
              .pendingBackgroundTasks?.length ?? 0) === 0,
          "roster clear after Stop",
        );
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
        assert.lengthOf(harness.continuationRequests, 0);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  // The CLI process exits on its own after the turn settled (idle, crash),
  // leaving its background task on the roster. Stop must succeed so the
  // orchestrator goes on to settle what the thread still shows.
  it.effect("a settled Stop with no CLI process left succeeds and clears the roster", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarnessWithOptions();
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-settled-stop-no-process"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        const settledThread = providerThreadRosterEvents(harness.events).at(-1)?.providerThread;
        assert.equal(settledThread?.pendingBackgroundTasks?.[0]?.taskId, WAKE_TASK_ID);

        yield* Queue.shutdown(harness.sdkMessages);
        let quietYields = 0;
        yield* awaitUntil(() => quietYields++ >= 50, "query exit");

        yield* harness.runtime.interruptTurn({
          providerThread: settledThread ?? harness.providerThread,
          providerTurnId: harness.terminalEvents()[0]!.providerTurnId,
          requestRuntimeRestart: true,
        });
        yield* awaitUntil(
          () =>
            (providerThreadRosterEvents(harness.events).at(-1)?.providerThread
              .pendingBackgroundTasks?.length ?? 0) === 0,
          "roster clear after Stop",
        );
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
        assert.lengthOf(harness.continuationRequests, 0);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  // After a rollback the provider thread pins a head; a stopped turn that wrote to the
  // transcript moved past it, so resuming there again would drop that turn's context.
  it.effect.each([
    { name: "with assistant output clears", wroteOutput: true },
    { name: "with no assistant output keeps", wroteOutput: false },
  ])("an interrupted turn after a rollback $name the rolled-back head", ({ wroteOutput }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) => Queue.shutdown(sdkMessages),
        });
        const now = yield* DateTime.now;
        const pinnedHead = "00000000-0000-4000-8000-000000025510";
        const pinnedThread = {
          ...harness.providerThread,
          nativeConversationHeadRef: {
            driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
            nativeId: pinnedHead,
            strength: "weak" as const,
          },
        };
        const interruptedInput = makeClaudeTestTurnInput({
          threadId: harness.threadId,
          providerThread: pinnedThread,
          now,
          attemptId: RunAttemptId.make(`attempt-claude-interrupt-after-rollback-${wroteOutput}`),
          text: "The secret word is apricot-25510. Then run sleep 60.",
          attachments: [],
          providerTurnOrdinal: 2,
          nativeThreadHasTurns: true,
        });
        yield* harness.runtime.startTurn(interruptedInput);
        assert.equal(harness.getOpenedOptions()?.resumeSessionAt, pinnedHead);
        if (wroteOutput) {
          yield* harness.offerAndWait(
            makeAssistantTextFrame({
              uuid: "00000000-0000-4000-8000-000000025511",
              text: "Noted apricot-25510. Running sleep.",
            }),
          );
        }
        yield* harness.runtime.interruptTurn({
          providerThread: pinnedThread,
          providerTurnId: (yield* IdAllocator.IdAllocatorV2).derive.providerTurn({
            driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
            nativeTurnId: `turn:${interruptedInput.attemptId}`,
          }),
        });
        assert.equal((yield* Queue.take(harness.terminalReceipts)).status, "interrupted");
        const afterInterrupt = harness.events.findLast(
          (event) => event.type === "provider_thread.updated",
        )?.providerThread;
        assert.isDefined(afterInterrupt);
        if (wroteOutput) assert.isNull(afterInterrupt.nativeConversationHeadRef);
        else assert.equal(afterInterrupt.nativeConversationHeadRef?.nativeId, pinnedHead);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("explains a running turn whose Claude process exits", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarnessWithOptions();
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-process-ended"),
            text: "Summarize the open pull requests.",
            attachments: [],
          }),
        );
        yield* Queue.shutdown(harness.sdkMessages);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "terminal after exit");
        const terminal = harness.terminalEvents()[0]!;
        assert.equal(terminal.status, "failed");
        assert.equal(terminal.failure?.message, ClaudeAdapterV2.CLAUDE_PROCESS_ENDED_MESSAGE);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("a settled Stop leaves a turn that replaced the closing process alone", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-settled-stop-replaced-",
        });
        const processQueues: Array<Queue.Queue<SDKMessage>> = [];
        const firstCloseRequested = yield* Deferred.make<void>();
        const events: Array<ProviderAdapterV2Event> = [];
        const continuationRequests: Array<ProviderContinuationRequest> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          continuationRequests: {
            offer: (request) =>
              Effect.sync(() => {
                continuationRequests.push(request);
              }),
          },
          queryRunner: {
            allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
            open: () =>
              Effect.gen(function* () {
                const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                const isFirstProcess = processQueues.length === 0;
                processQueues.push(sdkMessages);
                return {
                  messages: Stream.fromQueue(sdkMessages),
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  // The first CLI process keeps streaming until the test ends
                  // it, so Stop stays parked waiting for it to exit.
                  close: isFirstProcess
                    ? Deferred.succeed(firstCloseRequested, undefined).pipe(Effect.asVoid)
                    : Queue.shutdown(sdkMessages),
                };
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-settled-stop-replaced");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-claude-settled-stop"),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        yield* runtime.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              events.push(event);
            }),
          ),
          Effect.forkScoped,
        );
        if (runtime.hasPendingBackgroundWork === undefined) {
          return yield* Effect.die("Claude adapter runtime must expose hasPendingBackgroundWork.");
        }
        const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
        const terminals = () => events.filter((event) => event.type === "turn.terminal");
        const now = yield* DateTime.now;

        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-settled-stop-replaced-a"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(processQueues[0]!, wakeTaskStarted);
        yield* Queue.offer(processQueues[0]!, turnOneResult);
        yield* awaitUntil(() => terminals().length === 1, "first turn terminal");
        const settledThread = providerThreadRosterEvents(events).at(-1)?.providerThread;
        const settledTurn = terminals()[0];
        assert.equal(settledThread?.pendingBackgroundTasks?.[0]?.taskId, WAKE_TASK_ID);

        const stop = yield* runtime
          .interruptTurn({
            providerThread: settledThread ?? providerThread,
            providerTurnId: settledTurn!.providerTurnId,
            requestRuntimeRestart: true,
          })
          .pipe(Effect.forkScoped);
        yield* Deferred.await(firstCloseRequested);

        // While Stop waits for the old CLI to exit, a new turn on another
        // model replaces the process and starts its own background task.
        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread: { ...providerThread, status: "active" },
            now,
            attemptId: RunAttemptId.make("attempt-claude-settled-stop-replaced-b"),
            text: "Start another background build.",
            attachments: [],
            providerTurnOrdinal: 2,
            modelSelection: {
              ...CLAUDE_TEST_MODEL_SELECTION,
              model: "claude-haiku-4-5-20251001",
            },
          }),
        );
        assert.lengthOf(processQueues, 2);
        const replacementTaskId = "replacement-task";
        yield* Queue.offer(
          processQueues[1]!,
          claudeSdkFrame({
            ...wakeTaskStarted,
            task_id: replacementTaskId,
            uuid: "00000000-0000-4000-8000-000000000905",
          }),
        );
        yield* awaitUntil(
          () =>
            providerThreadRosterEvents(events).at(-1)?.providerThread.pendingBackgroundTasks?.[0]
              ?.taskId === replacementTaskId,
          "replacement roster",
        );

        yield* Queue.shutdown(processQueues[0]!);
        yield* Fiber.join(stop);
        assert.isTrue(yield* hasPendingBackgroundWork);
        let quietYields = 0;
        yield* awaitUntil(() => quietYields++ >= 50, "late roster events");
        const latestThread = providerThreadRosterEvents(events).at(-1)?.providerThread;
        assert.equal(latestThread?.status, "active");
        assert.deepEqual(
          latestThread?.pendingBackgroundTasks?.map((task) => task.taskId),
          [replacementTaskId],
        );

        // The replacement's background task still wakes Claude once its
        // turn settles.
        yield* Queue.offer(
          processQueues[1]!,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000906",
            result: "Started another build.",
          }),
        );
        yield* awaitUntil(() => terminals().length === 2, "replacement turn terminal");
        yield* Queue.offer(
          processQueues[1]!,
          claudeSdkFrame({
            ...wakeNotification,
            task_id: replacementTaskId,
            uuid: "00000000-0000-4000-8000-000000000907",
          }),
        );
        yield* Queue.offer(
          processQueues[1]!,
          makeAssistantTextFrame({
            uuid: "00000000-0000-4000-8000-000000000908",
            text: WAKE_ASSISTANT_TEXT,
          }),
        );
        yield* awaitUntil(() => continuationRequests.length === 1, "replacement wake");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("clears the roster when a turn fails", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const failedResult = claudeSdkFrame({
          type: "result",
          subtype: "error_during_execution",
          duration_ms: 10,
          duration_api_ms: 10,
          is_error: true,
          num_turns: 1,
          result: "boom",
          stop_reason: "end_turn",
          total_cost_usd: 0,
          usage: {
            input_tokens: 1,
            output_tokens: 1,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
          modelUsage: {},
          permission_denials: [],
          errors: ["boom"],
          terminal_reason: "model_error",
          uuid: "00000000-0000-4000-8000-000000000203",
          session_id: WAKE_NATIVE_SESSION,
        });

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-roster-fail"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* awaitUntil(
          () =>
            providerThreadRosterEvents(harness.events).some(
              (event) => (event.providerThread.pendingBackgroundTasks?.length ?? 0) > 0,
            ),
          "roster after task_started",
        );
        yield* Queue.offer(harness.sdkMessages, failedResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "failed terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "failed");

        const afterFailure = providerThreadRosterEvents(harness.events).at(-1);
        assert.deepEqual(afterFailure?.providerThread.pendingBackgroundTasks ?? [], []);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect(
    "clears the replaced sibling native thread roster when openQuery switches processes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const idAllocator = yield* IdAllocator.IdAllocatorV2;
          const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "studio-claude-v2-sibling-replace-",
          });
          const nativeIds = ["native-thread-roster-a", "native-thread-roster-b"] as const;
          let allocateIndex = 0;
          // Real two-process model: each openQuery owns its own message queue.
          // A shared queue would mask sibling process death on replacement.
          const processQueues: Array<{
            readonly nativeThreadId: string;
            readonly queue: Queue.Queue<SDKMessage>;
          }> = [];
          const events: Array<ProviderAdapterV2Event> = [];
          const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            settings: DEFAULT_CLAUDE_SETTINGS,
            environment: {},
            attachmentsDir,
            fileSystem,
            path: yield* Path.Path,
            crypto: yield* Crypto.Crypto,
            idAllocator,
            continuationRequests: {
              offer: () => Effect.void,
            },
            queryRunner: {
              allocateSessionId: Effect.sync(() => {
                const next =
                  nativeIds[allocateIndex] ?? `native-thread-roster-extra-${allocateIndex}`;
                allocateIndex += 1;
                return next;
              }),
              open: (openInput) =>
                Effect.gen(function* () {
                  const nativeThreadId = openInput.options.sessionId ?? openInput.options.resume;
                  if (typeof nativeThreadId !== "string" || nativeThreadId.length === 0) {
                    return yield* Effect.die("openQuery must supply a native session id");
                  }
                  const queue = yield* Queue.unbounded<SDKMessage>();
                  processQueues.push({ nativeThreadId, queue });
                  return {
                    messages: Stream.fromQueue(queue),
                    offer: () => Effect.void,
                    setModel: () => Effect.void,
                    setPermissionMode: () => Effect.void,
                    interrupt: Effect.void,
                    close: Queue.shutdown(queue),
                  };
                }),
              forkSession: () => Effect.die("unused forkSession"),
              subagentLaunchToolUseId: () => Effect.succeed(null),
              assertComplete: Effect.void,
            },
          });
          const appThreadA = ThreadId.make("thread-claude-roster-a");
          const appThreadB = ThreadId.make("thread-claude-roster-b");
          const runtime = yield* adapter.openSession({
            threadId: appThreadA,
            providerSessionId: ProviderSessionId.make("provider-session-claude-sibling-replace"),
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          const providerThreadA = yield* runtime.ensureThread({
            threadId: appThreadA,
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          const providerThreadB = yield* runtime.ensureThread({
            threadId: appThreadB,
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          assert.notEqual(
            providerThreadA.nativeThreadRef?.nativeId,
            providerThreadB.nativeThreadRef?.nativeId,
          );
          yield* runtime.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                events.push(event);
              }),
            ),
            Effect.forkScoped,
          );
          if (runtime.hasPendingBackgroundWork === undefined) {
            return yield* Effect.die(
              "Claude adapter runtime must expose hasPendingBackgroundWork.",
            );
          }
          if (runtime.hasPendingBackgroundWorkForThread === undefined) {
            return yield* Effect.die(
              "Claude adapter runtime must expose hasPendingBackgroundWorkForThread.",
            );
          }
          const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
          const hasPendingBackgroundWorkForThread = runtime.hasPendingBackgroundWorkForThread;
          const now = yield* DateTime.now;
          const taskA = "task-roster-a";
          const taskB = "task-roster-b";

          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: appThreadA,
              providerThread: providerThreadA,
              now,
              attemptId: RunAttemptId.make("attempt-roster-iso-a"),
              text: "Background work on A.",
              attachments: [],
            }),
          );
          assert.equal(processQueues.length, 1);
          const processA = processQueues[0]!;
          yield* Queue.offer(
            processA.queue,
            claudeSdkFrame({
              type: "system",
              subtype: "task_started",
              task_id: taskA,
              tool_use_id: "toolu-roster-a",
              description: "work on A",
              is_backgrounded: true,
              task_type: "local_bash",
              uuid: "00000000-0000-4000-8000-000000000301",
              session_id: nativeIds[0],
            }),
          );
          yield* Queue.offer(
            processA.queue,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000302",
              result: "A settled with background work.",
            }),
          );
          yield* awaitUntil(
            () =>
              events.some(
                (event) =>
                  event.type === "turn.terminal" &&
                  event.providerThreadId === providerThreadA.id &&
                  event.status === "completed",
              ),
            "thread A terminal",
          );
          const rosterAAfterSettle = providerThreadRosterEvents(events).findLast(
            (event) => event.providerThread.id === providerThreadA.id,
          )?.providerThread.pendingBackgroundTasks;
          assert.deepEqual(rosterAAfterSettle ?? [], [
            { taskId: taskA, description: "work on A", kind: "command" },
          ]);
          assert.isTrue(yield* hasPendingBackgroundWork);
          assert.isTrue(yield* hasPendingBackgroundWorkForThread(providerThreadA));
          assert.isFalse(yield* hasPendingBackgroundWorkForThread(providerThreadB));

          // Starting B closes A's only live query. A can never emit a roster
          // clear from a dead process, so openQuery must idle-clear A.
          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: appThreadB,
              providerThread: { ...providerThreadB, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-roster-iso-b"),
              text: "Background work on B.",
              attachments: [],
            }),
          );
          assert.equal(processQueues.length, 2);
          yield* awaitUntil(
            () =>
              providerThreadRosterEvents(events).some(
                (event) =>
                  event.providerThread.id === providerThreadA.id &&
                  event.providerThread.status === "idle" &&
                  (event.providerThread.pendingBackgroundTasks?.length ?? 0) === 0,
              ),
            "sibling A roster cleared idle on process replacement",
          );
          assert.isFalse(yield* hasPendingBackgroundWorkForThread(providerThreadA));

          const processB = processQueues[1]!;
          yield* Queue.offer(
            processB.queue,
            claudeSdkFrame({
              type: "system",
              subtype: "task_started",
              task_id: taskB,
              tool_use_id: "toolu-roster-b",
              description: "work on B",
              is_backgrounded: true,
              task_type: "local_bash",
              uuid: "00000000-0000-4000-8000-000000000303",
              session_id: nativeIds[1],
            }),
          );
          yield* awaitUntil(
            () =>
              providerThreadRosterEvents(events).some(
                (event) =>
                  event.providerThread.id === providerThreadB.id &&
                  (event.providerThread.pendingBackgroundTasks?.length ?? 0) > 0,
              ),
            "thread B roster populated",
          );
          assert.isTrue(yield* hasPendingBackgroundWorkForThread(providerThreadB));
          assert.isTrue(yield* hasPendingBackgroundWork);
          // Starting B's process clears only B's process-scoped level; A stays
          // empty from the sibling replacement clear above.
          assert.isFalse(yield* hasPendingBackgroundWorkForThread(providerThreadA));

          yield* Queue.offer(
            processB.queue,
            claudeSdkFrame({
              type: "result",
              subtype: "error_during_execution",
              duration_ms: 10,
              duration_api_ms: 10,
              is_error: true,
              num_turns: 1,
              result: "B failed",
              stop_reason: "end_turn",
              total_cost_usd: 0,
              usage: {
                input_tokens: 1,
                output_tokens: 1,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
              },
              modelUsage: {},
              permission_denials: [],
              errors: ["B failed"],
              terminal_reason: "model_error",
              uuid: "00000000-0000-4000-8000-000000000304",
              session_id: nativeIds[1],
            }),
          );
          yield* awaitUntil(
            () =>
              events.some(
                (event) =>
                  event.type === "turn.terminal" &&
                  event.providerThreadId === providerThreadB.id &&
                  event.status === "failed",
              ),
            "thread B failed terminal",
          );

          const rosterBAfterFail = providerThreadRosterEvents(events).findLast(
            (event) => event.providerThread.id === providerThreadB.id,
          )?.providerThread.pendingBackgroundTasks;
          assert.deepEqual(rosterBAfterFail ?? [], []);
          assert.isFalse(yield* hasPendingBackgroundWorkForThread(providerThreadA));
          assert.isFalse(yield* hasPendingBackgroundWorkForThread(providerThreadB));
          assert.isFalse(yield* hasPendingBackgroundWork);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect.each(["full-access", "approval-required"] as const)(
    "keeps a queued wake turn's tool callback with its continuation in %s mode",
    (runtimeMode) =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const now = yield* DateTime.now;
          const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
            runtimeMode,
            interactionMode: "default",
            cwd: "/workspace",
          });
          const firstAttempt = RunAttemptId.make("attempt-claude-wake-callback-1");
          const userAttempt = RunAttemptId.make("attempt-claude-wake-callback-2");
          const continuationAttempt = RunAttemptId.make("attempt-claude-wake-callback-3");
          const planToolUseId = "toolu_01WakePlanExitPlanMode";
          const planMarkdown = "# Wake plan\n\n1. Report the background result.";
          const stamp = Effect.fnUntraced(function* (frame: SDKMessage, attemptId: RunAttemptId) {
            return claudeSdkFrame({
              ...frame,
              user_message_uuid: yield* ClaudeAdapterV2.claudePromptUuid(attemptId),
            });
          });
          const runOf = (attemptId: RunAttemptId) => RunId.make(`run-${attemptId}`);
          const planToolUse = claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: "msg_wake_plan",
              type: "message",
              role: "assistant",
              content: [
                {
                  type: "tool_use",
                  id: planToolUseId,
                  name: "ExitPlanMode",
                  input: { plan: planMarkdown },
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000741",
            session_id: WAKE_NATIVE_SESSION,
          });
          const planToolResult = claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: [
                {
                  type: "tool_result",
                  tool_use_id: planToolUseId,
                  content:
                    "The client captured your proposed plan. Stop here and wait for the user's feedback or implementation request in a later turn.",
                  is_error: true,
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000742",
            session_id: WAKE_NATIVE_SESSION,
          });

          // Turn 1 launches background work and echoes its prompt early.
          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: firstAttempt,
              text: "Run the build in the background.",
              attachments: [],
              runtimePolicy,
            }),
          );
          yield* Queue.offer(harness.sdkMessages, yield* stamp(wakeTaskStarted, firstAttempt));
          yield* Queue.offer(
            harness.sdkMessages,
            yield* stamp(
              makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000740", result: "STARTED" }),
              firstAttempt,
            ),
          );
          yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

          // The task finishes while the user's next prompt is queued, and the
          // CLI runs the wake turn first. That wake turn calls ExitPlanMode,
          // whose permission callback fires between its tool_use and result.
          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: userAttempt,
              text: "Reply with exactly: USER_REPLY",
              attachments: [],
              runtimePolicy,
              providerTurnOrdinal: 2,
            }),
          );
          yield* Queue.offer(harness.sdkMessages, wakeNotification);
          yield* Queue.offer(harness.sdkMessages, planToolUse);
          // The SDK asks for permission only after streaming the tool_use.
          yield* awaitUntil(
            () => Queue.sizeUnsafe(harness.sdkMessages) === 0,
            "the tool_use frame to be consumed",
          );
          let settleYields = 0;
          yield* awaitUntil(() => settleYields++ >= 50, "the tool_use frame to be handled");
          const canUseTool = harness.getOpenedOptions()?.canUseTool;
          assert.isFunction(canUseTool);
          const callback = yield* Effect.promise(() =>
            canUseTool!(
              "ExitPlanMode",
              { plan: planMarkdown },
              {
                signal: new AbortController().signal,
                toolUseID: planToolUseId,
                requestId: "request-wake-plan",
              },
            ),
          );
          assert.equal(callback?.behavior, "deny");
          assert.include(
            callback?.behavior === "deny" ? callback.message : "",
            "The client captured your proposed plan",
          );
          yield* Queue.offer(harness.sdkMessages, planToolResult);
          yield* Queue.offer(harness.sdkMessages, wakeResult);
          yield* awaitUntil(
            () => harness.continuationRequests.length === 1,
            "continuation request",
          );

          // The prompt's own turn follows and echoes its uuid.
          yield* Queue.offer(
            harness.sdkMessages,
            yield* stamp(
              makeAssistantTextFrame({
                uuid: "00000000-0000-4000-8000-000000000743",
                text: "USER_REPLY",
              }),
              userAttempt,
            ),
          );
          yield* Queue.offer(
            harness.sdkMessages,
            yield* stamp(
              makeResultFrame({
                uuid: "00000000-0000-4000-8000-000000000744",
                result: "USER_REPLY",
              }),
              userAttempt,
            ),
          );
          yield* awaitUntil(() => harness.terminalEvents().length === 2, "user turn terminal");

          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: continuationAttempt,
              text: "Background task completed.",
              attachments: [],
              runtimePolicy,
              providerTurnOrdinal: 3,
              messageCreatedBy: "agent",
              messageCreationSource: "provider",
            }),
          );
          yield* awaitUntil(() => harness.terminalEvents().length === 3, "continuation terminal");

          const latestItems = new Map(
            harness.events.flatMap((event) =>
              event.type === "turn_item.updated"
                ? [[String(event.turnItem.id), event.turnItem]]
                : [],
            ),
          );
          const planTool = [...latestItems.values()].find(
            (item) =>
              item.type === "dynamic_tool" && item.nativeItemRef?.nativeId === planToolUseId,
          );
          const proposedPlans = [...latestItems.values()].filter(
            (item) => item.type === "proposed_plan",
          );
          const plans = harness.events.flatMap((event) =>
            event.type === "plan.updated" && event.plan.kind === "proposed_plan"
              ? [event.plan]
              : [],
          );
          // Every update of the tool, from start to its (denied) result, is in
          // the continuation run; the user's turn never starts or fails it.
          const planToolRuns = harness.events.flatMap((event) =>
            event.type === "turn_item.updated" &&
            event.turnItem.nativeItemRef?.nativeId === planToolUseId &&
            event.turnItem.type === "dynamic_tool"
              ? [event.turnItem.runId]
              : [],
          );
          assert.isNotEmpty(planToolRuns);
          assert.isTrue(planToolRuns.every((runId) => runId === runOf(continuationAttempt)));
          assert.equal(planTool?.runId, runOf(continuationAttempt));
          // Claude was told the plan was captured, so it must be projected.
          assert.lengthOf(proposedPlans, 1);
          assert.equal(proposedPlans[0]?.runId, runOf(continuationAttempt));
          assert.isTrue(plans.length > 0);
          assert.isTrue(plans.every((plan) => plan.runId === runOf(continuationAttempt)));
          // Nothing from the wake turn reached the user's run.
          const userRunItems = [...latestItems.values()].filter(
            (item) => item.runId === runOf(userAttempt),
          );
          assert.deepEqual(
            userRunItems.map((item) => item.type),
            ["assistant_message"],
          );
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("stores a Bash result's stdout and stderr as command output", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const attemptId = RunAttemptId.make("attempt-claude-bash-output");
        const bashToolUseId = "toolu_01BashOutput";

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId,
            text: "Run it.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: "msg_bash_output",
              type: "message",
              role: "assistant",
              content: [
                {
                  type: "tool_use",
                  id: bashToolUseId,
                  name: "Bash",
                  input: { command: "git status" },
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000790",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: [
                { type: "tool_result", tool_use_id: bashToolUseId, content: "On branch main" },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000791",
            session_id: WAKE_NATIVE_SESSION,
            tool_use_result: {
              stdout: "On branch main",
              stderr: "warning: dirty",
              interrupted: false,
              isImage: false,
            },
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000792", result: "Done." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "turn terminal");

        const bash = harness.events.findLast(
          (event) =>
            event.type === "turn_item.updated" &&
            event.turnItem.nativeItemRef?.nativeId === bashToolUseId,
        );
        assert.equal(
          bash?.type === "turn_item.updated" && bash.turnItem.type === "command_execution"
            ? bash.turnItem.output
            : undefined,
          "On branch main\nwarning: dirty",
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("renders edit bodies and Bash outcomes from recorded SDK tool results", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const F = CLAUDE_TOOL_RESULT_FIXTURES;
        const fixtures: ReadonlyArray<ClaudeToolResultFixture> = Object.values(F);

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-tool-results"),
            text: "Edit and run.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: "msg_tool_results",
              type: "message",
              role: "assistant",
              content: fixtures.map((fixture) => ({
                type: "tool_use",
                id: fixture.id,
                name: fixture.name,
                input: fixture.input,
              })),
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000001100",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        // One result per user message, as the CLI sends them, so each carries
        // its structured result.
        for (const [index, fixture] of fixtures.entries()) {
          yield* Queue.offer(
            harness.sdkMessages,
            claudeSdkFrame({
              type: "user",
              message: {
                role: "user",
                content: [
                  {
                    type: "tool_result",
                    tool_use_id: fixture.id,
                    content: fixture.content,
                    ...(fixture.isError === undefined ? {} : { is_error: fixture.isError }),
                  },
                ],
              },
              parent_tool_use_id: null,
              uuid: `00000000-0000-4000-8000-${String(1101 + index).padStart(12, "0")}`,
              session_id: WAKE_NATIVE_SESSION,
              ...(fixture.toolUseResult === undefined
                ? {}
                : { tool_use_result: fixture.toolUseResult }),
            }),
          );
        }
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "00000000-0000-4000-8000-000000001199", result: "Done." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "turn terminal");

        const latestItem = (fixture: ClaudeToolResultFixture) => {
          const event = harness.events.findLast(
            (candidate) =>
              candidate.type === "turn_item.updated" &&
              candidate.turnItem.nativeItemRef?.nativeId === fixture.id,
          );
          if (event?.type !== "turn_item.updated") throw new Error(`No item for ${fixture.id}.`);
          return event.turnItem;
        };
        const edit = (fixture: ClaudeToolResultFixture) => {
          const item = latestItem(fixture);
          if (item.type !== "file_change") throw new Error(`${fixture.id} is ${item.type}.`);
          return {
            status: item.status,
            diffStr: item.diffStr,
            diffNote: item.diffNote,
            oldStr: item.oldStr,
            newStr: item.newStr,
          };
        };
        const command = (fixture: ClaudeToolResultFixture) => {
          const item = latestItem(fixture);
          if (item.type !== "command_execution") throw new Error(`${fixture.id} is ${item.type}.`);
          return { status: item.status, exitCode: item.exitCode, output: item.output };
        };
        const header = (path: string) =>
          `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`;

        assert.deepEqual(edit(F.editHunks), {
          status: "completed",
          diffStr:
            `${header("/workspace/src/math.ts")}@@ -1,3 +1,3 @@\n` +
            " export function add(a, b, c) {\n-  return a + b;\n+  return a + b + c;\n }\n",
          diffNote: undefined,
          oldStr: undefined,
          newStr: undefined,
        });
        assert.deepEqual(edit(F.editGitPatch), {
          status: "completed",
          diffStr: F.editGitPatch.toolUseResult.gitDiff.patch,
          diffNote: "git_patch",
          oldStr: undefined,
          newStr: undefined,
        });
        assert.deepEqual(edit(F.editInputOnly), {
          status: "completed",
          diffStr: `${header("/workspace/src/retry.ts")}@@ -1,1 +1,1 @@\n-const retries = 1;\n+const retries = 3;\n`,
          diffNote: "input_snippet",
          oldStr: "const retries = 1;",
          newStr: "const retries = 3;",
        });
        // Both edits in one patch, the second's hunk after the first's lines.
        assert.deepEqual(edit(F.editList), {
          status: "completed",
          diffStr:
            `${header("/workspace/src/names.ts")}` +
            "@@ -1,1 +1,1 @@\n-const first = 'a';\n+const first = 'b';\n" +
            "@@ -2,2 +2,2 @@\n keep();\n-drop();\n+add();\n",
          diffNote: "input_snippet",
          oldStr: undefined,
          newStr: undefined,
        });
        assert.deepEqual(edit(F.writeCreate), {
          status: "completed",
          diffStr:
            "diff --git a//workspace/notes/todo.md b//workspace/notes/todo.md\n" +
            "new file mode 100644\n--- /dev/null\n+++ b//workspace/notes/todo.md\n" +
            "@@ -0,0 +1,2 @@\n+# Todo\n+- ship\n",
          diffNote: undefined,
          oldStr: undefined,
          newStr: undefined,
        });
        assert.deepEqual(edit(F.writeUpdateWithoutHunks), {
          status: "completed",
          diffStr: undefined,
          diffNote: "overwrite_without_diff",
          oldStr: undefined,
          newStr: undefined,
        });
        assert.deepEqual(edit(F.notebookReplace), {
          status: "completed",
          diffStr: `${header("/workspace/analysis.ipynb")}@@ -1,1 +1,1 @@\n-df.head()\n+df.describe()\n`,
          diffNote: "input_snippet",
          oldStr: undefined,
          newStr: undefined,
        });
        const notebook = latestItem(F.notebookReplace);
        assert.equal(
          notebook.type === "file_change" ? notebook.fileName : undefined,
          "/workspace/analysis.ipynb",
        );
        // The error text holds a hunk header; it is kept as text, never a patch.
        assert.deepEqual(edit(F.editFailed), {
          status: "failed",
          diffStr: F.editFailed.toolUseResult,
          diffNote: undefined,
          oldStr: undefined,
          newStr: undefined,
        });

        assert.deepEqual(command(F.bashErrorExit), {
          status: "failed",
          exitCode: 2,
          output: F.bashErrorExit.toolUseResult,
        });
        // `git diff` exiting 1 is a plain result: completed, with no exit code.
        assert.deepEqual(command(F.bashNonErrorExit), {
          status: "completed",
          exitCode: undefined,
          output: F.bashNonErrorExit.toolUseResult.stdout,
        });
        assert.deepEqual(command(F.bashUnparsedError), {
          status: "failed",
          exitCode: undefined,
          output: F.bashUnparsedError.toolUseResult,
        });
        assert.deepEqual(command(F.bashInterrupted), {
          status: "interrupted",
          exitCode: undefined,
          output: F.bashInterrupted.content,
        });
        const interruptedNode = harness.events.findLast(
          (event) =>
            event.type === "node.updated" &&
            event.node.nativeItemRef?.nativeId === F.bashInterrupted.id,
        );
        assert.equal(
          interruptedNode?.type === "node.updated" ? interruptedNode.node.status : undefined,
          "interrupted",
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("answers an approval a held wake turn raises without waiting for the echo", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const approvalPolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "approval-required",
          interactionMode: "default",
          cwd: "/workspace",
        });
        const firstAttempt = RunAttemptId.make("attempt-claude-wake-approval-1");
        const userAttempt = RunAttemptId.make("attempt-claude-wake-approval-2");
        const bashToolUseId = "toolu_01WakeApprovalBash";
        const stamp = Effect.fnUntraced(function* (frame: SDKMessage, attemptId: RunAttemptId) {
          return claudeSdkFrame({
            ...frame,
            user_message_uuid: yield* ClaudeAdapterV2.claudePromptUuid(attemptId),
          });
        });

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: firstAttempt,
            text: "First.",
            attachments: [],
            runtimePolicy: approvalPolicy,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeAssistantTextFrame({ uuid: "00000000-0000-4000-8000-000000000780", text: "One." }),
            firstAttempt,
          ),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000781", result: "One." }),
            firstAttempt,
          ),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: userAttempt,
            text: "Second.",
            attachments: [],
            providerTurnOrdinal: 2,
            runtimePolicy: approvalPolicy,
          }),
        );
        // A queued wake turn asks to run Bash while its output is held.
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: "msg_wake_bash",
              type: "message",
              role: "assistant",
              content: [
                {
                  type: "tool_use",
                  id: bashToolUseId,
                  name: "Bash",
                  input: { command: "git status" },
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000782",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* awaitUntil(
          () => Queue.sizeUnsafe(harness.sdkMessages) === 0,
          "the tool_use frame to be consumed",
        );
        let settleYields = 0;
        yield* awaitUntil(() => settleYields++ >= 50, "the tool_use frame to be held");
        const permission = yield* Effect.promise(() =>
          harness.getOpenedOptions()!.canUseTool!(
            "Bash",
            { command: "git status" },
            {
              signal: new AbortController().signal,
              toolUseID: bashToolUseId,
              requestId: "request-wake-bash",
            },
          ),
        ).pipe(Effect.forkScoped);

        // The request is raised at once, releasing the held output to the
        // pending prompt turn (where it went before output was held), so the
        // user can answer it and the SDK is not left waiting on the echo.
        yield* awaitUntil(
          () => harness.events.some((event) => event.type === "runtime_request.updated"),
          "the approval request",
        );
        const request = harness.events.findLast(
          (event) => event.type === "runtime_request.updated",
        );
        const bashItems = harness.events.flatMap((event) =>
          event.type === "turn_item.updated" &&
          event.turnItem.nativeItemRef?.nativeId === bashToolUseId
            ? [event.turnItem.runId]
            : [],
        );
        assert.isNotEmpty(bashItems);
        assert.isTrue(bashItems.every((runId) => runId === RunId.make(`run-${userAttempt}`)));
        if (request?.type !== "runtime_request.updated") return;
        yield* harness.runtime.respondToRuntimeRequest({
          requestId: request.runtimeRequest.id,
          decision: "accept",
        });
        const result = yield* Fiber.join(permission);
        assert.equal(result?.behavior, "allow");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("drops a zero-turn task-notification result while awaiting a prompt echo", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const firstAttempt = RunAttemptId.make("attempt-claude-echo-debris-1");
        const secondAttempt = RunAttemptId.make("attempt-claude-echo-debris-2");
        const stamp = Effect.fnUntraced(function* (frame: SDKMessage, attemptId: RunAttemptId) {
          return claudeSdkFrame({
            ...frame,
            user_message_uuid: yield* ClaudeAdapterV2.claudePromptUuid(attemptId),
          });
        });

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: firstAttempt,
            text: "First.",
            attachments: [],
          }),
        );
        // The first turn echoes on its first frame: this process echoes early.
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeAssistantTextFrame({ uuid: "00000000-0000-4000-8000-000000000760", text: "One." }),
            firstAttempt,
          ),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000761", result: "One." }),
            firstAttempt,
          ),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: secondAttempt,
            text: "Second.",
            attachments: [],
            providerTurnOrdinal: 2,
          }),
        );
        // Lifecycle debris ahead of the prompt's own turn: a stale wake's
        // unstamped output, then its zero-turn result.
        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantTextFrame({ uuid: "00000000-0000-4000-8000-000000000764", text: "Stale." }),
        );
        yield* Queue.offer(harness.sdkMessages, staleTaskNotificationResult);
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeAssistantTextFrame({ uuid: "00000000-0000-4000-8000-000000000762", text: "Two." }),
            secondAttempt,
          ),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000763", result: "Two." }),
            secondAttempt,
          ),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "second turn terminal");
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
        assert.lengthOf(harness.continuationRequests, 0);
        // The debris' held output is released to the prompt's turn with its
        // echo, as it streamed before the gate existed.
        assert.deepEqual(
          harness.events.flatMap((event) =>
            event.type === "message.updated" && event.message.role === "assistant"
              ? [event.message.text]
              : [],
          ),
          ["One.", "Stale.", "Two."],
        );
        assert.isFalse(
          harness.events.some(
            (event) =>
              event.type === "message.updated" &&
              event.message.text === STALE_TASK_NOTIFICATION_RESULT_TEXT,
          ),
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("releases output held for a prompt echo when the stream ends", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) => Queue.shutdown(sdkMessages),
        });
        const now = yield* DateTime.now;
        const firstAttempt = RunAttemptId.make("attempt-claude-echo-1");
        const secondAttempt = RunAttemptId.make("attempt-claude-echo-2");
        const stamp = Effect.fnUntraced(function* (frame: SDKMessage, attemptId: RunAttemptId) {
          return claudeSdkFrame({
            ...frame,
            user_message_uuid: yield* ClaudeAdapterV2.claudePromptUuid(attemptId),
          });
        });
        const assistantTexts = () =>
          harness.events.flatMap((event) =>
            event.type === "message.updated" && event.message.role === "assistant"
              ? [event.message.text]
              : [],
          );

        // The first turn echoes its prompt uuid on its first frame, so this
        // CLI process is known to echo early.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: firstAttempt,
            text: "First.",
            attachments: [],
          }),
        );
        assert.equal(
          harness.offeredMessages[0]?.uuid,
          yield* ClaudeAdapterV2.claudePromptUuid(firstAttempt),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeAssistantTextFrame({ uuid: "00000000-0000-4000-8000-000000000701", text: "One." }),
            firstAttempt,
          ),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000702", result: "One." }),
            firstAttempt,
          ),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        // The second turn's first frame carries no echo, so it is held; the
        // stream then dies before any result.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: secondAttempt,
            text: "Second.",
            attachments: [],
            providerTurnOrdinal: 2,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantTextFrame({ uuid: "00000000-0000-4000-8000-000000000703", text: "Two." }),
        );
        let heldYields = 0;
        yield* awaitUntil(() => heldYields++ >= 50, "unechoed frame to be held");
        assert.deepEqual(assistantTexts(), ["One."]);

        yield* Queue.shutdown(harness.sdkMessages);
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "second turn terminal");
        assert.deepEqual(assistantTexts(), ["One.", "Two."]);
        assert.equal(harness.terminalEvents()[1]?.status, "failed");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("buffers wake output and requests a single continuation run", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-1"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "completed");
        assert.isTrue(yield* harness.hasPendingBackgroundWork);
        assert.lengthOf(harness.continuationRequests, 0);

        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        let quietYields = 0;
        yield* awaitUntil(() => quietYields++ >= 50, "notification-only quiet window");
        assert.lengthOf(harness.continuationRequests, 0);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);

        yield* Queue.offer(harness.sdkMessages, wakeAssistant);
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "continuation request");
        assert.equal(harness.continuationRequests[0]?.threadId, harness.threadId);
        assert.equal(harness.continuationRequests[0]?.providerThreadId, harness.providerThread.id);
        assert.equal(harness.continuationRequests[0]?.driver, ClaudeAdapterV2.CLAUDE_PROVIDER);
        assert.equal(harness.continuationRequests[0]?.detail, WAKE_SUMMARY);

        yield* Queue.offer(harness.sdkMessages, wakeResult);
        let settleYields = 0;
        yield* awaitUntil(() => settleYields++ >= 50, "wake result to settle into the buffer");
        assert.lengthOf(harness.continuationRequests, 1);
        assert.lengthOf(harness.terminalEvents(), 1);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("starts the wake run when Claude opens the wake turn, before its output", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-init-1"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        yield* harness.offerAndWait(wakeNotification);
        assert.lengthOf(harness.continuationRequests, 0);
        yield* harness.offerAndWait(wakeTurnInit);
        assert.lengthOf(harness.continuationRequests, 1);
        assert.equal(harness.continuationRequests[0]?.detail, WAKE_SUMMARY);

        // The run attaches while Claude still thinks: only the notification
        // and `init` are buffered, so the run waits for the turn's output.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-init-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        assert.lengthOf(harness.terminalEvents(), 1);

        yield* harness.offerAndWait(wakeAssistant);
        yield* harness.offerAndWait(wakeResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "wake run terminal");
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
        assert.lengthOf(harness.continuationRequests, 1);
        assert.isTrue(
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.text === WAKE_RESULT_TEXT,
          ),
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("does not offer a continuation for notification-only opaque work", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-notification-only"),
            text: "Start opaque background work.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        let quietYields = 0;
        yield* awaitUntil(() => quietYields++ >= 100, "notification-only quiet window");
        assert.lengthOf(harness.continuationRequests, 0);
        assert.lengthOf(harness.terminalEvents(), 1);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-notification-only-continuation"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(
          () => harness.terminalEvents().length === 2,
          "notification-only continuation terminal",
        );
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
        assert.lengthOf(harness.offeredMessages, 1);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("carries a rejected wake rate limit into the continuation failure", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        // 2026-09-25T11:10 AEST: the reset a real wake reported while the CLI
        // blocked its notification turn ("resets 11:10am (Australia/Sydney)").
        const resetsAt = 1790298600;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-limit-1"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* Queue.take(harness.terminalReceipts);

        // The CLI wakes with a rejected window before the continuation turn
        // exists, then blocks the wake turn itself.
        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        yield* harness.offerAndWait(
          claudeSdkFrame({
            type: "rate_limit_event",
            rate_limit_info: {
              status: "rejected",
              rateLimitType: "five_hour",
              resetsAt,
              overageStatus: "rejected",
            },
            uuid: "00000000-0000-4000-8000-000000000630",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        // The parked rate-limit frame rides along with the wake output; it
        // must not request a continuation on its own.
        assert.lengthOf(harness.continuationRequests, 0);
        yield* harness.offerAndWait(
          makeAssistantErrorFrame({
            uuid: "00000000-0000-4000-8000-000000000631",
            error: "rate_limit",
          }),
        );
        assert.lengthOf(harness.continuationRequests, 1);
        yield* harness.offerAndWait(
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000632",
            result: "You've hit your session limit · resets 11:10am (Australia/Sydney)",
            isError: true,
            apiErrorStatus: 429,
            terminalReason: "api_error",
            origin: { kind: "task-notification" },
          }),
        );
        assert.lengthOf(harness.continuationRequests, 1);

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-limit-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal?.status, "failed");
        if (terminal === undefined || terminal.status !== "failed") return;
        assert.equal(terminal.failure.class, "usage_limit");
        assert.equal(terminal.failure.resetAt, "2026-09-25T01:10:00.000Z");
        // The rejected window is announced once the replay has a turn to own it.
        const pause = yield* Queue.take(harness.systemNoticeReceipts);
        assert.equal(pause.turnItem.type, "system_notice");
        if (pause.turnItem.type !== "system_notice") return;
        assert.include(pause.turnItem.message, "This turn is paused until the 5-hour limit");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("leaves buffered wake messages for the continuation queued behind a user turn", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-4a"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        yield* Queue.offer(harness.sdkMessages, wakeResult);
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "continuation request");

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-4b"),
            text: "How is the build going?",
            attachments: [],
            providerTurnOrdinal: 2,
          }),
        );

        // The user prompt reaches the CLI and the buffer stays untouched: the
        // wake result must not settle the user turn or surface under it.
        yield* awaitUntil(() => harness.offeredMessages.length === 2, "user prompt offered");
        assert.lengthOf(harness.terminalEvents(), 1);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000105",
            result: "The build passed; nothing else pending.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "user turn terminal");
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
        assert.isFalse(
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.text === WAKE_RESULT_TEXT,
          ),
        );

        // The continuation run queued behind the user turn drains the wake
        // output afterwards.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-4c"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 3,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 3, "continuation terminal");
        assert.equal(harness.terminalEvents()[2]?.status, "completed");
        assert.lengthOf(harness.offeredMessages, 2);
        assert.isTrue(
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.text === WAKE_RESULT_TEXT,
          ),
        );
        assert.isFalse(
          harness.events.some(
            (event) =>
              event.type !== "provider_thread.updated" &&
              JSON.stringify(event).includes(WAKE_TASK_ID),
          ),
        );
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("terminalizes an agent server wake from a positive task-notification result", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const wakeText = "The background command completed.";

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-agent-server-wake"),
            text: "Background task completed.",
            attachments: [],
            messageCreatedBy: "agent",
            messageCreationSource: "server",
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantTextFrame({
            uuid: "00000000-0000-4000-8000-00000000010b",
            text: wakeText,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-00000000010c",
            result: wakeText,
            numTurns: 154,
            origin: { kind: "task-notification" },
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "server wake terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "completed");

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-agent-server-next"),
            text: "What finished?",
            attachments: [],
            providerTurnOrdinal: 2,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-00000000010d",
            result: "The background command finished.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "queued turn terminal");
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("terminalizes a user mobile turn from a positive task-notification result", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const fallbackText = "The ordinary mobile turn completed.";

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-mobile-notif-origin"),
            text: "Complete this task.",
            attachments: [],
            messageCreationSource: "mobile",
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-00000000010e",
            result: fallbackText,
            numTurns: 60,
            origin: { kind: "task-notification" },
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "mobile turn terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "completed");
        assert.isTrue(
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.text === fallbackText,
          ),
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("ignores a zero-turn task-notification origin result during a normal user turn", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const probeAssistantText = "Probe after stale task-notification result.";
        const recoveryAssistantText = "Recovered after the interrupt; continuing.";
        const staleResultText = STALE_TASK_NOTIFICATION_RESULT_TEXT;
        const hasMessageText = (text: string) =>
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.text === text,
          );

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-stale-notif-1"),
            text: "Continue after interrupt.",
            attachments: [],
          }),
        );
        yield* awaitUntil(() => harness.offeredMessages.length === 1, "recovery prompt offered");

        // Live interleaving seen after interrupt recovery: a stale stopped
        // task_notification and its task-notification-origin result arrive
        // before the real root assistant stream.
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "task_notification",
            task_id: "task-stale-stopped",
            tool_use_id: "toolu-stale-stopped",
            status: "stopped",
            output_file: "/tmp/task-stale-stopped.log",
            summary: "",
            uuid: "00000000-0000-4000-8000-000000000107",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(harness.sdkMessages, staleTaskNotificationResult);
        // Queue-ordered probe: once this assistant text is emitted, the stale
        // origin result ahead of it has been consumed.
        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantTextFrame({
            uuid: "00000000-0000-4000-8000-00000000010a",
            text: probeAssistantText,
          }),
        );

        yield* awaitUntil(
          () => hasMessageText(probeAssistantText),
          "probe assistant after stale task-notification result",
        );
        assert.lengthOf(harness.terminalEvents(), 0);
        assert.isFalse(hasMessageText(staleResultText));

        yield* Queue.offer(
          harness.sdkMessages,
          makeAssistantTextFrame({
            uuid: "00000000-0000-4000-8000-000000000108",
            text: recoveryAssistantText,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000109",
            result: recoveryAssistantText,
          }),
        );

        yield* awaitUntil(() => harness.terminalEvents().length === 1, "user turn terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "completed");
        assert.isTrue(hasMessageText(recoveryAssistantText));
        assert.isFalse(hasMessageText(staleResultText));
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("terminalizes a zero-turn task-notification result in a provider continuation", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-zero-continuation-1"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-00000000010f",
            result: "Wake result with no model turns.",
            numTurns: 0,
            origin: { kind: "task-notification" },
          }),
        );
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "continuation request");

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-zero-continuation-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "continuation terminal");
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect(
    "emits one interrupted terminal for a positive task-notification result racing interrupt",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const closeGate = yield* Deferred.make<void>();
          const testScope = yield* Scope.Scope;
          yield* Scope.addFinalizer(testScope, Deferred.succeed(closeGate, undefined));
          const interruptStarted = yield* Deferred.make<void>();
          const harness = yield* makeWakeHarnessWithOptions({
            close: (sdkMessages) =>
              Deferred.await(closeGate).pipe(Effect.andThen(Queue.shutdown(sdkMessages))),
            interrupt: Deferred.succeed(interruptStarted, undefined),
          });
          const idAllocator = yield* IdAllocator.IdAllocatorV2;
          const now = yield* DateTime.now;
          const attemptId = RunAttemptId.make("attempt-claude-interrupt-positive-notif");
          const providerTurnId = idAllocator.derive.providerTurn({
            driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
            nativeTurnId: `turn:${attemptId}`,
          });

          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId,
              text: "Stop this task.",
              attachments: [],
            }),
          );
          yield* harness.runtime
            .interruptTurn({ providerThread: harness.providerThread, providerTurnId })
            .pipe(Effect.forkScoped);
          yield* Deferred.await(interruptStarted);
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000115",
              result: "Late result after interrupt.",
              numTurns: 7,
              origin: { kind: "task-notification" },
            }),
          );
          const terminalized = Exit.isSuccess(
            yield* awaitUntil(
              () => harness.terminalEvents().length === 1,
              "interrupted terminal",
            ).pipe(Effect.exit),
          );
          yield* Deferred.succeed(closeGate, undefined);
          assert.isTrue(terminalized);
          assert.equal(harness.terminalEvents()[0]?.status, "interrupted");
          assert.lengthOf(harness.terminalEvents(), 1);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("ends the turn when the CLI never answers the interrupt", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const interruptStarted = yield* Deferred.make<void>();
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) => Queue.shutdown(sdkMessages),
          // A hung CLI: the interrupt request is sent and never acknowledged.
          interrupt: Deferred.succeed(interruptStarted, undefined).pipe(
            Effect.andThen(Effect.never),
          ),
        });
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const attemptId = RunAttemptId.make("attempt-claude-interrupt-unanswered");
        const providerTurnId = idAllocator.derive.providerTurn({
          driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
          nativeTurnId: `turn:${attemptId}`,
        });
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId,
            text: "Stop this task.",
            attachments: [],
          }),
        );
        const stopped = yield* harness.runtime
          .interruptTurn({ providerThread: harness.providerThread, providerTurnId })
          .pipe(Effect.forkScoped);
        yield* Deferred.await(interruptStarted);
        yield* TestClock.adjust("11 seconds");
        yield* Fiber.join(stopped);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "interrupted terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "interrupted");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("holds the folder change until Stop has closed the CLI and its tools", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const calls: string[] = [];
        let threadId = "";
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) =>
            Effect.sync(() => calls.push(`close held=${stopTeardownPending(threadId)}`)).pipe(
              Effect.andThen(Queue.shutdown(sdkMessages)),
            ),
          rememberProcessTree: Effect.sync(() =>
            calls.push(`remember held=${stopTeardownPending(threadId)}`),
          ),
          endProcessTree: Effect.sync(() => calls.push("end")),
        });
        threadId = harness.threadId;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const attemptId = RunAttemptId.make("attempt-claude-stop-ends-tools");
        const providerTurnId = idAllocator.derive.providerTurn({
          driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
          nativeTurnId: `turn:${attemptId}`,
        });
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId,
            text: "Run the tests.",
            attachments: [],
          }),
        );
        yield* harness.runtime.interruptTurn({
          providerThread: harness.providerThread,
          providerTurnId,
        });
        // The CLI's output ended, so the runner ended its tree; no second end here.
        assert.deepEqual(calls, ["remember held=true", "remember held=true", "close held=true"]);
        assert.equal(stopTeardownPending(harness.threadId), false);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("still closes the CLI when it rejects the interrupt", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const closes: string[] = [];
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) =>
            Effect.sync(() => closes.push("close")).pipe(
              Effect.andThen(Queue.shutdown(sdkMessages)),
            ),
          interrupt: Effect.fail(
            new ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError({
              method: "interrupt",
              cause: "interrupt rejected",
            }),
          ),
        });
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const attemptId = RunAttemptId.make("attempt-claude-stop-rejected");
        const providerTurnId = idAllocator.derive.providerTurn({
          driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
          nativeTurnId: `turn:${attemptId}`,
        });
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId,
            text: "Run the tests.",
            attachments: [],
          }),
        );
        yield* harness.runtime.interruptTurn({
          providerThread: harness.providerThread,
          providerTurnId,
        });
        assert.deepEqual(closes, ["close"]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("drops zero-turn task-notification debris racing interrupt", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const closeGate = yield* Deferred.make<void>();
        const testScope = yield* Scope.Scope;
        yield* Scope.addFinalizer(testScope, Deferred.succeed(closeGate, undefined));
        const interruptStarted = yield* Deferred.make<void>();
        const harness = yield* makeWakeHarnessWithOptions({
          close: (sdkMessages) =>
            Deferred.await(closeGate).pipe(Effect.andThen(Queue.shutdown(sdkMessages))),
          interrupt: Deferred.succeed(interruptStarted, undefined),
        });
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const now = yield* DateTime.now;
        const attemptId = RunAttemptId.make("attempt-claude-interrupt-zero-notif");
        const providerTurnId = idAllocator.derive.providerTurn({
          driver: ClaudeAdapterV2.CLAUDE_PROVIDER,
          nativeTurnId: `turn:${attemptId}`,
        });
        const staleText = "Zero-turn debris must not leak.";

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId,
            text: "Stop this task.",
            attachments: [],
          }),
        );
        yield* harness.runtime
          .interruptTurn({ providerThread: harness.providerThread, providerTurnId })
          .pipe(Effect.forkScoped);
        yield* Deferred.await(interruptStarted);
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000116",
            result: staleText,
            numTurns: 0,
            origin: { kind: "task-notification" },
          }),
        );
        let debrisYields = 0;
        yield* awaitUntil(() => debrisYields++ >= 50, "zero-turn debris consumed");
        yield* Deferred.succeed(closeGate, undefined);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "interrupted terminal");
        assert.lengthOf(harness.terminalEvents(), 1);
        assert.equal(harness.terminalEvents()[0]?.status, "interrupted");
        assert.isFalse(
          harness.events.some(
            (event) => event.type === "message.updated" && event.message.text === staleText,
          ),
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("fails a positive task-notification error result", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-positive-notif-error"),
            text: "Run the task.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000117",
            result: "The task failed.",
            numTurns: 7,
            origin: { kind: "task-notification" },
            subtype: "error_during_execution",
            isError: true,
            errors: ["The task failed."],
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "failed terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "failed");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("settles a continuation turn immediately when no wake output is buffered", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-3"),
            text: "Background task completed.",
            attachments: [],
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );

        yield* awaitUntil(() => harness.terminalEvents().length === 1, "spurious terminal");
        assert.equal(harness.terminalEvents()[0]?.status, "completed");
        assert.lengthOf(harness.offeredMessages, 0);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  // The CLI sends one frame per content block, each carrying the id of the
  // native message it belongs to.
  const makeSubagentAssistantFrames = (input: {
    readonly parentToolUseId: string;
    readonly uuid: string;
    readonly messageId?: string;
    readonly text?: string;
    readonly bashToolUseId?: string;
  }): ReadonlyArray<SDKMessage> =>
    [
      ...(input.text === undefined ? [] : [{ type: "text", text: input.text }]),
      ...(input.bashToolUseId === undefined
        ? []
        : [
            {
              type: "tool_use",
              id: input.bashToolUseId,
              name: "Bash",
              input: { command: "git log -5" },
            },
          ]),
    ].map((block, index) =>
      claudeSdkFrame({
        type: "assistant",
        message: {
          model: "claude-sonnet-4-6",
          id: input.messageId ?? `msg_${input.uuid}`,
          type: "message",
          role: "assistant",
          content: [block],
        },
        parent_tool_use_id: input.parentToolUseId,
        uuid: index === 0 ? input.uuid : `${input.uuid}:${index}`,
        session_id: WAKE_NATIVE_SESSION,
      }),
    );
  const makeSubagentToolResultFrame = (input: {
    readonly parentToolUseId: string;
    readonly uuid: string;
    readonly toolUseId: string;
  }) =>
    claudeSdkFrame({
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: input.toolUseId, content: "ok" }],
      },
      parent_tool_use_id: input.parentToolUseId,
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
    });
  const makeSubagentTaskStartedFrame = (input: {
    readonly taskId: string;
    readonly toolUseId: string;
    readonly uuid: string;
  }) =>
    claudeSdkFrame({
      type: "system",
      subtype: "task_started",
      task_id: input.taskId,
      tool_use_id: input.toolUseId,
      description: "Audit recent commits",
      subagent_type: "general-purpose",
      is_backgrounded: true,
      task_type: "local_agent",
      prompt: "Audit the last five commits.",
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
    });
  const makeSubagentNotificationFrame = (input: {
    readonly taskId: string;
    readonly toolUseId: string;
    readonly summary: string;
    readonly uuid: string;
  }) =>
    claudeSdkFrame({
      type: "system",
      subtype: "task_notification",
      task_id: input.taskId,
      tool_use_id: input.toolUseId,
      status: "completed",
      output_file: `/tmp/${input.taskId}.output`,
      summary: input.summary,
      uuid: input.uuid,
      session_id: WAKE_NATIVE_SESSION,
    });
  const subagentRouting = (
    events: ReadonlyArray<ProviderAdapterV2Event>,
    nativeToolIds: ReadonlyArray<string>,
  ) => {
    const childThreadId =
      events.find((event) => event.type === "subagent.updated")?.subagent.childThreadId ??
      undefined;
    const toolThreadIds = new Map<string, Set<string>>();
    for (const event of events) {
      const nativeId =
        event.type === "turn_item.updated" ? event.turnItem.nativeItemRef?.nativeId : undefined;
      if (event.type === "turn_item.updated" && nativeId && nativeToolIds.includes(nativeId)) {
        toolThreadIds.set(
          nativeId,
          (toolThreadIds.get(nativeId) ?? new Set()).add(event.turnItem.threadId),
        );
      }
    }
    const assistantTexts = (threadId: string | undefined) =>
      events.flatMap((event) =>
        event.type === "message.updated" &&
        event.message.role === "assistant" &&
        event.message.threadId === threadId
          ? [event.message.text]
          : [],
      );
    return { childThreadId, toolThreadIds, assistantTexts };
  };

  it.effect("settles a notification-only continuation when Claude never opens a wake turn", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const taskId = "task-folded-notification";
        const toolUseId = "toolu_folded_notification";
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-folded-1"),
            text: "Translate the strings in the background.",
            attachments: [],
            providerTurnOrdinal: 1,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeSubagentTaskStartedFrame({
            taskId,
            toolUseId,
            uuid: "00000000-0000-4000-8000-000000000a01",
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000a02", result: "Started." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        yield* Queue.offer(
          harness.sdkMessages,
          makeSubagentNotificationFrame({
            taskId,
            toolUseId,
            summary: "TRANSLATED",
            uuid: "00000000-0000-4000-8000-000000000a03",
          }),
        );
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "subagent wake");
        // Claude already consumed the notification, so no wake turn follows.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-folded-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* TestClock.adjust("29 seconds");
        assert.lengthOf(harness.terminalEvents(), 1);
        yield* TestClock.adjust("2 seconds");
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "continuation terminal");
        assert.equal(harness.terminalEvents()[1]?.status, "completed");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect(
    "settles a continuation whose buffer holds only subagent output and notifications",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const now = yield* DateTime.now;
          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-streaming-1"),
              text: "Run two audits in the background.",
              attachments: [],
              providerTurnOrdinal: 1,
            }),
          );
          for (const [taskId, toolUseId, uuid] of [
            ["task-folded-a", "toolu_folded_a", "00000000-0000-4000-8000-000000000c01"],
            ["task-streaming-b", "toolu_streaming_b", "00000000-0000-4000-8000-000000000c02"],
          ] as const) {
            yield* Queue.offer(
              harness.sdkMessages,
              makeSubagentTaskStartedFrame({ taskId, toolUseId, uuid }),
            );
          }
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000c03", result: "Started." }),
          );
          yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
          yield* Queue.offer(
            harness.sdkMessages,
            makeSubagentNotificationFrame({
              taskId: "task-folded-a",
              toolUseId: "toolu_folded_a",
              summary: "A DONE",
              uuid: "00000000-0000-4000-8000-000000000c04",
            }),
          );
          yield* awaitUntil(() => harness.continuationRequests.length === 1, "subagent wake");
          // Subagent B keeps streaming while the root stays idle.
          for (const frame of makeSubagentAssistantFrames({
            parentToolUseId: "toolu_streaming_b",
            uuid: "00000000-0000-4000-8000-000000000c05",
            text: "Still auditing.",
          })) {
            yield* harness.offerAndWait(frame);
          }
          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-streaming-2"),
              text: "Background task completed.",
              attachments: [],
              providerTurnOrdinal: 2,
              messageCreatedBy: "agent",
              messageCreationSource: "provider",
            }),
          );
          yield* TestClock.adjust("31 seconds");
          yield* awaitUntil(() => harness.terminalEvents().length === 2, "continuation terminal");
          assert.equal(harness.terminalEvents()[1]?.status, "completed");
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("keeps a notification-only continuation open once Claude opens the wake turn", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const taskId = "task-late-wake";
        const toolUseId = "toolu_late_wake";
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-late-1"),
            text: "Audit in the background.",
            attachments: [],
            providerTurnOrdinal: 1,
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeSubagentTaskStartedFrame({
            taskId,
            toolUseId,
            uuid: "00000000-0000-4000-8000-000000000b01",
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000b02", result: "Started." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        yield* Queue.offer(
          harness.sdkMessages,
          makeSubagentNotificationFrame({
            taskId,
            toolUseId,
            summary: "AUDITED",
            uuid: "00000000-0000-4000-8000-000000000b03",
          }),
        );
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "subagent wake");
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-late-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* harness.offerAndWait(wakeAssistant);
        yield* TestClock.adjust("31 seconds");
        assert.lengthOf(harness.terminalEvents(), 1);
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000b05", result: "Done." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "wake terminal");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("a subagent re-run in the foreground does not join a later wake", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const taskId = "task-foreground-rerun";
        const toolUseId = "toolu_foreground_rerun";
        const userTurn = (attempt: string, providerTurnOrdinal: number) =>
          harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make(attempt),
              text: "Go on.",
              attachments: [],
              providerTurnOrdinal,
            }),
          );
        const result = (uuid: string) => makeResultFrame({ uuid, result: "Done." });
        const ended = (uuid: string) =>
          makeSubagentNotificationFrame({ taskId, toolUseId, summary: "AUDITED", uuid });

        yield* userTurn("attempt-rerun-1", 1);
        yield* Queue.offer(
          harness.sdkMessages,
          makeSubagentTaskStartedFrame({
            taskId,
            toolUseId,
            uuid: "00000000-0000-4000-8000-000000000901",
          }),
        );
        yield* Queue.offer(harness.sdkMessages, result("00000000-0000-4000-8000-000000000902"));
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        // The backgrounded subagent ends idle; its wake names it.
        yield* Queue.offer(harness.sdkMessages, ended("00000000-0000-4000-8000-000000000903"));
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "subagent wake");
        yield* Queue.offer(harness.sdkMessages, result("00000000-0000-4000-8000-000000000904"));
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-rerun-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "wake terminal");

        // A later turn re-runs it in the foreground and starts a background command.
        yield* userTurn("attempt-rerun-3", 3);
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            ...makeSubagentTaskStartedFrame({
              taskId,
              toolUseId,
              uuid: "00000000-0000-4000-8000-000000000905",
            }),
            is_backgrounded: false,
          }),
        );
        yield* Queue.offer(harness.sdkMessages, ended("00000000-0000-4000-8000-000000000906"));
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, result("00000000-0000-4000-8000-000000000907"));
        yield* awaitUntil(() => harness.terminalEvents().length === 3, "third turn terminal");

        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        yield* Queue.offer(harness.sdkMessages, wakeAssistant);
        yield* awaitUntil(() => harness.continuationRequests.length === 2, "command wake");
        assert.equal(
          harness.continuationRequests[1]?.notification?.summary,
          `Command "${WAKE_TASK_DESCRIPTION}" finished`,
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("a turn that fails to start does not expire a queued wake's report", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const userTurn = (
          attempt: string,
          providerTurnOrdinal: number,
          attachments: ProviderAdapterV2TurnInput["message"]["attachments"] = [],
        ) =>
          harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make(attempt),
              text: "Go on.",
              attachments,
              providerTurnOrdinal,
            }),
          );

        yield* userTurn("attempt-failed-start-1", 1);
        yield* Queue.offer(harness.sdkMessages, wakeTaskStarted);
        yield* Queue.offer(harness.sdkMessages, turnOneResult);
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        // The command ends idle; Claude has not started its wake yet.
        yield* Queue.offer(harness.sdkMessages, wakeNotification);
        let notificationYields = 0;
        yield* awaitUntil(() => notificationYields++ >= 50, "notification to be recorded");
        assert.isFalse(yield* harness.hasPendingBackgroundWork);

        // The next prompt names an attachment that is gone, so it never reaches Claude.
        const missing = ChatImageAttachment.make({
          type: "image",
          id: ChatAttachmentId.make("thread-claude-wake-12345678-1234-1234-1234-123456789abc"),
          name: "gone.png",
          mimeType: "image/png",
          sizeBytes: 4,
        });
        const failed = yield* Effect.exit(userTurn("attempt-failed-start-2", 2, [missing]));
        assert.isTrue(Exit.isFailure(failed));

        // The user's next prompt runs before Claude's wake does.
        yield* userTurn("attempt-failed-start-3", 2);
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000911", result: "Answered." }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "second turn terminal");

        yield* Queue.offer(harness.sdkMessages, wakeAssistant);
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "command wake");
        assert.equal(
          harness.continuationRequests[0]?.notification?.summary,
          `Command "${WAKE_TASK_DESCRIPTION}" finished`,
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("keeps a subagent a queued wake turn launches with its continuation", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const TASK_ID = "a-wake-launched-subagent";
        const TOOL_USE_ID = "toolu_01WakeLaunchedAgent";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const firstAttempt = RunAttemptId.make("attempt-claude-wake-subagent-1");
        const userAttempt = RunAttemptId.make("attempt-claude-wake-subagent-2");
        const continuationAttempt = RunAttemptId.make("attempt-claude-wake-subagent-3");
        const runOf = (attemptId: RunAttemptId) => RunId.make(`run-${attemptId}`);
        const stamp = Effect.fnUntraced(function* (frame: SDKMessage, attemptId: RunAttemptId) {
          return claudeSdkFrame({
            ...frame,
            user_message_uuid: yield* ClaudeAdapterV2.claudePromptUuid(attemptId),
          });
        });

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: firstAttempt,
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, yield* stamp(wakeTaskStarted, firstAttempt));
        yield* Queue.offer(
          harness.sdkMessages,
          yield* stamp(
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000770", result: "STARTED" }),
            firstAttempt,
          ),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        // While the user's prompt is queued, the wake turn launches a
        // subagent; its lifecycle and child frames follow the wake turn.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: userAttempt,
            text: "Reply with exactly: USER_REPLY",
            attachments: [],
            providerTurnOrdinal: 2,
          }),
        );
        const wakeFrames = [
          wakeNotification,
          claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: "msg_wake_agent",
              type: "message",
              role: "assistant",
              content: [
                {
                  type: "tool_use",
                  id: TOOL_USE_ID,
                  name: "Agent",
                  input: { description: "Audit recent commits", prompt: "Audit them." },
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000771",
            session_id: WAKE_NATIVE_SESSION,
          }),
          makeSubagentTaskStartedFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000772",
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000773",
            text: "AUDIT_DONE",
          }),
          makeSubagentNotificationFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            summary: "AUDIT_DONE",
            uuid: "00000000-0000-4000-8000-000000000774",
          }),
          claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: [{ type: "tool_result", tool_use_id: TOOL_USE_ID, content: "AUDIT_DONE" }],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000775",
            session_id: WAKE_NATIVE_SESSION,
          }),
          wakeResult,
          yield* stamp(
            makeAssistantTextFrame({
              uuid: "00000000-0000-4000-8000-000000000776",
              text: "USER_REPLY",
            }),
            userAttempt,
          ),
          yield* stamp(
            makeResultFrame({ uuid: "00000000-0000-4000-8000-000000000777", result: "USER_REPLY" }),
            userAttempt,
          ),
        ];
        for (const frame of wakeFrames) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "user turn terminal");

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: continuationAttempt,
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 3,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 3, "continuation terminal");

        const subagentRuns = harness.events.flatMap((event) =>
          event.type === "subagent.updated" && event.subagent.nativeTaskRef?.nativeId === TASK_ID
            ? [event.subagent.runId]
            : [],
        );
        assert.isNotEmpty(subagentRuns);
        assert.isTrue(subagentRuns.every((runId) => runId === runOf(continuationAttempt)));
        const finalSubagent = harness.events.findLast(
          (event) =>
            event.type === "subagent.updated" && event.subagent.nativeTaskRef?.nativeId === TASK_ID,
        );
        assert.equal(
          finalSubagent?.type === "subagent.updated" && finalSubagent.subagent.status,
          "completed",
        );
        const userRunItems = harness.events.flatMap((event) =>
          event.type === "turn_item.updated" && event.turnItem.runId === runOf(userAttempt)
            ? [event.turnItem.type]
            : [],
        );
        assert.deepEqual([...new Set(userRunItems)], ["assistant_message"]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("routes a subagent that starts while the root turn is idle", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const TASK_ID = "task-idle-subagent";
        const TOOL_USE_ID = "toolu-idle-subagent";
        const FINAL_REPORT = "Idle auditor done.";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-idle-subagent-1"),
            text: "Wait for background work.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000331",
            result: "Waiting in the background.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        // A native wake turn launches a new subagent while Studio has no turn.
        const idleFrames = [
          makeSubagentTaskStartedFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000332",
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000333",
            text: "Idle auditor working.",
            bashToolUseId: "toolu-idle-bash",
          }),
          makeSubagentToolResultFrame({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000334",
            toolUseId: "toolu-idle-bash",
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000335",
            text: FINAL_REPORT,
          }),
          makeSubagentNotificationFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            summary: FINAL_REPORT,
            uuid: "00000000-0000-4000-8000-000000000336",
          }),
        ];
        for (const frame of idleFrames) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "continuation request");
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000337",
            result: "The idle auditor finished.",
          }),
        );
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-idle-subagent-2"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "continuation terminal");

        const routing = subagentRouting(harness.events, ["toolu-idle-bash"]);
        assert.isDefined(routing.childThreadId);
        assert.deepEqual(
          [...(routing.toolThreadIds.get("toolu-idle-bash") ?? [])],
          [routing.childThreadId],
        );
        assert.deepEqual(routing.assistantTexts(routing.childThreadId), [
          "Idle auditor working.",
          FINAL_REPORT,
        ]);
        assert.deepEqual(routing.assistantTexts(harness.threadId), [
          "Waiting in the background.",
          "The idle auditor finished.",
        ]);
        const finalSubagent = harness.events.findLast((event) => event.type === "subagent.updated");
        assert.equal(
          finalSubagent?.type === "subagent.updated" && finalSubagent.subagent.status,
          "completed",
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("keeps a subagent tool's name when its result lands after the root turn ended", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const TASK_ID = "task-carried-tool";
        const TOOL_USE_ID = "toolu-carried-agent";
        const BASH_ID = "toolu-carried-bash";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-carried-tool-1"),
            text: "Audit in the background.",
            attachments: [],
          }),
        );
        // The subagent asks for Bash while the root turn is still open.
        for (const frame of [
          makeSubagentTaskStartedFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000391",
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000392",
            text: "Checking history.",
            bashToolUseId: BASH_ID,
          }),
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000393",
            result: "Auditing in the background.",
          }),
        ]) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        // Its result arrives during the next root turn.
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-carried-tool-2"),
            text: "Anything new?",
            attachments: [],
            providerTurnOrdinal: 2,
          }),
        );
        for (const frame of [
          makeSubagentToolResultFrame({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000394",
            toolUseId: BASH_ID,
          }),
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000395",
            result: "Still auditing.",
          }),
        ]) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "second turn terminal");

        const bashItems = harness.events.flatMap((event) =>
          event.type === "turn_item.updated" && event.turnItem.nativeItemRef?.nativeId === BASH_ID
            ? [event.turnItem]
            : [],
        );
        const last = bashItems.at(-1);
        assert.isDefined(last);
        assert.notEqual(last?.status, "running");
        // The command keeps its type and command line, not a nameless "tool" call.
        assert.equal(last?.type, "command_execution");
        assert.notProperty(last ?? {}, "toolName");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("releases held frames before the notification that first names the tool use", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const TASK_ID = "task-late-tool-use";
        const TOOL_USE_ID = "toolu-late-tool-use";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-late-tool-use"),
            text: "Run an auditor.",
            attachments: [],
          }),
        );
        const frames = [
          claudeSdkFrame({
            type: "system",
            subtype: "task_started",
            task_id: TASK_ID,
            description: "Audit recent commits",
            task_type: "local_agent",
            prompt: "Audit the last five commits.",
            uuid: "00000000-0000-4000-8000-000000000341",
            session_id: WAKE_NATIVE_SESSION,
          }),
          // task_started carried no tool_use_id, so these frames are held
          // until the notification pairs the task with its tool use. The SDK
          // types tool_use_id as optional; no recorded or logged task_started
          // has omitted it, so this guards the typed contract only.
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000342",
            text: "Working.",
          }),
          // The final answer arrives as one snapshot per text block.
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000344",
            messageId: "msg_late_final",
            text: "Part one.",
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000345",
            messageId: "msg_late_final",
            text: "Part two.",
          }),
          makeSubagentNotificationFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            summary: "Part one.\n\nPart two.",
            uuid: "00000000-0000-4000-8000-000000000346",
          }),
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000347",
            result: "The auditor finished.",
          }),
        ];
        for (const frame of frames) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "turn terminal");

        const routing = subagentRouting(harness.events, []);
        assert.deepEqual(routing.assistantTexts(routing.childThreadId), [
          "Working.",
          "Part one.",
          "Part two.",
        ]);
        assert.deepEqual(routing.assistantTexts(harness.threadId), ["The auditor finished."]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("does not resolve a newer API retry when replaying a held subagent frame", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const TOOL_USE_ID = "toolu-retry-subagent";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-retry-subagent"),
            text: "Run an auditor.",
            attachments: [],
          }),
        );
        const frames = [
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000351",
            text: "Held before registration.",
          }),
          claudeSdkFrame({
            type: "system",
            subtype: "api_retry",
            attempt: 2,
            max_retries: 10,
            retry_delay_ms: 1_500,
            error_status: 529,
            error: "overloaded",
            uuid: "00000000-0000-4000-8000-000000000352",
            session_id: WAKE_NATIVE_SESSION,
          }),
          makeSubagentTaskStartedFrame({
            taskId: "task-retry-subagent",
            toolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000353",
          }),
        ];
        for (const frame of frames) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        const childTexts = () => {
          const routing = subagentRouting(harness.events, []);
          return routing.childThreadId === undefined
            ? []
            : routing.assistantTexts(routing.childThreadId);
        };
        yield* awaitUntil(() => childTexts().length === 1, "replayed subagent text");
        const retryStatuses = harness.events.flatMap((event) =>
          event.type === "turn_item.updated" &&
          event.turnItem.type === "error" &&
          event.turnItem.retry !== undefined
            ? [event.turnItem.status]
            : [],
        );
        assert.deepEqual(retryStatuses, ["running"]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("holds subagent frames that precede task_started and shows its result once", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const TASK_ID = "task-early-subagent";
        const TOOL_USE_ID = "toolu-early-subagent";
        const FINAL_REPORT = "Early auditor done.";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-early-subagent"),
            text: "Run an auditor.",
            attachments: [],
          }),
        );
        const frames = [
          // The SDK can forward child frames before the task_started that
          // registers their subagent.
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000321",
            text: "Starting early.",
            bashToolUseId: "toolu-early-bash",
          }),
          makeSubagentToolResultFrame({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000322",
            toolUseId: "toolu-early-bash",
          }),
          makeSubagentTaskStartedFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000323",
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000324",
            text: "Still working.",
          }),
          // Progress without a tool_use_id replaces the subagent entry while
          // the per-turn tool-use alias still points at the previous one.
          claudeSdkFrame({
            type: "system",
            subtype: "task_progress",
            task_id: TASK_ID,
            description: "Checking the diffs",
            uuid: "00000000-0000-4000-8000-000000000325",
            session_id: WAKE_NATIVE_SESSION,
          }),
          ...makeSubagentAssistantFrames({
            parentToolUseId: TOOL_USE_ID,
            uuid: "00000000-0000-4000-8000-000000000326",
            text: FINAL_REPORT,
          }),
          makeSubagentNotificationFrame({
            taskId: TASK_ID,
            toolUseId: TOOL_USE_ID,
            summary: FINAL_REPORT,
            uuid: "00000000-0000-4000-8000-000000000327",
          }),
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000328",
            result: "The auditor finished.",
          }),
        ];
        for (const frame of frames) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "turn terminal");

        const routing = subagentRouting(harness.events, ["toolu-early-bash"]);
        assert.isDefined(routing.childThreadId);
        assert.deepEqual(
          [...(routing.toolThreadIds.get("toolu-early-bash") ?? [])],
          [routing.childThreadId],
        );
        assert.deepEqual(routing.assistantTexts(routing.childThreadId), [
          "Starting early.",
          "Still working.",
          FINAL_REPORT,
        ]);
        assert.deepEqual(routing.assistantTexts(harness.threadId), ["The auditor finished."]);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect.each(["requested", "observed-before", "observed-after", "inherit", "unknown"] as const)(
    "records the subagent model from %s without inheriting the parent override",
    (source) =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeWakeHarness;
          const now = yield* DateTime.now;
          const toolUseId = "toolu-subagent-model";
          const parentModel = "claude-opus-4-6";
          const observedModel = "claude-haiku-4-5-20251001";
          yield* harness.runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId: harness.threadId,
              providerThread: harness.providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-subagent-model"),
              text: "Spawn a Haiku subagent.",
              attachments: [],
              modelSelection: { ...CLAUDE_TEST_MODEL_SELECTION, model: parentModel },
            }),
          );
          const observed = claudeSdkFrame({
            type: "assistant",
            parent_tool_use_id: toolUseId,
            message: {
              model: observedModel,
              id: "msg_subagent_model_observed",
              type: "message",
              role: "assistant",
              content: [{ type: "text", text: "Solving." }],
            },
            uuid: "00000000-0000-4000-8000-000000000206",
            session_id: WAKE_NATIVE_SESSION,
          });
          if (source === "observed-before") yield* Queue.offer(harness.sdkMessages, observed);
          yield* Queue.offer(
            harness.sdkMessages,
            claudeSdkFrame({
              type: "assistant",
              parent_tool_use_id: null,
              message: {
                model: parentModel,
                id: "msg_subagent_model_launch",
                type: "message",
                role: "assistant",
                content: [
                  {
                    type: "tool_use",
                    id: toolUseId,
                    name: "Agent",
                    input: {
                      description: "Haiku puzzle",
                      subagent_type: "general-purpose",
                      ...(source === "unknown"
                        ? {}
                        : { model: source === "inherit" ? "inherit" : "haiku" }),
                      prompt: "Solve the puzzle.",
                    },
                  },
                ],
              },
              uuid: "00000000-0000-4000-8000-000000000209",
              session_id: WAKE_NATIVE_SESSION,
            }),
          );
          yield* Queue.offer(
            harness.sdkMessages,
            claudeSdkFrame({
              type: "system",
              subtype: "task_started",
              task_id: "task-subagent-model",
              tool_use_id: toolUseId,
              description: "Haiku puzzle",
              task_type: "local_agent",
              uuid: "00000000-0000-4000-8000-000000000207",
              session_id: WAKE_NATIVE_SESSION,
            }),
          );
          if (source === "observed-after") yield* Queue.offer(harness.sdkMessages, observed);
          yield* Queue.offer(
            harness.sdkMessages,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000208",
              result: "Spawned the subagent.",
            }),
          );
          yield* Queue.take(harness.terminalReceipts);
          const subagents = harness.events.filter((event) => event.type === "subagent.updated");
          const initialModel =
            source === "observed-before"
              ? observedModel
              : source === "inherit"
                ? parentModel
                : source === "unknown"
                  ? null
                  : "haiku";
          assert.equal(subagents[0]?.subagent.model, initialModel);
          assert.equal(
            subagents.at(-1)?.subagent.model,
            source.startsWith("observed") ? observedModel : initialModel,
          );
          const child = harness.events.find((event) => event.type === "app_thread.created");
          assert.equal(child?.appThread.modelSelection?.model, initialModel ?? parentModel);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("extracts text from direct content-block subagent results", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const SUBAGENT_TASK_ID = "task-direct-content-blocks";
        const SUBAGENT_TOOL_USE_ID = "toolu-direct-content-blocks";
        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const subagentEvents = () =>
          harness.events.filter(
            (event): event is Extract<ProviderAdapterV2Event, { type: "subagent.updated" }> =>
              event.type === "subagent.updated",
          );

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-direct-content-blocks"),
            text: "Delegate this task.",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "system",
            subtype: "task_started",
            task_id: SUBAGENT_TASK_ID,
            tool_use_id: SUBAGENT_TOOL_USE_ID,
            description: "Delegated task",
            subagent_type: "general-purpose",
            task_type: "local_agent",
            prompt: "Return the result.",
            uuid: "00000000-0000-4000-8000-000000000206",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* awaitUntil(() => subagentEvents().length === 1, "subagent node created");

        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: [
                {
                  type: "tool_result",
                  tool_use_id: SUBAGENT_TOOL_USE_ID,
                  content: [
                    { type: "text", text: "First line." },
                    { type: "text", text: "Second line." },
                  ],
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000207",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* awaitUntil(
          () => subagentEvents().at(-1)?.subagent.status === "completed",
          "subagent terminal",
        );

        assert.equal(subagentEvents().at(-1)?.subagent.result, "First line.\nSecond line.");

        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000208",
            result: "Delegation completed.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "turn terminal");
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("releases the idle pin when a post-settle subagent stops without completing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const SUBAGENT_TASK_ID = "task-wake-subagent-stopped";
        const subagentTaskStarted = claudeSdkFrame({
          type: "system",
          subtype: "task_started",
          task_id: SUBAGENT_TASK_ID,
          tool_use_id: "toolu-wake-subagent-stopped",
          description: "Long-running research task",
          subagent_type: "general-purpose",
          task_type: "local_agent",
          prompt: "Investigate the flaky test.",
          uuid: "00000000-0000-4000-8000-000000000301",
          session_id: WAKE_NATIVE_SESSION,
        });
        const subagentStoppedNotification = claudeSdkFrame({
          type: "system",
          subtype: "task_notification",
          task_id: SUBAGENT_TASK_ID,
          tool_use_id: "toolu-wake-subagent-stopped",
          status: "stopped",
          output_file: "/tmp/task-wake-subagent-stopped.output",
          summary: "Agent was stopped before finishing.",
          uuid: "00000000-0000-4000-8000-000000000302",
          session_id: WAKE_NATIVE_SESSION,
        });

        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const subagentEvents = () =>
          harness.events.filter(
            (event): event is Extract<ProviderAdapterV2Event, { type: "subagent.updated" }> =>
              event.type === "subagent.updated",
          );

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-7a"),
            text: "Spawn a background subagent and stop.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, subagentTaskStarted);
        yield* awaitUntil(() => subagentEvents().length >= 1, "subagent node created");
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000303",
            result: "Spawned the subagent in the background.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        yield* Queue.offer(harness.sdkMessages, subagentStoppedNotification);
        yield* awaitUntil(() => harness.continuationRequests.length === 1, "continuation request");

        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000304",
            result: "The subagent was stopped.",
          }),
        );
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-7b"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "continuation terminal");

        assert.equal(subagentEvents().at(-1)?.subagent.status, "cancelled");
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("re-opens a resumed subagent whose task_started races past settle", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const SUBAGENT_TASK_ID = "task-resume-postsettle";
        const SUBAGENT_TOOL_USE_ID = "toolu-resume-postsettle";
        const RESUME_TOOL_USE_ID = "toolu-resume-postsettle-sendmessage";
        const FIRST_SUMMARY = "Answered early.";
        const SECOND_SUMMARY = "RESUME_SETTLE_DONE";
        const subagentTaskStarted = claudeSdkFrame({
          type: "system",
          subtype: "task_started",
          task_id: SUBAGENT_TASK_ID,
          tool_use_id: SUBAGENT_TOOL_USE_ID,
          description: "Sleep then echo done token",
          subagent_type: "general-purpose",
          task_type: "local_agent",
          prompt: "Run the shell command, then return exactly RESUME_SETTLE_DONE.",
          uuid: "00000000-0000-4000-8000-000000000501",
          session_id: WAKE_NATIVE_SESSION,
        });
        const firstNotification = claudeSdkFrame({
          type: "system",
          subtype: "task_notification",
          task_id: SUBAGENT_TASK_ID,
          tool_use_id: SUBAGENT_TOOL_USE_ID,
          status: "completed",
          output_file: "/tmp/task-resume-postsettle.output",
          summary: FIRST_SUMMARY,
          uuid: "00000000-0000-4000-8000-000000000502",
          session_id: WAKE_NATIVE_SESSION,
        });
        const resumeTaskStarted = claudeSdkFrame({
          type: "system",
          subtype: "task_started",
          task_id: SUBAGENT_TASK_ID,
          tool_use_id: RESUME_TOOL_USE_ID,
          description: "Sleep then echo done token",
          is_backgrounded: true,
          task_type: "local_agent",
          uuid: "00000000-0000-4000-8000-000000000505",
          session_id: WAKE_NATIVE_SESSION,
        });
        // As recorded in claude_background_subagent_lifecycle: the resumed
        // run's notification carries the SendMessage call's tool_use_id.
        const secondNotification = claudeSdkFrame({
          type: "system",
          subtype: "task_notification",
          task_id: SUBAGENT_TASK_ID,
          tool_use_id: RESUME_TOOL_USE_ID,
          status: "completed",
          output_file: "/tmp/task-resume-postsettle.output",
          summary: SECOND_SUMMARY,
          uuid: "00000000-0000-4000-8000-000000000506",
          session_id: WAKE_NATIVE_SESSION,
        });

        const harness = yield* makeWakeHarness;
        const now = yield* DateTime.now;
        const subagentEvents = () =>
          harness.events.filter(
            (event): event is Extract<ProviderAdapterV2Event, { type: "subagent.updated" }> =>
              event.type === "subagent.updated",
          );

        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-9a"),
            text: "Spawn a background subagent and stop.",
            attachments: [],
          }),
        );
        yield* Queue.offer(harness.sdkMessages, subagentTaskStarted);
        yield* awaitUntil(() => subagentEvents().length >= 1, "subagent node created");
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000503",
            result: "Spawned the subagent in the background.",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 1, "first turn terminal");

        yield* Queue.offer(harness.sdkMessages, firstNotification);
        yield* awaitUntil(
          () => harness.continuationRequests.length === 1,
          "first continuation request",
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000504",
            result: "The subagent answered early.",
          }),
        );
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-9b"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 2,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(() => harness.terminalEvents().length === 2, "continuation terminal");
        assert.equal(subagentEvents().at(-1)?.subagent.status, "completed");
        assert.equal(subagentEvents().at(-1)?.subagent.result, FIRST_SUMMARY);
        assert.isFalse(yield* harness.hasPendingBackgroundWork);

        // The resume task_started races past settle: no turn is active, so it
        // must re-open the session registry entry (pinning idle again) and
        // buffer for replay. Its notification then counts as wake evidence
        // and carries the new summary as the continuation detail. The resume
        // rides on a SendMessage tool call whose frames race past settle too;
        // on drain replay the SendMessage tool_result is a delivery ACK and
        // must not terminalize the re-opened subagent.
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "assistant",
            message: {
              model: "claude-sonnet-4-6",
              id: "msg_resume_postsettle_sendmessage",
              type: "message",
              role: "assistant",
              content: [
                {
                  type: "tool_use",
                  id: RESUME_TOOL_USE_ID,
                  name: "SendMessage",
                  input: {
                    to: SUBAGENT_TASK_ID,
                    summary: "Resume the subagent",
                    message: "Continue and return the token.",
                  },
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000508",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(harness.sdkMessages, resumeTaskStarted);
        // Shaped like the recorded SendMessage ACK in
        // claude_background_subagent_lifecycle: the text block is the JSON of
        // tool_use_result, and "message" names the agent's short id.
        const resumeAck = {
          success: true,
          message: `Resuming agent ${SUBAGENT_TASK_ID.slice(0, 7)}`,
          resumedAgentId: SUBAGENT_TASK_ID,
          pin: { id: SUBAGENT_TASK_ID, name: SUBAGENT_TASK_ID, ref: "42ab31" },
        };
        yield* Queue.offer(
          harness.sdkMessages,
          claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: [
                {
                  tool_use_id: RESUME_TOOL_USE_ID,
                  type: "tool_result",
                  content: [
                    {
                      type: "text",
                      text: encodeJsonString(resumeAck),
                    },
                  ],
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000509",
            session_id: WAKE_NATIVE_SESSION,
            tool_use_result: resumeAck,
          }),
        );
        yield* Queue.offer(harness.sdkMessages, secondNotification);
        yield* awaitUntil(
          () => harness.continuationRequests.length === 2,
          "second continuation request",
        );
        assert.equal(harness.continuationRequests[1]?.detail, SECOND_SUMMARY);
        assert.isTrue(yield* harness.hasPendingBackgroundWork);

        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000507",
            result: "The subagent finished with RESUME_SETTLE_DONE.",
          }),
        );
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-wake-9c"),
            text: "Background task completed.",
            attachments: [],
            providerTurnOrdinal: 3,
            messageCreatedBy: "agent",
            messageCreationSource: "provider",
          }),
        );
        yield* awaitUntil(
          () => harness.terminalEvents().length === 3,
          "resume continuation terminal",
        );

        // The drained replay re-opens the row (running, stale result cleared)
        // before the second notification terminalizes it again.
        const statuses = subagentEvents().map((event) => event.subagent.status);
        const firstCompleted = statuses.indexOf("completed");
        const reopenedIndex = statuses.lastIndexOf("running");
        assert.isAbove(reopenedIndex, firstCompleted);
        assert.isNull(subagentEvents()[reopenedIndex]?.subagent.result);
        // The drain-replayed reopen re-attributes the subagent to the
        // continuation run performing the replay, so that run's ingestion
        // fiber routes the resumed lifecycle and lingers past settle until
        // the resumed task completes.
        assert.equal(subagentEvents()[reopenedIndex]?.subagent.runId, "run-attempt-claude-wake-9c");
        // The execution node re-opens too, even though the registry entry was
        // already pre-opened by the wake buffer before the drain replay.
        const nodeStatuses = harness.events
          .filter(
            (event): event is Extract<ProviderAdapterV2Event, { type: "node.updated" }> =>
              event.type === "node.updated" &&
              event.node.kind === "subagent" &&
              event.node.nativeItemRef?.nativeId === SUBAGENT_TASK_ID,
          )
          .map((event) => event.node.status);
        assert.isAbove(nodeStatuses.lastIndexOf("running"), nodeStatuses.indexOf("completed"));
        const finalSubagent = subagentEvents().at(-1)?.subagent;
        assert.equal(finalSubagent?.status, "completed");
        assert.equal(finalSubagent?.result, SECOND_SUMMARY);
        // The completion keeps the resuming run's attribution.
        assert.equal(finalSubagent?.runId, "run-attempt-claude-wake-9c");
        assert.isFalse(yield* harness.hasPendingBackgroundWork);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("resets Waiting roster and wake eligibility when the CLI process is replaced", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-process-reset-",
        });
        const processQueues: Array<Queue.Queue<SDKMessage>> = [];
        const events: Array<ProviderAdapterV2Event> = [];
        const continuationRequests: Array<ProviderContinuationRequest> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          continuationRequests: {
            offer: (request) =>
              Effect.sync(() => {
                continuationRequests.push(request);
              }),
          },
          queryRunner: {
            allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
            open: () =>
              Effect.gen(function* () {
                const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                processQueues.push(sdkMessages);
                return {
                  messages: Stream.fromQueue(sdkMessages),
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  // End this process stream so openQuery can replace it.
                  close: Queue.shutdown(sdkMessages),
                };
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-process-reset");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-claude-process-reset"),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        yield* runtime.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              events.push(event);
            }),
          ),
          Effect.forkScoped,
        );
        if (runtime.hasPendingBackgroundWork === undefined) {
          return yield* Effect.die("Claude adapter runtime must expose hasPendingBackgroundWork.");
        }
        const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
        const now = yield* DateTime.now;

        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-process-reset-a"),
            text: "Run the build in the background.",
            attachments: [],
          }),
        );
        assert.equal(processQueues.length, 1);
        const firstProcess = processQueues[0]!;
        yield* Queue.offer(firstProcess, wakeTaskStarted);
        // The shell leaves the roster before its notification arrives, so
        // nothing runs in this process any more and a model change may
        // replace it. Wake eligibility outlives the empty level.
        yield* Queue.offer(
          firstProcess,
          claudeSdkFrame({
            type: "system",
            subtype: "background_tasks_changed",
            tasks: [],
            uuid: "00000000-0000-4000-8000-000000000603",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(firstProcess, turnOneResult);
        yield* awaitUntil(
          () => events.some((event) => event.type === "turn.terminal"),
          "first turn terminal",
        );
        assert.isFalse(yield* hasPendingBackgroundWork);

        const alternateModel = {
          ...CLAUDE_TEST_MODEL_SELECTION,
          model: "claude-haiku-4-5-20251001",
        } satisfies ModelSelection;
        // ProviderTurnStartService marks the thread active before startTurn;
        // the process-reset clear must preserve that status.
        const activeProviderThread = {
          ...providerThread,
          status: "active" as const,
        } satisfies OrchestrationV2ProviderThread;
        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread: activeProviderThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-process-reset-b"),
            text: "Continue after process restart.",
            attachments: [],
            providerTurnOrdinal: 2,
            modelSelection: alternateModel,
          }),
        );
        assert.equal(processQueues.length, 2);

        // Process-scoped level resets to empty on CLI (re)start while the
        // starting turn's provider thread remains active (not idle).
        yield* awaitUntil(
          () =>
            providerThreadRosterEvents(events).some(
              (event) =>
                event.providerThread.status === "active" &&
                (event.providerThread.pendingBackgroundTasks?.length ?? 0) === 0 &&
                // Prefer the post-replace clear over the initial empty thread.
                event.providerThread.updatedAt !== undefined,
            ),
          "roster cleared on process replace while remaining active",
        );
        // After replace, the in-memory Waiting probe must be false even if a
        // late empty-level event was already present before background work.
        assert.isFalse(yield* hasPendingBackgroundWork);
        const emptyActiveRosterEvents = providerThreadRosterEvents(events).filter(
          (event) =>
            event.providerThread.status === "active" &&
            (event.providerThread.pendingBackgroundTasks?.length ?? 0) === 0,
        );
        assert.isAtLeast(emptyActiveRosterEvents.length, 1);
        assert.deepEqual(
          emptyActiveRosterEvents.at(-1)?.providerThread.pendingBackgroundTasks ?? [],
          [],
        );
        assert.equal(emptyActiveRosterEvents.at(-1)?.providerThread.status, "active");

        // A late notification from the previous process must not wake after
        // eligibility was reset with the process. Offer on the new process
        // stream (the old queue is shut down).
        const secondProcess = processQueues[1]!;
        yield* Queue.offer(secondProcess, wakeNotification);
        let settleYields = 0;
        yield* awaitUntil(() => settleYields++ >= 50, "stale notification settle");
        assert.lengthOf(continuationRequests, 0);

        yield* Queue.offer(
          secondProcess,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000602",
            result: "Process restart turn finished.",
          }),
        );
        yield* awaitUntil(
          () => events.filter((event) => event.type === "turn.terminal").length === 2,
          "second turn terminal",
        );
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect(
    "preserves buffered local_bash notification classification across model/policy query replacement",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const idAllocator = yield* IdAllocator.IdAllocatorV2;
          const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "studio-claude-v2-buffer-replace-",
          });
          const processQueues: Array<Queue.Queue<SDKMessage>> = [];
          const events: Array<ProviderAdapterV2Event> = [];
          const continuationRequests: Array<ProviderContinuationRequest> = [];
          const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            settings: DEFAULT_CLAUDE_SETTINGS,
            environment: {},
            attachmentsDir,
            fileSystem,
            path: yield* Path.Path,
            crypto: yield* Crypto.Crypto,
            idAllocator,
            continuationRequests: {
              offer: (request) =>
                Effect.sync(() => {
                  continuationRequests.push(request);
                }),
            },
            queryRunner: {
              allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
              open: () =>
                Effect.gen(function* () {
                  const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                  processQueues.push(sdkMessages);
                  return {
                    messages: Stream.fromQueue(sdkMessages),
                    offer: () => Effect.void,
                    setModel: () => Effect.void,
                    setPermissionMode: () => Effect.void,
                    interrupt: Effect.void,
                    close: Queue.shutdown(sdkMessages),
                  };
                }),
              forkSession: () => Effect.die("unused forkSession"),
              subagentLaunchToolUseId: () => Effect.succeed(null),
              assertComplete: Effect.void,
            },
          });
          const threadId = ThreadId.make("thread-claude-buffer-replace");
          const runtime = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("provider-session-claude-buffer-replace"),
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          const providerThread = yield* runtime.ensureThread({
            threadId,
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          yield* runtime.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                events.push(event);
              }),
            ),
            Effect.forkScoped,
          );
          if (runtime.hasPendingBackgroundWork === undefined) {
            return yield* Effect.die(
              "Claude adapter runtime must expose hasPendingBackgroundWork.",
            );
          }
          const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
          const now = yield* DateTime.now;

          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-buffer-replace-a"),
              text: "Run the build in the background.",
              attachments: [],
            }),
          );
          assert.equal(processQueues.length, 1);
          const firstProcess = processQueues[0]!;
          yield* Queue.offer(firstProcess, wakeTaskStarted);
          yield* Queue.offer(firstProcess, turnOneResult);
          yield* awaitUntil(
            () => events.some((event) => event.type === "turn.terminal"),
            "first turn terminal",
          );
          assert.isTrue(yield* hasPendingBackgroundWork);

          // Idle completion notification buffers before any continuation runs.
          yield* Queue.offer(firstProcess, wakeNotification);
          let quietYields = 0;
          yield* awaitUntil(() => quietYields++ >= 50, "notification-only quiet window");
          assert.lengthOf(continuationRequests, 0);
          // The generic probe misses a lone notification; the per-thread one
          // does, so an idle coordinator restart keeps this session (1577).
          assert.isFalse(yield* hasPendingBackgroundWork);
          assert.isTrue(yield* runtime.hasUndeliveredWakeOutputForThread!(providerThread));

          // User turn changes model, replacing the query while the wake buffer
          // stays queued for the later provider continuation.
          const alternateModel = {
            ...CLAUDE_TEST_MODEL_SELECTION,
            model: "claude-haiku-4-5-20251001",
          } satisfies ModelSelection;
          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-claude-buffer-replace-user"),
              text: "Switch model while background work completes.",
              attachments: [],
              providerTurnOrdinal: 2,
              modelSelection: alternateModel,
            }),
          );
          assert.equal(processQueues.length, 2);
          const secondProcess = processQueues[1]!;
          yield* Queue.offer(
            secondProcess,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000701",
              result: "User turn finished after model switch.",
            }),
          );
          yield* awaitUntil(
            () => events.filter((event) => event.type === "turn.terminal").length === 2,
            "user turn terminal after replace",
          );
          // The terminal notification remains buffered for classification, but
          // notification-only traffic no longer pins pending work.
          assert.isFalse(yield* hasPendingBackgroundWork);
          assert.lengthOf(continuationRequests, 0);

          // Continuation drains the buffered local_bash notification with no
          // fabricated subagent/node and attributes the wake result text.
          yield* Queue.offer(secondProcess, wakeResult);
          yield* awaitUntil(() => continuationRequests.length === 1, "continuation after result");
          assert.equal(continuationRequests[0]?.detail, WAKE_SUMMARY);
          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-claude-buffer-replace-cont"),
              text: "Background task completed.",
              attachments: [],
              providerTurnOrdinal: 3,
              modelSelection: alternateModel,
              messageCreatedBy: "agent",
              messageCreationSource: "provider",
            }),
          );
          yield* awaitUntil(
            () => events.filter((event) => event.type === "turn.terminal").length === 3,
            "continuation terminal after buffered drain",
          );
          assert.isTrue(
            events.some(
              (event) =>
                event.type === "message.updated" && event.message.text === WAKE_RESULT_TEXT,
            ),
          );
          assert.isFalse(
            events.some(
              (event) =>
                event.type === "subagent.updated" ||
                (event.type === "node.updated" && event.node.kind === "subagent"),
            ),
          );
          // Must not re-project the opaque task id as anything but roster history.
          assert.isFalse(
            events.some(
              (event) =>
                event.type !== "provider_thread.updated" &&
                JSON.stringify(event).includes(WAKE_TASK_ID),
            ),
          );
          assert.isFalse(yield* hasPendingBackgroundWork);
          // Delivered: nothing holds the session any more.
          assert.isFalse(yield* runtime.hasUndeliveredWakeOutputForThread!(providerThread));
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect.each([false, true])(
    "persists a buffered subagent receipt across replacement (open failure: %s)",
    (failReplacement) =>
      Effect.scoped(
        Effect.gen(function* () {
          const SUBAGENT_TASK_ID = "task-buffer-replace-subagent";
          const SUBAGENT_TOOL_USE_ID = "toolu-buffer-replace-subagent";
          const SUBAGENT_SUMMARY = "SUB_BUFFER_REPLACE_DONE";
          const subagentTaskStarted = claudeSdkFrame({
            type: "system",
            subtype: "task_started",
            task_id: SUBAGENT_TASK_ID,
            tool_use_id: SUBAGENT_TOOL_USE_ID,
            description: "Background research",
            subagent_type: "general-purpose",
            task_type: "local_agent",
            prompt: "Research then return SUB_BUFFER_REPLACE_DONE.",
            uuid: "00000000-0000-4000-8000-000000000801",
            session_id: WAKE_NATIVE_SESSION,
          });
          const subagentNotification = claudeSdkFrame({
            type: "system",
            subtype: "task_notification",
            task_id: SUBAGENT_TASK_ID,
            tool_use_id: SUBAGENT_TOOL_USE_ID,
            status: "completed",
            output_file: "/tmp/task-buffer-replace-subagent.output",
            summary: SUBAGENT_SUMMARY,
            uuid: "00000000-0000-4000-8000-000000000802",
            session_id: WAKE_NATIVE_SESSION,
          });
          const subagentAsyncAck = claudeSdkFrame({
            type: "user",
            message: {
              role: "user",
              content: [
                {
                  type: "tool_result",
                  tool_use_id: SUBAGENT_TOOL_USE_ID,
                  content: [{ type: "text", text: "Async agent launched successfully." }],
                },
              ],
            },
            parent_tool_use_id: null,
            uuid: "00000000-0000-4000-8000-000000000803",
            session_id: WAKE_NATIVE_SESSION,
            tool_use_result: {
              isAsync: true,
              status: "async_launched",
              agentId: SUBAGENT_TASK_ID,
              prompt: "Research then return SUB_BUFFER_REPLACE_DONE.",
            },
          });

          const fileSystem = yield* FileSystem.FileSystem;
          const idAllocator = yield* IdAllocator.IdAllocatorV2;
          const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "studio-claude-v2-subagent-buffer-replace-",
          });
          const processQueues: Array<Queue.Queue<SDKMessage>> = [];
          const events: Array<ProviderAdapterV2Event> = [];
          const continuationRequests: Array<ProviderContinuationRequest> = [];
          let openCount = 0;
          const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            settings: DEFAULT_CLAUDE_SETTINGS,
            environment: {},
            attachmentsDir,
            fileSystem,
            path: yield* Path.Path,
            crypto: yield* Crypto.Crypto,
            idAllocator,
            continuationRequests: {
              offer: (request) =>
                Effect.sync(() => {
                  continuationRequests.push(request);
                }),
            },
            queryRunner: {
              allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
              open: () =>
                Effect.gen(function* () {
                  if (++openCount === 2 && failReplacement)
                    return yield* new ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError({
                      method: "open",
                      cause: "forced replacement open failure",
                    });
                  const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                  processQueues.push(sdkMessages);
                  return {
                    messages: Stream.fromQueue(sdkMessages),
                    offer: () => Effect.void,
                    setModel: () => Effect.void,
                    setPermissionMode: () => Effect.void,
                    interrupt: Effect.void,
                    close: Queue.shutdown(sdkMessages),
                  };
                }),
              forkSession: () => Effect.die("unused forkSession"),
              subagentLaunchToolUseId: () => Effect.succeed(null),
              assertComplete: Effect.void,
            },
          });
          const threadId = ThreadId.make("thread-claude-subagent-buffer-replace");
          const runtime = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make(
              "provider-session-claude-subagent-buffer-replace",
            ),
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          const providerThread = yield* runtime.ensureThread({
            threadId,
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          yield* runtime.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                events.push(event);
              }),
            ),
            Effect.forkScoped,
          );
          if (runtime.hasPendingBackgroundWork === undefined) {
            return yield* Effect.die(
              "Claude adapter runtime must expose hasPendingBackgroundWork.",
            );
          }
          const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
          const subagentEvents = () =>
            events.filter(
              (event): event is Extract<ProviderAdapterV2Event, { type: "subagent.updated" }> =>
                event.type === "subagent.updated",
            );
          const now = yield* DateTime.now;

          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-subagent-buffer-replace-a"),
              text: "Spawn a background subagent and stop.",
              attachments: [],
            }),
          );
          assert.equal(processQueues.length, 1);
          const firstProcess = processQueues[0]!;
          yield* Queue.offer(firstProcess, subagentTaskStarted);
          yield* awaitUntil(() => subagentEvents().length >= 1, "subagent node created");
          assert.equal(subagentEvents()[0]?.subagent.status, "running");
          yield* Queue.offer(firstProcess, subagentAsyncAck);
          yield* Queue.offer(
            firstProcess,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000804",
              result: "Spawned the subagent in the background.",
            }),
          );
          yield* awaitUntil(
            () => events.some((event) => event.type === "turn.terminal"),
            "first turn terminal",
          );
          assert.isTrue(yield* hasPendingBackgroundWork);

          // Session-registered subagent completion buffers; no opaque tombstone.
          yield* Queue.offer(firstProcess, subagentNotification);
          yield* awaitUntil(() => continuationRequests.length === 1, "continuation after notify");
          assert.equal(continuationRequests[0]?.detail, SUBAGENT_SUMMARY);
          yield* awaitUntil(
            () => subagentEvents().at(-1)?.subagent.status === "completed",
            "durable terminal receipt before wake",
          );
          assert.equal(subagentEvents().at(-1)?.subagent.result, SUBAGENT_SUMMARY);

          // Model-changing user turn replaces the query while continuation stays
          // queued. Process reset must not invent opaque classification for the
          // buffered subagent notification.
          const alternateModel = {
            ...CLAUDE_TEST_MODEL_SELECTION,
            model: "claude-haiku-4-5-20251001",
          } satisfies ModelSelection;
          const replacement = runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-claude-subagent-buffer-replace-user"),
              text: "Switch model while the subagent completes.",
              attachments: [],
              providerTurnOrdinal: 2,
              modelSelection: alternateModel,
            }),
          );
          if (failReplacement) {
            assert.isTrue(Exit.isFailure(yield* replacement.pipe(Effect.exit)));
            assert.equal(subagentEvents().at(-1)?.subagent.status, "completed");
            assert.equal(subagentEvents().at(-1)?.subagent.result, SUBAGENT_SUMMARY);
            assert.lengthOf(
              subagentEvents().filter((event) => event.subagent.status === "completed"),
              1,
            );
            return;
          }
          yield* replacement;
          assert.equal(processQueues.length, 2);
          const secondProcess = processQueues[1]!;
          yield* Queue.offer(
            secondProcess,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000805",
              result: "User turn finished after model switch.",
            }),
          );
          yield* awaitUntil(
            () => events.filter((event) => event.type === "turn.terminal").length === 2,
            "user turn terminal after replace",
          );
          assert.isTrue(yield* hasPendingBackgroundWork);
          assert.lengthOf(continuationRequests, 1);

          yield* Queue.offer(
            secondProcess,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000806",
              result: "The subagent finished with SUB_BUFFER_REPLACE_DONE.",
            }),
          );
          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-claude-subagent-buffer-replace-cont"),
              text: "Background task completed.",
              attachments: [],
              providerTurnOrdinal: 3,
              modelSelection: alternateModel,
              messageCreatedBy: "agent",
              messageCreationSource: "provider",
            }),
          );
          yield* awaitUntil(
            () => events.filter((event) => event.type === "turn.terminal").length === 3,
            "continuation terminal after buffered subagent drain",
          );

          const finalSubagent = subagentEvents().at(-1)?.subagent;
          assert.equal(finalSubagent?.status, "completed");
          assert.equal(finalSubagent?.result, SUBAGENT_SUMMARY);
          assert.equal(finalSubagent?.runId, subagentEvents()[0]?.subagent.runId);
          const subagentNodeEvents = events.filter(
            (event): event is Extract<ProviderAdapterV2Event, { type: "node.updated" }> =>
              event.type === "node.updated" &&
              event.node.kind === "subagent" &&
              event.node.nativeItemRef?.nativeId === SUBAGENT_TASK_ID,
          );
          assert.equal(subagentNodeEvents.at(-1)?.node.status, "completed");
          assert.isFalse(yield* hasPendingBackgroundWork);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("settles a background subagent whose CLI process exited before the next turn", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const SUBAGENT_TASK_ID = "task-process-exit-subagent";
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-process-exit-subagent-",
        });
        const processQueues: Array<Queue.Queue<SDKMessage>> = [];
        const events: Array<ProviderAdapterV2Event> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          continuationRequests: { offer: () => Effect.void },
          queryRunner: {
            allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
            open: () =>
              Effect.gen(function* () {
                const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                processQueues.push(sdkMessages);
                return {
                  messages: Stream.fromQueue(sdkMessages),
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Queue.shutdown(sdkMessages),
                };
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-process-exit-subagent");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(
            "provider-session-claude-process-exit-subagent",
          ),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        yield* runtime.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              events.push(event);
            }),
          ),
          Effect.forkScoped,
        );
        const liveBackgroundWork = runtime.liveBackgroundWork;
        if (liveBackgroundWork === undefined) {
          return yield* Effect.die("Claude adapter runtime must expose liveBackgroundWork.");
        }
        const terminals = () => events.filter((event) => event.type === "turn.terminal");
        const subagentStatuses = () =>
          events.flatMap((event) =>
            event.type === "subagent.updated" &&
            event.subagent.nativeTaskRef?.nativeId === SUBAGENT_TASK_ID
              ? [[event.subagent.status, event.subagent.progress ?? null]]
              : [],
          );
        const now = yield* DateTime.now;

        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-process-exit-subagent-a"),
            text: "Spawn a background subagent.",
            attachments: [],
          }),
        );
        const firstProcess = processQueues[0]!;
        yield* Queue.offer(
          firstProcess,
          claudeSdkFrame({
            type: "system",
            subtype: "task_started",
            task_id: SUBAGENT_TASK_ID,
            tool_use_id: "toolu-process-exit-subagent",
            description: "Background research",
            subagent_type: "general-purpose",
            task_type: "local_agent",
            prompt: "Research, then report.",
            uuid: "00000000-0000-4000-8000-000000000a01",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        for (const frame of makeSubagentAssistantFrames({
          parentToolUseId: "toolu-process-exit-subagent",
          uuid: "00000000-0000-4000-8000-000000000a03",
          bashToolUseId: "toolu-child-open-command",
        }))
          yield* Queue.offer(firstProcess, frame);
        yield* Queue.offer(
          firstProcess,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000a02",
            result: "Spawned the subagent in the background.",
          }),
        );
        yield* awaitUntil(() => terminals().length === 1, "first turn terminal");
        // The parent turn completed; its process still runs the subagent.
        assert.isTrue(yield* liveBackgroundWork(providerThread));
        assert.deepEqual(subagentStatuses().at(-1), ["running", null]);

        // The CLI process exits without reporting the subagent's end.
        yield* Queue.shutdown(firstProcess);
        for (let attempt = 0; yield* liveBackgroundWork(providerThread); attempt++) {
          if (attempt > 5000) return yield* Effect.die("Timed out waiting for the process exit.");
          yield* Effect.yieldNow;
        }

        const nextInput = makeClaudeTestTurnInput({
          threadId,
          providerThread: { ...providerThread, status: "active" },
          now,
          attemptId: RunAttemptId.make("attempt-claude-process-exit-subagent-b"),
          text: "Continue.",
          attachments: [],
          providerTurnOrdinal: 2,
        });
        const prepared = yield* runtime.prepareTurn!(nextInput);
        assert.isTrue(
          prepared.some(
            (event) => event.type === "subagent.updated" && event.subagent.status === "interrupted",
          ),
        );
        // Preparation returns settlements before any prompt; storage can retry them.
        assert.deepEqual(yield* runtime.prepareTurn!(nextInput), prepared);
        events.push(...prepared);
        yield* runtime.startTurn(nextInput);
        assert.lengthOf(processQueues, 2);
        yield* awaitUntil(
          () => subagentStatuses().some(([status]) => status === "interrupted"),
          "subagent settled by the new process",
        );
        assert.deepEqual(subagentStatuses().at(-1), [
          "interrupted",
          "Stopped when the provider session ended",
        ]);
        const childCommands = events.flatMap((event) =>
          event.type === "turn_item.updated" &&
          event.turnItem.type === "command_execution" &&
          event.turnItem.runId === null
            ? [event.turnItem]
            : [],
        );
        assert.isTrue(childCommands.some((item) => item.status === "running"));
        yield* awaitUntil(
          () =>
            events.some(
              (event) =>
                event.type === "turn_item.updated" &&
                event.turnItem.id === childCommands[0]?.id &&
                event.turnItem.status === "interrupted",
            ),
          "child command settled by the new process",
        );
        // The new process runs nothing the old one started.
        assert.isFalse(yield* liveBackgroundWork(providerThread));
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect("makes a model change wait for a running background subagent", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const SUBAGENT_TASK_ID = "task-model-change-running-subagent";
        const SUBAGENT_TOOL_USE_ID = "toolu-model-change-running-subagent";
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-model-change-running-subagent-",
        });
        const processQueues: Array<Queue.Queue<SDKMessage>> = [];
        const events: Array<ProviderAdapterV2Event> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          continuationRequests: { offer: () => Effect.void },
          queryRunner: {
            allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
            open: () =>
              Effect.gen(function* () {
                const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                processQueues.push(sdkMessages);
                return {
                  messages: Stream.fromQueue(sdkMessages),
                  offer: () => Effect.void,
                  setModel: () => Effect.void,
                  setPermissionMode: () => Effect.void,
                  interrupt: Effect.void,
                  close: Queue.shutdown(sdkMessages),
                };
              }),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-model-change-running-subagent");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make(
            "provider-session-claude-model-change-running-subagent",
          ),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        yield* runtime.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              events.push(event);
            }),
          ),
          Effect.forkScoped,
        );
        const terminals = () => events.filter((event) => event.type === "turn.terminal");
        const now = yield* DateTime.now;

        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread,
            now,
            attemptId: RunAttemptId.make("attempt-claude-model-change-running-subagent-a"),
            text: "Spawn a background subagent and stop.",
            attachments: [],
          }),
        );
        const firstProcess = processQueues[0]!;
        yield* Queue.offer(
          firstProcess,
          claudeSdkFrame({
            type: "system",
            subtype: "task_started",
            task_id: SUBAGENT_TASK_ID,
            tool_use_id: SUBAGENT_TOOL_USE_ID,
            description: "Background research",
            subagent_type: "general-purpose",
            task_type: "local_agent",
            prompt: "Research, then report.",
            uuid: "00000000-0000-4000-8000-000000000901",
            session_id: WAKE_NATIVE_SESSION,
          }),
        );
        yield* Queue.offer(
          firstProcess,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000902",
            result: "Spawned the subagent in the background.",
          }),
        );
        yield* awaitUntil(() => terminals().length === 1, "first turn terminal");
        const settledTurn = terminals()[0]!;

        // The subagent runs inside the first CLI process. Another model needs
        // another process, so the turn runs on this one and the switch waits.
        const alternateModel = {
          ...CLAUDE_TEST_MODEL_SELECTION,
          model: "claude-haiku-4-5-20251001",
        } satisfies ModelSelection;
        const switchTurn = (attempt: string, providerTurnOrdinal: number) =>
          runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make(attempt),
              text: "Switch model while the subagent runs.",
              attachments: [],
              providerTurnOrdinal,
              modelSelection: alternateModel,
            }),
          );
        yield* switchTurn("attempt-claude-model-change-running-subagent-b", 2);
        assert.lengthOf(processQueues, 1);
        yield* awaitUntil(
          () =>
            events.some(
              (event) =>
                event.type === "turn_item.updated" &&
                event.turnItem.type === "system_notice" &&
                /^Model claude-haiku-4-5\S*( and effort \S+ apply| applies) when subagent ".+" finishes\.$/u.test(
                  event.turnItem.message,
                ),
            ),
          "pending model note",
        );
        assert.lengthOf(terminals(), 1);
        yield* Queue.offer(
          firstProcess,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000904",
            result: "Answered on the running process.",
          }),
        );
        yield* awaitUntil(() => terminals().length === 2, "deferred turn terminal");

        // Stop ends the background work, so the switch may replace the process.
        yield* runtime.interruptTurn({
          providerThread,
          providerTurnId: settledTurn.providerTurnId,
          requestRuntimeRestart: true,
        });
        yield* switchTurn("attempt-claude-model-change-running-subagent-c", 3);
        assert.lengthOf(processQueues, 2);

        // The stopped subagent never reports its end, so it must not block
        // later changes on the replacement process either.
        yield* Queue.offer(
          processQueues[1]!,
          makeResultFrame({
            uuid: "00000000-0000-4000-8000-000000000903",
            result: "Switched model.",
          }),
        );
        yield* awaitUntil(() => terminals().length === 3, "switched turn terminal");
        yield* runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId,
            providerThread: { ...providerThread, status: "active" },
            now,
            attemptId: RunAttemptId.make("attempt-claude-model-change-running-subagent-d"),
            text: "Switch back.",
            attachments: [],
            providerTurnOrdinal: 4,
          }),
        );
        assert.lengthOf(processQueues, 3);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  it.effect(
    "keeps the process and its roster when a model change meets a running background shell",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const idAllocator = yield* IdAllocator.IdAllocatorV2;
          const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "studio-claude-v2-replace-open-fail-",
          });
          let openCount = 0;
          const processQueues: Array<Queue.Queue<SDKMessage>> = [];
          const events: Array<ProviderAdapterV2Event> = [];
          const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            settings: DEFAULT_CLAUDE_SETTINGS,
            environment: {},
            attachmentsDir,
            fileSystem,
            path: yield* Path.Path,
            crypto: yield* Crypto.Crypto,
            idAllocator,
            continuationRequests: {
              offer: () => Effect.void,
            },
            queryRunner: {
              allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
              open: () => {
                openCount += 1;
                if (openCount === 2) {
                  return Effect.fail(
                    new ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError({
                      method: "open",
                      cause: "forced replacement open failure",
                    }),
                  );
                }
                return Effect.gen(function* () {
                  const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                  processQueues.push(sdkMessages);
                  return {
                    messages: Stream.fromQueue(sdkMessages),
                    offer: () => Effect.void,
                    setModel: () => Effect.void,
                    setPermissionMode: () => Effect.void,
                    interrupt: Effect.void,
                    close: Queue.shutdown(sdkMessages),
                  };
                });
              },
              forkSession: () => Effect.die("unused forkSession"),
              subagentLaunchToolUseId: () => Effect.succeed(null),
              assertComplete: Effect.void,
            },
          });
          const threadId = ThreadId.make("thread-claude-replace-open-fail");
          const runtime = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("provider-session-claude-replace-open-fail"),
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          const providerThread = yield* runtime.ensureThread({
            threadId,
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          yield* runtime.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                events.push(event);
              }),
            ),
            Effect.forkScoped,
          );
          if (runtime.hasPendingBackgroundWork === undefined) {
            return yield* Effect.die(
              "Claude adapter runtime must expose hasPendingBackgroundWork.",
            );
          }
          const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
          const now = yield* DateTime.now;

          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-replace-open-fail-a"),
              text: "Run the build in the background.",
              attachments: [],
            }),
          );
          assert.equal(processQueues.length, 1);
          yield* Queue.offer(processQueues[0]!, wakeTaskStarted);
          yield* Queue.offer(processQueues[0]!, turnOneResult);
          yield* awaitUntil(
            () => events.some((event) => event.type === "turn.terminal"),
            "first turn terminal",
          );
          assert.isTrue(yield* hasPendingBackgroundWork);

          const alternateModel = {
            ...CLAUDE_TEST_MODEL_SELECTION,
            model: "claude-haiku-4-5-20251001",
          } satisfies ModelSelection;
          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-claude-replace-open-fail-b"),
              text: "Replace process but fail open.",
              attachments: [],
              providerTurnOrdinal: 2,
              modelSelection: alternateModel,
            }),
          );
          // The shell runs in the first process, so it is never closed and
          // no replacement is opened: the turn runs there and the model waits.
          assert.equal(openCount, 1);
          assert.isTrue(yield* hasPendingBackgroundWork);
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect(
    "clears buffered wake and continuation state when same-native-thread replacement open fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const idAllocator = yield* IdAllocator.IdAllocatorV2;
          const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
            prefix: "studio-claude-v2-replace-open-fail-wake-",
          });
          let openCount = 0;
          const processQueues: Array<Queue.Queue<SDKMessage>> = [];
          const events: Array<ProviderAdapterV2Event> = [];
          const continuationRequests: Array<ProviderContinuationRequest> = [];
          const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
            instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
            settings: DEFAULT_CLAUDE_SETTINGS,
            environment: {},
            attachmentsDir,
            fileSystem,
            path: yield* Path.Path,
            crypto: yield* Crypto.Crypto,
            idAllocator,
            continuationRequests: {
              offer: (request) =>
                Effect.sync(() => {
                  continuationRequests.push(request);
                }),
            },
            queryRunner: {
              allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
              open: () => {
                openCount += 1;
                if (openCount === 2) {
                  return Effect.fail(
                    new ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError({
                      method: "open",
                      cause: "forced replacement open failure",
                    }),
                  );
                }
                return Effect.gen(function* () {
                  const sdkMessages = yield* Queue.unbounded<SDKMessage>();
                  processQueues.push(sdkMessages);
                  return {
                    messages: Stream.fromQueue(sdkMessages),
                    offer: () => Effect.void,
                    setModel: () => Effect.void,
                    setPermissionMode: () => Effect.void,
                    interrupt: Effect.void,
                    close: Queue.shutdown(sdkMessages),
                  };
                });
              },
              forkSession: () => Effect.die("unused forkSession"),
              subagentLaunchToolUseId: () => Effect.succeed(null),
              assertComplete: Effect.void,
            },
          });
          const threadId = ThreadId.make("thread-claude-replace-open-fail-wake");
          const runtime = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make(
              "provider-session-claude-replace-open-fail-wake",
            ),
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          const providerThread = yield* runtime.ensureThread({
            threadId,
            modelSelection: CLAUDE_TEST_MODEL_SELECTION,
            runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
          });
          yield* runtime.events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                events.push(event);
              }),
            ),
            Effect.forkScoped,
          );
          if (runtime.hasPendingBackgroundWork === undefined) {
            return yield* Effect.die(
              "Claude adapter runtime must expose hasPendingBackgroundWork.",
            );
          }
          const hasPendingBackgroundWork = runtime.hasPendingBackgroundWork;
          const now = yield* DateTime.now;

          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-replace-open-fail-wake-a"),
              text: "Run the build in the background.",
              attachments: [],
            }),
          );
          yield* Queue.offer(processQueues[0]!, wakeTaskStarted);
          yield* Queue.offer(processQueues[0]!, turnOneResult);
          yield* awaitUntil(
            () => events.filter((event) => event.type === "turn.terminal").length === 1,
            "first turn terminal",
          );
          yield* Queue.offer(processQueues[0]!, wakeNotification);
          yield* Queue.offer(processQueues[0]!, wakeAssistant);
          yield* awaitUntil(() => continuationRequests.length === 1, "first continuation request");
          assert.isTrue(yield* hasPendingBackgroundWork);

          const alternateModel = {
            ...CLAUDE_TEST_MODEL_SELECTION,
            model: "claude-haiku-4-5-20251001",
          } satisfies ModelSelection;
          const failedStart = yield* runtime
            .startTurn(
              makeClaudeTestTurnInput({
                threadId,
                providerThread: { ...providerThread, status: "active" },
                now,
                attemptId: RunAttemptId.make("attempt-claude-replace-open-fail-wake-b"),
                text: "Replace process but fail open.",
                attachments: [],
                providerTurnOrdinal: 2,
                modelSelection: alternateModel,
              }),
            )
            .pipe(Effect.exit);
          assert.isTrue(Exit.isFailure(failedStart));
          assert.isFalse(yield* hasPendingBackgroundWork);

          yield* runtime.startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread: { ...providerThread, status: "active" },
              now,
              attemptId: RunAttemptId.make("attempt-claude-replace-open-fail-wake-c"),
              text: "Retry after the failed replacement.",
              attachments: [],
              providerTurnOrdinal: 2,
              modelSelection: alternateModel,
            }),
          );
          const retryProcess = processQueues[1]!;
          const retryTaskId = "task-wake-build-after-retry";
          yield* Queue.offer(
            retryProcess,
            claudeSdkFrame({
              type: "system",
              subtype: "task_started",
              task_id: retryTaskId,
              tool_use_id: "toolu-wake-build-after-retry",
              description: "npm run build after retry",
              is_backgrounded: true,
              task_type: "local_bash",
              uuid: "00000000-0000-4000-8000-000000000901",
              session_id: WAKE_NATIVE_SESSION,
            }),
          );
          yield* Queue.offer(
            retryProcess,
            makeResultFrame({
              uuid: "00000000-0000-4000-8000-000000000902",
              result: "Kicked off the retry build in the background.",
            }),
          );
          yield* awaitUntil(
            () => events.filter((event) => event.type === "turn.terminal").length === 2,
            "retry turn terminal",
          );
          yield* Queue.offer(
            retryProcess,
            claudeSdkFrame({
              type: "system",
              subtype: "task_notification",
              task_id: retryTaskId,
              tool_use_id: "toolu-wake-build-after-retry",
              status: "completed",
              output_file: "/tmp/task-wake-build-after-retry.log",
              summary: "Retry build completed successfully",
              uuid: "00000000-0000-4000-8000-000000000903",
              session_id: WAKE_NATIVE_SESSION,
            }),
          );
          yield* Queue.offer(
            retryProcess,
            makeAssistantTextFrame({
              uuid: "00000000-0000-4000-8000-000000000904",
              text: "The retry build has finished.",
            }),
          );
          yield* awaitUntil(
            () => continuationRequests.length === 2,
            "continuation request after retry",
          );
          assert.equal(continuationRequests[1]?.detail, "Retry build completed successfully");
        }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
      ),
  );

  it.effect("does not invent process reset state on a first-ever failed open", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const idAllocator = yield* IdAllocator.IdAllocatorV2;
        const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "studio-claude-v2-first-open-fail-",
        });
        const events: Array<ProviderAdapterV2Event> = [];
        const adapter = ClaudeAdapterV2.makeClaudeAdapterV2({
          instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
          settings: DEFAULT_CLAUDE_SETTINGS,
          environment: {},
          attachmentsDir,
          fileSystem,
          path: yield* Path.Path,
          crypto: yield* Crypto.Crypto,
          idAllocator,
          continuationRequests: {
            offer: () => Effect.void,
          },
          queryRunner: {
            allocateSessionId: Effect.succeed(WAKE_NATIVE_SESSION),
            open: () =>
              Effect.fail(
                new ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError({
                  method: "open",
                  cause: "forced first open failure",
                }),
              ),
            forkSession: () => Effect.die("unused forkSession"),
            subagentLaunchToolUseId: () => Effect.succeed(null),
            assertComplete: Effect.void,
          },
        });
        const threadId = ThreadId.make("thread-claude-first-open-fail");
        const runtime = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-claude-first-open-fail"),
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        const providerThread = yield* runtime.ensureThread({
          threadId,
          modelSelection: CLAUDE_TEST_MODEL_SELECTION,
          runtimePolicy: CLAUDE_TEST_RUNTIME_POLICY,
        });
        yield* runtime.events.pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              events.push(event);
            }),
          ),
          Effect.forkScoped,
        );
        const now = yield* DateTime.now;
        const failedStart = yield* runtime
          .startTurn(
            makeClaudeTestTurnInput({
              threadId,
              providerThread,
              now,
              attemptId: RunAttemptId.make("attempt-claude-first-open-fail"),
              text: "First open fails.",
              attachments: [],
            }),
          )
          .pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(failedStart));
        // No live process ever existed: do not emit a fabricated empty roster.
        assert.lengthOf(providerThreadRosterEvents(events), 0);
      }).pipe(Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    ),
  );

  describe("native goals", () => {
    const syntheticFrame = (uuid: string, text: string) =>
      claudeSdkFrame({
        type: "assistant",
        message: {
          model: "<synthetic>",
          id: uuid,
          type: "message",
          role: "assistant",
          content: [{ type: "text", text }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: {
            input_tokens: 0,
            output_tokens: 0,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        },
        parent_tool_use_id: null,
        uuid,
        session_id: WAKE_NATIVE_SESSION,
      });
    const stopHookFeedback = (uuid: string, condition: string, reason: string) =>
      claudeSdkFrame({
        type: "user",
        message: {
          role: "user",
          content: [{ type: "text", text: `Stop hook feedback:\n[${condition}]: ${reason}` }],
        },
        parent_tool_use_id: null,
        isSynthetic: true,
        uuid,
        session_id: WAKE_NATIVE_SESSION,
      });
    const goalStatuses = (events: ReadonlyArray<ProviderAdapterV2Event>) =>
      events.flatMap((event) =>
        event.type === "provider_thread.updated" && event.providerThread.goal != null
          ? [event.providerThread.goal]
          : [],
      );

    it.effect("tracks a /goal through unmet checks until Claude stops on its own", () =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const condition = "all tests pass";
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("goal-attempt"),
            text: `/goal ${condition}`,
            attachments: [],
          }),
        );
        for (const frame of [
          syntheticFrame("goal-set", `Goal set: ${condition}`),
          makeAssistantTextFrame({ uuid: "goal-work-1", text: "Fixing the first test." }),
          stopHookFeedback("goal-check-1", condition, "One test still fails."),
          makeAssistantTextFrame({ uuid: "goal-work-2", text: "All tests pass now." }),
          makeResultFrame({ uuid: "goal-result", result: "All tests pass now." }),
        ]) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        const terminal = yield* Queue.take(harness.terminalReceipts);
        assert.equal(terminal.status, "completed");
        assert.deepEqual(goalStatuses(harness.events), [
          { objective: condition, status: "active", checks: 0 },
          {
            objective: condition,
            status: "active",
            checks: 1,
            lastCheck: "One test still fails.",
          },
          { objective: condition, status: "complete", checks: 1 },
        ]);
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    );

    it.effect("keeps a goal active when a hook stops the turn before the goal passes", () =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const condition = "the deploy succeeds";
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: harness.providerThread,
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("goal-hook-stop-attempt"),
            text: `/goal ${condition}`,
            attachments: [],
          }),
        );
        for (const frame of [
          syntheticFrame("goal-hook-set", `Goal set: ${condition}`),
          makeAssistantTextFrame({ uuid: "goal-hook-work", text: "Deploying." }),
          makeResultFrame({
            uuid: "goal-hook-result",
            result: "Deploying.",
            terminalReason: "hook_stopped",
          }),
        ]) {
          yield* Queue.offer(harness.sdkMessages, frame);
        }
        yield* Queue.take(harness.terminalReceipts);
        assert.deepEqual(goalStatuses(harness.events).at(-1), {
          objective: condition,
          status: "active",
          checks: 0,
        });
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    );

    it.effect("keeps a goal active after a command turn with no model output", () =>
      Effect.gen(function* () {
        const harness = yield* makeWakeHarness;
        const condition = "the build is green";
        yield* harness.runtime.startTurn(
          makeClaudeTestTurnInput({
            threadId: harness.threadId,
            providerThread: {
              ...harness.providerThread,
              goal: { objective: condition, status: "active", checks: 2 },
            },
            now: yield* DateTime.now,
            attemptId: RunAttemptId.make("goal-show-attempt"),
            text: "/goal",
            attachments: [],
          }),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          syntheticFrame("goal-show", `Goal active: ${condition} (2 turns)`),
        );
        yield* Queue.offer(
          harness.sdkMessages,
          makeResultFrame({ uuid: "goal-show-result", result: "", numTurns: 0 }),
        );
        yield* Queue.take(harness.terminalReceipts);
        assert.deepEqual(goalStatuses(harness.events).at(-1), {
          objective: condition,
          status: "active",
          checks: 2,
        });
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(IdAllocator.layer, NodeServices.layer))),
    );
  });
});

describe("ClaudeAdapterV2 query message stream", () => {
  it.effect("closes the query when the message stream is interrupted mid-read", () =>
    Effect.gen(function* () {
      let closed = false;
      let releaseRead = () => {};
      const readStarted = Promise.withResolvers<void>();
      // Never yields a message — the read stays pending until close() flips
      // `closed` and releases the in-flight await.
      // oxlint-disable-next-line require-yield
      async function* sdkMessages(): AsyncGenerator<SDKMessage, void> {
        for (;;) {
          if (closed) return;
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
            readStarted.resolve();
          });
        }
      }
      const generator = sdkMessages();
      const close = () => {
        closed = true;
        releaseRead();
      };
      const query = {
        next: () => generator.next(),
        return: async (value?: void) => {
          close();
          return generator.return(value);
        },
        throw: (error?: unknown) => generator.throw(error),
        [Symbol.asyncIterator]: () => generator,
        close,
      } as unknown as ClaudeQuery;

      const scope = yield* Scope.make();
      yield* Stream.fromAsyncIterable(
        ClaudeAdapterV2.claudeQueryMessages(query),
        (cause) => cause,
      ).pipe(
        Stream.runForEach(() => Effect.void),
        Effect.forkIn(scope),
      );
      yield* Effect.promise(() => readStarted.promise);

      // Iterating query[Symbol.asyncIterator]() directly deadlocks here:
      // the raw generator's return() queues behind the in-flight read and
      // scope close never completes.
      yield* Scope.close(scope, Exit.void);
      assert.isTrue(closed);
    }),
  );
});
