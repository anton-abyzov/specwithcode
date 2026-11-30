// @effect-diagnostics nodeBuiltinImport:off - isolated Copilot fixtures.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  copilotRemoteMcpServerNames,
  readCopilotFailures,
  readCopilotSessionSignInFailures,
  updateCopilotFailures,
  withDisabledMcpServers,
} from "./CopilotMcpSignInGuard.ts";

describe("Copilot MCP sign-in guard", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "copilot-mcp-"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  it("discovers remote names across malformed and valid configs and skips Authorization headers", async () => {
    await fs.mkdir(path.join(dir, ".github"));
    await fs.writeFile(
      path.join(dir, "mcp-config.json"),
      JSON.stringify({
        mcpServers: {
          one: { type: "http" },
          key: { url: "https://example.test", headers: { aUtHoRiZaTiOn: "key" } },
          local: { command: "local" },
        },
      }),
    );
    await fs.writeFile(path.join(dir, ".mcp.json"), "{");
    await fs.writeFile(
      path.join(dir, ".github/mcp.json"),
      JSON.stringify({ mcpServers: { one: { type: "sse" }, two: { url: "url" } } }),
    );
    expect(await copilotRemoteMcpServerNames(dir, dir)).toEqual(["one", "two"]);
    const spawn = {
      command: "copilot",
      args: ["--acp", "--disable-mcp-server", "one", "--disable-mcp-server=three"],
    };
    expect(withDisabledMcpServers(spawn, ["one", "two", "two", "three"]).args).toEqual([
      ...spawn.args,
      "--disable-mcp-server",
      "two",
    ]);
  });
  it("records all three errors only from the matching process log and keeps the reason on one line", async () => {
    const logs = path.join(dir, "logs");
    await fs.mkdir(logs);
    const lines = [
      "MCP OAuth login did not complete",
      "could not start MCP OAuth login",
      "MCP OAuth authorization failed",
    ].map((msg, i) => msg + " " + JSON.stringify({ server_name: "server" + i, error: "one\ntwo" }));
    await fs.writeFile(
      path.join(logs, "process-1.log"),
      ["sessionId=session-1", ...lines].join("\n"),
    );
    await fs.writeFile(
      path.join(logs, "process-2.log"),
      "sessionId=session-10\n" + lines[0]!.replace("server0", "other"),
    );
    const failures = await readCopilotSessionSignInFailures(dir, "session-1", 0);
    expect(Object.keys(failures)).toEqual(["server0", "server1", "server2"]);
    expect(failures.server0?.reason).toBe("one two");
    expect(await readCopilotSessionSignInFailures(dir, "absent", 0)).toEqual({});
  });
  it("serializes records and clears per home across readers", async () => {
    const row = { reason: "Cancelled", failedAt: 123 };
    await Promise.all([
      updateCopilotFailures(dir, "a", { hf: row }),
      updateCopilotFailures(dir, "b", { hf: row }),
      updateCopilotFailures(dir, "a", { second: row }),
    ]);
    await updateCopilotFailures(dir, "a", "hf");
    expect(await readCopilotFailures(dir, "a")).toEqual({ second: row });
    expect(await readCopilotFailures(dir, "b")).toEqual({ hf: row });
  });
});
