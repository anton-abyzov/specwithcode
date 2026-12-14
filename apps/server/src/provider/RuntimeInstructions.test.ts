import { describe, expect, it } from "vite-plus/test";
import {
  buildRuntimeInstructions,
  HEADLESS_BROWSER_ENVIRONMENT,
  headlessChildProcessEnvironment,
  responseStyleInstructions,
  STUDIO_CLOUD_RESOURCES_INSTRUCTIONS,
  STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS,
  STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS,
  STUDIO_HEAVY_CHECKS_INSTRUCTIONS,
  STUDIO_PRESENTATION_INSTRUCTIONS,
  STUDIO_REPORTS_INSTRUCTIONS,
  STUDIO_WRITING_INSTRUCTIONS,
  withHeadlessBrowserEnvironment,
} from "./RuntimeInstructions.ts";
import { HtmlToolkit } from "../mcp/toolkits/html/tools.ts";
import { ReportToolkit } from "../mcp/toolkits/report/tools.ts";
import { ChromeToolkit } from "../mcp/toolkits/chrome/tools.ts";
import { ComputerToolkit } from "../mcp/toolkits/computer/tools.ts";
import { OrchestratorToolkit } from "../mcp/toolkits/orchestrator/tools.ts";
import { STUDIO_CODE_BROWSER_TOOL_INSTRUCTIONS } from "./StudioOrchestrationInstructions.ts";
import { ADVISOR_GUIDANCE } from "@specweave-studio/shared/advisor";

describe("headless browser environment", () => {
  it("applies the headless variables over an inherited or provider value", () => {
    const environment = { PATH: "/usr/bin", PWDEBUG: "1", PLAYWRIGHT_HTML_OPEN: "always" };
    expect(withHeadlessBrowserEnvironment(environment)).toEqual({
      PATH: "/usr/bin",
      PWDEBUG: "0",
      PLAYWRIGHT_HTML_OPEN: "never",
    });
    // The caller's environment object is left as it was.
    expect(environment.PWDEBUG).toBe("1");
    expect(withHeadlessBrowserEnvironment(undefined)).toEqual(HEADLESS_BROWSER_ENVIRONMENT);
  });

  it("extends the inherited environment when a child process has none of its own", () => {
    // Effect replaces the child environment unless extendEnv is set, so an
    // absent env must not become a two-variable environment without PATH.
    expect(headlessChildProcessEnvironment({})).toEqual({
      env: { PWDEBUG: "0", PLAYWRIGHT_HTML_OPEN: "never" },
      extendEnv: true,
    });
    expect(headlessChildProcessEnvironment({ extendEnv: false })).toEqual({
      env: { PWDEBUG: "0", PLAYWRIGHT_HTML_OPEN: "never" },
      extendEnv: true,
    });
  });

  it("keeps an explicit child environment and its extendEnv choice", () => {
    expect(headlessChildProcessEnvironment({ env: { HOME: "/h", PWDEBUG: "console" } })).toEqual({
      env: { HOME: "/h", PWDEBUG: "0", PLAYWRIGHT_HTML_OPEN: "never" },
      extendEnv: false,
    });
    expect(
      headlessChildProcessEnvironment({ env: { HOME: "/h" }, extendEnv: true }).extendEnv,
    ).toBe(true);
  });
});

describe("buildRuntimeInstructions", () => {
  it("tells every harness never to delete a cloud project or account unasked (1679)", () => {
    for (const harness of ["Claude Code", "Codex", "Cursor", "OpenCode", "Grok", "Gemini"]) {
      for (const responseStyle of ["concise", "detailed"] as const) {
        const instructions = buildRuntimeInstructions({ harness, responseStyle });
        expect(instructions.match(/<cloud_resources>/g)).toHaveLength(1);
        expect(instructions).toContain(STUDIO_CLOUD_RESOURCES_INSTRUCTIONS);
      }
    }
    const rule = STUDIO_CLOUD_RESOURCES_INSTRUCTIONS;
    expect(rule).toContain("Never delete, shut down or close");
    for (const resource of [
      "cloud project",
      "account",
      "billing account",
      "organization",
      "domain",
      "OAuth app",
    ])
      expect(rule).toContain(resource);
    expect(rule).toContain("without the user's approval");
    expect(rule).toContain("ask_user");
    expect(rule).toContain("created minutes ago");
    expect(rule).toContain("can be restored");
    expect(rule).toContain("Pass this rule to agents you delegate to.");
    // Every turn of every agent carries it.
    expect(rule.length).toBeLessThanOrEqual(570);
  });

  it("sends full suites through the heavy-check gate in the one verification copy", () => {
    const instructions = buildRuntimeInstructions({ harness: "Codex" });
    expect(instructions.match(/<heavy_checks>/g)).toHaveLength(1);
    expect(instructions).toContain("specweave-studio checks run -- <command>");
    expect(instructions).toContain("specweave-studio checks copy <repository> --ref <ref>");
    expect(instructions).toContain("Never clone the repository per thread");
    // Every turn carries it.
    expect(
      STUDIO_HEAVY_CHECKS_INSTRUCTIONS.replaceAll(/<\/?heavy_checks>/g, "")
        .trim()
        .split(/\s+/).length,
    ).toBeLessThan(60);
  });

  it("keeps known model and effort metadata on one line", () => {
    expect(
      buildRuntimeInstructions({
        harness: "Codex",
        model: "  custom\nmodel  ",
        reasoningEffort: " high\n",
      }),
    ).toContain("through the Codex harness, as custom model with high reasoning effort;");
  });

  it("names the model by display name and slug when they differ", () => {
    expect(
      buildRuntimeInstructions({ harness: "Codex", model: "gpt-5.4", modelName: "GPT-5.4" }),
    ).toContain("through the Codex harness, as GPT-5.4 (model slug: gpt-5.4);");
    expect(
      buildRuntimeInstructions({ harness: "Codex", model: "my-model", modelName: "my-model" }),
    ).toContain("through the Codex harness, as my-model;");
  });

  it("asks every harness for concise responses by default", () => {
    for (const harness of ["Claude Code", "Codex", "Cursor", "OpenCode"]) {
      const instructions = buildRuntimeInstructions({ harness });
      expect(instructions).toContain(STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
      expect(instructions).not.toContain(STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS);
    }
  });

  it("keeps the writing rules within their per-turn budget", () => {
    // About 110 tokens. Every agent turn carries this block, so growth should be a deliberate choice.
    // Karpathy's first rung, controlled English, added about 20 tokens (1753, December 9, 2026).
    expect(STUDIO_WRITING_INSTRUCTIONS.length).toBeLessThanOrEqual(510);
  });

  it("follows Claude Code's Concise rules for users, workers and coordinators", () => {
    const concise = responseStyleInstructions();
    expect(concise).toContain("Lead with the result");
    expect(concise).toContain("Skip narration, restating the request and closing recaps");
    expect(concise).toContain("1-3 sentences");
    expect(concise).toContain("Give full detail when asked");
    expect(concise).toContain("Lead numeric breakdowns with a chart");
    expect(concise).toContain("No duplicate tables or lists");
    expect(responseStyleInstructions("detailed")).toContain("Lead numeric breakdowns with a chart");
    // Worker report shape, not a replay.
    expect(concise).toContain("a few plain sentences and the path or link that proves it");
    // A line cap pushed long reports into run-together words (October 25, 2026).
    expect(concise).toContain("put more in a file, never compressed");
    expect(concise).not.toContain("1-3 line");
    expect(concise).toContain("only when needed");
    // reportDocument.ts reads this label to mark the thread Blocked.
    expect(concise).toContain("end with a paragraph opening **Blockers:**");
    // Only the user's own decisions count, so agent-settleable work never reads as Blocked.
    for (const style of ["concise", "detailed"] as const) {
      expect(responseStyleInstructions(style)).toContain(
        "A blocker is a decision only the user can make or a step only they can take outside the app",
      );
      // Steps and Blockers say where the user acts: the reader may be on another machine.
      expect(responseStyleInstructions(style)).toContain(
        'Start each step the user must take with its machine ("On <machine>: ...").',
      );
    }
    expect(concise).toContain("Ask workers and subagents you brief to report the same way");
  });

  it("keeps one-line answers plain and leads everything else with a visual", () => {
    const presentation = STUDIO_PRESENTATION_INSTRUCTIONS;
    expect(presentation).toContain("attention is scarce and tokens are cheap");
    // Anton's visual-first rule (December 9, 2026), after Karpathy's diagram, HTML, video ladder.
    expect(presentation).toContain(
      "lead with the visual that explains the result fastest, then 1-3 sentences",
    );
    expect(presentation).toContain("One-line answers stay plain text");
    expect(presentation).toContain(
      "Prefer a diagram to a paragraph whenever the result has more than one part",
    );
    expect(presentation).not.toContain("never add a visual for its own sake");
    // ChatMarkdown renders Mermaid fences inline.
    expect(presentation).toContain("Mermaid diagram");
    // show_visual diagrams sit whole in the reply.
    expect(presentation).toContain("plans and before/after get a show_visual or Mermaid diagram");
    // whiteboard_write saves an .excalidraw file that opens in the app's Excalidraw editor.
    expect(presentation).toContain(
      "whiteboard_write when available, for an editable Excalidraw board",
    );
    expect(presentation).toContain("UI changes a screenshot");
    expect(presentation).toContain("short tables for qualitative lookups");
    expect(presentation).not.toContain("comparisons, findings and status a table");
    expect(presentation).toContain("A decision the user must make");
    expect(presentation).toContain("html_render when available, preview first");
    expect(presentation).toContain("animate the diagram in an HTML page");
    expect(presentation).toContain("narrated explainer video when asked");
    expect(presentation).toContain(
      "Check every arrow, number and label in a visual against its source.",
    );
    expect(presentation).toContain("walk them through it one step at a time");
    // The October 21 release evidence read "merged7f5f…" and "health200" as one paragraph.
    expect(presentation).toContain("separate paragraphs with a blank line");
    expect(presentation).toContain("keep a space between a label and its value (HTTP 200)");
    expect(presentation).toContain("put hashes, paths and commands in backticks");
    // About 290 tokens on every turn: visual-first added about 60 (1753, December 9, 2026).
    // Default chart selection for quantitative results (1868, December 14, 2026).
    expect(presentation.length).toBeLessThanOrEqual(1_420);
  });

  it("gives every response style a portable chart example and keeps tool guidance consistent", () => {
    for (const style of ["concise", "detailed"] as const) {
      const prompt = buildRuntimeInstructions({ harness: "Codex", responseStyle: style });
      expect(prompt).toContain("One-line answers stay plain text");
      expect(prompt).toContain("capacities, partitions, layers and shares");
      expect(prompt).toContain("count shared space once");
      expect(prompt).toContain("Match each total");
      expect(prompt).toContain("label gaps");
      expect(prompt).toContain("One chart fence per total");
      expect(prompt).toContain("mixed units or large sets");
      expect(prompt).toContain("bars for small comparisons");
      expect(prompt).toContain("line charts for trends");
      expect(prompt).toContain("Persi adds percentages");
      expect(prompt).toContain("2-8 nonnegative numbers");
      expect(prompt).toContain("% must total 100");
      expect(prompt).toContain("bars for independent values or rates");
      expect(prompt).toContain("Keep charts in saved reports");
      expect(prompt).toContain("```chart\nstack | Storage | GB\nUsed | 80\nFree | 20\n```");
      expect(prompt).not.toContain("diagram or table");
    }
    for (const tool of [
      HtmlToolkit.tools.show_visual,
      HtmlToolkit.tools.html_render,
      ReportToolkit.tools.studio_report_save,
    ]) {
      expect(tool.description).toContain("chart fence");
      expect(tool.description).not.toContain("a few lines stays a plain message");
    }
  });

  it("saves documents as reports and never links provider-hosted pages", () => {
    const reports = STUDIO_REPORTS_INSTRUCTIONS;
    expect(reports).toContain("live in Persi");
    expect(reports).toContain("studio_report_save");
    expect(reports).toContain("the increment's reports/ folder");
    expect(reports).toContain("link the saved file");
    // November 13, 2026: a claude.ai artifact link from a Claude desktop session reached a reply.
    expect(reports).toContain("Never publish to or link a provider-hosted page");
    expect(reports).toContain("claude.ai artifacts or docs");
    expect(reports).toContain("import a document another tool made first");
    expect(reports).toContain("its source and original link");
    // About 90 tokens on every turn.
    expect(reports.length).toBeLessThanOrEqual(420);
  });

  it("keeps everything every turn carries within its budget", () => {
    // Bounded shared guidance includes 1130's assignment/goal and no-manual-relay rules.
    // The presentation block added about 190 tokens on purpose (October 21, 2026),
    // and the short-cell comparison rule about 10 more (October 27, 2026).
    // The heavy-check gate rule added about 60 (November 11, 2026).
    // The reports rule added about 100 (November 13, 2026): 5,509 then.
    // The closure protocol moved to studio_thread_record_delivery (November 14, 2026): 4,695.
    // The step-names-its-machine clause added about 20 tokens (1427, November 19, 2026): 4,770.
    // The cloud-resources rule added about 125 tokens (1679, December 6, 2026): 5,335.
    // Visual-first presentation and controlled-English writing added about 75 (1753, December 9, 2026): 5,625.
    // Chart selection and a complete portable fence example (1868, December 14, 2026) add ~110 tokens.
    for (const responseStyle of ["concise", "detailed"] as const) {
      const instructions = buildRuntimeInstructions({
        harness: "Claude Code",
        model: "claude-opus-5-5",
        responseStyle,
      });
      expect(instructions.length).toBeLessThanOrEqual(6_090);
    }
  });

  it("switches to detailed responses when the user chooses them", () => {
    const instructions = buildRuntimeInstructions({ harness: "Codex", responseStyle: "detailed" });
    expect(instructions).toContain(STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS);
    expect(instructions).not.toContain(STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
    expect(responseStyleInstructions("detailed")).toContain("Never shorten errors");
  });

  it.each([undefined, "auto", "default"])("omits unresolved model %s", (model) => {
    const instructions = buildRuntimeInstructions({ harness: "Cursor", model });
    expect(instructions).toContain("through the Cursor harness;");
    expect(instructions).not.toContain("reasoning effort");
  });
});

describe("agent instructions", () => {
  it("leads with the Settings > Instructions rules when there are any", () => {
    const instructions = buildRuntimeInstructions({
      harness: "Cursor",
      agentInstructions: "  Never block-wait on another thread.  ",
    });
    expect(
      instructions.startsWith(
        "<agent_instructions>\nNever block-wait on another thread.\n</agent_instructions>",
      ),
    ).toBe(true);
    expect(buildRuntimeInstructions({ harness: "Cursor", agentInstructions: " " })).not.toContain(
      "<agent_instructions>",
    );
  });
});

it("keeps the response style block near 320 tokens", () => {
  const block = (style: "concise" | "detailed") =>
    responseStyleInstructions(style).split("</response_style>")[0]!;
  // 2,093 characters before the closure protocol moved out; 1,262 then. The step-names-its-
  // machine clause (1427, November 19, 2026) brought it to 1,337; naming a diagram as
  // structure (1753, December 9, 2026) to 1,350.
  expect(block("concise").length).toBeLessThanOrEqual(1_350);
  expect(block("detailed").length).toBeLessThanOrEqual(1_370);
});

describe("advisor guidance", () => {
  const base = { harness: "Codex", model: "gpt-5.5" } as const;

  it("appends the guidance in an <advisor> block after the shared rules", () => {
    const text = buildRuntimeInstructions({ ...base, advisorGuidance: ADVISOR_GUIDANCE });
    expect(text).toContain(`<advisor>\n${ADVISOR_GUIDANCE}\n</advisor>`);
    expect(text.endsWith("</advisor>")).toBe(true);
    expect(text.indexOf("<advisor>")).toBeGreaterThan(
      text.indexOf(STUDIO_HEAVY_CHECKS_INSTRUCTIONS),
    );
  });

  it("adds nothing when the advisor is off", () => {
    const off = buildRuntimeInstructions(base);
    expect(off).not.toContain("<advisor>");
    expect(buildRuntimeInstructions({ ...base, advisorGuidance: undefined })).toBe(off);
    expect(buildRuntimeInstructions({ ...base, advisorGuidance: "  \n " })).toBe(off);
  });
});

// The rule every agent gets is repeated where the act happens (1679): the card
// tool, the browser instructions and the two click tools.
it("names deleting a cloud project or account where an agent asks and where it clicks", () => {
  const ask = OrchestratorToolkit.tools.ask_user.description ?? "";
  expect(ask).toContain(
    "deleting or shutting down a cloud project, account, billing account, domain or OAuth app (even one you just created)",
  );
  expect(STUDIO_CODE_BROWSER_TOOL_INSTRUCTIONS).toContain(
    "deleting or shutting down a cloud project, account, billing account, domain or OAuth app",
  );
  const chromeClick = ChromeToolkit.tools.chrome_click.description ?? "";
  expect(chromeClick).toContain("without the user's approval");
  expect(chromeClick).toContain("shows the user a confirm card");
  const computerClick = ComputerToolkit.tools.computer_click.description ?? "";
  expect(computerClick).toContain("Ask the user with ask_user before a click that deletes");
});
