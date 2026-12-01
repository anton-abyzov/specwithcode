import * as NodeModule from "node:module";
import * as NodeVM from "node:vm";
import { assert, describe, it } from "@effect/vitest";

import {
  STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS,
  STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS,
  STUDIO_MEDIA_INSTRUCTIONS,
} from "../../provider/RuntimeInstructions.ts";
import { STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS } from "../../provider/StudioOrchestrationInstructions.ts";
import { ADVISOR_GUIDANCE } from "@specweave-studio/shared/advisor";
import {
  PI_STUDIO_MCP_EXTENSION_SOURCE,
  STUDIO_MCP_BEARER_ENV,
  STUDIO_MCP_URL_ENV,
  STUDIO_PI_ADVISOR_GUIDANCE_ENV,
  STUDIO_PI_RESPONSE_STYLE_ENV,
  STUDIO_PI_RESPONSE_STYLE_FILE_ENV,
  STUDIO_PI_RUNTIME_MODE_ENV,
} from "./piStudioMcpExtensionSource.ts";

// The extension imports Node's crypto module inside Pi. This loader strips that
// import, so the same built-in module is handed to the sandbox here.
const NodeCrypto = process.getBuiltinModule("node:crypto");
const NodeFS = process.getBuiltinModule("node:fs");

type RequestHook = (
  event: { payload: unknown },
  ctx: { model: { provider: string } },
) => Record<string, unknown> | undefined;

async function loadHandlers(env: Record<string, string> = {}) {
  const handlers = new Map<string, (...args: never[]) => unknown>();
  // Execute the shipped extension with MCP disabled; this path needs no Typebox.
  const source = NodeModule.stripTypeScriptTypes(
    PI_STUDIO_MCP_EXTENSION_SOURCE.replace('import { Type } from "typebox";', "")
      .replace('import * as NodeCrypto from "node:crypto";', "")
      .replace('import * as NodeFS from "node:fs";', "")
      .replace("export default async function", "async function"),
  );
  await NodeVM.runInNewContext(`${source}\nstudioMcpExtension(pi)`, {
    process: { env },
    NodeCrypto,
    NodeFS,
    pi: {
      on: (name: string, handler: (...args: never[]) => unknown) => handlers.set(name, handler),
    },
  });
  return handlers;
}

async function systemPromptFor(env: Record<string, string> = {}): Promise<string> {
  const hook = (await loadHandlers(env)).get("before_agent_start") as
    | ((event: { systemPrompt: string }) => { systemPrompt: string })
    | undefined;
  assert.isDefined(hook);
  return hook!({ systemPrompt: "PI_BASE" }).systemPrompt;
}

describe("Pi response style", () => {
  it("adds the concise style by default and the detailed one when chosen, even without MCP", async () => {
    const concise = await systemPromptFor();
    assert.isTrue(concise.startsWith("PI_BASE\n\n"));
    assert.include(concise, STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
    // Pi has no runtime_info block, so the one-image rule rides here.
    assert.include(concise, STUDIO_MEDIA_INSTRUCTIONS);
    // Without a Studio MCP session there are no Studio tools to orchestrate with.
    assert.notInclude(concise, STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    const detailed = await systemPromptFor({ [STUDIO_PI_RESPONSE_STYLE_ENV]: "detailed" });
    assert.include(detailed, STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS);
    assert.notInclude(detailed, STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
  });

  it("follows the turn's style file while the same process runs, either way", async () => {
    const dir = NodeFS.mkdtempSync(`${process.env.TMPDIR ?? "/tmp"}/pi-style-`);
    const file = `${dir}/style`;
    try {
      const hook = (
        await loadHandlers({
          [STUDIO_PI_RESPONSE_STYLE_ENV]: "concise",
          [STUDIO_PI_RESPONSE_STYLE_FILE_ENV]: file,
        })
      ).get("before_agent_start") as unknown as (event: { systemPrompt: string }) => {
        systemPrompt: string;
      };
      const prompt = () => hook({ systemPrompt: "PI_BASE" }).systemPrompt;
      // No file and an empty one both keep the style the session started with.
      assert.include(prompt(), STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
      NodeFS.writeFileSync(file, "");
      assert.include(prompt(), STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
      NodeFS.writeFileSync(file, "detailed");
      assert.include(prompt(), STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS);
      assert.notInclude(prompt(), STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
      NodeFS.writeFileSync(file, "concise");
      assert.include(prompt(), STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Pi advisor guidance", () => {
  const studioMcp = {
    [STUDIO_MCP_URL_ENV]: "http://127.0.0.1:43123/mcp",
    [STUDIO_MCP_BEARER_ENV]: "test-token",
  };

  it("adds the guidance after the orchestration block when the studio-code endpoint is present", async () => {
    const prompt = await systemPromptFor({
      ...studioMcp,
      [STUDIO_PI_ADVISOR_GUIDANCE_ENV]: ADVISOR_GUIDANCE,
    });
    assert.include(prompt, `<advisor>\n${ADVISOR_GUIDANCE}\n</advisor>`);
    assert.isTrue(prompt.endsWith("</advisor>"));
    assert.isAbove(
      prompt.indexOf("<advisor>"),
      prompt.indexOf(STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS.trim()),
    );
  });

  it("leaves it out without the studio-code endpoint or with the advisor off", async () => {
    const noTools = await systemPromptFor({ [STUDIO_PI_ADVISOR_GUIDANCE_ENV]: ADVISOR_GUIDANCE });
    assert.notInclude(noTools, "<advisor>");
    const off = await systemPromptFor(studioMcp);
    assert.include(off, STUDIO_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.notInclude(off, "<advisor>");
  });
});

type ToolCallHook = (
  event: { toolName: string; input: unknown },
  ctx: { ui: { confirm: (title: string, detail: string) => Promise<boolean> } },
) => Promise<{ block: true; reason: string } | undefined>;

describe("Pi tool approval details", () => {
  it("gives long calls that differ only past the shown text different details", async () => {
    const hook = (await loadHandlers({ [STUDIO_PI_RUNTIME_MODE_ENV]: "approval-required" })).get(
      "tool_call",
    ) as ToolCallHook | undefined;
    assert.isDefined(hook);
    const details: string[] = [];
    const ctx = {
      ui: {
        confirm: async (_title: string, detail: string) => {
          details.push(detail);
          return true;
        },
      },
    };
    const filler = "a".repeat(4_100);
    await hook!({ toolName: "bash", input: { command: `${filler}\necho one` } }, ctx);
    await hook!({ toolName: "bash", input: { command: `${filler}\necho one` } }, ctx);
    await hook!({ toolName: "bash", input: { command: `${filler}\necho two` } }, ctx);
    await hook!({ toolName: "bash", input: { command: "ls" } }, ctx);
    const [first, repeat, other, short] = details;
    // The session grant is keyed on this detail, so identical calls must match
    // and calls that differ anywhere in their arguments must not.
    assert.equal(first, repeat);
    assert.notEqual(first, other);
    const fullText = JSON.stringify({ command: `${filler}\necho one` }, null, 2);
    assert.isTrue(first!.startsWith(fullText.slice(0, 4_000)));
    assert.isBelow(first!.length, fullText.length);
    assert.match(first!, /\n\.\.\. \d+ more characters not shown \(sha256 [0-9a-f]{64}\)$/);
    assert.equal(short, JSON.stringify({ command: "ls" }, null, 2));
  });
});

async function loadRequestHook(): Promise<RequestHook> {
  const handlers = new Map<string, RequestHook>();
  // Execute the shipped extension with MCP disabled; this path needs no Typebox.
  const source = NodeModule.stripTypeScriptTypes(
    PI_STUDIO_MCP_EXTENSION_SOURCE.replace('import { Type } from "typebox";', "")
      .replace('import * as NodeCrypto from "node:crypto";', "")
      .replace('import * as NodeFS from "node:fs";', "")
      .replace("export default async function", "async function"),
  );
  await NodeVM.runInNewContext(`${source}\nstudioMcpExtension(pi)`, {
    process: { env: {} },
    NodeCrypto,
    NodeFS,
    pi: { on: (name: string, handler: RequestHook) => handlers.set(name, handler) },
  });
  const hook = handlers.get("before_provider_request");
  assert.isDefined(hook);
  return hook!;
}

describe("Pi upstream output-budget workaround", () => {
  it.each(["max_tokens", "max_completion_tokens"])(
    "caps %s without changing the conversation or tools",
    async (key) => {
      const hook = await loadRequestHook();
      const payload = {
        model: "moonshotai/kimi-k2.6",
        messages: [{ role: "user", content: "hello" }],
        tools: [{ type: "function", function: { name: "read" } }],
        [key]: 231_969,
      };
      const result = hook({ payload }, { model: { provider: "openrouter" } });
      assert.equal(result?.[key], 32_768);
      assert.strictEqual(result?.messages, payload.messages);
      assert.strictEqual(result?.tools, payload.tools);
      assert.equal(result?.model, payload.model);
      assert.equal(payload[key], 231_969);
    },
  );

  it("preserves smaller budgets and other providers' payloads", async () => {
    const hook = await loadRequestHook();
    for (const payload of [{ max_tokens: 8192 }, { max_completion_tokens: 32_768 }, {}, null]) {
      assert.isUndefined(hook({ payload }, { model: { provider: "openrouter" } }));
    }
    assert.isUndefined(
      hook({ payload: { max_tokens: 231_969 } }, { model: { provider: "anthropic" } }),
    );
  });
});
