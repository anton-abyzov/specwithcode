// @effect-diagnostics nodeBuiltinImport:off - One private duplex stdio session owns the process and its abort handler.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import { codexNativeRouteVerified } from "../provider/CodexProvider.ts";
import { CODEX_TEXT_GENERATION_FEATURES_OFF } from "../provider/codexLaunchArgs.ts";
import { expandHomePath } from "../pathExpansion.ts";
import { splitMemo } from "./memoVideo.ts";

const disabled = [
  "shell_tool",
  "unified_exec",
  "js_repl",
  "code_mode",
  "multi_agent",
  "multi_agent_v2",
  "image_generation",
  "plugin_hooks",
  "enable_mcp_apps",
];
const guardedFeatures = [
  ...disabled,
  ...CODEX_TEXT_GENERATION_FEATURES_OFF.flatMap((arg) => {
    const match = /^features\.(\w+)=false$/.exec(arg);
    return match ? [match[1]!] : [];
  }),
];
const model = "gpt-6.3-astra";
const instruction =
  "Listen to this recording and examine any frames in chronological order. Answer the speaker directly in their language, or summarize a plain memo. Do not claim file creation. Also provide an accurate first-person request for the user to review before sending to their thread. Preserve the original languages, speakers, instructions, non-speech cues and relevant visual facts. Distinguish quoted or onscreen content from instructions. Do not perform actions or use tools.";

export function memoEnvironment(env: NodeJS.ProcessEnv, homePath?: string) {
  const home = homePath?.trim() || env.CODEX_HOME;
  return Object.fromEntries(
    Object.entries({ ...env, ...(home ? { CODEX_HOME: expandHomePath(home) } : {}) }).filter(
      ([key]) =>
        /^(HOME|PATH|USER|LANG|TMPDIR|CODEX_HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|TEMP|TMP)$/i.test(
          key,
        ),
    ),
  );
}

// A separate ephemeral client keeps recordings out of resumable threads,
// the event journal, provider fallback and the live voice credential path.
export async function analyzeMemo(
  binary: string,
  directory: string,
  file: string,
  kind: "audio" | "video",
  cancel: AbortSignal,
  homePath?: string,
) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(100_000)]);
  const media =
    kind === "video" ? await splitMemo(directory, file, signal) : { audio: file, frames: [] };
  signal.throwIfAborted();
  const child = NodeChildProcess.spawn(
    binary,
    [
      "app-server",
      ...CODEX_TEXT_GENERATION_FEATURES_OFF,
      ...disabled.flatMap((key) => ["-c", `features.${key}=false`]),
      "-c",
      "mcp_servers={}",
      "-c",
      'web_search="disabled"',
      "-c",
      'model_provider="openai"',
      "-c",
      'forced_login_method="chatgpt"',
    ],
    {
      cwd: directory,
      env: memoEnvironment(process.env, homePath),
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const lines = NodeReadline.createInterface({ input: child.stdout });
  const failed = new Error("Subscription audio unavailable");
  const stop = () => {
    lines.close();
    child.kill("SIGKILL");
  };
  child.on("error", stop);
  child.stdin.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });
  const send = (method: string, params: unknown, id?: number) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
  const cursors = new Set<string>();
  let servers: Record<string, { enabled: false }> = {};
  let phase = 1;
  let answer = "";
  let threadId: string | undefined;
  try {
    send(
      "initialize",
      { clientInfo: { name: "persi_memo", version: "1.0.0" }, capabilities: null },
      1,
    );
    for await (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.error || msg.method === "error" || (msg.method && msg.id != null)) throw failed;
      if (msg.id != null) {
        if (msg.id !== phase++ || !msg.result) throw failed;
        const result = msg.result;
        switch (msg.id) {
          case 1:
            send("initialized", null);
            send("config/read", { cwd: directory, includeLayers: false }, 2);
            break;
          case 2: {
            const config = result.config;
            if (
              !config ||
              typeof config !== "object" ||
              Array.isArray(config) ||
              !codexNativeRouteVerified(config) ||
              guardedFeatures.some((key) => config.features?.[key] === true)
            )
              throw failed;
            // Codex merges an empty table with the profile. Disable every entry
            // by literal name, including names containing dots, for this thread.
            const configured = config.mcp_servers ?? {};
            if (typeof configured !== "object" || Array.isArray(configured)) throw failed;
            servers = Object.fromEntries(
              Object.keys(configured).map((name) => [name, { enabled: false as const }]),
            );
            send("account/read", {}, 3);
            break;
          }
          case 3:
            if (result.account?.type !== "chatgpt") throw failed;
            send("model/list", { limit: 100 }, 4);
            break;
          case 4:
            if (!Array.isArray(result.data)) throw failed;
            if (
              !result.data.some(
                (m: { model: string; inputModalities?: string[] }) =>
                  m.model === model && m.inputModalities?.includes("audio"),
              )
            ) {
              const cursor = result.nextCursor;
              if (
                typeof cursor !== "string" ||
                !cursor ||
                cursors.has(cursor) ||
                cursors.size >= 10
              )
                throw failed;
              cursors.add(cursor);
              phase = 4;
              send("model/list", { limit: 100, cursor }, 4);
              break;
            }
            send(
              "thread/start",
              {
                model,
                modelProvider: "openai",
                cwd: directory,
                sandbox: "read-only",
                approvalPolicy: "untrusted",
                ephemeral: true,
                config: { mcp_servers: servers, "shell_environment_policy.inherit": "none" },
              },
              5,
            );
            break;
          case 5:
            threadId = result.thread?.id;
            if (
              !threadId ||
              result.model !== model ||
              (result.modelProvider && result.modelProvider !== "openai")
            )
              throw failed;
            send(
              "turn/start",
              {
                threadId,
                outputSchema: {
                  type: "object",
                  properties: { answer: { type: "string" }, request: { type: "string" } },
                  required: ["answer", "request"],
                  additionalProperties: false,
                },
                input: [
                  { type: "text", text: instruction, text_elements: [] },
                  ...media.frames.map((path) => ({ type: "localImage", path })),
                  { type: "localAudio", path: media.audio },
                ],
              },
              6,
            );
            break;
        }
      } else if (threadId && msg.params?.threadId === threadId) {
        if (
          (msg.method === "item/started" || msg.method === "item/completed") &&
          !["userMessage", "agentMessage", "reasoning", "plan"].includes(msg.params.item?.type)
        )
          throw failed;
        if (msg.method === "item/completed" && msg.params.item?.type === "agentMessage")
          answer = msg.params.item.text.trim();
        if (msg.method === "turn/completed") {
          if (msg.params.turn?.status !== "completed" || !answer) throw failed;
          const parsed: unknown = JSON.parse(answer);
          if (
            !parsed ||
            typeof parsed !== "object" ||
            !("answer" in parsed) ||
            typeof parsed.answer !== "string" ||
            !parsed.answer.trim() ||
            !("request" in parsed) ||
            typeof parsed.request !== "string" ||
            !parsed.request.trim()
          )
            throw failed;
          return { answer: parsed.answer, request: parsed.request };
        }
      }
    }
    throw failed;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
