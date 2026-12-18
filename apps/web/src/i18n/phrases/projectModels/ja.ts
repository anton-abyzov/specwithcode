import type { PhraseCatalog } from "../../phrases";

/** Project settings > Models: a project follows the global model setup part by part (1733). */
export const projectModelsJa: PhraseCatalog = {
  "Automatic review": "自動レビュー",
  "Built-in order": "組み込みの順序",
  "Complex track": "複雑トラック",
  Customize: "カスタマイズ",
  "Customize for this project": "このプロジェクト用にカスタマイズ",
  "Daily track": "日常トラック",
  "Follow global": "グローバルに従う",
  "Follow global (Off)": "グローバルに従う（オフ）",
  "Follow global (On)": "グローバルに従う（オン）",
  "Frontier model": "最先端モデル",
  Global: "グローバル",
  "Global differs by machine; this shows the machine in view.":
    "グローバルはマシンごとに異なります。表示中のマシンの設定を示しています。",
  "Global is {value}. This project does not follow changes made there.":
    "グローバルは {value} です。このプロジェクトはそこでの変更に従いません。",
  "Global setup, with 1 part of its own": "グローバル設定（独自の部分が 1 つ）",
  "Global setup, with {count} parts of its own": "グローバル設定（独自の部分が {count} 個）",
  "It covers threads a person starts, work they hand to workers, and any thread whose own review is On.":
    "人が開始したスレッド、そのスレッドがワーカーに渡した作業、自身のレビューがオンのスレッドが対象です。",
  "Make global the same on all machines": "すべてのマシンでグローバルを揃える",
  "Not connected, so not shown or changed here: {machines}.":
    "未接続のため、ここでは表示も変更もされません: {machines}。",
  "Not the same on every machine: this project's own on {owners}; following global on {followers}.":
    "マシンによって異なります: {owners} ではこのプロジェクト独自、{followers} ではグローバルに従います。",
  "Not the same on every machine: {owners} hold different values.":
    "マシンによって異なります: {owners} で値が異なります。",
  "On for {names}": "{names} でオン",
  "On: each finished increment is reviewed": "オン: 完了したインクリメントをそれぞれレビュー",
  "Open global Models settings": "グローバルのモデル設定を開く",
  "Regular model": "通常モデル",
  "Reset to global": "グローバルに戻す",
  "Same as global now ({value}), but this project's own: it does not follow changes made there.":
    "今はグローバルと同じ（{value}）ですが、このプロジェクト独自の値です。そこでの変更には従いません。",
  "Still following global. A change here makes this part the project's own.":
    "まだグローバルに従っています。ここで変更すると、この部分はプロジェクト独自になります。",
  "The machines this page changes have different values. Switching sets the same value on all of them.":
    "このページが変更するマシンで値が異なります。切り替えると、すべてに同じ値が設定されます。",
  "This project differs by machine: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "このプロジェクトはマシンによって異なります: {onNames} ではオン、{offNames} ではオフ。切り替えると、すべてのマシンでオンになります。",
  "This project follows Settings > Models. Changes there apply here.":
    "このプロジェクトは 設定 > モデル に従います。そこでの変更がここにも適用されます。",
  "Use this on all {count} machines": "{count} 台すべてのマシンで使う",
  "Use this on the machine": "このマシンで使う",
  "Using your global setup": "グローバル設定を使用中",
  "When a limit hits": "上限に達したとき",
  "{parts}: this project's own. Everything else follows Settings > Models.":
    "{parts}: このプロジェクト独自。それ以外は 設定 > モデル に従います。",
  "Still following Settings > Models. A part becomes this project's own when you change it.":
    "引き続き 設定 > モデル に従います。変更した部分だけがこのプロジェクト独自の設定になります。",
  "Applies on machines using One model ({machines}). Machines on Tracks ({tracks}) use the Daily and Complex tracks below.":
    "単一モデルを使うマシン（{machines}）に適用されます。トラックを使うマシン（{tracks}）は下の日常トラックと複雑トラックを使います。",
  "Applies to new threads without a named model and unpinned routines once a machine reconnects. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "マシンが再接続すると、モデル未指定の新しいスレッドと未固定ルーチンに適用されます。コーディネーターのモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "Applies to new topics without a named model and unpinned routines once a machine reconnects. Persi's model, explicit model picks, and pinned routines do not change.":
    "マシンが再接続すると、モデル未指定の新しいトピックと未固定ルーチンに適用されます。Persi のモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "Choosing Tracks or One model applies it to all connected machines.":
    "トラックまたは単一モデルを選ぶと、接続中のすべてのマシンに適用されます。",
  "Connected machines use different defaults for new threads without a named model. Pick a mode to apply it to connected machines. Explicit model picks and pinned routines do not change.":
    "接続中のマシンでは、モデル未指定の新しいスレッドの既定モードが異なります。モードを選ぶと接続中のマシンに適用されます。明示的なモデル指定と固定ルーチンは変わりません。",
  "Connected machines use different modes for new threads without a named model and unpinned routines. Pick a mode to apply it to connected machines. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "接続中のマシンでは、モデル未指定の新しいスレッドと未固定ルーチンのモードが異なります。モードを選ぶと接続中のマシンに適用されます。コーディネーターのモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "Connected machines use different modes for new topics without a named model and unpinned routines. Pick a mode to apply it to connected machines. Persi's model, explicit model picks, and pinned routines do not change.":
    "接続中のマシンでは、モデル未指定の新しいトピックと未固定ルーチンのモードが異なります。モードを選ぶと接続中のマシンに適用されます。Persi のモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "Default mode for new threads without a named model once a machine reconnects. Explicit model picks and pinned routines do not change.":
    "マシンが再接続したときの、モデル未指定の新しいスレッドの既定モードです。明示的なモデル指定と固定ルーチンは変わりません。",
  "Follows global": "グローバルに従う",
  "Machine details": "マシン別の詳細",
  "Machine details for all {count} machines": "全 {count} 台のマシンの詳細",
  "Mode by machine": "マシン別のモード",
  "Needs app update (not changed here): {machines}.":
    "アプリの更新が必要（ここでは変更されません）: {machines}。",
  "Needs app update, not changed here": "アプリの更新が必要（ここでは変更されません）",
  "New threads use": "新しいスレッドで使用",
  "New threads use saved": "新しいスレッドのモデル設定を保存しました",
  "New threads without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "モデル未指定の新しいスレッドと未固定ルーチンは、難しい作業では複雑トラック、それ以外では日常トラックで開始し、上限時はフォールバックします。コーディネーターのモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "New threads without a named model start on the Complex track for hard work, else the Daily track. Explicit model picks and pinned routines do not change.":
    "モデル未指定の新しいスレッドは、難しい作業では複雑トラック、それ以外では日常トラックで開始します。明示的なモデル指定と固定ルーチンは変わりません。",
  "New threads without a named model take the model below, or the machine default if unset. The coordinator's model, explicit model picks, and pinned routines do not change.":
    "モデル未指定の新しいスレッドは下のモデル、未設定ならマシンの既定モデルを使います。コーディネーターのモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "New threads without a named model use the machine's default model. Explicit model picks and pinned routines do not change.":
    "モデル未指定の新しいスレッドはマシンの既定モデルを使います。明示的なモデル指定と固定ルーチンは変わりません。",
  "New topics use": "新しいトピックで使用",
  "New topics use saved": "新しいトピックのモデル設定を保存しました",
  "New topics without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. Persi's model, explicit model picks, and pinned routines do not change.":
    "モデル未指定の新しいトピックと未固定ルーチンは、難しい作業では複雑トラック、それ以外では日常トラックで開始し、上限時はフォールバックします。Persi のモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "New topics without a named model take the model below, or the machine default if unset. Persi's model, explicit model picks, and pinned routines do not change.":
    "モデル未指定の新しいトピックは下のモデル、未設定ならマシンの既定モデルを使います。Persi のモデル、明示的なモデル指定、固定ルーチンは変わりません。",
  "Not connected (not changed here): {machines}.": "未接続（ここでは変更されません）: {machines}。",
  "Not connected, not changed here": "未接続（ここでは変更されません）",
  "Not saved on {machines}. Reconnect or update the app and try again.":
    "{machines} には保存されませんでした。再接続またはアプリ更新後にもう一度お試しください。",
  "One model": "単一モデル",
  "Project override": "プロジェクトの上書き",
  "Tracks (Recommended)": "トラック（推奨）",
  "Tracks on {tracks}; One model on {model}.": "{tracks} ではトラック、{model} では単一モデル。",
  "Unavailable machines keep their current setting until reconnected or updated.":
    "利用できないマシンは、再接続または更新されるまで現在の設定を維持します。",
  "Varies by machine": "マシンによって異なります",
  "new thread model choice": "新しいスレッドのモデル選択",
  "new topic model choice": "新しいトピックのモデル選択",
};
