/**
 * What the fixed instruction text and the tool definitions cost, in
 * characters, per layer. `scripts/prompt-size.ts` prints it and
 * `promptSize.test.ts` holds each layer to a recorded ceiling, so text that
 * grows has to be noticed (1757). Characters, not tokens: no tokenizer is
 * loaded, and the ratio between layers is what the ratchet needs.
 *
 * @module promptSize
 */
import { ADVISOR_GUIDANCE } from "@specweave-studio/shared/advisor";
import { Tool } from "effect/ai";

import {
  buildRuntimeInstructions,
  STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS,
} from "../provider/RuntimeInstructions.ts";
import {
  STUDIO_CODE_BROWSER_TOOL_INSTRUCTIONS,
  studioOrchestrationInstructionsForRole,
} from "../provider/StudioOrchestrationInstructions.ts";
import { advertisedJsonSchema } from "./advertisedJsonSchema.ts";
import * as attachment from "./toolkits/attachment/tools.ts";
import * as chrome from "./toolkits/chrome/tools.ts";
import * as computer from "./toolkits/computer/tools.ts";
import * as coordinatorMessage from "./toolkits/coordinatorMessage/tools.ts";
import * as decision from "./toolkits/decision/tools.ts";
import * as design from "./toolkits/design/tools.ts";
import * as designSystems from "./toolkits/designSystems/tools.ts";
import * as device from "./toolkits/device/tools.ts";
import * as environment from "./toolkits/environment/tools.ts";
import * as fileTransfer from "./toolkits/fileTransfer/tools.ts";
import * as google from "./toolkits/google/tools.ts";
import * as html from "./toolkits/html/tools.ts";
import * as machines from "./toolkits/machines/tools.ts";
import * as officeDocument from "./toolkits/office/document.ts";
import * as officeForm from "./toolkits/office/form.ts";
import * as officeWhiteboard from "./toolkits/office/whiteboard.ts";
import * as office from "./toolkits/office/tools.ts";
import * as orchestrator from "./toolkits/orchestrator/tools.ts";
import * as preview from "./toolkits/preview/tools.ts";
import * as previewControls from "./toolkits/previewControls/tools.ts";
import * as project from "./toolkits/project/tools.ts";
import * as projectConnections from "./toolkits/projectConnections/tools.ts";
import * as projectKnowledge from "./toolkits/projectKnowledge/tools.ts";
import * as projectMemory from "./toolkits/projectMemory/tools.ts";
import * as projectPlan from "./toolkits/projectPlan/tools.ts";
import * as pullRequests from "./toolkits/pullRequests/tools.ts";
import * as report from "./toolkits/report/tools.ts";
import * as resetAnnouncements from "./toolkits/resetAnnouncements/tools.ts";
import * as slack from "./toolkits/slack/tools.ts";
import * as specweave from "./toolkits/specweave/tools.ts";
import * as thread from "./toolkits/thread/tools.ts";
import * as worktree from "./toolkits/worktree/tools.ts";
import * as writingStyle from "./toolkits/writingStyle/tools.ts";

/** One entry per toolkit module registered by McpHttpServer. Add a new toolkit here so its size is counted. */
export const TOOLKIT_MODULES: Readonly<Record<string, Record<string, unknown>>> = {
  attachment,
  chrome,
  computer,
  coordinatorMessage,
  decision,
  design,
  designSystems,
  device,
  environment,
  fileTransfer,
  google,
  html,
  machines,
  office,
  officeDocument,
  officeForm,
  officeWhiteboard,
  orchestrator,
  preview,
  previewControls,
  project,
  projectConnections,
  projectKnowledge,
  projectMemory,
  projectPlan,
  pullRequests,
  report,
  resetAnnouncements,
  slack,
  specweave,
  thread,
  worktree,
  writingStyle,
};

export interface ToolSize {
  readonly name: string;
  readonly description: number;
  readonly schema: number;
}

// A Toolkit is callable in effect/ai, so it may be an object or a function.
const isToolkit = (value: unknown): value is { readonly tools: Record<string, Tool.Any> } => {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return false;
  const tools = (value as { tools?: unknown }).tools;
  return typeof tools === "object" && tools !== null;
};

/** Every tool a toolkit module exports, once each, as the model receives it. */
export function toolSizes(module: Record<string, unknown>): ReadonlyArray<ToolSize> {
  const byName = new Map<string, ToolSize>();
  for (const exported of Object.values(module)) {
    if (!isToolkit(exported)) continue;
    for (const tool of Object.values(exported.tools)) {
      if (byName.has(tool.name)) continue;
      byName.set(tool.name, {
        name: tool.name,
        description: (Tool.getDescription(tool) ?? "").length,
        schema: JSON.stringify(advertisedJsonSchema(tool)).length,
      });
    }
  }
  return [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

/** Layer name to characters. Text layers first, then one `tools:<toolkit>` layer per module. */
export function promptLayerSizes(): Record<string, number> {
  const layers: Record<string, number> = {
    "text:runtime": buildRuntimeInstructions({ harness: "Claude Code" }).length,
    "text:response-style-detailed": STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS.length,
    "text:orchestration-worker": studioOrchestrationInstructionsForRole(false).length,
    "text:orchestration-coordinator": studioOrchestrationInstructionsForRole(true).length,
    "text:browser-tools": STUDIO_CODE_BROWSER_TOOL_INSTRUCTIONS.length,
    "text:advisor": ADVISOR_GUIDANCE.length,
  };
  for (const [name, module] of Object.entries(TOOLKIT_MODULES)) {
    layers[`tools:${name}`] = toolSizes(module).reduce(
      (sum, tool) => sum + tool.name.length + tool.description + tool.schema,
      0,
    );
  }
  return layers;
}

/** Layers above their ceiling, and layers the baseline does not know. */
export function promptSizeViolations(
  sizes: Record<string, number>,
  ceilings: Record<string, number>,
): ReadonlyArray<string> {
  const out: string[] = [];
  for (const [layer, size] of Object.entries(sizes)) {
    const ceiling = ceilings[layer];
    if (ceiling === undefined) out.push(`${layer}: ${size} characters, no ceiling recorded`);
    else if (size > ceiling) out.push(`${layer}: ${size} characters, ceiling ${ceiling}`);
  }
  return out;
}
