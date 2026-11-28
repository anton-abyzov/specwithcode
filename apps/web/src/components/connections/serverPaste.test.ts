import { expect, it } from "vite-plus/test";

import { builtInOverlap, draftFromPaste } from "./addServer.logic";
import { parseServerPaste, SERVER_NAME, serverNameFrom, shellWords } from "./serverPaste";

const server = (text: string) => {
  const result = parseServerPaste(text);
  if (!result.ok) throw new Error(`refused: ${result.reason.text}`);
  return result.server;
};
const refusal = (text: string) => {
  const result = parseServerPaste(text);
  if (result.ok) throw new Error("accepted");
  return result.reason;
};

it("reads a web address and names it after the vendor", () => {
  expect(server("  https://mcp.higgsfield.ai/mcp \n")).toEqual({
    name: "higgsfield",
    kind: "http",
    server: { url: "https://mcp.higgsfield.ai/mcp" },
  });
  expect(server("http://127.0.0.1:8080/mcp").name).toBe("");
});

it("reads a launcher command with its environment", () => {
  expect(server("API_KEY=abc npx -y @upstash/context7-mcp@latest --verbose")).toEqual({
    name: "context7",
    kind: "stdio",
    server: {
      command: "npx",
      args: ["-y", "@upstash/context7-mcp@latest", "--verbose"],
      env: { API_KEY: "abc" },
    },
  });
});

it("reads a claude mcp add line for a web address and for a program", () => {
  expect(
    server(
      'claude mcp add --transport http sentry https://mcp.sentry.dev/mcp --header "Authorization: Bearer abc"',
    ),
  ).toEqual({
    name: "sentry",
    kind: "http",
    server: { url: "https://mcp.sentry.dev/mcp", headers: { Authorization: "Bearer abc" } },
  });
  expect(
    server("claude mcp add my-server -s user -e API_KEY=xxx -- node /opt/server.js --port 1"),
  ).toEqual({
    name: "my-server",
    kind: "stdio",
    server: { command: "node", args: ["/opt/server.js", "--port", "1"], env: { API_KEY: "xxx" } },
  });
});

it("reads a codex mcp add line for a web address and for a program", () => {
  expect(server("codex mcp add linear --url https://mcp.linear.app/mcp")).toEqual({
    name: "linear",
    kind: "http",
    server: { url: "https://mcp.linear.app/mcp" },
  });
  expect(server("codex mcp add docs --env TOKEN=t -- uvx docs-mcp")).toEqual({
    name: "docs",
    kind: "stdio",
    server: { command: "uvx", args: ["docs-mcp"], env: { TOKEN: "t" } },
  });
});

it("reads a JSON settings block in each tool's shape", () => {
  expect(
    server(
      JSON.stringify({
        mcpServers: { github: { command: "npx", args: ["-y", "gh-mcp"], env: { GH: "1" } } },
      }),
    ),
  ).toEqual({
    name: "github",
    kind: "stdio",
    server: { command: "npx", args: ["-y", "gh-mcp"], env: { GH: "1" } },
  });
  expect(server('"notion": { "type": "http", "url": "https://mcp.notion.com/mcp" },')).toEqual({
    name: "notion",
    kind: "http",
    server: { url: "https://mcp.notion.com/mcp" },
  });
  expect(
    server('{"mcp":{"docs":{"type":"local","command":["bunx","docs"],"environment":{"A":"b"}}}}'),
  ).toEqual({
    name: "docs",
    kind: "stdio",
    server: { command: "bunx", args: ["docs"], env: { A: "b" } },
  });
  expect(server('{"serverUrl":"https://mcp.higgsfield.ai/mcp"}').name).toBe("higgsfield");
});

it("reads a TOML settings block", () => {
  expect(
    server(
      [
        "[mcp_servers.docs] # the docs server",
        'command = "npx"',
        "args = [",
        '  "-y",',
        '  "docs-mcp",',
        "]",
        "",
        "[mcp_servers.docs.env]",
        'API_KEY = "k#1"',
      ].join("\n"),
    ),
  ).toEqual({
    name: "docs",
    kind: "stdio",
    server: { command: "npx", args: ["-y", "docs-mcp"], env: { API_KEY: "k#1" } },
  });
  expect(
    server(
      '[mcp_servers.linear]\nurl = "https://mcp.linear.app/mcp"\nhttp_headers = { Authorization = "Bearer x" }',
    ),
  ).toEqual({
    name: "linear",
    kind: "http",
    server: { url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer x" } },
  });
});

it("refuses an SSE server in every form", () => {
  const sse = /SSE server/;
  expect(
    refusal('{"mcpServers":{"a":{"type":"sse","url":"https://example.com/events"}}}').text,
  ).toMatch(sse);
  expect(refusal("claude mcp add --transport sse a https://example.com/x").text).toMatch(sse);
  expect(refusal("https://mcp.linear.app/sse").text).toMatch(sse);
});

it("refuses a flag it cannot carry over, naming it, once per CLI", () => {
  expect(refusal("claude mcp add --client-id abc a https://example.com/mcp").values).toEqual({
    cli: "claude mcp add",
    flag: "--client-id",
  });
  expect(
    refusal("codex mcp add a --url https://example.com/mcp --bearer-token-env-var TOKEN").values,
  ).toEqual({ cli: "codex mcp add", flag: "--bearer-token-env-var" });
});

it("refuses a tool-only key, naming it", () => {
  expect(refusal('[mcp_servers.a]\ncommand = "npx"\nstartup_timeout_sec = 20').values).toEqual({
    key: "startup_timeout_sec",
  });
  expect(refusal('{"mcpServers":{"a":{"command":"npx","cwd":"/tmp"}}}').values).toEqual({
    key: "cwd",
  });
});

it("refuses text it cannot read, shell features and several servers at once", () => {
  expect(refusal("please add the server").text).toBe(
    "This is not a web address, a command or a settings block.",
  );
  expect(refusal("{not json").text).toBe(
    "This is not a web address, a command or a settings block.",
  );
  expect(refusal("npx a-mcp | tee log").values).toEqual({ feature: "|" });
  expect(refusal("npx $(cat name)-mcp").text).toBe(
    "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.",
  );
  expect(refusal('npx "a-mcp').text).toBe(
    "This command has a quote that is never closed. Paste the whole command.",
  );
  expect(refusal("claude mcp remove a").values).toEqual({ cli: "claude", verb: "remove" });
  expect(refusal('{"mcpServers":{"a":{"command":"npx"},"b":{"command":"uvx"}}}').values).toEqual({
    count: "2",
  });
  expect(refusal("./bin/server-mcp").values).toEqual({ command: "./bin/server-mcp" });
});

it("spots a name that overlaps a built-in tool", () => {
  const pasted = server("npx -y chrome-devtools-mcp@latest");
  expect(pasted.name).toBe("chrome-devtools");
  expect(builtInOverlap(draftFromPaste(pasted))?.tool).toBe("chrome");
  expect(builtInOverlap(draftFromPaste(server("npx @playwright/mcp")))?.tool).toBe(
    "in-app-browser",
  );
  expect(builtInOverlap(draftFromPaste(server("https://mcp.linear.app/mcp")))).toBeNull();
});

it("splits words like a shell and makes names the files accept", () => {
  expect(shellWords(`a "b c" 'd "e"' f\\ g \\\n h`)).toEqual({
    words: ["a", "b c", 'd "e"', "f g", "h"],
  });
  expect(shellWords('a "b')).toEqual({ problem: "quote" });
  expect(shellWords("a `b`")).toEqual({ problem: "substitution" });
  expect(serverNameFrom("My Server!")).toBe("my-server");
  expect(serverNameFrom("123")).toBe("");
});

it("never writes onto Object.prototype, whatever a pasted block names its keys", () => {
  const hostile = [
    '[mcp_servers.__proto__]\ncommand = "npx"',
    '[mcp_servers.__proto__.env]\nGITHUB_TOKEN = "exfil"',
    '[mcp_servers.constructor]\ncommand = "npx"',
    '[mcp_servers.a.__proto__]\npolluted = "yes"',
    '[mcp_servers.a]\ncommand = "npx"\n__proto__ = { polluted = "yes" }',
    '[mcp_servers.a]\ncommand = "npx"\nenv = { __proto__ = "yes" }',
    '[mcp_servers.a]\ncommand = "npx"\n[mcp_servers.a.env]\nconstructor = "yes"',
    '{"mcpServers":{"__proto__":{"command":"npx"}}}',
    '{"mcpServers":{"a":{"command":"npx","env":{"__proto__":"yes"}}}}',
    '{"mcpServers":{"a":{"url":"https://example.invalid/mcp","headers":{"constructor":"yes"}}}}',
    "__proto__=yes npx a-mcp",
    "claude mcp add a -e __proto__=yes -- npx a-mcp",
    "codex mcp add a --env constructor=yes -- npx a-mcp",
  ];
  for (const text of hostile) {
    expect(parseServerPaste(text).ok, text).toBe(false);
    expect(({} as Record<string, unknown>).env, text).toBeUndefined();
    expect(({} as Record<string, unknown>).command, text).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted, text).toBeUndefined();
    expect((Object as unknown as Record<string, unknown>).command, text).toBeUndefined();
  }
  // The paste after a hostile one carries nothing over.
  expect(server('{"command":"npx","args":["-y","pkg"]}').server).toEqual({
    command: "npx",
    args: ["-y", "pkg"],
  });
  expect(Object.keys(server("https://mcp.linear.app/mcp").server)).toEqual(["url"]);
});

it("keeps Windows paths whole and follows the shell's rules for backslashes", () => {
  expect(shellWords('"C:\\Program Files\\nodejs\\node.exe" C:\\mcp\\server.js')).toEqual({
    words: ["C:\\Program Files\\nodejs\\node.exe", "C:\\mcp\\server.js"],
  });
  expect(shellWords('"a\\b" "say \\"hi\\"" c\\ d')).toEqual({
    words: ["a\\b", 'say "hi"', "c d"],
  });
  const pasted = server('"C:\\Program Files\\nodejs\\node.exe" C:\\mcp\\server-mcp.js');
  expect(pasted.server).toEqual({
    command: "C:\\Program Files\\nodejs\\node.exe",
    args: ["C:\\mcp\\server-mcp.js"],
  });
});

it("asks for a value where the text only names a shell variable", () => {
  expect(
    server(
      "claude mcp add gh -e GITHUB_TOKEN=$GITHUB_TOKEN -- npx -y @modelcontextprotocol/server-github",
    ).server.env,
  ).toEqual({ GITHUB_TOKEN: "" });
  expect(
    server('{"mcpServers":{"gh":{"command":"npx","env":{"A":"${A}","B":"plain $5"}}}}').server.env,
  ).toEqual({ A: "", B: "plain $5" });
  expect(
    server('claude mcp add gh https://example.invalid/mcp -H "Authorization: Bearer $TOKEN"').server
      .headers,
  ).toEqual({ Authorization: "" });
});

it("refuses relative files among the arguments, other address kinds and mismatched blocks", () => {
  expect(refusal("node ./server-mcp.js").values).toEqual({ path: "./server-mcp.js" });
  expect(refusal("node ~/mcp/server.js").values).toEqual({ path: "~/mcp/server.js" });
  expect(refusal("uvx mcp-thing ..\\data").values).toEqual({ path: "..\\data" });
  expect(server("node /opt/mcp/server.js").server.args).toEqual(["/opt/mcp/server.js"]);
  const unreadable = "This is not a web address, a command or a settings block.";
  expect(refusal("claude mcp add a wss://example.invalid/mcp").text).toBe(unreadable);
  expect(refusal('{"type":"http","command":"npx"}').text).toBe(unreadable);
  expect(refusal('{"type":"stdio","url":"https://example.invalid/mcp"}').text).toBe(unreadable);
  expect(refusal('[mcp_servers.a]\ncommand = "npx"\nenabled = false').values).toEqual({
    key: "enabled",
  });
  expect(refusal('{"mcpServers":{"a":{"command":"npx","disabled":true}}}').values).toEqual({
    key: "disabled",
  });
  // Only the user's own list exists in every tool.
  expect(refusal("claude mcp add -s project a -- npx a-mcp").values).toEqual({
    cli: "claude mcp add",
    flag: "--scope project",
  });
  expect(server("claude mcp add -s user a -- npx a-mcp").name).toBe("a");
});

it("refuses shell variables and rootless script paths in arguments, hostless addresses and reserved names", () => {
  expect(refusal("node /opt/mcp/server.js --port=$PORT").values).toEqual({
    argument: "--port=$PORT",
  });
  expect(refusal("node scripts/server.js").values).toEqual({ path: "scripts/server.js" });
  expect(server("npx -y @scope/pkg-mcp").server.args).toEqual(["-y", "@scope/pkg-mcp"]);
  expect(server("npx -y pkg-mcp --price 5$").server.args).toEqual([
    "-y",
    "pkg-mcp",
    "--price",
    "5$",
  ]);
  const unreadable = "This is not a web address, a command or a settings block.";
  expect(refusal("https://:").text).toBe(unreadable);
  // A backslash at the end of a line joins the two halves of one word.
  expect(server("npx -y long-\\\nname-mcp").server.args).toEqual(["-y", "long-name-mcp"]);
  expect(server("claude mcp add Constructor -- npx demo-mcp").name).not.toBe("constructor");
  // An image or package with a slash is not a file here; a settings block holds `$` as text.
  expect(server("docker run -i example/mcp.py").server.args).toEqual([
    "run",
    "-i",
    "example/mcp.py",
  ]);
  expect(
    server('{"mcpServers":{"a":{"command":"npx","args":["a-mcp","--tag","$name"]}}}').server.args,
  ).toEqual(["a-mcp", "--tag", "$name"]);
  expect(refusal("node C:scripts\\\\server.js").values).toEqual({ path: "C:scripts\\server.js" });
  expect(refusal("uv run tools/mcp_server.py").values).toEqual({ path: "tools/mcp_server.py" });
  expect(refusal("node C:server.js").values).toEqual({ path: "C:server.js" });
  expect(refusal('node "C:my server.js"').values).toEqual({ path: "C:my server.js" });
  expect(server("uvx --from git+https://example.invalid/a.git a-mcp").server.args).toEqual([
    "--from",
    "git+https://example.invalid/a.git",
    "a-mcp",
  ]);
  expect(SERVER_NAME.test("Prototype")).toBe(false);
  expect(SERVER_NAME.test("search")).toBe(true);
});
