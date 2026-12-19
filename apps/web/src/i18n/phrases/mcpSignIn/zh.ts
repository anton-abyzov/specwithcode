import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInZh: PhraseCatalog = {
  "Preparing link…": "正在准备链接…",
  "Approval link ready": "授权链接已就绪",
  "Back to server list": "返回服务器列表",
  "The sign-in stopped on {machine}. Start again.": "{machine} 上的登录已停止。请重新开始。",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} 已停止响应。恢复后请再次检查登录。",
  "Address the browser showed after approving": "批准后浏览器显示的地址",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "批准后，页面会返回到 {machine}。如果页面无法加载，请从地址栏复制其地址并粘贴到这里。",
  "Checked at {time}": "检查于 {time}",
  "Checking sign-in needs permission to change settings on {machine}.":
    "检查登录需要更改 {machine} 设置的权限。",
  "Checking sign-in…": "正在检查登录…",
  "Checking the sign-in on {machine}…": "正在检查 {machine} 上的登录…",
  "Could not check": "无法检查",
  "Could not open the link. Copy it into your browser.": "无法打开链接。请将其复制到浏览器中。",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "每个 AI 工具各自登录网址服务器。检查会询问 {machine} 上的 Claude Code 和 Codex；每次登录都保存在该工具中。",
  "No sign-in needed": "无需登录",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "在 {machine} 的终端中运行 copilot，然后输入 /mcp auth {name}。保持终端打开，直到浏览器提示已登录。",
  "Sign-in did not finish": "登录未完成",
  "Try again": "重试",
  "Not checked. Sign in from the tool: {command}": "未检查。请在该工具中登录：{command}",
  "Open link": "打开链接",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "打开此页面并批准。登录只保存在 {machine} 上的 {tool} 中。",
  "Starting {tool}'s sign-in on {machine}…": "正在 {machine} 上启动 {tool} 的登录…",
  "The server does not ask this tool to sign in.": "服务器不要求此工具登录。",
  "The tool could not be asked. See the reason.": "无法询问该工具。请查看原因。",
  "The tool did not report a sign-in for this server.": "该工具未报告此服务器的登录。",
  "The tool has no sign-in for this server yet.": "该工具尚未登录此服务器。",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "该工具持有此服务器的登录。如果服务器拒绝，请重新登录。",
  "The tool sends a key from its config instead of signing in.":
    "该工具发送其配置中的密钥，而不是登录。",
  "This address may imitate another site. Check {host} before you sign in.":
    "此地址可能在模仿其他网站。登录前请核对 {host}。",
  "Update Persi on {machine} to check sign-in from here.":
    "在 {machine} 上更新 Persi，才能在这里检查登录。",
  "Uses a key": "使用密钥",
  "{tool} on {machine} is signed in to {name}.": "{machine} 上的 {tool} 已登录 {name}。",
  "{tool} sign-in to {name}": "{tool} 登录 {name}",
};
