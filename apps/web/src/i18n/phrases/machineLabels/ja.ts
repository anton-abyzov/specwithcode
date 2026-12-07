import type { PhraseCatalog } from "../../phrases";

/** Which machine the window, the coordinator and its messages are on (1427). */
export const machineLabelsJa: PhraseCatalog = {
  "Window on {machine}": "ウィンドウ: {machine}",
  "This window runs on {machine}": "このウィンドウは {machine} で動作しています",
  "{machine}'s coordinator": "{machine} のコーディネーター",
  "Showing {machine}'s coordinator. This window runs on {window}.":
    "{machine} のコーディネーターを表示中です。このウィンドウは {window} で動いています。",
  "this window": "このウィンドウ",
  "Coordinator on {machine} · {model}": "{machine} のコーディネーター · {model}",
  "To {machine}'s coordinator": "{machine} のコーディネーター宛て",
  "Restart {machine} to update": "{machine} を再起動して更新",
  "Update {machine} now": "{machine} を今すぐ更新",
  "Retry update on {machine}": "{machine} で更新を再試行",
  "{machine} is not connected. Changes can be made once it reconnects.":
    "{machine} は接続されていません。再接続すると変更できます。",
  "{machine} · this window": "{machine} · このウィンドウ",
  "{machine} joins {project}. Each machine keeps its own coordinator: linking moves nothing.":
    "{machine} が {project} に加わります。各マシンは自分のコーディネーターを持ち続けます。リンクで移動するものはありません。",
  "Each machine keeps its own coordinator. To continue {main}'s conversation on {machine}, use Continue here after linking.":
    "各マシンは自分のコーディネーターを持ち続けます。{main} の会話を {machine} で続けるには、リンク後に「ここで続行」を使ってください。",
  "Link {machine} to this project. {machine} gives up its own goal and instructions: it follows this project's from now on. Each machine keeps its own coordinator, and {machine}'s workers keep running. Files are not copied.":
    "{machine} をこのプロジェクトにリンクします。{machine} は自分の目標と指示を手放し、今後はこのプロジェクトのものに従います。各マシンは自分のコーディネーターを持ち続け、{machine} のワーカーは動き続けます。ファイルはコピーされません。",
  "{project} is one project on {main} and {machine}. Each machine keeps its own coordinator.":
    "{project} は {main} と {machine} で 1 つのプロジェクトです。各マシンは自分のコーディネーターを持ち続けます。",
  "Each machine keeps its own coordinator, and the workers on {machine} keep running. To send {machine} work from {main}, choose Allow on {machine}'s card in Settings > Machines.":
    "各マシンは自分のコーディネーターを持ち続け、{machine} のワーカーは動き続けます。{main} から {machine} に作業を送るには、設定 > マシン で {machine} のカードの「許可」を選んでください。",
  "Make these one project. Each machine keeps its own coordinator, and the workers on both keep running. Files are not copied.":
    "1 つのプロジェクトにします。各マシンは自分のコーディネーターを持ち続け、両方のワーカーは動き続けます。ファイルはコピーされません。",
  // Why the machine menu cannot open a machine (1517).
  "Could not connect to {machine}. Choose Connect… to try again.":
    "{machine} に接続できませんでした。「接続…」を選んでもう一度お試しください。",
  "Waiting for approval: type {code} on {machine} or on a device it allows":
    "承認待ち: {machine}、または {machine} が許可しているデバイスで {code} を入力してください",
  "{machine} is offline on SpecWithCode Connect":
    "{machine} は SpecWithCode Connect でオフラインです",
  "Choose Connect… to open {machine}": "「接続…」を選んで {machine} を開きます",
  "Sign in to SpecWithCode Connect on this device to open {machine}":
    "{machine} を開くには、このデバイスで SpecWithCode Connect にサインインしてください",
  "Away from {machine}? Type the code in SpecWithCode on a phone or computer {machine} already allows.":
    "{machine} の近くにいませんか？{machine} がすでに許可している電話やコンピューターの SpecWithCode でコードを入力してください。",
  "Away from a machine? Type its code in SpecWithCode on a phone or computer that machine already allows.":
    "マシンの近くにいませんか？そのマシンがすでに許可している電話やコンピューターの SpecWithCode でコードを入力してください。",
  // Machine hardware specs and live load summary (1610).
  "{cores} cores": "{cores} コア",
  "{memory} GB RAM": "{memory} GB RAM",
  Busy: "高負荷",
  "Busy: {reasons}": "高負荷: {reasons}",
  "{count} running · {memory} GB free": "{count} 件実行中 · 空き {memory} GB",
  "{count} running": "{count} 件実行中",
  "Idle · {memory} GB free": "待機中 · 空き {memory} GB",
  "No active runs": "待機中",
  "low disk ({memory} GB free)": "ディスク空き不足 (空き {memory} GB)",
  "low memory ({memory} GB free)": "メモリ不足 (空き {memory} GB)",
  "high CPU load ({load}/core)": "CPU 負荷高 ({load}/コア)",
  "{active}/{cap} active runs": "{active}/{cap} 件実行中",
};
