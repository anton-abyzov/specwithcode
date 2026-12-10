import * as NodeAssert from "node:assert/strict";

import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  buildCodexDeveloperInstructions,
} from "./CodexDeveloperInstructions.ts";
import { ADVISOR_GUIDANCE } from "@specweave-studio/shared/advisor";

describe("buildCodexDeveloperInstructions", () => {
  it("appends runtime info after the mode instructions", () => {
    const instructions = runtimeInstructions({
      model: "gpt-5.3-codex",
      reasoningEffort: "high",
    });

    NodeAssert.match(
      buildCodexDeveloperInstructions("default"),
      /^<collaboration_mode># Collaboration Mode: Default/,
    );
    NodeAssert.match(instructions, /SpecWithCode/);
    NodeAssert.match(instructions, /Codex harness/);
    NodeAssert.match(instructions, /as gpt-5\.3-codex with high reasoning effort/);
  });

  it("includes runtime info alongside plan mode instructions", () => {
    const instructions = runtimeInstructions({
      model: "gpt-5.3-codex",
      reasoningEffort: "medium",
    });

    NodeAssert.match(buildCodexDeveloperInstructions("plan"), /^<collaboration_mode># Plan Mode/);
    NodeAssert.match(instructions, /as gpt-5\.3-codex with medium reasoning effort/);
  });
});

describe("Studio browser developer instructions", () => {
  const runtime = { model: "gpt-5.3-codex", reasoningEffort: "high" };

  it("omits the browser block entirely when the preview tools are not attached", () => {
    for (const mode of ["default", "plan"] as const) {
      const instructions = toolInstructions(runtime, false);
      NodeAssert.doesNotMatch(instructions, /preview_status/);
      NodeAssert.doesNotMatch(instructions, /preview_open/);
      NodeAssert.doesNotMatch(instructions, /SpecWithCode collaborative browser/);
      // Steering away from other browser automation must go with the tools;
      // keeping it would leave the model talked out of its only option.
      NodeAssert.doesNotMatch(instructions, /Do not switch to global browser skills/);
      // The rest of the collaboration mode is untouched.
      NodeAssert.match(buildCodexDeveloperInstructions(mode), /<collaboration_mode>/);
      NodeAssert.match(buildCodexDeveloperInstructions(mode), /<\/collaboration_mode>/);
    }
  });

  it("carries the response style in the runtime context", () => {
    NodeAssert.match(runtimeInstructions(runtime), /<response_style mode="concise">/);
    NodeAssert.match(
      runtimeInstructions({ ...runtime, responseStyle: "detailed" }),
      /<response_style mode="detailed">/,
    );
    NodeAssert.doesNotMatch(
      runtimeInstructions({ ...runtime, responseStyle: "detailed" }),
      /<response_style mode="concise">/,
    );
  });

  it("sends the advisor guidance as its own entry only while the advisor is on", () => {
    const on = buildCodexAdditionalContext({ ...runtime, advisorGuidance: ADVISOR_GUIDANCE });
    NodeAssert.equal(on.studio_code_advisor?.value, ADVISOR_GUIDANCE);
    NodeAssert.equal(on.studio_code_advisor?.kind, "application");
    // The runtime entry stays the same size so it keeps under Codex's per-entry cap.
    NodeAssert.equal(on.studio_code_runtime!.value, runtimeInstructions(runtime));
    NodeAssert.equal(buildCodexAdditionalContext(runtime).studio_code_advisor, undefined);
    NodeAssert.equal(
      buildCodexAdditionalContext({ ...runtime, advisorGuidance: " " }).studio_code_advisor,
      undefined,
    );
  });

  it("tells Codex workers and coordinators never to put a review round to the user (1677)", () => {
    // The EasyChamp coordinator that asked the owner to approve a re-review ran on Codex.
    for (const isCoordinator of [false, true]) {
      const orchestration = buildCodexAdditionalContext({
        model: "gpt-6.2-sol",
        reasoningEffort: "high",
        isCoordinator,
      }).studio_code_orchestration!.value;
      NodeAssert.match(orchestration, /Never ask the user to approve a review, a re-review/);
      NodeAssert.match(orchestration, /Every review round starts by itself with `delegate_task`/);
    }
  });

  it("tracks the turn's MCP configuration rather than defaulting to on", () => {
    NodeAssert.match(toolInstructions(runtime, true), /preview_open/);
    NodeAssert.doesNotMatch(toolInstructions(runtime, false), /preview_open/);
  });
});

function runtimeInstructions(runtime: Parameters<typeof buildCodexAdditionalContext>[0]) {
  return buildCodexAdditionalContext(runtime).studio_code_runtime!.value;
}
function toolInstructions(
  runtime: Parameters<typeof buildCodexAdditionalContext>[0],
  available: boolean,
) {
  return buildCodexAdditionalContext(runtime, available).studio_code_tools?.value ?? "";
}
