import type { PhraseCatalog } from "../../phrases";

/** Settings' five areas and the pages that took General's rows (1685). */
export const settingsAreasZh: PhraseCatalog = {
  "{area} pages": "{area} 页面",
  "Open Keybindings": "打开快捷键",
  Voice: "语音",
  Photos: "照片",
  Diffs: "差异",
  "Thread behavior": "会话行为",
  "Power and background work": "电源与后台工作",
  Tools: "工具",
  Composer: "输入框",
  "Photo approval": "照片审批",
  "Whether photos you send Persi need your approval will be set here.":
    "之后在这里设置：你发给 Persi 的照片是否需要你批准。",
  "Live voice with OpenAI": "通过 OpenAI 实时语音对话",
  "Built-in speech is the default. It has no voice charge and needs no API key. Your agent account handles Persi’s answers.":
    "默认使用内置语音功能，无需 API 密钥，也没有单独的语音费用。Persi 使用你的智能体账号回答问题。",
  "Optional GPT-Live sends audio to OpenAI. OpenAI bills your API account separately from your ChatGPT or coding agent subscription.":
    "启用 GPT-Live 后，音频会发送至 OpenAI。OpenAI 会通过你的 API 账号单独计费，与 ChatGPT 或编程智能体的订阅分开结算。",
  "Dictation keyboard shortcut": "听写快捷键",
  "Set with the other shortcuts on the Keybindings page.":
    "与其他快捷键一起在 Keybindings 页面设置。",
  "On for {on} of {total} machines": "{total} 台机器中 {on} 台已开启",
  "On for {on} of {total} copies": "{total} 个副本中 {on} 个已开启",
  "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "你的机器设置不一致：{onNames} 已开启，{offNames} 已关闭。切换后所有机器都会开启。",
  "This project's copies differ: on for {onNames}, off for {offNames}. Switching sets it on for every copy.":
    "此项目的副本设置不一致：{onNames} 已开启，{offNames} 已关闭。切换后所有副本都会开启。",
  Differs: "不一致",
  "The machines or copies this page changes have different values. Switching sets the same value on all of them.":
    "此页面所更改的机器或副本取值不同。切换后会为它们设置相同的值。",
  Tracks: "轨道",
  "Sign in needed": "需要登录",
  "Sign-in not checked yet": "尚未检查登录",
  "Not ready": "未就绪",
  "Not on this machine": "此机器上没有",
  "{percent}% used": "已用 {percent}%",
  "Open full usage": "打开完整用量",
  "{name} is now number {position}": "{name} 现在是第 {position} 位",
  "Move to top": "移到顶部",
  "Move {name}": "移动 {name}",
  "Reorder {name}, position {position}. Option and an arrow key moves it.":
    "重新排序 {name}，第 {position} 位。按 Option 和方向键移动。",
  "Show the {count} other sources for {name}": "显示 {name} 的其他 {count} 个来源",
  "Only the first source is kept for a model; the others follow the Sources order below.":
    "每个模型只保存第一个来源；其余来源按下方“来源”的顺序。",
  "Built-in order. Drag, or use ⌥↑ and ⌥↓, to make it yours.":
    "默认顺序。拖动，或使用 ⌥↑ 和 ⌥↓ 自定义。",
  "This source never runs first by itself here: it is billed per use, its billing is unknown, or this track does not run on it.":
    "此来源在这里不会自动排在第一：它按用量计费、计费方式未知，或此轨道不使用它。",
  AI: "AI",
  Instructions: "指令",
  Defaults: "默认",
  "Manage providers": "管理提供方",
  "Built-in choice": "内置选择",
  "{model} on {source}": "{source} 上的 {model}",
  "{title} is the same on every machine": "{title} 现在在每台机器上都相同",
  "Your machines use different models here.": "你的机器在这里使用不同的模型。",
  "(other settings)": "（其他设置）",
  "Use this on all machines": "在所有机器上使用",
  "Not connected, so not updated: {machines}.": "未连接，因此未更新：{machines}。",
  "Shows {machine} alone, so a change stays there.": "只显示 {machine}，让更改只留在那里。",
  "{count} more off or not installed.": "另有 {count} 个已关闭或未安装。",
  "Settings, with AI on its own": "设置，AI 单独一组",
  "{percy}, {machines}, {projects} and {app} list their pages beside them, AI holds {models}, {providers}, {instructions}, integrations, skills and mods, and each page says This project, This machine or This device.":
    "{percy}、{machines}、{projects} 和 {app} 在旁边列出各自的页面，AI 汇集了 {models}、{providers}、{instructions}、集成、技能和模组，每个页面都会标明此项目、此机器或此设备。",
  "{title} is the same on every connected machine": "{title} 现在在每台已连接的机器上都相同",
  "Not available on {machines}": "在 {machines} 上不可用",
};
