import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddZh: PhraseCatalog = {
  "The machine did not confirm the change.": "电脑未确认此更改。",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "名称须以字母开头，可使用字母、数字、- 和 _。",
  "Tick at least one tool.": "至少勾选一个工具。",
  "Fill in {key} first.": "请先填写 {key}。",
  "The machine did not show the change.": "电脑上未显示此更改。",
  "Add a server": "添加服务器",
  "Add {server}": "添加 {server}",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "粘贴服务器安装页面提供的内容：网址、命令或设置块。",
  "Web address, command or settings block": "网址、命令或设置块",
  "Popular servers": "热门服务器",
  "What will be added": "将添加的内容",
  Kind: "类型",
  Address: "地址",
  "In each tool, if the server asks for it.": "如果服务器要求，在每个工具中登录。",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "这是一个程序。它会在你勾选的每台电脑上以你账户的权限运行。",
  "Which AI tools get it": "哪些 AI 工具会获得它",
  "SpecWithCode cannot add web addresses to {tool}": "SpecWithCode 无法向 {tool} 添加网址",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "每个工具各有自己的列表。会话所运行的工具被勾选时，该会话才能看到此服务器。Grok Build 会话读取 Claude Code 的列表。",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "其他 AI 工具（如 Cursor 或 Gemini CLI）在 {machine} 上安装后会显示在这里。",
  Where: "位置",
  "Also add on": "同时添加到",
  "This overlaps with something built in": "这与内置功能重叠",
  "Open {page}: {tool}": "打开 {page}：{tool}",
  "Add anyway": "仍然添加",
  "Checking {machine}…": "正在检查 {machine}…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "保存之前不会写入任何内容。会保留备份，因此可以撤销。",
  "Cannot be added on {machine}": "无法在 {machine} 上添加",
  "Not added": "未添加",
  "Where it was added": "已添加的位置",
  "One step left: sign in once in each tool": "还差一步：在每个工具中登录一次",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "如果 {server} 要求登录，请在每个工具中各登录一次。SpecWithCode 无法得知你是否已登录，因此不做猜测。",
  "In a terminal on {machine}, run": "在 {machine} 的终端中运行",
  "Tools pick the change up when they next start.": "工具会在下次启动时应用此更改。",
  "This sign-in cannot change files on {machine}": "此登录无法更改 {machine} 上的文件",
  "Update SpecWithCode on {machine} to add servers from here.":
    "更新 {machine} 上的 SpecWithCode，即可从这里添加服务器。",
  "None of the ticked AI tools is installed on {machine}.":
    "勾选的 AI 工具均未安装在 {machine} 上。",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "{machine} 上的某个工具已有名为 {name} 的服务器。将跳过 {machine}。重命名此服务器或移除那个服务器，即可包含这台电脑。",
  "Agents here already browse and click in your signed-in Chrome.":
    "这里的智能体已经可以在你已登录的 Chrome 中浏览和点击。",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "此服务器添加 Chrome 的开发者工具，例如性能跟踪和网络日志。",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "这里的智能体已经可以在应用内浏览器中打开页面、点击和截图。",
  "This server adds a separate browser that it starts itself.":
    "此服务器添加一个由它自行启动的独立浏览器。",
  "Agents here already see the screen, click and type in Mac apps.":
    "这里的智能体已经可以查看屏幕，并在 Mac 应用中点击和输入。",
  "This server adds its own way of controlling the screen.": "此服务器添加它自己的屏幕控制方式。",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "这里的智能体已经可以打开 iOS Simulator 和 Android Emulator。",
  "This server adds its own simulator commands.": "此服务器添加它自己的模拟器命令。",
  "On {machine} only.": "仅在 {machine} 上。",
  "Save on {machines}": "保存到 {machines}",
  "This is not a web address, a command or a settings block.": "这不是网址、命令或设置块。",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "这是 SSE 服务器。SpecWithCode 添加的是使用 streamable HTTP 的网址；请向供应商索取该地址。",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "程序路径 {command} 是相对路径，因此对各个工具而言不一定是同一个文件。请使用完整路径。",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode 无法将 {cli} 的选项 {flag} 带到其他工具。请移除它，或使用“手动输入详细信息”。",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "此命令使用了 {feature}，设置文件无法保存它。请粘贴启动服务器的普通命令。",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode 读取“{cli} mcp add …”形式的行。这一行是“{cli} mcp {verb}”。",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "设置“{key}”只在编写此设置块所针对的工具中有效，因此 SpecWithCode 无法将它添加到其他工具。请移除它，或使用“手动输入详细信息”。",
  "This block has {count} servers. Paste one at a time.":
    "此设置块包含 {count} 个服务器。请一次粘贴一个。",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "图片和视频。浏览器登录，使用你的 Higgsfield 积分。",
  "In the browser, after you add it. No key to paste.": "添加后在浏览器中登录。无需粘贴密钥。",
  "Generations use your Higgsfield credits at the standard rates.":
    "生成内容按标准费率使用你的 Higgsfield 积分。",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Issue、拉取请求、代码搜索。需要个人访问令牌。",
  "With a GitHub personal access token, pasted below.": "使用在下方粘贴的 GitHub 个人访问令牌。",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "GitHub 自己为 Claude Code 和 Codex 提供的指南使用个人访问令牌。",
  "GitHub personal access token": "GitHub 个人访问令牌",
  "Issues and projects. Browser sign-in.": "事务和项目。浏览器登录。",
  "Pages and databases. Browser sign-in.": "页面和数据库。浏览器登录。",
  "Only members of a workspace can connect; guests are refused.":
    "只有工作区成员可以连接；访客会被拒绝。",
  "Errors and traces. Browser sign-in.": "错误和跟踪。浏览器登录。",
  "Current library docs. No sign-in.": "最新的库文档。无需登录。",
  "None needed. An API key from Context7 raises the limits.":
    "无需登录。Context7 的 API 密钥可提高限额。",
  "Designs and components. Browser sign-in.": "设计和组件。浏览器登录。",
  "How many calls you get depends on your Figma plan and seat.":
    "可用的调用次数取决于你的 Figma 套餐和席位。",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma 只允许它自己名单上的 AI 工具接入，例如 Claude Code 和 Cursor。",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "{machine} 运行的版本无法在写入之前向你显示更改。更新后，此页面会显示添加框。",
  "Pick one below, or paste what the server's setup page gives you.":
    "在下方选择一个，或粘贴服务器安装页面提供的内容。",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} 会打开浏览器窗口进行登录。SpecWithCode 无法得知你是否已登录，因此不做猜测。",
  "{machine} did not answer": "{machine} 未响应",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "登录",
  "a server": "服务器",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "路径 {path} 是相对路径，每个工具会在不同的文件夹里查找它。请使用完整路径。",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "参数 {argument} 使用了 shell 变量，设置文件无法保存它。请填入实际的值。",
  "This block turns the server off. Remove “{key}” to add it.":
    "这个配置块关闭了该服务器。删除“{key}”即可添加。",
  "This command has a quote that is never closed. Paste the whole command.":
    "这条命令里有一个没有闭合的引号。请粘贴完整的命令。",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "这条命令在内部运行了另一条命令，设置文件无法保存这种写法。请粘贴启动服务器的简单命令。",
};
