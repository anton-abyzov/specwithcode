import type { PhraseCatalog } from "../../phrases";

/** Project settings > Models: a project follows the global model setup part by part (1733). */
export const projectModelsZh: PhraseCatalog = {
  "Automatic review": "自动审查",
  "Built-in order": "内置顺序",
  "Complex track": "复杂轨道",
  Customize: "自定义",
  "Customize for this project": "为此项目自定义",
  "Daily track": "日常轨道",
  "Follow global": "跟随全局",
  "Follow global (Off)": "跟随全局（关）",
  "Follow global (On)": "跟随全局（开）",
  "Frontier model": "前沿模型",
  Global: "全局",
  "Global differs by machine; this shows the machine in view.":
    "全局设置因机器而异；这里显示的是当前查看的机器。",
  "Global is {value}. This project does not follow changes made there.":
    "全局为 {value}。此项目不跟随那里的更改。",
  "Global setup, with 1 part of its own": "全局设置，其中 1 部分为项目自有",
  "Global setup, with {count} parts of its own": "全局设置，其中 {count} 部分为项目自有",
  "It covers threads a person starts, work they hand to workers, and any thread whose own review is On.":
    "适用于由人启动的线程、这些线程交给工作线程的工作，以及自身审查为开的任何线程。",
  "Make global the same on all machines": "让所有机器的全局设置保持一致",
  "Not connected, so not shown or changed here: {machines}.":
    "未连接，因此不在此显示或更改：{machines}。",
  "Not the same on every machine: this project's own on {owners}; following global on {followers}.":
    "各机器不一致：{owners} 上为此项目自有；{followers} 上跟随全局。",
  "Not the same on every machine: {owners} hold different values.":
    "各机器不一致：{owners} 的值不同。",
  "On for {names}": "在 {names} 上开启",
  "On: each finished increment is reviewed": "开：每个完成的增量都会审查",
  "Open global Models settings": "打开全局模型设置",
  "Regular model": "常规模型",
  "Reset to global": "恢复为全局",
  "Same as global now ({value}), but this project's own: it does not follow changes made there.":
    "目前与全局相同（{value}），但属于此项目自有：不跟随那里的更改。",
  "Still following global. A change here makes this part the project's own.":
    "仍在跟随全局。在这里更改会让这部分变为项目自有。",
  "The machines this page changes have different values. Switching sets the same value on all of them.":
    "此页面更改的机器取值不同。切换会在所有机器上设为同一值。",
  "This project differs by machine: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "此项目在各机器上不同：在 {onNames} 上开启，在 {offNames} 上关闭。切换会在每台机器上开启。",
  "This project follows Settings > Models. Changes there apply here.":
    "此项目跟随 设置 > 模型。那里的更改会应用到这里。",
  "Use this on all {count} machines": "在全部 {count} 台机器上使用",
  "Use this on the machine": "在这台机器上使用",
  "Using your global setup": "正在使用你的全局设置",
  "When a limit hits": "达到限制时",
  "{parts}: this project's own. Everything else follows Settings > Models.":
    "{parts}：此项目自有。其余都跟随 设置 > 模型。",
  "Still following Settings > Models. A part becomes this project's own when you change it.":
    "仍然跟随 设置 > 模型。只有你更改的部分才会成为此项目自己的设置。",
  "Applies on machines using One model ({machines}). Machines on Tracks ({tracks}) use the Daily and Complex tracks below.":
    "适用于使用单一模式的机器（{machines}）。使用轨道的机器（{tracks}）会使用下方的日常轨道和复杂轨道。",
  "Applies to new threads without a named model and unpinned routines once a machine reconnects. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "机器重新连接后，将应用于未指定模型的新对话和未固定的例行任务。协调器模型、明确选择的模型和固定例行任务不会改变。",
  "Applies to new topics without a named model and unpinned routines once a machine reconnects. Persi's model, explicit model picks, and pinned routines do not change.":
    "机器重新连接后，将应用于未指定模型的新话题和未固定的例行任务。Persi 的模型、明确选择的模型和固定例行任务不会改变。",
  "Choosing Tracks or One model applies it to all connected machines.":
    "选择轨道或单一模型会应用到所有已连接的机器。",
  "Connected machines use different defaults for new threads without a named model. Pick a mode to apply it to connected machines. Explicit model picks and pinned routines do not change.":
    "已连接的机器对未指定模型的新对话使用了不同的默认模式。选择一个模式以应用到已连接的机器。明确选择的模型和固定例行任务不会改变。",
  "Connected machines use different modes for new threads without a named model and unpinned routines. Pick a mode to apply it to connected machines. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "已连接的机器对未指定模型的新对话和未固定的例行任务使用了不同的模式。选择一个模式以应用到已连接的机器。协调器模型、明确选择的模型和固定例行任务不会改变。",
  "Connected machines use different modes for new topics without a named model and unpinned routines. Pick a mode to apply it to connected machines. Persi's model, explicit model picks, and pinned routines do not change.":
    "已连接的机器对未指定模型的新话题和未固定的例行任务使用了不同的模式。选择一个模式以应用到已连接的机器。Persi 的模型、明确选择的模型和固定例行任务不会改变。",
  "Default mode for new threads without a named model once a machine reconnects. Explicit model picks and pinned routines do not change.":
    "机器重新连接后，未指定模型的新对话所使用的默认模式。明确选择的模型和固定例行任务不会改变。",
  "Follows global": "跟随全局",
  "Machine details": "机器详情",
  "Machine details for all {count} machines": "全部 {count} 台机器的详情",
  "Mode by machine": "各机器模式",
  "Needs app update (not changed here): {machines}.": "需要更新应用（此处不会更改）：{machines}。",
  "Needs app update, not changed here": "需要更新应用，此处不会更改",
  "New threads use": "新对话使用",
  "New threads use saved": "已保存新对话模式",
  "New threads without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "未指定模型的新对话和未固定的例行任务在复杂任务时使用复杂轨道，否则使用日常轨道，达到限额时自动回退。协调器模型、明确选择的模型和固定例行任务不会改变。",
  "New threads without a named model start on the Complex track for hard work, else the Daily track. Explicit model picks and pinned routines do not change.":
    "未指定模型的新对话在复杂任务时使用复杂轨道，否则使用日常轨道。明确选择的模型和固定例行任务不会改变。",
  "New threads without a named model take the model below, or the machine default if unset. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "未指定模型的新对话使用下方模型；未设置时使用机器默认模型。协调器模型、明确选择的模型和固定例行任务不会改变。",
  "New threads without a named model use the machine's default model. Explicit model picks and pinned routines do not change.":
    "未指定模型的新对话使用机器的默认模型。明确选择的模型和固定例行任务不会改变。",
  "New topics use": "新话题使用",
  "New topics use saved": "已保存新话题模式",
  "New topics without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. Persi's model, explicit model picks, and pinned routines do not change.":
    "未指定模型的新话题和未固定的例行任务在复杂任务时使用复杂轨道，否则使用日常轨道，达到限额时自动回退。Persi 的模型、明确选择的模型和固定例行任务不会改变。",
  "New topics without a named model take the model below, or the machine default if unset. Persi's model, explicit model picks, and pinned routines do not change.":
    "未指定模型的新话题使用下方模型；未设置时使用机器默认模型。Persi 的模型、明确选择的模型和固定例行任务不会改变。",
  "Not connected (not changed here): {machines}.": "未连接（此处不会更改）：{machines}。",
  "Not connected, not changed here": "未连接，此处不会更改",
  "Not saved on {machines}. Reconnect or update the app and try again.":
    "未保存到 {machines}。请重新连接或更新应用后重试。",
  "One model": "单一模型",
  "Project override": "项目覆盖",
  "Tracks (Recommended)": "轨道（推荐）",
  "Tracks on {tracks}; One model on {model}.": "{tracks} 使用轨道；{model} 使用单一模型。",
  "Unavailable machines keep their current setting until reconnected or updated.":
    "不可用的机器在重新连接或更新前会保留当前设置。",
  "Varies by machine": "因机器而异",
  "new thread model choice": "新对话模型选择",
  "new topic model choice": "新话题模型选择",
};
