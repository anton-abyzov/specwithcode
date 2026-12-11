import type { PhraseCatalog } from "../../phrases";

/** Settings > Integrations > Slack (1769). */
export const slackZh: PhraseCatalog = {
  "A Client ID is two numbers joined by a dot.": "Client ID 由两个以点连接的数字组成。",
  "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).":
    "只有在你在显示确切内容的卡片上按下“发送”后，消息才会以你的身份发布 (chat.postMessage)。",
  "Address Slack sent you to": "Slack 将你送回的地址",
  "Agents find a private channel you are in by its #name (conversations.list).":
    "智能体通过 #名称 查找你所在的私有频道 (conversations.list)。",
  "Agents find a public channel by its #name (conversations.list).":
    "智能体通过 #名称 查找公开频道 (conversations.list)。",
  "Agents read private channels you are in, and their threads (conversations.history).":
    "智能体读取你所在的私有频道及其消息串 (conversations.history)。",
  "Agents read public channels and their threads (conversations.history).":
    "智能体读取公开频道及其消息串 (conversations.history)。",
  "Agents search the messages you can see (search.messages).":
    "智能体搜索你能看到的消息 (search.messages)。",
  "Connect Slack": "连接 Slack",
  "Could not change project access": "无法更改项目访问权限",
  "Could not disconnect Slack": "无法断开 Slack",
  "Could not finish Slack sign-in": "无法完成 Slack 登录",
  "Could not remove Slack": "无法移除 Slack",
  "Could not save the Client ID": "无法保存 Client ID",
  "Could not start Slack sign-in": "无法开始 Slack 登录",
  "Create your Slack app": "创建你的 Slack 应用",
  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.":
    "断开连接会清除登录，但保留 Client ID 和每个项目的访问权限。",
  "Each permission your Slack app grants, and why Persi asks for it.":
    "你的 Slack 应用授予的每项权限，以及 Persi 需要它的原因。",
  "Find private channels": "查找私有频道",
  "Find public channels": "查找公开频道",
  "Finish in the {a}. This page updates when Slack sends you back.":
    "请在{a}中完成。Slack 返回后此页面会更新。",
  Granted: "已授予",
  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.":
    "在新应用中打开 Basic Information 并复制 Client ID。它不是机密信息，也不需要 client secret。",
  "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.":
    "让智能体搜索和读取你能看到的 Slack 频道。只有在你在显示确切消息的卡片上按下“发送”后，它们才会以你的身份发布。",
  "Messages show who wrote them by name (users.info).": "消息显示作者姓名 (users.info)。",
  "No access": "无访问权限",
  "No projects yet. Add one to let its agents use Slack.":
    "还没有项目。添加一个项目，让它的智能体使用 Slack。",
  "Not granted": "未授予",
  "Paste the Client ID": "粘贴 Client ID",
  Personal: "个人",
  "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.":
    "个人项目从一开始就可以搜索和读取。其他项目开始时没有访问权限；只开启其智能体需要的功能。",
  "Projects on this machine": "这台电脑上的项目",
  "Read private channels": "读取私有频道",
  "Read public channels": "读取公开频道",
  "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.":
    "移除会清除这台电脑上的登录、Client ID 以及所有项目的 Slack 访问权限。",
  "Search and read": "搜索和读取",
  "Search messages": "搜索消息",
  "Search, read and send with approval": "搜索、读取并在批准后发送",
  "Send as you, after you approve": "在你批准后以你的身份发送",
  "Send with approval": "批准后发送",
  "Send with approval only": "仅批准后发送",
  "Set up Slack": "设置 Slack",
  "Show names": "显示姓名",
  "Signed in as {name}": "已登录为 {name}",
  "Signing in": "正在登录",
  Slack: "Slack",
  "Slack app Client ID": "Slack 应用的 Client ID",
  "Slack asks you to allow the permissions, then sends you back here.":
    "Slack 会请你允许这些权限，然后将你送回这里。",
  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.":
    "Slack 没有授予全部权限。请检查应用的 User Token Scopes，然后重新登录。",
  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.":
    "Slack 不再接受此登录。请重新登录；每个项目的访问权限都会保留。",
  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.":
    "Slack 打开时已填好应用名称、返回地址和下面的七项权限。选择你的工作区，然后创建应用。",
  "Slack permissions": "Slack 权限",
  "Slack project access": "Slack 项目访问权限",
  "Slack returns to {redirectUrl}.": "Slack 会返回到 {redirectUrl}。",
  "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Slack 会返回到 {redirectUrl}。如果 Persi 在另一台电脑上运行，该页面将无法加载：请从浏览器复制地址并粘贴到这里。",
  "Slack search and read for {title}": "{title} 的 Slack 搜索和读取",
  "Slack send with approval for {title}": "{title} 的 Slack 批准后发送",
  "Slack sign-in tab": "Slack 登录标签页",
  "Slack workspace": "Slack 工作区",
  "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.":
    "此应用连接的 Persi 服务（版本 {serverVersion}）早于 Slack 支持。请更新该服务以使用它。",
  "What Persi may do in Slack": "Persi 在 Slack 中可以做什么",
  "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.":
    "你使用自己的 Slack 应用登录，因此不会与 Persi 共享任何内容。登录信息保留在这台电脑上。",
};
