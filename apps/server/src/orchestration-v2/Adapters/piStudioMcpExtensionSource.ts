/**
 * Source for the Studio-owned Pi extension that consumes Studio's HTTP MCP server.
 *
 * Pi core has no MCP client. This file is TypeScript that Pi itself loads via
 * `--extension`. It is written to a cache path at session open so packaged
 * AppImage builds do not need a sibling .ts file next to the bundled server.
 *
 * Do not import studio modules from the string body. The Pi process resolves
 * `@earendil-works/pi-coding-agent` and `typebox` from the user's pi install.
 */
import { studioOrchestrationInstructionsForRole } from "../../provider/StudioOrchestrationInstructions.ts";
import {
  STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS,
  STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS,
  STUDIO_CLOUD_RESOURCES_INSTRUCTIONS,
  STUDIO_HEADLESS_INSTRUCTIONS,
  STUDIO_MEDIA_INSTRUCTIONS,
} from "../../provider/RuntimeInstructions.ts";

export const PI_STUDIO_MCP_EXTENSION_FILENAME = "pi-studio-mcp-extension.ts";

export const STUDIO_MCP_URL_ENV = "STUDIO_MCP_URL";
export const STUDIO_MCP_BEARER_ENV = "STUDIO_MCP_BEARER_TOKEN";
export const STUDIO_PI_RUNTIME_MODE_ENV = "STUDIO_PI_RUNTIME_MODE";
/** The response style this session started with: "concise" (default) or "detailed". */
export const STUDIO_PI_RESPONSE_STYLE_ENV = "STUDIO_PI_RESPONSE_STYLE";
/**
 * Name of the extension command that gives the running process another response
 * style. The adapter sends it between turns, before a prompt whose style differs;
 * it runs at once and starts no agent. The name is random per process, so no chat
 * message can call it.
 */
export const STUDIO_PI_RESPONSE_STYLE_COMMAND_ENV = "STUDIO_PI_RESPONSE_STYLE_COMMAND";
/**
 * When to consult the advisor (`runtimePolicy.advisorGuidance`). Set only while
 * the thread's advisor is on and the studio-code server is wired; the
 * extension adds it to the system prompt only when the endpoint is present.
 */
export const STUDIO_PI_ADVISOR_GUIDANCE_ENV = "STUDIO_PI_ADVISOR_GUIDANCE";
/** "1" when this session is its project's coordinator and must route work to workers. */
export const STUDIO_PI_COORDINATOR_ENV = "STUDIO_PI_COORDINATOR";

/**
 * Pi tools whose confirmations the bridge raises as file-change approvals.
 * Auto-accept edits skips them; the adapter keys the approval kind off them.
 */
export const PI_FILE_CHANGE_TOOLS = ["edit", "write"] as const;

export const PI_STUDIO_MCP_EXTENSION_SOURCE = `\
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as NodeCrypto from "node:crypto";
import { Type } from "typebox";

const URL_ENV = ${JSON.stringify(STUDIO_MCP_URL_ENV)};
const TOKEN_ENV = ${JSON.stringify(STUDIO_MCP_BEARER_ENV)};
const RUNTIME_MODE_ENV = ${JSON.stringify(STUDIO_PI_RUNTIME_MODE_ENV)};
const ORCHESTRATION_INSTRUCTIONS = ${JSON.stringify(studioOrchestrationInstructionsForRole(false).trim())};
const COORDINATOR_ORCHESTRATION_INSTRUCTIONS = ${JSON.stringify(studioOrchestrationInstructionsForRole(true).trim())};
const COORDINATOR_ENV = ${JSON.stringify(STUDIO_PI_COORDINATOR_ENV)};
const RESPONSE_STYLE_ENV = ${JSON.stringify(STUDIO_PI_RESPONSE_STYLE_ENV)};
const RESPONSE_STYLE_COMMAND_ENV = ${JSON.stringify(STUDIO_PI_RESPONSE_STYLE_COMMAND_ENV)};
const ADVISOR_GUIDANCE_ENV = ${JSON.stringify(STUDIO_PI_ADVISOR_GUIDANCE_ENV)};
const CONCISE_RESPONSE_STYLE = ${JSON.stringify(STUDIO_CONCISE_RESPONSE_STYLE_INSTRUCTIONS)};
const DETAILED_RESPONSE_STYLE = ${JSON.stringify(STUDIO_DETAILED_RESPONSE_STYLE_INSTRUCTIONS)};
const HEADLESS_INSTRUCTIONS = ${JSON.stringify(STUDIO_HEADLESS_INSTRUCTIONS)};
const CLOUD_RESOURCES_INSTRUCTIONS = ${JSON.stringify(STUDIO_CLOUD_RESOURCES_INSTRUCTIONS)};
const MEDIA_INSTRUCTIONS = ${JSON.stringify(STUDIO_MEDIA_INSTRUCTIONS)};
const PROTOCOL = "2025-06-18";
const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls"]);
const FILE_CHANGE_TOOLS = new Set(${JSON.stringify(PI_FILE_CHANGE_TOOLS)});

type RuntimeMode = "approval-required" | "auto-accept-edits" | "auto" | "full-access";

type JsonRpcResponse = {
  readonly id?: number | string;
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
};

type McpTool = {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
};

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

function runtimeMode(): RuntimeMode {
  const value = env(RUNTIME_MODE_ENV);
  return value === "approval-required" ||
    value === "auto-accept-edits" ||
    value === "auto" ||
    value === "full-access"
    ? value
    : "full-access";
}

function advisorInstructions(): Array<string> {
  const guidance = env(ADVISOR_GUIDANCE_ENV)?.trim() ?? "";
  return guidance.length === 0 ? [] : ["<advisor>\\n" + guidance + "\\n</advisor>"];
}

function responseStyleInstructions(): string {
  return env(RESPONSE_STYLE_ENV) === "detailed" ? DETAILED_RESPONSE_STYLE : CONCISE_RESPONSE_STYLE;
}

// SpecWithCode keys "Always allow this session" on this text, so a cut summary ends
// with the full input's hash: calls that differ only past the cut get separate grants.
function toolInputSummary(input: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(input, null, 2) ?? String(input);
  } catch {
    text = String(input);
  }
  if (text.length <= 4_000) return text;
  const hash = NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
  return text.slice(0, 4_000) + "\\n... " + (text.length - 4_000) +
    " more characters not shown (sha256 " + hash + ")";
}

function parseSseOrJson(body: string, contentType: string): JsonRpcResponse {
  if (contentType.includes("text/event-stream")) {
    for (const line of body.split("\\n")) {
      const trimmed = line.startsWith("data:") ? line.slice(5).trim() : "";
      if (trimmed.length === 0) continue;
      const parsed = JSON.parse(trimmed) as JsonRpcResponse;
      if (parsed.id !== undefined || parsed.result !== undefined || parsed.error !== undefined) {
        return parsed;
      }
    }
    throw new Error("MCP SSE response had no JSON-RPC payload.");
  }
  return JSON.parse(body) as JsonRpcResponse;
}

function jsonSchemaToTypebox(schema: Record<string, unknown> | undefined) {
  const unsafe = (Type as { Unsafe?: (value: unknown) => unknown }).Unsafe;
  if (typeof unsafe === "function" && schema !== undefined) {
    return unsafe(schema);
  }
  return Type.Object({}, { additionalProperties: true });
}

function formatMcpContent(result: unknown): string {
  if (result === null || result === undefined) return "";
  if (typeof result !== "object") return String(result);
  const record = result as {
    readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
    readonly structuredContent?: unknown;
    readonly isError?: boolean;
  };
  const texts: string[] = [];
  if (Array.isArray(record.content)) {
    for (const part of record.content) {
      if (part?.type === "text" && typeof part.text === "string") texts.push(part.text);
    }
  }
  // Most SpecWithCode tools mirror structuredContent in a text block. Repeating it would
  // leave SpecWithCode's own output parsing two JSON documents instead of one.
  if (record.structuredContent !== undefined) {
    const structured = JSON.stringify(record.structuredContent);
    if (!texts.includes(structured)) texts.push(structured);
  }
  if (texts.length > 0) return texts.join("\\n");
  return JSON.stringify(result);
}

function isMcpToolError(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    "isError" in result &&
    result.isError === true
  );
}

function createMcpClient(endpoint: string, token: string) {
  let nextId = 1;
  let sessionId: string | undefined;

  const headers = (): Record<string, string> => {
    const next: Record<string, string> = {
      accept: "application/json, text/event-stream",
      authorization: token.startsWith("Bearer ") ? token : \`Bearer \${token}\`,
      "content-type": "application/json",
      // Effect's HTTP MCP rejects post-initialize requests without this
      // (400). The worktree client in McpHttpServer tests sends the same
      // header; initialize itself does not require it.
      "mcp-protocol-version": PROTOCOL,
    };
    if (sessionId !== undefined) next["mcp-session-id"] = sessionId;
    return next;
  };

  const request = async (method: string, params?: unknown, signal?: AbortSignal) => {
    const id = nextId++;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal,
    });
    const nextSession = response.headers.get("mcp-session-id");
    if (nextSession) sessionId = nextSession;
    const body = await response.text();
    if (!response.ok) {
      throw new Error(\`MCP \${method} failed (\${response.status}): \${body.slice(0, 400)}\`);
    }
    if (body.length === 0) return undefined;
    const parsed = parseSseOrJson(body, response.headers.get("content-type") ?? "");
    if (parsed.error) {
      throw new Error(parsed.error.message ?? \`MCP \${method} returned an error\`);
    }
    return parsed.result;
  };

  const notify = async (method: string, params?: unknown, signal?: AbortSignal) => {
    await fetch(endpoint, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jsonrpc: "2.0", method, params }),
      signal,
    });
  };

  return {
    async connect(signal?: AbortSignal) {
      await request(
        "initialize",
        {
          protocolVersion: PROTOCOL,
          capabilities: {},
          clientInfo: { name: "studio-pi-mcp", version: "1.0.0" },
        },
        signal,
      );
      await notify("notifications/initialized", {}, signal).catch(() => undefined);
    },
    async listTools(signal?: AbortSignal) {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const result = (await request(
          "tools/list",
          cursor === undefined ? {} : { cursor },
          signal,
        )) as { tools?: McpTool[]; nextCursor?: string } | undefined;
        tools.push(...(result?.tools ?? []));
        cursor = result?.nextCursor;
      } while (cursor);
      return tools;
    },
    async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
      return request("tools/call", { name, arguments: args }, signal);
    },
  };
}

export default async function studioMcpExtension(pi: ExtensionAPI) {
  // Workaround for an upstream Pi context-budgeting bug: pi-ai reuses the
  // previous response's usage even when a fork's instructions/tools differ,
  // then reserves almost all remaining context for output. OpenRouter can
  // reject even a short conversation. Remove this cap when Pi accounts for
  // the current request prefix reliably (api/simple-options + utils/estimate).
  pi.on("before_provider_request", (event, ctx) => {
    if (ctx.model?.provider !== "openrouter") return;
    const payload = event.payload;
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return;
    const replacement = { ...payload } as Record<string, unknown>;
    let changed = false;
    for (const key of ["max_tokens", "max_completion_tokens"]) {
      const limit = replacement[key];
      if (typeof limit === "number" && Number.isFinite(limit) && limit > 32_768) {
        replacement[key] = 32_768;
        changed = true;
      }
    }
    if (changed) return replacement;
  });

  // Pi deliberately leaves permission policy to extensions. SpecWithCode's injected
  // bridge uses Pi's public blocking tool hook so the shared runtime modes
  // keep their normal meaning without replacing or shadowing Pi's runtime.
  pi.on("tool_call", async (event, ctx) => {
    const mode = runtimeMode();
    if (mode === "full-access" || READ_ONLY_TOOLS.has(event.toolName)) return;
    if (mode === "auto-accept-edits" && FILE_CHANGE_TOOLS.has(event.toolName)) {
      return;
    }
    const approved = await ctx.ui.confirm(
      \`Allow \${event.toolName}?\`,
      toolInputSummary(event.input),
    );
    if (!approved) {
      return { block: true, reason: \`\${event.toolName} was declined in SpecWithCode.\` };
    }
  });

  // Kept in the environment so it outlives a session switch, which reloads extensions.
  const responseStyleCommand = env(RESPONSE_STYLE_COMMAND_ENV);
  if (responseStyleCommand !== undefined) {
    pi.registerCommand(responseStyleCommand, {
      description: "Set by SpecWithCode when the thread's reply style changes.",
      handler: async (args) => {
        process.env[RESPONSE_STYLE_ENV] = args.trim();
      },
    });
  }

  const endpoint = env(URL_ENV);
  const token = env(TOKEN_ENV);
  const hasStudioMcp = endpoint !== undefined && token !== undefined;

  // Deliver the response style, media, headless and cloud-resource rules (always) and orchestration guidance (with the
  // SpecWithCode MCP server) through pi's real system-prompt channel. Wrapping the
  // first user message instead would stop it from starting with "/" and
  // silently break slash-command expansion.
  pi.on("before_agent_start", (event) => ({
    systemPrompt: [
      event.systemPrompt,
      responseStyleInstructions(),
      MEDIA_INSTRUCTIONS,
      HEADLESS_INSTRUCTIONS,
      CLOUD_RESOURCES_INSTRUCTIONS,
      ...(hasStudioMcp
        ? [
            env(COORDINATOR_ENV) === "1" ? COORDINATOR_ORCHESTRATION_INSTRUCTIONS : ORCHESTRATION_INSTRUCTIONS,
            ...advisorInstructions(),
          ]
        : []),
    ].join("\\n\\n"),
  }));

  if (endpoint === undefined || token === undefined) {
    pi.on("session_start", async (_event, ctx) => {
      ctx.ui.notify(
        "studio-code MCP unavailable: STUDIO_MCP_URL or STUDIO_MCP_BEARER_TOKEN is missing.",
        "warning",
      );
    });
    return;
  }

  const client = createMcpClient(endpoint, token);
  let started: Promise<void> | undefined;

  const ensureStarted = () => {
    if (started !== undefined) return started;
    const attempt = (async () => {
      const signal = AbortSignal.timeout(10_000);
      await client.connect(signal);
      const tools = await client.listTools(signal);
      for (const tool of tools) {
        const name = tool.name;
        const registeredName = \`mcp__studio-code__\${name}\`;
        const description = tool.description ?? name;
        pi.registerTool({
          name: registeredName,
          label: name,
          description,
          promptSnippet: description.split("\\n")[0] ?? name,
          promptGuidelines: [
            \`Use \${registeredName} from the studio-code MCP server when the user asks for SpecWithCode orchestration that this tool covers.\`,
          ],
          parameters: jsonSchemaToTypebox(tool.inputSchema),
          async execute(_toolCallId, params, signal) {
            const result = await client.callTool(
              name,
              (params ?? {}) as Record<string, unknown>,
              signal,
            );
            const text = formatMcpContent(result);
            return {
              content: [{ type: "text", text }],
              details: { server: "studio-code", tool: name },
              ...(isMcpToolError(result) ? { isError: true } : {}),
            };
          },
        });
      }
    })();
    started = attempt;
    void attempt.catch(() => {
      if (started === attempt) started = undefined;
    });
    return attempt;
  };

  // Await here so tools exist before session_start and the first prompt.
  // session_start is a retry if the process later reloads the extension.
  // Best effort during extension load. A failed first connection is retried
  // below on session_start instead of pinning this process to the failure.
  await ensureStarted().catch(() => undefined);

  pi.on("session_start", async (_event, ctx) => {
    try {
      await ensureStarted();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(\`studio-code MCP unavailable: \${message}\`, "warning");
    }
  });
}
`;
