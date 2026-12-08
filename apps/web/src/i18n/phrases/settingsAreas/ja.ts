import type { PhraseCatalog } from "../../phrases";

/** Settings' five areas and the pages that took General's rows (1685). */
export const settingsAreasJa: PhraseCatalog = {
  "{area} pages": "{area} のページ",
  "Open Keybindings": "キーボードショートカットを開く",
  Voice: "音声",
  Photos: "写真",
  Diffs: "差分",
  "Thread behavior": "スレッドの動作",
  "Power and background work": "電源とバックグラウンド処理",
  Tools: "ツール",
  Composer: "入力欄",
  "Photo approval": "写真の承認",
  "Whether photos you send Persi need your approval will be set here.":
    "Persi に送る写真に承認が必要かどうかを、ここで設定できるようになります。",
  "Live voice with OpenAI": "OpenAI のライブ音声",
  "Built-in speech is the default. It has no voice charge and needs no API key. Your agent account handles Persi’s answers.":
    "標準では内蔵の音声機能を使用します。音声の追加料金はかからず、API キーも不要です。Persi の回答にはお使いのエージェントのアカウントを使用します。",
  "Optional GPT-Live sends audio to OpenAI. OpenAI bills your API account separately from your ChatGPT or coding agent subscription.":
    "GPT-Live を有効にすると、音声が OpenAI に送信されます。OpenAI は ChatGPT やコーディングエージェントのサブスクリプションとは別に、API アカウントに利用料金を請求します。",
  "Dictation keyboard shortcut": "音声入力のキーボードショートカット",
  "Set with the other shortcuts on the Keybindings page.":
    "ほかのショートカットと一緒に Keybindings ページで設定します。",
  "On for {on} of {total} machines": "{total} 台中 {on} 台でオン",
  "On for {on} of {total} copies": "{total} 個のコピー中 {on} 個でオン",
  "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.":
    "マシンによって異なります：{onNames} ではオン、{offNames} ではオフ。切り替えるとすべてのマシンでオンになります。",
  "This project's copies differ: on for {onNames}, off for {offNames}. Switching sets it on for every copy.":
    "このプロジェクトのコピーによって異なります：{onNames} ではオン、{offNames} ではオフ。切り替えるとすべてのコピーでオンになります。",
  Differs: "異なる",
  "The machines or copies this page changes have different values. Switching sets the same value on all of them.":
    "このページが変更するマシンやコピーの値が異なります。切り替えると、すべて同じ値になります。",
  Tracks: "トラック",
  "Sign in needed": "サインインが必要",
  "Sign-in not checked yet": "サインインは未確認",
  "Not ready": "準備ができていません",
  "Not on this machine": "このマシンにはありません",
  "{percent}% used": "{percent}% 使用",
  "Open full usage": "使用量をすべて表示",
  "{name} is now number {position}": "{name} が {position} 番目になりました",
  "Move to top": "先頭へ移動",
  "Move {name}": "{name} を移動",
  "Reorder {name}, position {position}. Option and an arrow key moves it.":
    "{name} を並べ替え、{position} 番目。Option と矢印キーで移動します。",
  "Show the {count} other sources for {name}": "{name} の他の {count} 件のソースを表示",
  "Only the first source is kept for a model; the others follow the Sources order below.":
    "モデルごとに保存されるのは最初のソースだけです。他は下のソースの順序に従います。",
  "Built-in order. Drag, or use ⌥↑ and ⌥↓, to make it yours.":
    "既定の順序です。ドラッグするか ⌥↑ と ⌥↓ で並べ替えられます。",
  "This source never runs first by itself here: it is billed per use, its billing is unknown, or this track does not run on it.":
    "このソースがここで自動的に最初に使われることはありません。従量課金、課金不明、またはこのトラックでは使われないソースです。",
  AI: "AI",
  Instructions: "指示",
  Defaults: "既定",
  "Manage providers": "プロバイダーを管理",
  "Built-in choice": "既定の選択",
  "{model} on {source}": "{source} の {model}",
  "{title} is the same on every machine": "{title} はすべてのマシンで同じになりました",
  "Your machines use different models here.": "マシンごとに使うモデルが異なります。",
  "(other settings)": "(ほかの設定)",
  "Use this on all machines": "すべてのマシンで使う",
  "Not connected, so not updated: {machines}.": "未接続のため更新されません: {machines}。",
  "Shows {machine} alone, so a change stays there.":
    "{machine} だけを表示し、変更をそこにとどめます。",
  "{count} more off or not installed.": "ほかに {count} 件がオフまたは未インストールです。",
  "Settings, with AI on its own": "設定と、独立した AI",
  "{percy}, {machines}, {projects} and {app} list their pages beside them, AI holds {models}, {providers}, {instructions}, integrations, skills and mods, and each page says This project, This machine or This device.":
    "{percy}、{machines}、{projects}、{app} はページを横に並べ、AI には {models}、{providers}、{instructions}、連携、スキル、Mod がまとまり、各ページには「このプロジェクト」「このマシン」「このデバイス」と表示されます。",
  "{title} is the same on every connected machine":
    "{title} は接続中のすべてのマシンで同じになりました",
  "Not available on {machines}": "{machines} では使えません",
};
