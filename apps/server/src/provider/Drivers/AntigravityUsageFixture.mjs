// Fixture for the v1-style wire shape returned by Antigravity ACP 1.5.2.
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";

const sessionId = "12345678-1234-4234-8234-123456789012";
const send = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const update = (body) => send({ method: "session/update", params: { sessionId, update: body } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  appendFileSync(
    process.env.STUDIO_ACP_REQUEST_LOG_PATH,
    JSON.stringify({ method, params }) + "\n",
  );
  let result;
  switch (method) {
    case "initialize":
      result = {
        protocolVersion: 1,
        agentCapabilities: {},
        authMethods: [{ id: "oauth-personal", name: "Google" }],
        agentInfo: { name: "antigravity-acp", version: "1.5.2" },
      };
      break;
    case "authenticate":
      result = {};
      break;
    case "session/new":
      setTimeout(
        () =>
          update({
            sessionUpdate: "available_commands_update",
            availableCommands: [
              { name: "usage", description: "Show model token usage and quota limits." },
            ],
          }),
        30,
      );
      result = { sessionId, _meta: { antigravity: { tier: { name: "Example Plan" } } } };
      break;
    case "session/prompt":
      if (params.prompt.length !== 1 || params.prompt[0].text !== "/usage") process.exit(1);
      update({
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: "### Quota Limits\n- **Sample Group**\n  - **Weekly Limit Remaining:** 73% remaining (resets Mar 7, 2031, 10:45 UTC)",
        },
      });
      result = { stopReason: "end_turn" };
      break;
    default:
      send({ id, error: { code: -32601, message: "Unknown fixture request" } });
      continue;
  }
  send({ id, result });
}
