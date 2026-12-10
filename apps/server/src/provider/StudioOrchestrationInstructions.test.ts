import { assert, describe, it } from "@effect/vitest";
import { Tool } from "effect/ai";

import {
  STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
  studioAcpPromptWithInstructions,
  studioOrchestrationInstructionsForRole,
  studioOrchestrationPromptForFirstRun,
  studioOrchestrationSystemPrompt,
} from "./StudioOrchestrationInstructions.ts";
import {
  CreateThreadsTool,
  DelegateTaskTool,
  ScheduleTaskTool,
  ThreadUpdateTool,
} from "../mcp/toolkits/orchestrator/tools.ts";
import { ProjectToolkit } from "../mcp/toolkits/project/tools.ts";

describe("SpecWithCode orchestration provider instructions", () => {
  it("distinguishes delegated subagents from ordinary top-level threads", () => {
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "otherwise `delegate_task`");
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "only when the user asks for separate threads",
    );
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "Never block-wait");
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "Never ask for, invent or repeat a secret",
    );
  });

  it("puts the paired Chrome ahead of a skill's browser on every provider", () => {
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "`chrome_*` tools, also where a skill names Claude in Chrome",
    );
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "ask the user to pair");
  });

  it("leaves how to call each tool to that tool's description", () => {
    // Moved out of the per-turn prose; the tool carries it to whoever calls it.
    assert.include(
      DelegateTaskTool.description,
      "Each review round is a new delegate_task call with the original brief",
    );
    assert.include(DelegateTaskTool.description, "never a studio_thread_send to childThreadId");
    assert.include(ScheduleTaskTool.description, "STRUCTURED OBJECT, never JSON text");
    assert.include(ScheduleTaskTool.description, "bindToCurrentThread=true");
    assert.notInclude(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "everyMs");
    assert.notInclude(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "workspaceStrategy");
    assert.notInclude(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "<browser_automation>");
    // About 475 tokens; it was about 1,900. The computer-use line routes
    // native-app requests that tool names alone did not; the machines line
    // separates launching on a machine, moving a running thread and continuing
    // another machine's handoff-ready thread. The increment line (about 55
    // tokens) asks SpecWeave projects to bind each launched worker. The file
    // line (about 70 tokens) stops workers improvising when a file is elsewhere.
    // The Chrome line (about 35 tokens) outranks a skill that names another browser.
    // The model line (about 30 tokens) stops agents delegating to change model.
    // The access sentence (about 40 tokens) asks before driving apps or devices.
    // The needs sentence (about 45 tokens) sends simulator and Xcode work to a Mac
    // and points Linux and Windows callers at the build steps in `needs`.
    // The title line (about 35 tokens) keeps a thread's name about what it owns.
    // The permission clause (about 15 tokens) turns a macOS "Operation not
    // permitted" into the Full Disk Access card instead of a text blocker.
    // The SpecWeave setup sentence (about 25 tokens) raises the setup card
    // instead of planting an increment where SpecWeave is not set up (1396).
    // The no-SSH / Remote Login clause + macOS System Settings deep-link line
    // (about 95 tokens) stop agents asking users to enable SSH between fleet
    // machines and give one-click allowlisted System Settings links (1670).
    // The review line (about 65 tokens) is the one tool rule repeated here:
    // a harness may shorten the tool descriptions that carry it (1677).
    // The file line grew about 15 tokens (1757): it scopes the secret route to
    // moving a secret between machines and names the tool in the refusal case.
    assert.isAtMost(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS.length, 4_000);
  });

  it("tells every provider and both roles never to put a review round to the user (1677)", () => {
    for (const isCoordinator of [false, true]) {
      const system = studioOrchestrationSystemPrompt(true, isCoordinator) ?? "";
      const firstPrompt = studioOrchestrationPromptForFirstRun({
        prompt: "Review PR 605",
        runOrdinal: 1,
        hasStudioMcp: true,
        isCoordinator,
      });
      const acp = studioAcpPromptWithInstructions({
        prompt: "Review PR 605",
        state: { interactionMode: "default", hasStudioMcp: true, isCoordinator },
      });
      for (const text of [
        studioOrchestrationInstructionsForRole(isCoordinator),
        system,
        firstPrompt,
        acp,
      ]) {
        assert.include(text, "only for a decision that is theirs alone");
        assert.include(
          text,
          "Never ask the user to approve a review, a re-review, merging a green pull request, a retry or planned work",
        );
        assert.include(text, "Every review round starts by itself with `delegate_task`");
        assert.include(text, "the project's Review track");
        // Nothing sends a review to a person.
        assert.notMatch(text, /round[^.]*\bis the (owner|user)'s call/iu);
        assert.notMatch(text, /ask (the owner|the user|them)[^.]*\b(review|round)[^.]*approv/iu);
        assert.notMatch(
          text,
          /(review|round)[^.]*\b(needs|requires) (the owner's|the user's|your) approval/iu,
        );
      }
    }
  });

  it("asks for thread titles that name the lasting goal and follow a scope change", () => {
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "the lasting goal it owns");
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "rename it with `studio_thread_update` when its scope changes",
    );
    // delegate_task's title parameter carries the title rule (1757).
    assert.include(
      JSON.stringify(Tool.getJsonSchema(DelegateTaskTool)),
      "PR or run numbers, review rounds",
    );
    assert.include(CreateThreadsTool.description, "names the lasting goal it owns");
    assert.include(ThreadUpdateTool.description, "Rename a thread when what it owns has changed");
  });

  it("tells coordinators to state that simulator and Xcode work needs a Mac", () => {
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "For iOS Simulator, Xcode build");
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, '`["ios_simulator"]`');
  });

  it("tells an agent on Linux or Windows how to get a Mac build done", () => {
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "from Linux or Windows, push the branch first (see `needs`)",
    );
    const launch = Tool.getJsonSchema(ProjectToolkit.tools.studio_thread_launch) as {
      readonly properties: {
        readonly needs: { readonly anyOf: ReadonlyArray<{ readonly description?: string }> };
      };
    };
    const needs = launch.properties.needs.anyOf.map((branch) => branch.description ?? "").join();
    assert.include(needs, "For a Mac build from Linux or Windows: commit and push the branch");
    assert.include(needs, "studio_project_add_to_machine");
    assert.include(
      needs,
      'workspaceStrategy {type:"worktree",baseRef:"<branch>",startFromOrigin:true}',
    );
    assert.include(needs, "studio_file_transfer");
    assert.include(needs, "where the built app or log is");
    assert.include(needs, "an Xcode build will fail there");
  });

  it("asks for app and device access before computer or device use", () => {
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "call `request_access` with the apps and devices",
    );
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "Deny means stop asking this turn");
  });

  it("asks for an increment on launches in a SpecWeave project and a link to its spec", () => {
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      'In a SpecWeave project, for feature work pass `increment` (NNNN, "new" or "none")',
    );
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "`[NNNN](<specPath>)`");
  });

  it("gives one route for a file on another machine", () => {
    for (const phrase of [
      "rebuild it when its sources and toolchain are here",
      "Never move files over SSH, chat or logs",
      "never ask to enable SSH, Remote Login, Tailscale, AirDrop",
      "the only route for moving a secret between machines",
      "do not fall back to SSH or Remote Login",
      "ahead of a launch or move",
      "your coordinator sends it",
      "x-apple.systempreferences:",
    ])
      assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, phrase);
  });

  it("separates launching on a machine from moving an existing thread", () => {
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "`studio_thread_migrate` moves an existing thread's execution",
    );
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "Switching the viewed orchestrator never moves a thread",
    );
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "`studio_handoff_ready_list` and `studio_thread_continue_here` pick up another machine's handoff-ready threads",
    );
  });

  it("routes computer use, and skills that name other computer-use tools, to computer_*", () => {
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "is the `computer_*` tools");
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "`mcp__computer-use__*`");
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "prefer them to `defaults write`");
  });

  it("asks for absolute file paths and a one-path-per-line list for manual picks", () => {
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "never a bare file name");
    // A link to `findings-{B,C,D,E}.md` names no file (October 20, 2026).
    assert.include(
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
      "never a bare file name or `{a,b}`/`*` shorthand",
    );
    assert.include(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "one absolute path per line");
  });

  it("tells only ACP agents about the terminal bridge", () => {
    assert.notInclude(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "STUDIO_ACP_MCP_NODE");
    assert.include(
      studioAcpPromptWithInstructions({
        prompt: "Inspect the repository.",
        state: { interactionMode: "default", hasStudioMcp: true },
      }),
      "STUDIO_ACP_MCP_NODE",
    );
  });

  it("tells ACP agents a denied or blocked bridge call is never fixed by a restart", () => {
    const injected = studioAcpPromptWithInstructions({
      prompt: "Inspect the repository.",
      state: { interactionMode: "default", hasStudioMcp: true },
    });
    const fallback = injected.slice(injected.indexOf("ACP fallback:"));
    // The two denials an agent sees: the provider refusing the command, and its sandbox blocking it.
    assert.include(fallback, "`approval prompts are disabled`");
    assert.include(fallback, "`connect EPERM`");
    assert.include(
      fallback,
      "restarting this session, the app or the machine does not fix it, so never ask for a restart",
    );
    assert.include(fallback, "quote the denial exactly");
    assert.include(fallback, "the thread's access mode decides it");
    // The same text is right on every release: it names no version and no update.
    assert.notMatch(
      fallback.slice(0, fallback.indexOf("</studio_code_instructions>")),
      /\d+\.\d+\.\d+/,
    );
    assert.notMatch(fallback, /update SpecWithCode/i);
    // Agents without the bridge are not told about it.
    assert.notInclude(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS, "approval prompts are disabled");
    assert.notInclude(
      studioAcpPromptWithInstructions({
        prompt: "Inspect the repository.",
        state: { interactionMode: "default", hasStudioMcp: false },
      }),
      "approval prompts are disabled",
    );
  });

  it("injects prompt fallback only for an MCP-enabled first run", () => {
    const prompt = "Inspect the repository.";
    const injected = studioOrchestrationPromptForFirstRun({
      prompt,
      runOrdinal: 1,
      hasStudioMcp: true,
    });

    assert.include(injected, "<studio_code_orchestration_instructions>");
    assert.include(injected, `<user_request>\n${prompt}\n</user_request>`);
    assert.equal(
      studioOrchestrationPromptForFirstRun({ prompt, runOrdinal: 2, hasStudioMcp: true }),
      prompt,
    );
    assert.equal(
      studioOrchestrationPromptForFirstRun({ prompt, runOrdinal: 1, hasStudioMcp: false }),
      prompt,
    );
  });

  it("routes a coordinator's real work to a worker thread, not native subagents", () => {
    const coordinator = studioOrchestrationInstructionsForRole(true);
    assert.include(coordinator, "you route work, you do not do it");
    assert.include(coordinator, "`delegate_task` in mode async");
    assert.include(coordinator, "Never use native subagents, native workflows");
    assert.include(coordinator, "recording delivery for an answer-only task");
    assert.include(coordinator, "forwarding a user's answer to its owning worker");
    assert.notInclude(coordinator, "use your native subagent tool when it supports");
    assert.notInclude(coordinator, "only when the user asks for separate threads");
    // A non-trivial ask reaches the coordinator as this prompt: it must not
    // carry an instruction to execute it in the coordinator thread.
    const injected = studioOrchestrationPromptForFirstRun({
      prompt: "Investigate why M5 cannot start work and fix it.",
      runOrdinal: 1,
      hasStudioMcp: true,
      isCoordinator: true,
    });
    assert.include(injected, "you route work, you do not do it");
    // A coordinator past its first run (made coordinator later, or switched
    // provider) still gets the routing line; a worker past run 1 gets nothing.
    assert.include(
      studioOrchestrationPromptForFirstRun({
        prompt: "Read the logs and fix it.",
        runOrdinal: 7,
        hasStudioMcp: true,
        isCoordinator: true,
      }),
      "you route work, you do not do it",
    );
    assert.equal(
      studioOrchestrationPromptForFirstRun({
        prompt: "Read the logs and fix it.",
        runOrdinal: 7,
        hasStudioMcp: true,
        isCoordinator: false,
      }),
      "Read the logs and fix it.",
    );
    assert.equal(studioOrchestrationSystemPrompt(true, true), coordinator);
    assert.include(
      studioAcpPromptWithInstructions({
        prompt: "Fix it.",
        state: { interactionMode: "default", hasStudioMcp: true, isCoordinator: true },
      }),
      "you route work, you do not do it",
    );
  });

  it("keeps the worker subagent line for non-coordinator threads", () => {
    assert.equal(
      studioOrchestrationInstructionsForRole(false),
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
    );
    assert.equal(
      studioOrchestrationInstructionsForRole(undefined),
      STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS,
    );
    assert.equal(studioOrchestrationSystemPrompt(true), STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS);
  });

  it("only exposes the system prompt when the SpecWithCode MCP server is attached", () => {
    assert.equal(studioOrchestrationSystemPrompt(false), undefined);
    assert.equal(studioOrchestrationSystemPrompt(true), STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS);
  });

  it("gives ACP sessions provider-neutral mode, browser, and orchestration guidance", () => {
    const injected = studioAcpPromptWithInstructions({
      prompt: "Inspect the repository.",
      state: { interactionMode: "default", hasStudioMcp: true },
    });

    assert.include(injected, "SpecWithCode interaction mode: Default");
    assert.include(injected, "SpecWithCode collaborative browser");
    assert.include(injected, "SpecWithCode orchestration");
    assert.include(injected, "<user_request>\nInspect the repository.\n</user_request>");
  });

  it("reinjects ACP guidance only when mode or tool availability changes", () => {
    const prompt = "Continue.";
    const defaultState = { interactionMode: "default", hasStudioMcp: true } as const;

    assert.equal(
      studioAcpPromptWithInstructions({ prompt, state: defaultState, previousState: defaultState }),
      prompt,
    );
    assert.include(
      studioAcpPromptWithInstructions({
        prompt,
        state: { ...defaultState, interactionMode: "plan" },
        previousState: defaultState,
      }),
      "SpecWithCode interaction mode: Plan",
    );
    const withoutMcp = studioAcpPromptWithInstructions({
      prompt,
      state: { interactionMode: "default", hasStudioMcp: false },
    });
    assert.include(withoutMcp, "SpecWithCode interaction mode: Default");
    assert.notInclude(withoutMcp, "SpecWithCode collaborative browser");
    assert.notInclude(withoutMcp, "SpecWithCode orchestration");
  });
});
