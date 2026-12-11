#!/usr/bin/env node
/**
 * A model-free ACP agent for the Slack verifier (1769), trimmed from
 * scripts/studio-chaos/chaos-agent.mjs. It spends no tokens. Each prompt line
 * `MCP-CALL {"name","arguments"}` makes that studio-code MCP call with the
 * thread's own credential, in order, inside the turn, so tools that need a
 * live turn (a send card) see one. `{{N.key}}` in a line is the string `key`
 * from call N's result in the same turn (1-based), so a call can use an id an
 * earlier one returned. Every call is appended to the log with its full
 * result or error, for the verifier to read.
 *
 *   slack-agent.mjs --log <calls.jsonl>
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";

const at = process.argv.indexOf("--log");
const logFile = at === -1 ? null : process.argv[at + 1];
const MODEL = "slack-verify";
const sessions = new Map();

const send = (message) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const say = (sessionId, text) =>
  send({
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });

const log = (entry) => {
  if (logFile)
    NodeFS.appendFileSync(
      logFile,
      JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n",
    );
};

function mcpEndpoint(mcpServers) {
  for (const server of mcpServers ?? []) {
    if (server.name !== "studio-code") continue;
    if (server.url) {
      const header = (server.headers ?? []).find(
        (entry) => entry.name.toLowerCase() === "authorization",
      );
      if (header) return { url: server.url, authorization: header.value };
    }
    const env = Object.fromEntries((server.env ?? []).map((entry) => [entry.name, entry.value]));
    if (env.STUDIO_ACP_MCP_ENDPOINT && env.STUDIO_ACP_MCP_AUTHORIZATION)
      return { url: env.STUDIO_ACP_MCP_ENDPOINT, authorization: env.STUDIO_ACP_MCP_AUTHORIZATION };
  }
  return null;
}

async function mcpCall(endpoint, name, args) {
  const post = (body, session) =>
    fetch(endpoint.url, {
      method: "POST",
      headers: {
        Authorization: endpoint.authorization,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
        ...(session ? { "Mcp-Session-Id": session } : {}),
      },
      body: JSON.stringify(body),
    });
  const read = async (response) => {
    const text = await response.text();
    if (!(response.headers.get("content-type") ?? "").includes("text/event-stream"))
      return text ? JSON.parse(text) : null;
    return text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5)))
      .find((message) => message.id !== undefined);
  };
  const initialized = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "slack-verify-agent", version: "1" },
    },
  });
  if (initialized.status !== 200)
    return { status: initialized.status, body: await initialized.text() };
  const session = initialized.headers.get("mcp-session-id");
  await read(initialized);
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  const called = await post(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } },
    session,
  );
  return { status: called.status, body: await read(called) };
}

/** A tool result as data: its structured content, else its first text block as JSON or text. */
function resultValue(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = result?.content?.find((block) => block.type === "text")?.text;
  if (text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function prompt(id, params) {
  const sessionId = params.sessionId;
  const text = (params.prompt ?? [])
    .map((block) => (block.type === "text" ? block.text : ""))
    // Blocks follow each other with no newline; a call line must still end its line.
    .join("\n");
  const values = [];
  let made = 0;
  for (const match of text.matchAll(/^MCP-CALL (\{.*\})$/gm)) {
    made++;
    const line = match[1].replace(/\{\{(\d+)\.(\w+)\}\}/g, (_, index, key) =>
      JSON.stringify(String(values[Number(index) - 1]?.[key] ?? "")).slice(1, -1),
    );
    let entry;
    try {
      const { name, arguments: args } = JSON.parse(line);
      const endpoint = sessions.get(sessionId);
      const outcome = endpoint
        ? await mcpCall(endpoint, name, args)
        : { status: 0, body: "no studio-code MCP server was given to this session" };
      const result = outcome.body?.result;
      const ok = outcome.status === 200 && result !== undefined && result?.isError !== true;
      const value = result === undefined ? null : resultValue(result);
      entry = {
        name,
        status: outcome.status,
        ok,
        ...(ok
          ? { result: value }
          : {
              error: String(
                (typeof value === "string" ? value : JSON.stringify(value)) ??
                  outcome.body?.error?.message ??
                  outcome.body ??
                  "failed",
              ),
            }),
      };
      values.push(ok && value !== null && typeof value === "object" ? value : {});
    } catch (error) {
      entry = { status: 0, ok: false, error: String(error?.message ?? error) };
      values.push({});
    }
    log({ sessionId, call: made, ...entry });
  }
  say(sessionId, `Slack verify agent answered${made > 0 ? ` after ${made} calls` : ""}.`);
  log({ sessionId, turn: "answered", calls: made, prompt: text.slice(0, 2000) });
  send({ id, result: { stopReason: "end_turn" } });
}

const models = {
  currentModelId: MODEL,
  availableModels: [{ modelId: MODEL, name: "Slack verify" }],
};
NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.method === "session/cancel") {
    if (message.id !== undefined) send({ id: message.id, result: {} });
    return;
  }
  if (message.id === undefined || message.method === undefined) return;
  switch (message.method) {
    case "initialize":
      return send({
        id: message.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: false, mcpCapabilities: { http: true, sse: false } },
          authMethods: [{ id: "slack-verify-sign-in", name: "Verify sign-in", description: null }],
          agentInfo: { name: "slack-verify-agent", version: "1" },
        },
      });
    case "session/new": {
      const sessionId = `slack-verify-${NodeCrypto.randomUUID()}`;
      sessions.set(sessionId, mcpEndpoint(message.params?.mcpServers));
      return send({ id: message.id, result: { sessionId, models } });
    }
    case "session/prompt":
      return void prompt(message.id, message.params);
    default:
      return send({ id: message.id, result: {} });
  }
});
