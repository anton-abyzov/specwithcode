import type { PhraseCatalog } from "../../phrases";

/** The claude.ai connectors group of Settings > Integrations (1559). */
export const accountConnectorsZh: PhraseCatalog = {
  "From your claude.ai account ({machine})": "来自你的 claude.ai 账户（{machine}）",
  "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them in Claude's Settings > Connectors on claude.ai. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.":
    "{machine} 上的 Claude Code 从它登录的 claude.ai 账户获取这些服务器。请在 claude.ai > 设置 > 连接器中添加或移除。只有 {machine} 上的 Claude Code 线程会使用它们；另一台机器可能登录的是另一个账户。",
  "Not responding": "无响应",
  "Checking {machine}…": "正在检查 {machine}…",
  "Claude Code on {machine} did not answer.": "{machine} 上的 Claude Code 没有响应。",
  "Claude Code on {machine} is not signed in to claude.ai.":
    "{machine} 上的 Claude Code 未登录 claude.ai。",
  "Update Persi on {machine} to see its claude.ai connectors.":
    "请更新 {machine} 上的 Persi 以查看其 claude.ai 连接器。",
  "This claude.ai account has no connectors.": "此 claude.ai 账户没有连接器。",
  "As reported by Claude Code on {machine}, {time}": "由 {machine} 上的 Claude Code 报告，{time}",
  "Sign in once": "登录一次",
  "Run it in a terminal on {machine}": "请在 {machine} 的终端中运行",
  "Sign in from Claude Code on {machine}: /mcp": "在 {machine} 的 Claude Code 中登录：/mcp",
  "Copy command: {name}": "复制命令：{name}",
  "Your sign-in cannot read the tools on {machine}.": "你的登录无法读取 {machine} 上的工具。",
  "Connectors: {count}. Need sign-in: {waiting}.": "连接器：{count}。需要登录：{waiting}。",
  "Check connectors": "检查连接器",
  "Checking asks Claude Code on {machine}, which contacts each of its servers.":
    "检查时会询问 {machine} 上的 Claude Code，它会连接自己的每个服务器。",
  "Claude Code on {machine} also has this from your claude.ai account.":
    "{machine} 上的 Claude Code 也可通过你的 claude.ai 账号使用此服务器。",
  "In Gemini CLI on {machine}, type": "在 {machine} 上的 Gemini CLI 中输入",
  "Copilot asks you to sign in the first time a thread uses it.":
    "线程首次使用此服务器时，Copilot 会提示你登录。",
};
