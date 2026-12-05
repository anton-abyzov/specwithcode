import type { PhraseCatalog } from "../phrases";
import { syncJa } from "./sync/ja";
import { handoffJa } from "./handoff/ja";
import { iphoneJa } from "./iphone/ja";
import { machineLabelsJa } from "./machineLabels/ja";
import { actionMachineJa } from "./actionMachine/ja";
import { coordinatorMessagesJa } from "./coordinatorMessages/ja";
import { providerSignInJa } from "./providerSignIn/ja";
import { limitHopsJa } from "./limitHops/ja";
import { installedPagesJa } from "./installedPages/ja";
import { guidedTourJa } from "./guidedTour/ja";
import { helperChatsJa } from "./helperChats/ja";
import { skillInstallScopeJa } from "./skillInstallScope/ja";
import { accountConnectorsJa } from "./accountConnectors/ja";
import { mcpSignInJa } from "./mcpSignIn/ja";
import { deviceStepsJa } from "./deviceSteps/ja";
import { previewUnreachableJa } from "./previewUnreachable/ja";
import { guidedAddJa } from "./guidedAdd/ja";
import { starNoticeJa } from "./starNotice/ja";
import { featureLoadJa } from "./featureLoad/ja";

/** Japanese Settings titles and labels. "スレッド" for thread, as in the message catalog. */
export const ja: PhraseCatalog = {
  ...syncJa,
  ...skillInstallScopeJa,
  ...accountConnectorsJa,
  ...mcpSignInJa,
  ...deviceStepsJa,
  ...previewUnreachableJa,
  ...guidedAddJa,
  ...starNoticeJa,
  ...featureLoadJa,
  ...handoffJa,
  ...iphoneJa,
  ...machineLabelsJa,
  ...actionMachineJa,
  ...coordinatorMessagesJa,
  ...providerSignInJa,
  ...limitHopsJa,
  ...installedPagesJa,
  ...guidedTourJa,
  ...helperChatsJa,
  About: "このアプリについて",
  "Accent color": "アクセントカラー",
  Account: "アカウント",
  "Account name": "アカウント名",
  "Accounts & integrations": "アカウントと連携",
  Actions: "アクション",
  "Add a device with a code": "コードでデバイスを追加",
  "Add this project on another machine. Every machine runs its own coordinator.":
    "このプロジェクトを別のマシンに追加します。各マシンが自分のコーディネーターを実行します。",
  "Make this project and the same project on another machine one project. Each machine keeps its own coordinator.":
    "このプロジェクトと別のマシンの同じプロジェクトを 1 つのプロジェクトにします。各マシンは自分のコーディネーターを持ち続けます。",
  "Needs an update: this machine is on a version from before every machine ran its own coordinator.":
    "更新が必要です: このマシンは、各マシンが自分のコーディネーターを持つようになる前のバージョンです。",
  "Pick {project} on another machine. It joins this project and keeps its own coordinator.":
    "別のマシンの {project} を選びます。このプロジェクトに加わり、自分のコーディネーターを持ち続けます。",
  "Pick {project} on another machine. Linking makes them one project; each machine keeps its own coordinator.":
    "別のマシンの {project} を選びます。リンクすると 1 つのプロジェクトになり、各マシンは自分のコーディネーターを持ち続けます。",
  "{joining} has joined the project; retry to finish listing it on {kept}.":
    "{joining} はプロジェクトに参加しました。再試行して {kept} への登録を完了してください。",
  "Runs its own coordinator for this project.":
    "このプロジェクト用に自分のコーディネーターを実行します。",
  "Update SpecWithCode on {machine} to link projects.":
    "プロジェクトをリンクするには {machine} の SpecWithCode を更新してください。",
  "Use this machine from a browser on a phone or another computer, also when SpecWithCode Connect is off or cannot be reached. The SpecWithCode app signed in to the same Connect account needs no code.":
    "スマートフォンや別のコンピューターのブラウザーからこのマシンを使います。SpecWithCode Connect がオフのとき、または接続できないときにも使えます。同じ Connect アカウントでサインインした SpecWithCode アプリにコードは不要です。",
  "Add a device": "デバイスを追加",
  "Add a machine": "マシンを追加",
  "Add project starts in": "プロジェクト追加時の開始フォルダー",
  Advanced: "詳細",
  "Advanced connections": "詳細な接続",
  "Adversarial review": "敵対的レビュー",
  "Agent browser access": "エージェントのブラウザーアクセス",
  "Agent computer access": "エージェントのコンピューターアクセス",
  "Agent device access": "エージェントのデバイスアクセス",
  "Agent installation": "エージェントのインストール",
  "Agent instructions": "エージェントへの指示",
  Agents: "エージェント",
  "Agents are paused": "エージェントは一時停止中です",
  "Alert when a thread needs you": "スレッドで対応が必要なときに通知",
  "Also back up syncs to the repository's remote": "同期をリポジトリのリモートにもバックアップ",
  "Also served by": "ほかの提供元",
  "Also treat these as secrets": "これらもシークレットとして扱う",
  App: "アプリ",
  "App folder": "アプリフォルダー",
  "App folder size": "アプリフォルダーのサイズ",
  Appearance: "外観",
  Archive: "アーカイブ",
  "Archive confirmation": "アーカイブの確認",
  "Archive inactive chats": "非アクティブなチャットをアーカイブ",
  "Archived threads": "アーカイブ済みのスレッド",
  Arguments: "引数",
  "Artifacts and logs": "成果物とログ",
  Assistant: "アシスタント",
  "Authorized clients": "承認済みのクライアント",
  "Auto model routing": "モデルの自動選択",
  "Auto-resolve verified merged threads": "検証済みでマージされたスレッドを自動で完了",
  "Auto-resume limited threads": "上限に達したスレッドを自動再開",
  "Auto-show floating preview": "フローティングプレビューを自動表示",
  "Automatic worktree cleanup": "ワークツリーの自動クリーンアップ",
  "Background activity": "バックグラウンドアクティビティ",
  Behavior: "動作",
  "Binary path": "実行ファイルのパス",
  "Bitbucket credentials": "Bitbucket の認証情報",
  "Branch naming instructions": "ブランチ名の付け方",
  "Branch prefix": "ブランチのプレフィックス",
  Browser: "ブラウザー",
  "Browser profile for agents": "エージェント用ブラウザープロファイル",
  "Browser profiles": "ブラウザープロファイル",
  "Browser recording frame rate": "ブラウザー録画のフレームレート",
  "CODEX_HOME path": "CODEX_HOME のパス",
  "Capture animations": "キャプチャのアニメーション",
  "Capture flash": "キャプチャのフラッシュ",
  "Capture shortcut": "キャプチャのショートカット",
  "Capture sound": "キャプチャの音",
  "Chat history": "チャット履歴",
  "Chat width": "チャットの幅",
  "ChatGPT account": "ChatGPT アカウント",
  "Check for updates automatically": "アップデートを自動で確認",
  Checkouts: "チェックアウト",
  Chrome: "Chrome",
  "Chrome for agents": "エージェント用 Chrome",
  "Claude in Chrome (optional)": "Chrome の Claude（任意）",
  "Claude workflow mode": "Claude ワークフローモード",
  "Claude workflows": "Claude ワークフロー",
  "Code & machines": "コードとマシン",
  "Code font": "コードのフォント",
  "Codex runtime": "Codex ランタイム",
  "Collapse composer on scroll": "スクロール時に入力欄を折りたたむ",
  "Color scheme": "カラースキーム",
  "Colors & themes": "カラーとテーマ",
  "Compact archived chats": "アーカイブ済みチャットを圧縮",
  "Composer context": "入力欄のコンテキスト",
  Confirmations: "確認",
  "Connect private machines automatically": "プライベートマシンを自動で接続",
  "Context window indicator": "コンテキストウィンドウの表示",
  "Continue threads after restarts": "再起動後にスレッドを続行",
  Contrast: "コントラスト",
  "Could not check SpecWithCode Connect": "SpecWithCode Connect を確認できませんでした",
  "Could not load your phones": "スマートフォンを読み込めませんでした",
  "Cursor account": "Cursor アカウント",
  "Cursor account usage": "Cursor アカウントの使用量",
  "Custom worktree folder": "カスタムのワークツリーフォルダー",
  Danger: "危険な操作",
  "Data & privacy": "データとプライバシー",
  "Default browser appearance": "ブラウザーの既定の外観",
  "Default browser profile": "既定のブラウザープロファイル",
  "Default browser viewport": "ブラウザーの既定のビューポート",
  "Default browser zoom": "ブラウザーの既定のズーム",
  "Default diff file state": "差分ファイルの既定の状態",
  "Default merge method": "既定のマージ方法",
  "Default model": "既定のモデル",
  "Delete confirmation": "削除の確認",
  "Delete inactive worktrees": "非アクティブなワークツリーを削除",
  "Delete merged worktrees": "マージ済みのワークツリーを削除",
  "Delete old browser artifacts": "古いブラウザーの成果物を削除",
  "Delete old rotated logs": "古いローテーション済みログを削除",
  "Delete old scratch folders": "古い作業用フォルダーを削除",
  "Delete unchanged worktrees": "変更のないワークツリーを削除",
  "Delete worktrees with deleted threads": "削除したスレッドのワークツリーを削除",
  "Design systems": "デザインシステム",
  "Detailed history": "詳細な履歴",
  "Device hosts": "デバイスホスト",
  "Device hub": "デバイスハブ",
  Devices: "デバイス",
  Diagnostics: "診断",
  "Diagnostics report": "診断レポート",
  "Diff colors": "差分の色",
  "Diff layout": "差分のレイアウト",
  "Different actions across environments": "環境ごとに異なるアクション",
  "Display name": "表示名",
  "Download in the background": "バックグラウンドでダウンロード",
  Driver: "ドライバー",
  "Environment identification": "環境の識別",
  "Environment-wide setting. Select an environment to change it.":
    "環境全体の設定です。変更するには環境を選んでください。",
  Environments: "環境",
  Error: "エラー",
  "Everyday work": "普段の作業",
  "Follow change request templates": "変更リクエストのテンプレートに従う",
  "Follow-up behavior": "フォローアップの動作",
  "Font smoothing": "フォントのスムージング",
  General: "一般",
  "Git fetch interval": "Git fetch の間隔",
  "GitHub accounts and token": "GitHub アカウントとトークン",
  "GitHub sharing": "GitHub での共有",
  "Glass opacity": "ガラスの不透明度",
  "Google account": "Google アカウント",
  "Hardest work": "最も難しい作業",
  "Health check interval": "ヘルスチェックの間隔",
  "Help improve SpecWithCode": "SpecWithCode の改善に協力",
  "Hide whitespace changes": "空白の変更を隠す",
  "Hold webhooks while offline": "オフライン中は Webhook を保留",
  "Host & collection": "ホストと収集",
  "In-app notifications": "アプリ内通知",
  "Include app text": "アプリのテキストを含める",
  "Install automatically": "自動でインストール",
  "Instrumented application I/O": "計測対象のアプリケーション I/O",
  Integrations: "連携",
  Interface: "インターフェース",
  "Interface font": "インターフェースのフォント",
  "Keep active chats per project": "プロジェクトごとのアクティブなチャット数",
  "Keep awake while sessions work": "セッションの実行中はスリープしない",
  "Keep this project's threads ready to move":
    "このプロジェクトのスレッドをいつでも移動できるようにする",
  "Keep threads ready to move": "スレッドをいつでも移動できるようにする",
  Keybindings: "キーバインド",
  Language: "言語",
  "Latest Failures": "最新の失敗",
  "Learned model preferences": "学習したモデルの好み",
  "Limited permissions": "制限された権限",
  "Linked routine": "リンクされたルーティン",
  "Live Processes": "実行中のプロセス",
  "Live process tree": "実行中のプロセスツリー",
  "Load balancing": "負荷分散",
  "MCP connections": "MCP 接続",
  Machines: "マシン",
  Messaging: "メッセージ",
  "Minimum tier": "最低ティア",
  Model: "モデル",
  "Model tier per task": "タスクごとのモデルティア",
  "Model tiers": "モデルのティア",
  Models: "モデル",
  Mods: "Mod",
  "Most Common Failures": "よくある失敗",
  Motion: "モーション",
  "Moving work": "作業の移動",
  "Moving work between machines": "マシン間での作業の移動",
  "Name and icon": "名前とアイコン",
  "Native sessions": "ネイティブセッション",
  "Network access": "ネットワークアクセス",
  "New keybinding": "新しいキーバインド",
  "New threads": "新しいスレッド",
  "No hubs configured.": "ハブが設定されていません。",
  "No matching routines": "一致するルーティンはありません",
  "No routines": "ルーティンはありません",
  "No routines for active projects": "アクティブなプロジェクトのルーティンはありません",
  "No routines match these filters": "このフィルターに一致するルーティンはありません",
  "Open links in": "リンクを開く場所",
  "Open source licenses": "オープンソースライセンス",
  Organization: "組織",
  "Other machines": "ほかのマシン",
  "Other thread alerts": "そのほかのスレッド通知",
  Overrides: "上書き",
  "Paid API models": "有料 API モデル",
  "Pair a phone": "スマートフォンをペアリング",
  "Pair a phone with a private QR code": "プライベート QR コードでスマートフォンをペアリング",
  "Panel animations": "パネルのアニメーション",
  "Pause running work after": "実行中の作業を一時停止するまでの時間",
  Permissions: "権限",
  "Personal assistant": "パーソナルアシスタント",
  Phone: "スマートフォン",
  "Plan mode (legacy)": "プランモード（旧）",
  "Proactive panels": "プロアクティブパネル",
  "Product improvement and diagnostics": "製品の改善と診断",
  Project: "プロジェクト",
  "Project defaults and overrides": "プロジェクトの既定値と上書き",
  "Project grouping": "プロジェクトのグループ化",
  "Project order": "プロジェクトの順序",
  "Project overview": "プロジェクトの概要",
  "Projects & threads": "プロジェクトとスレッド",
  "Prompt font": "プロンプトのフォント",
  "Provider update checks": "プロバイダーのアップデート確認",
  Providers: "プロバイダー",
  "Providers Auto may use": "自動選択で使えるプロバイダー",
  "Publish agent activity": "エージェントのアクティビティを公開",
  "Purge deleted chats": "削除したチャットを完全に消去",
  "Quality preference": "品質の優先度",
  "Quit shortcut": "終了のショートカット",
  "Reconnect the selected environment to change this setting.":
    "この設定を変更するには、選択した環境に再接続してください。",
  "Refresh upstreams at startup": "起動時にアップストリームを更新",
  "Regular and frontier models": "通常モデルと最先端モデル",
  "Remove agent credits when merging": "マージ時にエージェントのクレジット表記を削除",
  "Resource History": "リソース履歴",
  "Resource monitor": "リソースモニター",
  "Resource timeline": "リソースのタイムライン",
  "Response streaming": "応答のストリーミング",
  "Response style": "応答のスタイル",
  "Restart automatically when idle": "アイドル時に自動で再起動",
  "Restart when idle waits up to": "アイドル時の再起動の最大待機時間",
  "Retry once on the usual model": "いつものモデルで 1 回再試行",
  "Review depth": "レビューの深さ",
  "Reviewer order": "レビュアーの順序",
  "Rich text composer": "リッチテキストの入力欄",
  "Routine unavailable": "ルーティンを利用できません",
  Routines: "ルーティン",
  Runtime: "ランタイム",
  Search: "検索",
  "Search settings": "設定を検索",
  "Secret files": "シークレットファイル",
  "Send shortcut": "送信のショートカット",
  "Server environment": "サーバー環境",
  "Server listener": "サーバーのリスナー",
  "Set on the Project page": "プロジェクトページで設定",
  Settings: "設定",
  "Settings breadcrumb": "設定のパンくずリスト",
  Setup: "セットアップ",
  "Setup unavailable": "セットアップを利用できません",
  "Shadow home path": "シャドウホームのパス",
  "Show What you can do": "「できること」を表示",
  "Show key presses in recordings": "録画にキー入力を表示",
  "Show mouse presses in recordings": "録画にマウスクリックを表示",
  "Show skills in slash menu": "スラッシュメニューにスキルを表示",
  "Sidebar (inbox)": "サイドバー（受信トレイ）",
  "Sidebar (legacy)": "サイドバー（旧）",
  "Simulator limit": "シミュレーターの上限",
  "Simulator support": "シミュレーターのサポート",
  Skills: "スキル",
  "Slowest Spans": "最も遅いスパン",
  SnapShots: "スナップショット",
  "Snooze limited threads": "上限に達したスレッドをスヌーズ",
  "Source Control": "ソース管理",
  "Source control": "ソース管理",
  "Source control writer model": "ソース管理の文章用モデル",
  "Source control writing style": "ソース管理の文章スタイル",
  "Span Logs": "スパンのログ",
  "SpecWithCode Browser extension": "SpecWithCode ブラウザー拡張機能",
  "SpecWithCode Connect": "SpecWithCode Connect",
  "SpecWithCode Connect account": "SpecWithCode Connect アカウント",
  "SpecWithCode service": "SpecWithCode サービス",
  "Start from origin": "origin から開始",
  Storage: "ストレージ",
  Submodules: "サブモジュール",
  "Suggested prompts": "おすすめのプロンプト",
  "Tailscale HTTPS": "Tailscale HTTPS",
  "Team rules": "チームのルール",
  Telegram: "Telegram",
  "Telegram channel": "Telegram チャンネル",
  "Terminal font": "ターミナルのフォント",
  "Text generation": "テキスト生成",
  "Text generation model": "テキスト生成モデル",
  Themes: "テーマ",
  "Third-party notices": "サードパーティの通知",
  "This connection does not have permission to change environment settings.":
    "この接続には環境設定を変更する権限がありません。",
  "This machine": "このマシン",
  "Thread notifications": "スレッドの通知",
  "Time format": "時刻の形式",
  "What threads show": "スレッドに表示する内容",
  "Top Span Names": "上位のスパン名",
  "Trace Diagnostics": "トレース診断",
  "Try first": "最初に試す",
  "Turn summary": "ターンの要約",
  Typography: "タイポグラフィ",
  "Unavailable selection": "利用できない選択",
  "Unpin confirmation": "固定解除の確認",
  "Update required": "アップデートが必要です",
  "Update track": "アップデートのチャンネル",
  "Usage data": "使用状況データ",
  "Usage reporting": "使用状況のレポート",
  "Usage reporting only": "使用状況のレポートのみ",
  "Use Jev for decisions": "判断に Jev を使う",
  "Use machines with unknown usage": "使用量が不明なマシンを使う",
  "Use quota before it resets": "リセット前にクォータを使い切る",
  "Use worktrees": "ワークツリーを使う",
  Variables: "変数",
  Version: "バージョン",
  "Voice calls with the coordinator": "コーディネーターとの音声通話",
  "WSL backend": "WSL バックエンド",
  "WSL only": "WSL のみ",
  "Warn when the app folder is large": "アプリフォルダーが大きいときに警告",
  "When a thread finishes": "スレッドが終了したとき",
  "Who can run work here": "ここで作業を実行できるユーザー",
  "Word wrap": "折り返し",
  "Working section (beta)": "作業中セクション（ベータ）",
  Workspace: "ワークスペース",
  "Worktree branch naming": "ワークツリーのブランチ名",
  "Worktree cleanup": "ワークツリーのクリーンアップ",
  "Worktree storage": "ワークツリーの保存場所",
  Worktrees: "ワークツリー",
  "Your data": "あなたのデータ",
  "specweave-studio.json is invalid": "specweave-studio.json が無効です",
  "Clear settings search": "設定の検索をクリア",
  "No settings found": "設定が見つかりません",
  "Settings search results": "設定の検索結果",
  "Settings sections": "設定のセクション",
  "Settings section": "設定のセクション",
  "A short checklist on Overview, ticked from what you have set up. It goes away once everything is done.":
    "概要ページの短いチェックリストで、設定済みの項目にチェックが入ります。すべて完了すると消えます。",
  "A short note at each turn end: what's done, what's next, open questions. It helps the next machine pick up.":
    "各ターンの終わりに短いメモを残します：完了したこと、次にやること、未解決の質問。次のマシンが引き継ぎやすくなります。",
  "A specweave-studio.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values.":
    "このチェックアウトには specweave-studio.json がありますが解析できないため、そこで宣言されたアクションとアイコンはすべて無視されます。JSON の構文とアイコンの値を確認してください。",
  "API keys, base URLs, and other per-instance CLI settings.":
    "このインスタンスの API キー、ベース URL、その他の CLI 設定です。",
  "Add provider": "プロバイダーを追加",
  "Add remote machines with simulator or emulator runtimes installed, and the selected environments will connect over SSH and set up device tools automatically.":
    "シミュレーターやエミュレーターをインストールしたリモートマシンを追加すると、選択した環境が SSH で接続し、デバイス用ツールを自動で設定します。",
  "Adjust the contrast of colors and borders across the interface.":
    "インターフェース全体の色と枠線のコントラストを調整します。",
  "Allow workers": "ワーカーを許可",
  "Also include skills in the / command menu. Skills always appear when you type $.":
    "/ コマンドメニューにもスキルを表示します。$ を入力したときは常にスキルが表示されます。",
  "Animate captured windows into your draft.":
    "キャプチャしたウィンドウを下書きへアニメーションで取り込みます。",
  "Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.":
    "名前付けのプロンプトに追加されます。モデルが完全なブランチ名を返し、プレフィックスやサフィックスは付きません。",
  "Archive completed chats after 30 days without activity. Running, stopped, pinned, scheduled chats and saved drafts stay protected. History stays available. Worktree cleanup is a separate policy and preserves dirty or unpushed work.":
    "完了したチャットを 30 日間アクティビティがなければアーカイブします。実行中、停止中、固定、スケジュール済みのチャットと保存済みの下書きは保護されます。履歴は引き続き参照できます。ワークツリーのクリーンアップは別のポリシーで、未コミットや未プッシュの作業は残します。",
  "Ask before deleting a thread and its chat history.":
    "スレッドとそのチャット履歴を削除する前に確認します。",
  "Ask before unpinning a thread from the pinned section.":
    "固定セクションからスレッドの固定を外す前に確認します。",
  "Auto picks only among providers that are switched on here, signed in and below the usage threshold. A worker never moves to a provider you turn off.":
    "自動選択は、ここでオンになっていて、サインイン済みで、使用量のしきい値を下回っているプロバイダーからのみ選びます。オフにしたプロバイダーにワーカーが移ることはありません。",
  "Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments.":
    "選択した環境で、アップデート、クラッシュ、マシンの再起動の後に中断されたスレッドを自動で再開します。",
  "Balanced uses the tiers below. Save usage moves routine text work (translation, transcripts, summaries, research) to Economy models. Best model always keeps every task on its usual model.":
    "「バランス」は下のティアを使います。「使用量を節約」は定型的なテキスト作業（翻訳、文字起こし、要約、調査）を Economy モデルに回します。「常に最高のモデル」は各タスクをいつものモデルで実行します。",
  "CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to SpecWithCode chats.":
    "CLIProxyAPI ハブは Codex アカウントのクォータを報告し、Claude アカウントはスキップします。ハブを追加しても、そのモデルは SpecWithCode のチャットにはつながりません。",
  "Check installed provider CLIs for newer available versions.":
    "インストール済みのプロバイダー CLI に新しいバージョンがあるか確認します。",
  "Choose alerts for completions, failures and stalls. Input-needed alerts have their own switch below. Disconnect turns off all system alerts.":
    "完了、失敗、停滞の通知を選びます。入力が必要なときの通知は下に専用のスイッチがあります。「切断」ですべてのシステム通知がオフになります。",
  "Choose colors for additions and deletions, including change counts.":
    "追加と削除の色を、変更数の表示も含めて選びます。",
  "Choose how Dev and Nightly environments are identified.":
    "Dev 環境と Nightly 環境の見分け方を選びます。",
  "Choose how new worktree branches are named from your first message.":
    "最初のメッセージから新しいワークツリーのブランチ名を付ける方法を選びます。",
  "Choose one environment to edit its list. Adding an action here adds it on every selected environment.":
    "リストを編集する環境を 1 つ選んでください。ここで追加したアクションは、選択したすべての環境に追加されます。",
  "Choose the sound played when capture starts.": "キャプチャ開始時に鳴る音を選びます。",
  "Choose when Enter sends a prompt or inserts a new line":
    "Enter でプロンプトを送信するか改行するかを選びます",
  "Choose where new isolated checkouts are created. Project folder stays unchanged. Existing worktrees stay where they are.":
    "新しい分離チェックアウトを作成する場所を選びます。プロジェクトフォルダーは変わりません。既存のワークツリーはそのままです。",
  "Code blocks, diffs, file previews, and the terminal.":
    "コードブロック、差分、ファイルプレビュー、ターミナル。",
  "Combine matching repositories across environments.":
    "環境をまたいで一致するリポジトリをまとめます。",
  "Commands that run in this project's checkout or its worktree, with optional shortcuts.":
    "このプロジェクトのチェックアウトまたはワークツリーで実行するコマンドです。ショートカットも設定できます。",
  "Concise agents lead with the result in a few plain sentences and send coordinators the outcome and the path or link that proves it instead of a replay of their steps. Detailed agents explain their steps. Errors, failing tests and security warnings stay complete either way.":
    "簡潔なエージェントは、結果をいくつかの平易な文で先に伝え、手順を繰り返す代わりに、結果とそれを裏付けるパスやリンクをコーディネーターに送ります。詳細なエージェントは手順を説明します。どちらの場合も、エラー、失敗したテスト、セキュリティ警告はすべて表示されます。",
  "Couldn't load the WSL backend state.": "WSL バックエンドの状態を読み込めませんでした。",
  "Creates the worktree from the latest matching branch on origin instead of your local branch.":
    "ローカルブランチではなく、origin 上の一致する最新ブランチからワークツリーを作成します。",
  "Creates this project's worktrees from the latest matching branch on origin instead of the local branch.":
    "このプロジェクトのワークツリーを、ローカルブランチではなく origin 上の一致する最新ブランチから作成します。",
  "Current version of the application.": "アプリケーションの現在のバージョンです。",
  "Delete folders in the scratch folder that nothing changed in for this many days. Folders a thread, project, agent session, terminal or running process uses are always kept. Deleted folders are not copied anywhere. Off unless you turn it on.":
    "作業用フォルダー内で、この日数のあいだ変更がないフォルダーを削除します。スレッド、プロジェクト、エージェントセッション、ターミナル、実行中のプロセスが使っているフォルダーは常に残ります。削除したフォルダーはどこにもコピーされません。オンにするまではオフです。",
  "Delete inactive rotated log files after this many days. Current logs are kept.":
    "非アクティブなローテーション済みログを、この日数が過ぎたら削除します。現在のログは残ります。",
  "Delete saved browser captures after this many days. Older capture links will no longer open.":
    "保存したブラウザーのキャプチャを、この日数が過ぎたら削除します。古いキャプチャのリンクは開けなくなります。",
  "Device that runs this provider.": "このプロバイダーを実行するデバイスです。",
  "Device unavailable": "デバイスを利用できません",
  "Disabled prevents native workflows and Ultracode. On request starts them when you ask. Automatic turns Ultracode on for threads that leave it unset. A model's own Ultracode toggle and its reasoning effort are set in the model picker.":
    "「無効」はネイティブワークフローと Ultracode を使わせません。「リクエスト時」は依頼したときに開始します。「自動」は未設定のスレッドで Ultracode をオンにします。モデルごとの Ultracode スイッチと推論の強さはモデル選択で設定します。",
  "Drop the raw event log of chats archived and untouched this many days. Their messages, steps, titles and pull request links stay readable. 2 days by default.":
    "アーカイブ済みで、この日数のあいだ触れていないチャットの生のイベントログを破棄します。メッセージ、ステップ、タイトル、プルリクエストのリンクは引き続き読めます。既定は 2 日です。",
  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.":
    "アカウントごとに Codex インスタンスとサインインが分かれています。サインインページで別のアカウントを選んでください。",
  "Enable a provider to choose its regular and frontier models.":
    "プロバイダーを有効にすると、通常モデルと最先端モデルを選べます。",
  Environment: "環境",
  "Environment variables": "環境変数",
  "Every routine here belongs to an archived project.":
    "ここにあるルーティンはすべてアーカイブ済みのプロジェクトのものです。",
  "Everything outside code blocks and the terminal.": "コードブロックとターミナル以外のすべて。",
  "Fetch and verify a new release as soon as it is found.":
    "新しいリリースが見つかったらすぐにダウンロードして検証します。",
  "Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.":
    "作業中と監視中のスレッドを「作業中」セクションにまとめます。対応が必要になると受信トレイの先頭に戻ります。",
  "For example, specweave-studio or studio/ produces studio/add-search. Leave empty for no prefix.":
    "たとえば specweave-studio や studio/ と入力すると studio/add-search になります。プレフィックスなしにするには空のままにします。",
  Headers: "ヘッダー",
  "Higher values make menus, dialogs, and the composer more solid.":
    "値が大きいほど、メニュー、ダイアログ、入力欄が不透明になります。",
  "Highlight mouse presses and held buttons in new recordings.":
    "新しい録画で、マウスのクリックと押したままのボタンを強調表示します。",
  "Hold mode also quits on two quick presses.": "長押しモードでも、すばやく 2 回押すと終了します。",
  "Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps.":
    "セッションの実行中はアイドルスリープを防ぎ、このマシンのターンが続くようにします。蓋を閉じるとスリープします。",
  "Include text and controls when the app makes them available.":
    "アプリが提供している場合、テキストとコントロールを含めます。",
  "Install and manage Antigravity.": "Antigravity をインストールして管理します。",
  "Keep branch and worktree controls below the composer after a thread starts.":
    "スレッドの開始後も、入力欄の下にブランチとワークツリーの操作を表示します。",
  "Keep every chat's raw event log (replay detail) this many days. Older activity folds into the chat itself: messages, steps, titles and pull request links stay readable. Chats linked to another machine or still working are never folded. 7 days by default.":
    "各チャットの生のイベントログ（再生用の詳細）をこの日数保持します。それより古いアクティビティはチャット本体にまとめられ、メッセージ、ステップ、タイトル、プルリクエストのリンクは引き続き読めます。別のマシンにリンクされたチャットや作業中のチャットはまとめられません。既定は 7 日です。",
  "Link SpecWithCode Connect on the other machine":
    "もう一方のマシンで SpecWithCode Connect をリンク",
  "Make a join line there": "そこで参加用の行を作成",
  "Mark the app folder here when it passes this size, or when a part of it grows by 10 GB or more between checks. The size is checked every six hours. A notice appears only when the disk itself runs low.":
    "アプリフォルダーがこのサイズを超えたとき、またはその一部がチェックの間に 10 GB 以上増えたときに、ここに印を付けます。サイズは 6 時間ごとに確認します。通知が表示されるのは、ディスク自体の空きが少なくなったときだけです。",
  "Maximum recording rate. 30 fps saves CPU and storage; 60 fps is smoother.":
    "最大録画レート。30 fps は CPU とストレージを節約し、60 fps はより滑らかです。",
  "Measured a few minutes after the app starts, then every six hours.":
    "アプリの起動から数分後に計測し、その後は 6 時間ごとに計測します。",
  "Model for source control text and branch or bookmark names. Off uses the environment's text generation model.":
    "ソース管理の文章と、ブランチやブックマークの名前に使うモデルです。「オフ」は環境のテキスト生成モデルを使います。",
  "Monospace font": "等幅フォント",
  "Most simulators and emulators that may run at once on each device host. Starting another fails until one is shut down. Physical devices do not count.":
    "各デバイスホストで同時に実行できるシミュレーターとエミュレーターの最大数です。上限に達すると、どれかを終了するまで次は起動できません。実機は数えません。",
  "No coding agent is installed and enabled there.":
    "そこにはコーディングエージェントがインストールされておらず、有効にもなっていません。",
  "No routines match this machine and project selection.":
    "このマシンとプロジェクトの選択に一致するルーティンはありません。",
  "No task routes below this tier, whatever its class allows.":
    "タスクのクラスが何を許していても、このティアより下には回しません。",
  "Notices for dependencies, assets, and optional tools used by SpecWithCode.":
    "SpecWithCode が使用する依存関係、アセット、任意のツールに関する通知です。",
  "Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device.":
    "スレッドで回答や承認が必要なときに通知します。先に上で通知を接続してください。このデバイスでは「切断」がこのスイッチより優先されます。",
  "Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment.":
    "既定ではオフです。サーバーは、環境で STUDIO_TELEMETRY_ENABLED が true に設定されている場合にのみ製品の利用イベントを送信します。",
  "On this machine, restart a downloaded app update after five minutes without keyboard or mouse activity, once no work or questions are waiting. Never stops running work. Turn this off to install the app on quit or with Restart. Each machine keeps its own setting.":
    "このマシンでは、キーボードとマウスの操作が 5 分間なく、待機中の作業や質問もないときに、ダウンロード済みのアップデートを適用して再起動します。実行中の作業を止めることはありません。オフにすると、終了時か「再起動」でインストールします。設定はマシンごとです。",
  "One literal argument per row, in launch order.": "1 行に 1 つの引数を、起動する順に入力します。",
  "One moment.": "少々お待ちください。",
  "One per line, like .gitignore: settings.local.json or config/keys/. A copy offers them only when you include secrets. A ~/ entry, such as ~/.config/acme/token.json, is listed so you can copy it yourself; sign-in and start-up files are never listed.":
    "1 行に 1 つ、.gitignore と同じ形式で入力します：settings.local.json や config/keys/。コピーでシークレットを含めたときにだけ提示されます。~/.config/acme/token.json のような ~/ のエントリは、自分でコピーできるよう一覧に表示されます。サインインや起動用のファイルは表示されません。",
  "Only the box you write prompts in. Mono works well here.":
    "プロンプトを書く入力欄だけです。等幅フォントがよく合います。",
  "Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.":
    "リンクされたプルリクエストを先に開きます。ない場合は、3 ファイル以上または 50 行以上の編集で「変更」を開きます。",
  "Optional marker shown in the picker.": "選択リストに表示される任意のマークです。",
  "Order of projects in the sidebar project picker and command palette.":
    "サイドバーのプロジェクト選択とコマンドパレットでのプロジェクトの順序です。",
  "Page zoom applied to new browser tabs.": "新しいブラウザータブに適用するページのズームです。",
  "Paste the join line here": "ここに参加用の行を貼り付け",
  "Permanently remove the messages, steps and attachments of chats deleted this many days ago, to keep the database small. 7 days by default; it cannot be undone.":
    "この日数より前に削除したチャットのメッセージ、ステップ、添付ファイルを完全に削除し、データベースを小さく保ちます。既定は 7 日で、元に戻せません。",
  "Preparing managed setup.": "管理されたセットアップを準備中です。",
  "Preparing sign-in.": "サインインを準備中です。",
  "Profiles separate cookies and logins. Incognito data is cleared when the app closes. Agents start every tab signed out unless you choose a profile for them.":
    "プロファイルごとに Cookie とログインが分かれます。シークレットモードのデータはアプリを閉じると消去されます。プロファイルを選ばない限り、エージェントは各タブをサインアウトした状態で開きます。",
  "Prompt sent to the agent": "エージェントに送るプロンプト",
  "Provider setup is read-only.": "プロバイダーの設定は読み取り専用です。",
  "Pushes each sync to origin under refs/specwithcode/handoff, including uncommitted and untracked files. Moves don't need it. Your branches are never pushed.":
    "各同期を origin の refs/specwithcode/handoff にプッシュします。未コミットや未追跡のファイルも含みます。移動には不要です。あなたのブランチがプッシュされることはありません。",
  Query: "クエリ",
  "Show Cursor plan limits and history by reading this machine's Cursor sign-in. Cursor has no public usage API, so this stays off until you turn it on.":
    "このマシンの Cursor のサインイン情報を読み取り、Cursor のプランの上限と履歴を表示します。Cursor には公開の使用量 API がないため、オンにするまではオフのままです。",
  "Turn on Cursor account usage?": "Cursor アカウントの使用量をオンにしますか？",
  "Cursor has no public usage API. The app reads your Cursor sign-in and calls Cursor's private endpoints, which Cursor says breaks its terms and can get your account banned.":
    "Cursor には公開の使用量 API がありません。アプリはあなたの Cursor のサインイン情報を読み取り、Cursor の非公開エンドポイントを呼び出します。Cursor はこれが利用規約違反であり、アカウント停止につながる可能性があるとしています。",
  "Reconnect this device to set up its provider, or select another device.":
    "このデバイスを再接続してプロバイダーを設定するか、別のデバイスを選んでください。",
  "Refresh provider status, versions, and models in the background. Set to 0 to disable.":
    "プロバイダーの状態、バージョン、モデルをバックグラウンドで更新します。0 にすると無効になります。",
  "Remove recognized agent credit lines from GitHub merge and squash messages, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.":
    "GitHub のマージやスカッシュのメッセージから、認識したエージェントのクレジット行を削除します。人間の共同作成者は残します。自動マージも対象です。マージキュー、スタックのマージ、既存のコミットは対象外です。",
  "Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.":
    "アクティブまたはアーカイブ済みのスレッドを削除したとき、使われていないワークツリーを削除します。ローカルの変更があるワークツリーは残ります。",
  Rename: "名前を変更",
  "Require a second click on the inline archive action before a thread is archived.":
    "スレッドをアーカイブする前に、インラインのアーカイブ操作をもう一度クリックするよう求めます。",
  "Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active.":
    "関連するすべてのプルリクエストがマージされ、最新のターンが配信の証拠（プッシュ、マージ、デプロイ、検証）を記録したときにだけ完了にします。マージだけ、または証拠が不明な場合、スレッドはアクティブのままです。",
  "Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again.":
    "会話をスクロールすると、既存スレッドの入力欄を 1 行にたたみます。入力欄にフォーカスするか入力を始めると元に戻ります。",
  "Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode.":
    "Build/Plan、/plan、/default、Shift+Tab を復活させます。「オフ」はビルドモードを使います。",
  "Restore per-project thread trees instead of the default flat sidebar.":
    "既定のフラットなサイドバーの代わりに、プロジェクトごとのスレッドツリーを復活させます。",
  "Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats.":
    "プロジェクトとチャットの代わりに、固定とスヌーズのある「プロジェクト」タブと「最近」タブを復活させます。",
  "Resume agent-owned conversations as SpecWithCode threads.":
    "エージェントが所有する会話を SpecWithCode のスレッドとして再開します。",
  "Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation.":
    "使用量の上限で止まったスレッドを、報告されたリセット時刻に再開します。各スレッドで予定された続行を取り消せます。",
  "Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.":
    "選択した WSL ディストリビューションを Windows と並行して実行します。プロジェクトは現在のファイルシステムに残ります。",
  "Selected by SpecWithCode.": "SpecWithCode が選択します。",
  "Set how fast panels open and close.": "パネルが開閉する速さを設定します。",
  "Set how wide messages and the composer can grow on large screens.":
    "大きな画面でメッセージと入力欄が広がる最大幅を設定します。",
  "Set whether the diff panel ignores whitespace-only edits by default.":
    "差分パネルで空白だけの変更を既定で無視するかを設定します。",
  "Shared Codex config, sessions, and state.": "共有の Codex 設定、セッション、状態です。",
  "Show Percy, your personal assistant, in the sidebar and command palette. Off hides it without deleting its chats.":
    "パーソナルアシスタント Percy をサイドバーとコマンドパレットに表示します。「オフ」にするとチャットを削除せずに非表示にします。",
  "Show a gentle cue on the captured window.":
    "キャプチャしたウィンドウに控えめな合図を表示します。",
  "Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.":
    "このアプリにフォーカスがあるとき、別のスレッドが終了、失敗、または入力や承認を必要としたらトーストを表示します。",
  "Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.":
    "差分を縦に並べるか横に並べて表示します。差分ツールバーの切り替えでも変更できます。",
  "Show formatted Markdown as you type.": "入力中に Markdown を整形して表示します。",
  "Show pressed keys and shortcuts in new recordings. Password fields are excluded.":
    "新しい録画で、押したキーとショートカットを表示します。パスワード欄は除外されます。",
  "Show the floating preview when an agent opens a browser or device unless the agent says otherwise.":
    "エージェントがブラウザーやデバイスを開いたとき、エージェントが別の指定をしない限りフローティングプレビューを表示します。",
  "Shown for this project group in the sidebar and thread lists.":
    "サイドバーとスレッド一覧で、このプロジェクトグループに表示されます。",
  "Shown in the provider list and model picker.": "プロバイダー一覧とモデル選択に表示されます。",
  "Shown in the provider list, the model picker and Limits.":
    "プロバイダー一覧、モデル選択、上限に表示されます。",
  "Shows context window usage as a circular indicator in the composer, with where the conversation compacts.":
    "コンテキストウィンドウの使用量を入力欄の円形インジケーターで表示し、会話が圧縮される位置も示します。",
  "Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake.":
    "使用量の上限で止まったスレッドを、報告されたリセット時刻までスヌーズします。自動再開と組み合わせると、スヌーズ明けに続行します。",
  "Source Control Providers": "ソース管理プロバイダー",
  "Start with files expanded or collapsed when opening diffs or a pull request's Code tab.":
    "差分やプルリクエストの「コード」タブを開いたとき、ファイルを展開した状態か折りたたんだ状態で始めます。",
  "Subscription usage is what Auto spends by default. Providers billed per token (API credits) are left out unless allowed here, and only up to the tier you pick. Auto never adds a key, signs in or buys credits.":
    "自動選択は既定でサブスクリプションの使用量を使います。トークン課金のプロバイダー（API クレジット）は、ここで許可しない限り使わず、許可しても選んだティアまでです。自動選択がキーを追加したり、サインインしたり、クレジットを購入したりすることはありません。",
  "Switches the hosted app release channel.": "ホスト版アプリのリリースチャンネルを切り替えます。",
  "System default follows your browser or OS clock preference.":
    "「システムの既定」はブラウザーまたは OS の時計の設定に従います。",
  "Tab size for you and agents. Fill fits the panel; other sizes show the device toolbar.":
    "あなたとエージェントが使うタブのサイズです。「フィット」はパネルに合わせ、ほかのサイズではデバイスツールバーを表示します。",
  "Terminal output, independent from code blocks and diffs.":
    "ターミナルの出力です。コードブロックや差分とは別です。",
  "The cheapest tier each kind of task may use. Code, review, design and final animation never go below Standard; other work stays on Frontier. Unclear tasks keep their usual model.":
    "タスクの種類ごとに使える最も安いティアです。コード、レビュー、デザイン、最終的なアニメーションは Standard より下になりません。そのほかの作業は Frontier のままです。不明確なタスクはいつものモデルを使います。",
  "The color scheme pages are told to prefer. System follows your OS setting.":
    "ページに優先させるカラースキームです。「システム」は OS の設定に従います。",
  "The regular model does everyday work; the frontier model runs when the strongest one is asked for, such as a review at frontier depth.":
    "通常モデルは日常の作業を行い、最先端モデルは最も強いモデルが求められたとき（最先端の深さでのレビューなど）に動きます。",
  "Then running work is stopped for the update, the app restarts, and running and queued threads continue after it.":
    "その後、実行中の作業はアップデートのために停止し、アプリが再起動して、実行中とキュー内のスレッドは再起動後に続行します。",
  "This routine no longer exists or is outside the selected project scope.":
    "このルーティンはもう存在しないか、選択したプロジェクトの範囲外です。",
  "Try again in a moment.": "少し待ってからもう一度お試しください。",
  "Update this environment to manage Antigravity.":
    "Antigravity を管理するには、この環境を更新してください。",
  "Use the repository's template for change request descriptions when available.":
    "リポジトリにテンプレートがあれば、変更リクエストの説明に使います。",
  "Use thinner grayscale text smoothing instead of the macOS default.":
    "macOS の既定の代わりに、より細いグレースケールのテキストスムージングを使います。",
  "Used for thread titles and other generated text on connected devices with this provider. Source control can override it.":
    "このプロバイダーを使う接続済みデバイスで、スレッドのタイトルなどの生成テキストに使います。ソース管理で上書きできます。",
  "Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.":
    "CURSOR_API_KEY を使用しています。ブラウザーでのサインインを使うには、このプロバイダーの環境から削除してください。",
  "WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.":
    "WSL を利用できないため、代わりに Windows で実行しています。この設定を解除するには WSL をオフにしてください。",
  "When a model later in a lane has much of its subscription quota left and that quota resets soon (the 5-hour window within 90 minutes, the weekly within a day), the worker starts there instead, so the first model keeps its own quota. It only picks models already in the lane, and only from quota windows a subscription reports.":
    "レーンの後ろにあるモデルのサブスクリプションのクォータが多く残っていて、そのクォータがまもなくリセットされる（5 時間枠なら 90 分以内、週単位なら 1 日以内）場合、ワーカーはそこから始め、最初のモデルが自分のクォータを温存できるようにします。選ぶのはレーンにすでにあるモデルだけで、サブスクリプションが報告するクォータ枠だけを基準にします。",
  "When a project has more chats than this, the oldest finished ones are archived. History stays available, and Unarchive brings a chat back. Running, waiting, pinned or recently active chats are never archived.":
    "プロジェクトのチャットがこの数を超えると、完了した古いものからアーカイブします。履歴は引き続き参照でき、「アーカイブを解除」でチャットを戻せます。実行中、待機中、固定、最近アクティブなチャットはアーカイブされません。",
  "When a thread Auto moved fails for a reason a stronger model may fix, it continues once, in the same thread, on the model it would have used without Auto. A delegated task reports its failure to the thread that started it, which may retry it once on that model. Usage limits are left to the fallback rules above.":
    "自動選択で移動したスレッドが、より強いモデルなら解決できそうな理由で失敗した場合、同じスレッドで、自動選択がなければ使っていたモデルで 1 回だけ続行します。委任されたタスクは、開始したスレッドに失敗を報告し、そのスレッドはそのモデルで 1 回再試行できます。使用量の上限は上のフォールバックのルールに任せます。",
  "Where chat and terminal links open. ⌘/Ctrl-click skips the in-app browser.":
    "チャットとターミナルのリンクを開く場所です。⌘/Ctrl クリックでアプリ内ブラウザーを使わずに開きます。",
  "Which of each provider's models reviews while the reviewer order is empty. A frontier model is slower and uses more of the plan; set the models under Regular and frontier models.":
    "レビュアーの順序が空のとき、各プロバイダーのどのモデルがレビューするかです。最先端モデルは遅く、プランの使用量も多くなります。モデルは「通常モデルと最先端モデル」で設定します。",
  "Which skills each agent loads in this folder, with vskill versions and drift.":
    "このフォルダーで各エージェントが読み込むスキルと、vskill のバージョンや差異です。",
  "Wrap long lines in code blocks, diffs, and file previews by default.":
    "既定で、コードブロック、差分、ファイルプレビューの長い行を折り返します。",
  "Save usage": "使用量を節約",
  Balanced: "バランス",
  "Best model always": "常に最高のモデル",
  Disabled: "無効",
  "On request": "リクエスト時",
  Automatic: "自動",
  Mixed: "混在",
  Add: "追加",
  "Add custom model": "カスタムモデルを追加",
  "Add to favorites": "お気に入りに追加",
  "Add variable": "変数を追加",
  "Add {name} to favorites": "{name} をお気に入りに追加",
  All: "すべて",
  "All connected machines": "接続中のすべてのマシン",
  Authenticated: "認証済み",
  "Authenticated · {account}": "認証済み · {account}",
  Available: "利用可能",
  "CLI not detected on PATH.": "PATH に CLI が見つかりません。",
  Cancel: "キャンセル",
  "Checking provider status": "プロバイダーの状態を確認中",
  "Clear {name}": "{name} をクリア",
  "Custom models are always shown in the picker": "カスタムモデルは常に選択肢に表示されます",
  "Custom models: {reach}.": "カスタムモデル：{reach}。",
  "Disable all": "すべて無効にする",
  "Edit name and options": "名前とオプションを編集",
  "Edit {name}": "{name} を編集",
  "Enable all": "すべて有効にする",
  "Enable {name}": "{name} を有効にする",
  "Enter a model slug.": "モデルのスラッグを入力してください。",
  Favorites: "お気に入り",
  "Filter models": "モデルを絞り込む",
  "Model ID": "モデル ID",
  "Stars and arrows arrange the model picker only. The model that takes over at a usage limit is set in Fallback order and Model tiers.":
    "星と矢印はモデル選択の並び順だけを変えます。使用上限に達したときに引き継ぐモデルは、「フォールバックの順序」と「モデルのティア」で設定します。",
  "For a model this list does not show yet. Type the exact ID the provider accepts; it is sent as typed.":
    "この一覧にまだないモデル用です。プロバイダーが受け付ける正確な ID を入力してください。入力どおりに送信されます。",
  "Hidden from picker": "選択肢に表示しない",
  "Model slugs must be {max} characters or less.":
    "モデルのスラッグは {max} 文字以内にしてください。",
  "Move down": "下へ移動",
  "Move up": "上へ移動",
  "Move {name} down": "{name} を下へ移動",
  "Move {name} up": "{name} を上へ移動",
  "Needs attention": "対応が必要",
  "No models match.": "一致するモデルはありません。",
  "No models reported for this provider yet.":
    "このプロバイダーからはまだモデルが報告されていません。",
  "Not authenticated": "未認証",
  "Not authenticated · {account}": "未認証 · {account}",
  "Not found": "見つかりません",
  "Remove custom model": "カスタムモデルを削除",
  "Remove from favorites": "お気に入りから削除",
  "Remove {name}": "{name} を削除",
  "Remove {name} from favorites": "{name} をお気に入りから削除",
  "SDK access and billing": "SDK のアクセスと料金",
  "Select {name}": "{name} を選択",
  "Show {name} in the model picker": "{name} をモデル選択に表示",
  "Shown in picker": "選択肢に表示",
  "Stored secret - enter a new value to replace":
    "シークレットは保存済みです。置き換えるには新しい値を入力してください",
  "That custom model is already saved.": "そのカスタムモデルはすでに保存されています。",
  "That model is already built in.": "そのモデルはすでに組み込まれています。",
  "The provider failed its startup checks.": "プロバイダーが起動時のチェックに失敗しました。",
  "This device": "このデバイス",
  "This machine: {name}": "このマシン：{name}",
  "This project": "このプロジェクト",
  "This provider is installed but disabled for new sessions in SpecWithCode.":
    "このプロバイダーはインストール済みですが、SpecWithCode の新しいセッションでは無効になっています。",
  Unavailable: "利用不可",
  "Waiting for the server to report installation and authentication details.":
    "サーバーからインストールと認証の情報が届くのを待っています。",
  "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.":
    "このマシンでは Grok Build (Cursor account) がオフのため、アカウントのモデル検出は行われていません。有効にしてセットアップを完了すると、利用可能なモデルを確認できます。",
  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.":
    "{reach}：お気に入り、表示、並び順。これらの設定はプロバイダーのインスタンス ID に従い、ほかのマシンの対応する既定スロットにも適用されます。",
  "{name} cleared because the server address changed. Enter it again to use it there.":
    "サーバーのアドレスが変わったため、{name} をクリアしました。そこで使うにはもう一度入力してください。",
  "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.":
    "Cursor の Agent SDK を使い、エージェントループはローカルで、推論はホスト側で実行します。Cursor アカウントでサインインするか、API キーを使ってください。SDK の利用には Cursor の有料プランが必要な場合があります。モデルと使用量はアカウントによって異なります。",
  "Cursor API key": "Cursor API キー",
  "Optional. Overrides browser sign-in for this provider.":
    "任意。このプロバイダーのブラウザーでのサインインより優先されます。",
  "Paste API key": "API キーを貼り付け",
  "Meta API key": "Meta API キー",
  "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.":
    "任意の従量課金ルートです。Wonder Full ではネイティブのサブスクリプションでのサインインが必要です。",
  "The provider is installed, but the server could not fully verify it.":
    "プロバイダーはインストールされていますが、サーバーで完全には確認できませんでした。",
  "Actions for {name}": "{name} の操作",
  "Add project": "プロジェクトを追加",
  "All machines": "すべてのマシン",
  "Archive project": "プロジェクトをアーカイブ",
  "Archived chats": "アーカイブ済みのチャット",
  "Archived projects": "アーカイブ済みのプロジェクト",
  "Automated projects": "自動作成のプロジェクト",
  "Chat name": "チャット名",
  Chats: "チャット",
  "Choose an available machine before starting a new chat.":
    "新しいチャットを始める前に、利用できるマシンを選んでください。",
  "Could not archive this chat": "このチャットをアーカイブできませんでした",
  "Could not change notifications for {name}": "{name} の通知を変更できませんでした",
  "Could not move {name}": "{name} を移動できませんでした",
  "Could not rename the project. Try again.":
    "プロジェクト名を変更できませんでした。もう一度お試しください。",
  "Could not rename this chat. Try again.":
    "チャット名を変更できませんでした。もう一度お試しください。",
  "Could not reopen this chat": "このチャットを再開できませんでした",
  "Could not resolve this chat": "このチャットを解決済みにできませんでした",
  Design: "デザイン",
  Designs: "デザイン",
  "Drop here to pin": "ここにドロップしてピン留め",
  "Filter and sort chats": "チャットの絞り込みと並べ替え",
  "Filter and sort chats, filter active": "チャットの絞り込みと並べ替え（絞り込み中）",
  "Its machine": "そのマシン",
  Machine: "マシン",
  "Move to project…": "プロジェクトに移動…",
  "Chat settings": "チャットの設定",
  "New chat": "新しいチャット",
  "New project": "新しいプロジェクト",
  "No chats on {machine} match this filter.":
    "{machine} にはこの条件に一致するチャットがありません。",
  "No project": "プロジェクトなし",
  "Not the same project": "同じプロジェクトではない",
  Notifications: "通知",
  "Notifications off": "通知オフ",
  "On {machine}": "{machine} 上",
  Open: "開く",
  Overview: "概要",
  "Pin project": "プロジェクトをピン留め",
  Pinned: "ピン留め済み",
  "Project machine unavailable": "プロジェクトのマシンを利用できません",
  "Project name": "プロジェクト名",
  Projects: "プロジェクト",
  "Rename project": "プロジェクト名を変更",
  Reopen: "再開",
  "Reset to defaults": "既定に戻す",
  Resolve: "解決済みにする",
  "Restore project": "プロジェクトを復元",
  Review: "確認",
  "Set up": "設定する",
  "Show all": "すべて表示",
  "Show fewer": "表示を減らす",
  "Show more": "さらに表示",
  "Show {count} more": "さらに {count} 件表示",
  "Showing chats on {machine}. Show all machines":
    "{machine} のチャットを表示中。すべてのマシンを表示",
  "Unpin project": "ピン留めを外す",
  "Untitled chat": "無題のチャット",
  "Could not archive {name}": "{name} をアーカイブできませんでした",
  "Could not restore {name}": "{name} を復元できませんでした",
  "No chats yet. Threads agents started are on their project page.":
    "まだチャットはありません。エージェントが始めたスレッドは各プロジェクトのページにあります。",
  "No chats yet.": "まだチャットはありません。",
  "No chats match this filter.": "この条件に一致するチャットはありません。",
  Today: "今日",
  Yesterday: "昨日",
  "Previous 7 days": "過去 7 日間",
  "Previous 30 days": "過去 30 日間",
  Older: "それ以前",
  "All chats": "すべてのチャット",
  "Needs you": "対応待ち",
  Working: "作業中",
  Offline: "オフライン",
  Idle: "待機中",
  Resolved: "解決済み",
  Status: "状態",
  "Last activity": "最終アクティビティ",
  "Agent threads": "エージェントのスレッド",
  "Group by": "グループ化",
  "Sort by": "並べ替え",
  Active: "アクティブ",
  "Any time": "すべての期間",
  "Last day": "過去 1 日",
  "Last 7 days": "過去 7 日間",
  "Last 30 days": "過去 30 日間",
  Hide: "非表示",
  Show: "表示",
  Date: "日付",
  None: "なし",
  "Date created": "作成日",
  Name: "名前",
  "Waiting for background work": "バックグラウンド処理を待機中",
  "Run failed": "実行に失敗",
  "Status unknown": "状態不明",
  "fallback for {model} ({reason})": "{model} の代替（{reason}）",
  "saved model {model}": "保存済みのモデル {model}",
  "{machine} can't be reached": "{machine} に接続できません",
  "runs on {machine}": "{machine} で実行",
  "Add an MCP server": "MCP サーバーを追加",
  "Server name": "サーバー名",
  search: "検索",
  "How the tool reaches the server": "ツールからサーバーへの接続方法",
  Command: "コマンド",
  npx: "npx",
  "Arguments, one per line": "引数（1 行に 1 つ）",
  "Environment, KEY=value per line": "環境変数（1 行に KEY=value）",
  "Headers, Name: value per line": "ヘッダー（1 行に Name: value）",
  "Add it to": "追加先",
  "Checking…": "確認しています…",
  Preview: "プレビュー",
  "Review the change": "変更を確認",
  "A backup is kept, so you can undo this. Tools pick the change up when they next start.":
    "バックアップが残るので元に戻せます。ツールは次回の起動時に変更を読み込みます。",
  "Saving…": "保存しています…",
  Save: "保存",
  Copied: "コピーしました",
  "Copy location": "場所をコピー",
  "Set by this project's settings": "このプロジェクトの設定で指定",
  "Managed in your ChatGPT account": "ChatGPT アカウントで管理",
  "Close details": "詳細を閉じる",
  Source: "ソース",
  Transport: "トランスポート",
  "Access owner": "アクセスの管理者",
  "{value} manages native access": "{value} がネイティブのアクセスを管理",
  Session: "セッション",
  "Not checked": "未確認",
  "Other declarations": "その他の宣言",
  "Not declared in any tool shown.": "表示中のどのツールにも宣言されていません。",
  "Project trust, account permissions and runtime policy may prevent use. SpecWithCode project grants apply only to SpecWithCode-managed calls.":
    "プロジェクトの信頼設定、アカウントの権限、実行時のポリシーによって使えない場合があります。SpecWithCode のプロジェクト権限は、SpecWithCode が管理する呼び出しにのみ適用されます。",
  "Some sources could not be inspected: {value}. Results are incomplete.":
    "一部のソースを確認できませんでした: {value}。結果は不完全です。",
  "Connection limit reached. Results are incomplete.":
    "接続数の上限に達しました。結果は不完全です。",
  "No declarations could be confirmed.": "確認できた宣言はありません。",
  "No MCP declarations found in the inspected configuration files.":
    "確認した設定ファイルに MCP の宣言は見つかりませんでした。",
  "Search servers, plugins, folders": "サーバー、プラグイン、フォルダーを検索",
  "Search connections": "接続を検索",
  "Filter by AI tool": "AI ツールで絞り込み",
  "Show tools": "ツールを表示",
  "Filter by status": "状態で絞り込み",
  "Show servers": "サーバーを表示",
  Density: "表示密度",
  Compact: "コンパクト",
  Detailed: "詳細",
  "No connections match these filters.{button}": "条件に一致する接続はありません。{button}",
  "Clear filters": "絞り込みを解除",
  "Status legend": "状態の凡例",
  "Configured MCP connections by AI tool": "AI ツールごとに設定された MCP 接続",
  Server: "サーバー",
  "Showing {length} of {length2} servers. {button}":
    "{length2} 件中 {length} 件のサーバーを表示中。{button}",
  "Plugins · {length}": "プラグイン · {length}",
  " · From your ChatGPT account": " · ChatGPT アカウントから",
  "About this list: sources and limits": "この一覧について: ソースと制限",
  "{value} Enabled means the entry is turned on in its file; sign-in and session availability are not checked.":
    "{value} 「有効」は、そのエントリがファイル内で有効になっていることを意味します。サインインやセッションの利用可否は確認しません。",
  "{value}Plugins count only when enabled. Changes go to user files only, each previewed first and backed up so it can be undone. Copy location copies the file and key, never the command, URL or secrets. Cached Codex account apps are listed; their current account access is not checked. Account connectors without a local declaration or cache are not listed. Managed settings, ancestor configurations and alternate client profiles are not inventoried. Matching names do not prove matching servers or accounts.":
    "{value}プラグインは有効な場合のみ数えます。変更はユーザーファイルにのみ書き込まれ、それぞれ事前にプレビューされ、元に戻せるようバックアップされます。「場所をコピー」はファイルとキーをコピーし、コマンド、URL、シークレットは決してコピーしません。キャッシュされた Codex アカウント アプリは一覧に表示されますが、現在のアカウント アクセスは確認しません。ローカルの宣言やキャッシュがないアカウント コネクターは表示されません。管理された設定、上位フォルダーの設定、別のクライアント プロファイルは対象外です。名前が一致しても、サーバーやアカウントが同じとは限りません。",
  "Scanned {value} · Running sessions may keep their previous configuration":
    "スキャン: {value} · 実行中のセッションは以前の設定のままの場合があります",
  "Configuration on this machine. Loaded instructions, runtime tools and sign-in are not checked. Other machines keep their own configuration.":
    "このマシンの設定です。読み込まれた指示、実行時のツール、サインインは確認しません。他のマシンにはそれぞれの設定があります。",
  "Account app cached": "アカウント アプリ (キャッシュ)",
  "Skills enabled": "スキル有効",
  "Skills disabled": "スキル無効",
  "Enabled in config": "設定で有効",
  "Disabled in config": "設定で無効",
  "{value}Connect this machine to inspect its MCP configurations.":
    "{value}このマシンを接続すると MCP の設定を確認できます。",
  "Filesystem read access is required to inspect configurations on this machine.":
    "このマシンの設定を確認するには、ファイルシステムの読み取り権限が必要です。",
  "Scanning…": "スキャンしています…",
  "Refresh configurations": "設定を更新",
  "Could not inspect connections. {error}": "接続を確認できませんでした。{error}",
  "Undoing…": "元に戻しています…",
  Undo: "元に戻す",
  "Reading native configurations…": "ネイティブの設定を読み込んでいます…",
  "Rename…": "名前を変更…",
  "Delete…": "削除…",
  Checking: "確認中",
  "Check again": "もう一度確認",
  Rescanning: "再スキャン中",
  Rescan: "再スキャン",
  "New design system": "新しいデザインシステム",
  "Search design systems": "デザインシステムを検索",
  "Search by name": "名前で検索",
  "Pending proposals": "保留中の提案",
  "Loading proposals…": "提案を読み込んでいます…",
  "No proposals are waiting for review.": "レビュー待ちの提案はありません。",
  "New: ": "新規: ",
  "Update: ": "更新: ",
  "Design systems give designs in SpecWithCode your real tokens and components. A project's systems are saved in its folder and travel with the repository; Playground systems stay on this machine.":
    "デザインシステムは、SpecWithCode のデザインに実際のトークンとコンポーネントを提供します。プロジェクトのシステムはプロジェクトのフォルダーに保存され、リポジトリと一緒に移動します。Playground のシステムはこのマシンに残ります。",
  "Loading design systems…": "デザインシステムを読み込んでいます…",
  "No design systems yet. Start one with New design system.":
    "デザインシステムはまだありません。「新しいデザインシステム」から作成してください。",
  Owner: "オーナー",
  Sources: "ソース",
  Updated: "更新日時",
  "{tokenCount} tokens · {componentCount} components":
    "{tokenCount} トークン · {componentCount} コンポーネント",
  "Loading…": "読み込んでいます…",
  "Removing…": "削除しています…",
  Remove: "削除",
  "Installing…": "インストールしています…",
  "Install / update agent": "エージェントをインストール / 更新",
  "From the ACP Registry": "ACP Registry から",
  "The ACP Registry is the public catalog of coding agents built on the Agent Client Protocol, an open standard that lets any app drive any agent. The app installs the agent you pick on this machine. {a}":
    "ACP Registry は、Agent Client Protocol で作られたコーディングエージェントの公開カタログです。Agent Client Protocol は、どのアプリからでもどのエージェントでも動かせるオープン標準です。選んだエージェントはこのマシンにインストールされます。{a}",
  "About ACP": "ACP について",
  "More agents": "その他のエージェント",
  "Search the full registry, or add an agent by ID or local command":
    "レジストリ全体を検索するか、ID またはローカルコマンドでエージェントを追加",
  "Search ACP Registry": "ACP Registry を検索",
  "Search agents…": "エージェントを検索…",
  "Enter manually": "手動で入力",
  "Local ACP command": "ローカルの ACP コマンド",
  "Searching the ACP Registry.": "ACP Registry を検索しています。",
  "Refreshing ACP Registry results.": "ACP Registry の結果を更新しています。",
  "Searching the registry...": "レジストリを検索しています...",
  "No compatible agents found": "互換性のあるエージェントが見つかりません",
  "Try a broader search.": "検索条件を広げてみてください。",
  "About {name}": "{name} について",
  Added: "追加済み",
  "Logging out": "ログアウトしています",
  "Log out": "ログアウト",
  "Project for ACP sessions": "ACP セッションのプロジェクト",
  Loading: "読み込み中",
  "List sessions": "セッションを一覧表示",
  Refresh: "更新",
  Imported: "インポート済み",
  Importing: "インポート中",
  Import: "インポート",
  Deleting: "削除中",
  Delete: "削除",
  "Load more": "さらに読み込む",
  "Agent providers": "エージェントのプロバイダー",
  "Configure non-secret routing. Headers are write-only.":
    "シークレットを含まないルーティングを設定します。ヘッダーは書き込み専用です。",
  "List providers": "プロバイダーを一覧表示",
  "Project for ACP providers": "ACP プロバイダーのプロジェクト",
  Configured: "設定済み",
  " · Required": " · 必須",
  Saving: "保存中",
  Disable: "無効にする",
  "active chat limit": "アクティブなチャットの上限",
  "{DEFAULT_CAP} chats": "{DEFAULT_CAP} 件のチャット",
  Custom: "カスタム",
  "No limit": "上限なし",
  "{input} chats": "{input} 件のチャット",
  "Active chats to keep": "保持するアクティブなチャット",
  "Add an API account": "API アカウントを追加",
  "Turns on this account are billed per token to its credits at API prices, not to your subscription. Create the key in the {console}. Add one account per key; when one runs out of credits, a stopped thread can continue on the next.":
    "このアカウントでのターンは、サブスクリプションではなく、そのクレジットから API 料金でトークン単位に課金されます。キーは {console} で作成してください。キーごとに 1 つのアカウントを追加します。あるアカウントのクレジットが尽きたら、停止したスレッドは次のアカウントで続行できます。",
  "API key": "API キー",
  "Workspace ID (optional)": "ワークスペース ID（任意）",
  "A workspace ID starts with wrkspc_.": "ワークスペース ID は wrkspc_ で始まります。",
  "Needed for a key that is not scoped to a workspace (user keys, sk-ant-usr…). Copy it from Settings → Workspaces in the Claude Console.":
    "ワークスペースに限定されていないキー（ユーザーキー、sk-ant-usr…）では必要です。Claude Console の Settings → Workspaces からコピーしてください。",
  "Name (optional)": "名前（任意）",
  "This device cannot change providers on that machine.":
    "このデバイスからは、そのマシンのプロバイダーを変更できません。",
  "Adding…": "追加しています…",
  "Add account": "アカウントを追加",
  "Add Claude account": "Claude アカウントを追加",
  "Copy command": "コマンドをコピー",
  "Check sign-in": "サインインを確認",
  "e.g. Work or Marketing": "例: 仕事、マーケティング",
  Done: "完了",
  "Finish later": "後で完了する",
  "Adding account…": "アカウントを追加しています…",
  Continue: "続ける",
  "Add ChatGPT account": "ChatGPT アカウントを追加",
  "e.g. Personal or Work": "例: 個人、仕事",
  "Add an account or configure a provider on {environmentLabel}.":
    "{environmentLabel} にアカウントを追加するか、プロバイダーを設定します。",
  "Built-in providers": "組み込みプロバイダー",
  "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.":
    "Grok Build CLI は {environmentLabel} にすでにある grok CLI を実行します。CLI がない場合は、下のレジストリ エージェント Grok Build を追加してください。専用のコピーをインストールします。",
  "How to connect": "接続方法",
  "Grok Build CLI": "Grok Build CLI",
  "Cursor account (SDK)": "Cursor アカウント (SDK)",
  "Runs the grok command on this machine, with its own sign-in or an xAI API key.":
    "このマシンで grok コマンドを実行します。独自のサインインまたは xAI の API キーを使います。",
  "For a Cursor plan or a Cursor API key. Uses the Cursor SDK; no CLI needed.":
    "Cursor のプランまたは Cursor の API キー向け。Cursor SDK を使うため、CLI は不要です。",
  "Enter an official registry ID and any local executable or auth override.":
    "公式のレジストリ ID と、必要ならローカルの実行ファイルや認証の上書きを入力してください。",
  "Search registry": "レジストリを検索",
  Docs: "ドキュメント",
  Label: "ラベル",
  "Shown in the provider list.": "プロバイダーの一覧に表示されます。",
  "e.g. Work": "例: 仕事",
  "Instance ID": "インスタンス ID",
  "Letters, digits, '-', or '_'.": "英字、数字、「-」、「_」。",
  "This driver has no required configuration. You can add the instance now.":
    "このドライバーに必須の設定はありません。今すぐインスタンスを追加できます。",
  Back: "戻る",
  "Configure manually": "手動で設定",
  "{claudeAI}Add Claude account": "{claudeAI}Claude アカウントを追加",
  Next: "次へ",
  "Continue to sign-in": "サインインに進む",
  "Add instance": "インスタンスを追加",
  "Add a CLIProxyAPI usage hub": "CLIProxyAPI の使用量ハブを追加",
  "Read Codex account quotas on {environmentLabel}. Claude accounts are skipped. This does not connect chat models or sign in an agent. The key stays on that server.":
    "{environmentLabel} で Codex アカウントのクォータを読み取ります。Claude アカウントはスキップされます。チャットモデルの接続やエージェントのサインインは行いません。キーはそのサーバーに残ります。",
  "Hub URL": "ハブの URL",
  "Management key": "管理キー",
  "Label (optional)": "ラベル（任意）",
  "Defaults to the hub's host name": "既定はハブのホスト名",
  "Add hub": "ハブを追加",
  "automatic review": "自動レビュー",
  "review depth": "レビューの深さ",
  "Tried top to bottom; the first ready model outside the author's family reviews.{policyTooltip}":
    "上から順に試し、作成者と別系統で最初に準備できたモデルがレビューします。{policyTooltip}",
  "reviewer order": "レビュアーの順序",
  "No providers available": "利用できるプロバイダーがありません",
  Default: "既定",
  "{value}Availability follows the {button} rules.":
    "{value}利用可否は{button}のルールに従います。",
  "This project's own order; reset it to use the {button}.":
    "このプロジェクト独自の順序です。リセットすると{button}を使います。",
  "app-wide reviewer order": "アプリ全体のレビュアーの順序",
  "App-wide for this machine; a project can set its own in its settings.":
    "このマシンのアプリ全体に適用されます。プロジェクトは自身の設定で独自に指定できます。",
  "fallback order": "フォールバック順序",
  "response style": "応答スタイル",
  "Changes what coordinators, workers and threads write, for every provider. The reply button in a thread or project header sets it for that project. The Show setting only changes how much of their work is shown. New turns use the saved style.":
    "すべてのプロバイダーで、コーディネーター、ワーカー、スレッドが書く内容を変えます。スレッドやプロジェクトのヘッダーにある返信ボタンで、そのプロジェクト用に設定できます。「スレッドに表示する内容」は、作業をどれだけ表示するかだけを変えます。新しいターンは保存したスタイルを使います。",
  "Applies to Claude Code providers with native workflow support. Workers already running keep their launch settings.":
    "ネイティブのワークフローに対応した Claude Code プロバイダーに適用されます。実行中のワーカーは起動時の設定を保ちます。",
  "agent instructions": "エージェントへの指示",
  "Mixed. Enter instructions to apply to all selected targets.":
    "混在しています。選択したすべての対象に適用する指示を入力してください。",
  "Add project conventions, goals, and verification rules.":
    "プロジェクトの規約、目標、検証ルールを追加します。",
  "Add your working preferences and shared rules.": "作業の好みと共通のルールを追加します。",
  "SpecWithCode adds its own rules (response style, safety and orchestration) after these; editing or clearing this text never removes them. Native project instructions remain included. These reach every coordinator and worker on Claude Code, Codex, Grok Build, OpenCode and ACP agents, and Claude workflow workers. New sessions and resumed turns use the saved rules; running workers keep their launch context.":
    "SpecWithCode はこれらの後に独自のルール（応答スタイル、安全性、オーケストレーション）を追加します。このテキストを編集・消去しても、それらは削除されません。ネイティブのプロジェクト指示も引き続き含まれます。これらは Claude Code、Codex、Grok Build、OpenCode、ACP エージェントのすべてのコーディネーターとワーカー、そして Claude のワークフロー ワーカーに届きます。新しいセッションと再開したターンは保存したルールを使い、実行中のワーカーは起動時のコンテキストを保ちます。",
  "Effective instructions preview": "有効な指示のプレビュー",
  "Global instructions": "グローバルな指示",
  "Global instructions + project additions": "グローバルな指示 + プロジェクトの追加分",
  "Connect a selected environment to edit agent instructions.":
    "エージェントへの指示を編集するには、選択した環境を接続してください。",
  "Stored secret, enter a new value to replace":
    "シークレットは保存済みです。置き換えるには新しい値を入力してください",
  "Not set": "未設定",
  "Bitbucket sign-in method": "Bitbucket のサインイン方法",
  "Access token": "アクセストークン",
  "Atlassian account email": "Atlassian アカウントのメールアドレス",
  "API token": "API トークン",
  "Without a saved token, the server falls back to its STUDIO_BITBUCKET_* environment variables.":
    "トークンが保存されていない場合、サーバーは STUDIO_BITBUCKET_* 環境変数を使います。",
  "branch naming": "ブランチの命名",
  "branch prefix": "ブランチのプレフィックス",
  "No prefix": "プレフィックスなし",
  "The model chooses a prefix that describes the work, such as feat/add-search, fix/login-timeout, or refactor/auth.":
    "モデルが作業内容を表すプレフィックスを選びます（例: feat/add-search、fix/login-timeout、refactor/auth）。",
  "branch naming instructions": "ブランチ命名の指示",
  "Use feature/ followed by the issue ID and a short description.":
    "feature/ の後に課題 ID と短い説明を続けてください。",
  Copy: "コピー",
  "This device cannot read that machine's settings.":
    "このデバイスからは、そのマシンの設定を読み取れません。",
  "Add to Chrome": "Chrome に追加",
  "(opens the Chrome Web Store)": "（Chrome ウェブストアを開きます）",
  "Chrome Web Store link": "Chrome ウェブストアのリンク",
  "Install it in Chrome on {machine}: copy the link and open it there, in the profile agents should use.":
    "{machine} の Chrome にインストールしてください。リンクをコピーして、エージェントが使うプロファイルで開きます。",
  "This code works only in Chrome on {machine}, not in Chrome on {thisComputer}.":
    "このコードは {machine} の Chrome でのみ有効で、{thisComputer} の Chrome では使えません。",
  "Pairing code": "ペアリングコード",
  "pairing code": "ペアリングコード",
  "Reset code": "コードをリセット",
  "You are on {b}. This sets up Chrome on {b2}, a different computer; its pairing code does not work in Chrome here.":
    "現在 {b} にいます。ここでは別のコンピューター {b2} の Chrome を設定します。そのペアリングコードはこの Chrome では使えません。",
  "Set up Chrome on {thisComputer}": "{thisComputer} の Chrome を設定",
  "Every chat, project thread and Percy on {machine}, with any provider, uses the paired Chrome profile at the same time. Each works in its own tabs, in the blue SpecWithCode tab group. Threads on your other connected machines can use it too, once you allow that machine here.":
    "{machine} のすべてのチャット、プロジェクトのスレッド、Percy は、どのプロバイダーでも、ペアリング済みの Chrome プロファイルを同時に使います。それぞれ青い SpecWithCode のタブグループ内の自分のタブで作業します。ここで許可すれば、接続済みの他のマシンのスレッドも使えます。",
  "Test connection": "接続をテスト",
  Reconnect: "再接続",
  "This device can view {machine}'s Chrome but not pair or test it.":
    "このデバイスでは {machine} の Chrome を表示できますが、ペアリングやテストはできません。",
  "Reading Chrome on {machine}…": "{machine} の Chrome を読み取っています…",
  "Pair another Chrome profile": "別の Chrome プロファイルをペアリング",
  "Your other machines": "その他のマシン",
  "was declined": "拒否されました",
  "This device cannot change who may use {machine}'s Chrome.":
    "このデバイスからは、{machine} の Chrome を使えるユーザーを変更できません。",
  "Checked {value}": "確認: {value}",
  Answered: "応答あり",
  "No answer": "応答なし",
  "Use SpecWithCode Browser in Claude threads": "Claude のスレッドで SpecWithCode Browser を使う",
  "While a Chrome profile is paired with {machine}, Claude threads there start without Claude in Chrome, so agents use the profile named above instead of asking you to pick a browser. Off keeps Claude in Chrome. Applies from a thread's next message.":
    "Chrome プロファイルが {machine} とペアリングされている間、そこの Claude スレッドは Claude in Chrome なしで開始されるため、エージェントはブラウザーの選択を求めずに上記のプロファイルを使います。オフにすると Claude in Chrome を使い続けます。スレッドの次のメッセージから適用されます。",
  "A thread no longer listed": "一覧にないスレッド",
  "{span} on {machine}": "{machine} の {span}",
  "Untitled thread": "無題のスレッド",
  "Paired Chrome profiles": "ペアリング済みの Chrome プロファイル",
  "{browser} · extension {extensionVersion} · connected {value} · {value2}":
    "{browser} · 拡張機能 {extensionVersion} · 接続 {value} · {value2}",
  "Loaded by hand, so it does not update itself. Remove it in {code}, then {a} and pair it under Pair another Chrome profile, with the same name.":
    "手動で読み込まれたため、自動では更新されません。{code} で削除してから{a}、「別の Chrome プロファイルをペアリング」で同じ名前でペアリングしてください。",
  "add it from the Chrome Web Store{externalLinkIcon}{span}":
    "Chrome ウェブストアから追加{externalLinkIcon}{span}",
  "{threadLabel} · {tabs} tab · last action {value2}":
    "{threadLabel} · {tabs} タブ · 最後の操作 {value2}",
  "Recent agent actions": "最近のエージェントの操作",
  "Quit {name} to import": "インポートするには {name} を終了してください",
  "{name} is open, so its cookies can’t be read yet. Quit it, then continue.":
    "{name} が開いているため、Cookie をまだ読み取れません。終了してから続けてください。",
  "I’ve quit it": "終了しました",
  "Let SpecWithCode read {name}’s cookies": "SpecWithCode に {name} の Cookie の読み取りを許可",
  "To import cookies from {name}, SpecWithCode needs Full Disk Access. Turn it on in System Settings, then come back to finish the import — you can revoke it again once the import is done.":
    "{name} から Cookie をインポートするには、SpecWithCode にフルディスクアクセスが必要です。システム設定でオンにしてから戻り、インポートを完了してください。インポート後はまた取り消せます。",
  "Access is still required. Quit and reopen SpecWithCode if you just allowed it, then retry the import.":
    "まだアクセス権が必要です。許可したばかりなら、SpecWithCode を終了して開き直し、インポートをやり直してください。",
  "If access doesn't update after you allow it, quit and reopen SpecWithCode, then retry the import.":
    "許可してもアクセス権が更新されない場合は、SpecWithCode を終了して開き直し、インポートをやり直してください。",
  "Import from {name}": "{name} からインポート",
  "Choose which cookies to import for {destinationEnvironmentName}.":
    "{destinationEnvironmentName} にインポートする Cookie を選んでください。",
  From: "元",
  Into: "先",
  "New profile": "新しいプロファイル",
  "Created for these cookies": "これらの Cookie 用に作成",
  "Existing profile": "既存のプロファイル",
  "Importing cookies": "Cookie をインポートしています",
  "This may take a moment.": "少し時間がかかる場合があります。",
  "Importing…": "インポートしています…",
  "Checking {sourceName}": "{sourceName} を確認しています",
  "Checking Full Disk Access.": "フルディスクアクセスを確認しています。",
  "Checking whether the browser has closed.": "ブラウザーが閉じたか確認しています。",
  "Checking access…": "アクセスを確認しています…",
  "No cookies found": "Cookie が見つかりません",
  Skipped: "スキップ",
  "Couldn’t import from {name}": "{name} からインポートできませんでした",
  "Try again": "再試行",
  "link target": "リンクの開き先",
  Shortcut: "ショートカット",
  "Press your shortcut. Esc cancels.": "ショートカットを押してください。Esc でキャンセルします。",
  "Saved, but the shortcut needs attention. Check Advanced for help.":
    "保存しましたが、ショートカットに問題があります。「詳細」でヘルプを確認してください。",
  "Shortcut removed.": "ショートカットを削除しました。",
  "Review the change below to remove your shortcut.":
    "ショートカットを削除するには、下の変更を確認してください。",
  "Review the change below, then save your shortcut.":
    "下の変更を確認してから、ショートカットを保存してください。",
  "There's no capture shortcut to remove.": "削除できるキャプチャのショートカットはありません。",
  "This shortcut is already set up.": "このショートカットはすでに設定されています。",
  "Shortcut changes": "ショートカットの変更",
  "Only these changes will be saved. We'll keep a backup.":
    "保存されるのはこれらの変更だけです。バックアップを残します。",
  "Save shortcut": "ショートカットを保存",
  "Remove shortcut": "ショートカットを削除",
  "Allow SpecWithCode to read your desktop settings. You'll review any changes here before saving.":
    "SpecWithCode にデスクトップの設定の読み取りを許可してください。変更は保存前にここで確認できます。",
  "Preparing changes…": "変更を準備しています…",
  "Review changes": "変更を確認",
  "Update SpecWithCode to finish setting up your shortcut.":
    "ショートカットの設定を完了するには SpecWithCode を更新してください。",
  "Connecting to your desktop…": "デスクトップに接続しています…",
  "Restart SpecWithCode to finish connecting your shortcut.":
    "ショートカットの接続を完了するには SpecWithCode を再起動してください。",
  Troubleshooting: "トラブルシューティング",
  "Settings file": "設定ファイル",
  "SpecWithCode also reads any files included by this file.":
    "SpecWithCode はこのファイルが読み込むファイルも読み取ります。",
  "Linked to {resolvedPath}. The link will be kept.":
    "{resolvedPath} にリンクしています。リンクは維持されます。",
  "Choose a different file…": "別のファイルを選択…",
  "Remove shortcut…": "ショートカットを削除…",
  "Use your desktop's shortcut settings file. {value}":
    "デスクトップのショートカット設定ファイルを使います。{value}",
  "Backup: {backupPath}": "バックアップ: {backupPath}",
  "Manual setup": "手動設定",
  "{value} Change the keys if needed.": "{value} 必要に応じてキーを変更してください。",
  "Copy shortcut": "ショートカットをコピー",
  "Turn capture off in SpecWithCode to stop it. Remove the shortcut from {desktop} to free up the keys.":
    "停止するには SpecWithCode でキャプチャをオフにします。キーを解放するには {desktop} からショートカットを削除します。",
  "I've added the shortcut": "ショートカットを追加しました",
  "Reconnect ChatGPT": "ChatGPT に再接続",
  "On OpenAI, sign in with the account you choose here.":
    "OpenAI では、ここで選んだアカウントでサインインしてください。",
  "ChatGPT account to connect": "接続する ChatGPT アカウント",
  "Use a different account": "別のアカウントを使う",
  "Continue with ChatGPT": "ChatGPT で続ける",
  "Manage usage": "使用量を管理",
  "Your ChatGPT plan is connected": "ChatGPT プランが接続されています",
  "Eligible usage in SpecWithCode uses your ChatGPT plan. Manage your shared usage and any credit settings in ChatGPT.":
    "SpecWithCode での対象となる使用量には ChatGPT プランが使われます。共有の使用量とクレジットの設定は ChatGPT で管理してください。",
  "{providerName} on {environmentLabel}": "{environmentLabel} の {providerName}",
  "Agents publish, read dashboards and fill forms in your real Chrome, signed in as you. Pick the computer whose Chrome you are setting up: Chrome pairs only with SpecWithCode on its own computer.":
    "エージェントは、あなたとしてサインインした実際の Chrome で、投稿、ダッシュボードの閲覧、フォーム入力を行います。設定する Chrome があるコンピューターを選んでください。Chrome は同じコンピューター上の SpecWithCode とだけペアリングします。",
  "Connect a machine to set up Chrome on it.": "マシンを接続すると、そこで Chrome を設定できます。",
  "This computer": "このコンピューター",
  "Not needed with the extension above. Open only if you also use Anthropic's Claude in Chrome extension on {machine}.":
    "上の拡張機能があれば不要です。{machine} で Anthropic の Claude in Chrome 拡張機能も使っている場合だけ開いてください。",
  "Claude in Chrome on {machine}": "{machine} の Claude in Chrome",
  "Checked {value}{value2}": "確認: {value}{value2}",
  "Chrome on {machine} now shows Connect in the extension. Press it in the {AGENT_CHROME_PROFILE} profile. Waiting up to 2 minutes.":
    "{machine} の Chrome の拡張機能に Connect が表示されました。{AGENT_CHROME_PROFILE} プロファイルで押してください。最大 2 分間待機します。",
  "This device can view {machine}'s Chrome but not test it.":
    "このデバイスでは {machine} の Chrome を表示できますが、テストはできません。",
  "Connected browsers": "接続済みのブラウザー",
  " · in use": " · 使用中",
  "How each provider reaches Chrome": "各プロバイダーから Chrome への接続方法",
  "Let {names} share Claude's browser": "{names} が Claude のブラウザーを共有できるようにする",
  "Add this entry to the provider's MCP settings on this machine, then start a new thread. It uses the same extension and the same Chrome profile.":
    "このマシンのプロバイダーの MCP 設定にこのエントリを追加してから、新しいスレッドを開始してください。同じ拡張機能と同じ Chrome プロファイルを使います。",
  "Set up Claude in Chrome": "Claude in Chrome を設定",
  "Signed in as {redactedSensitiveText}.": "{redactedSensitiveText} としてサインイン中。",
  "Checking your Codex CLI...": "Codex CLI を確認しています...",
  "Code with your ChatGPT subscription.": "ChatGPT のサブスクリプションでコーディングします。",
  Ready: "準備完了",
  "Use existing CLI": "既存の CLI を使う",
  "Open sign-in page": "サインインページを開く",
  "Finishing sign-in...": "サインインを完了しています...",
  "Retry connection": "接続を再試行",
  "Open ChatGPT sign-in": "ChatGPT のサインインを開く",
  "Signing in...": "サインインしています...",
  "If sign-in doesn't return to SpecWithCode, paste the URL from the final localhost page.":
    "サインイン後に SpecWithCode に戻らない場合は、最後の localhost ページの URL を貼り付けてください。",
  "ChatGPT sign-in redirect URL": "ChatGPT サインインのリダイレクト URL",
  "Paste the URL from the sign-in tab": "サインインのタブの URL を貼り付け",
  Connect: "接続",
  "Try sign-in in your browser": "ブラウザーでサインインを試す",
  "Other ways to connect": "その他の接続方法",
  "Use SpecWithCode desktop for automatic return":
    "自動で戻るには SpecWithCode デスクトップ版を使う",
  "Having trouble signing in?": "サインインできませんか？",
  "Connected to ChatGPT.": "ChatGPT に接続しました。",
  "Setting up...": "設定しています...",
  "Reconnect account": "アカウントに再接続",
  "Codex setup": "Codex の設定",
  "Change account": "アカウントを変更",
  Disconnect: "接続を解除",
  "Could not read Codex setup status. Reconnect and try again.":
    "Codex の設定状態を読み取れませんでした。再接続してもう一度お試しください。",
  "Codex binary path": "Codex のバイナリのパス",
  "Could not read runtime path": "ランタイムのパスを読み取れませんでした",
  "Not installed": "未インストール",
  "Codex home path": "Codex のホームのパス",
  "Codex shadow home path": "Codex のシャドウホームのパス",
  "Not used": "未使用",
  "Sign in to SpecWithCode Connect": "SpecWithCode Connect にサインイン",
  "Use SpecWithCode Connect": "SpecWithCode Connect を使う",
  "Retrying…": "再試行しています…",
  "Retry now": "今すぐ再試行",
  "Show less": "表示を減らす",
  "Connect a machine to see its MCP servers.": "マシンを接続すると MCP サーバーを確認できます。",
  "Granted scopes": "付与された権限",
  "Pairing link scopes": "ペアリングリンクの権限",
  "Create a new link to share from this client.":
    "このクライアントから共有する新しいリンクを作成します。",
  "No address another machine can open yet. Turn on SpecWithCode Connect, Tailscale HTTPS or Network access above for a shareable link, or copy the code and enter it with this machine's address.":
    "他のマシンが開けるアドレスがまだありません。共有できるリンクを作るには、上で SpecWithCode Connect、Tailscale HTTPS、またはネットワークアクセスをオンにするか、コードをコピーしてこのマシンのアドレスと一緒に入力してください。",
  Share: "共有",
  "Copy code": "コードをコピー",
  "Show link": "リンクを表示",
  "Show code": "コードを表示",
  "Hosted app pairing link": "ホスト版アプリのペアリングリンク",
  "Pairing link": "ペアリングリンク",
  "Clipboard copy is unavailable here. Open or manually copy this hosted app link on the device you want to connect.":
    "ここではクリップボードにコピーできません。接続したいデバイスで、このホスト版アプリのリンクを開くか手動でコピーしてください。",
  "Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.":
    "ここではクリップボードにコピーできません。接続したいデバイスで、この完全なペアリング URL を開くか手動でコピーしてください。",
  "Clipboard copy is unavailable here. Manually copy this code into another client.":
    "ここではクリップボードにコピーできません。このコードを手動で別のクライアントにコピーしてください。",
  "Pairing link — scan to open on another device":
    "ペアリングリンク — スキャンして別のデバイスで開く",
  "Revoking…": "取り消しています…",
  Revoke: "取り消す",
  "Endpoint the pairing QR code and URL use": "ペアリングの QR コードと URL が使うアドレス",
  "Reach this machine via": "このマシンへの接続経路",
  "Copy link": "リンクをコピー",
  "Copy code only": "コードだけをコピー",
  "No QR for this endpoint. Another device scanning a loopback link would dial itself; copy the URL for use on this machine instead.":
    "このアドレスには QR がありません。ループバックのリンクを別のデバイスでスキャンすると、そのデバイス自身に接続してしまいます。代わりに、このマシンで使う URL をコピーしてください。",
  "Client scopes": "クライアントの権限",
  "Revoke others": "他を取り消す",
  "Revoke {count} unused": "未使用の {count} 件を取り消す",
  "Computer sign-ins paired by link or code with no connection for 24 hours":
    "リンクまたはコードでペアリングされ、24 時間接続のないコンピューターのサインイン",
  "Revoke {count} computer sign-ins that have had no connection for 24 hours? A computer that was only switched off for a day is among them and will need a new pairing link or code. This app, connected clients, phones, your other machines and their keys are kept.":
    "24 時間接続のないコンピューターのサインイン {count} 件を取り消しますか？1 日電源を切っていただけのコンピューターも含まれ、新しいペアリングリンクまたはコードが必要になります。このアプリ、接続中のクライアント、スマートフォン、ほかのマシンとそのキーは残ります。",
  "Revoked {count} unused sign-ins": "未使用のサインイン {count} 件を取り消しました",
  "Could not revoke {count} sign-ins": "サインイン {count} 件を取り消せませんでした",
  "Create link": "リンクを作成",
  "Create pairing link": "ペアリングリンクを作成",
  "Generate a one-time link that another device can use to pair with this backend as an authorized client.":
    "別のデバイスが承認済みクライアントとしてこのバックエンドとペアリングするための、1 回限りのリンクを生成します。",
  "Client label (optional)": "クライアントのラベル（任意）",
  "e.g. Living room iPad": "例: リビングの iPad",
  "Limit what the paired client can do.": "ペアリングしたクライアントにできることを制限します。",
  "Read only": "読み取り専用",
  Standard: "標準",
  "Select at least one permission.": "権限を 1 つ以上選んでください。",
  "This client can create or revoke access for other devices.":
    "このクライアントは、他のデバイスのアクセスを作成・取り消しできます。",
  "Creating…": "作成しています…",
  "No pairing links or client sessions.": "ペアリングリンクもクライアントセッションもありません。",
  "Setup required": "設定が必要",
  "Set as default": "既定に設定",
  "Reachable at": "接続先",
  "Connection path": "接続経路",
  "Retry update": "更新を再試行",
  Update: "更新",
  "Connect from this device": "このデバイスから接続",
  "This client cannot connect to this machine.": "このクライアントはこのマシンに接続できません。",
  "Controls this device's connection. Does not stop work on the other machine or change its permissions.":
    "このデバイスの接続を管理します。他のマシンでの作業を止めたり、その権限を変えたりはしません。",
  "Hide routes": "ルートを隠す",
  Routes: "ルート",
  "Copy MCP URL": "MCP URL をコピー",
  "Copy public MCP URL": "公開 MCP URL をコピー",
  "Copy trace ID": "トレース ID をコピー",
  "Remove from this device…": "このデバイスから削除…",
  "Sign in": "サインイン",
  Host: "ホスト",
  "Paste a full pairing URL here to fill both fields automatically.":
    "完全なペアリング URL をここに貼り付けると、両方の欄が自動で入力されます。",
  "This machine is on your SpecWithCode Connect account. This app can open it through Connect too.":
    "このマシンは SpecWithCode Connect アカウントに登録されています。このアプリは Connect 経由でも開けます。",
  "Add SpecWithCode Connect": "SpecWithCode Connect を追加",
  "Add route": "ルートを追加",
  "SSH host or alias": "SSH ホストまたはエイリアス",
  "Search hosts or type devbox": "ホストを検索、または devbox と入力",
  "Loading hosts…": "ホストを読み込んでいます…",
  Username: "ユーザー名",
  root: "root",
  Port: "ポート",
  "Enable network access": "ネットワークアクセスを有効にする",
  Retry: "再試行",
  "Switch to Windows": "Windows に切り替え",
  "WSL backend couldn't start: {preflightError}":
    "WSL バックエンドを起動できませんでした: {preflightError}",
  Off: "オフ",
  "Default distro": "既定のディストリビューション",
  "Run WSL only": "WSL のみ実行",
  "Enable Tailscale HTTPS": "Tailscale HTTPS を有効にする",
  "More actions for this machine": "このマシンのその他の操作",
  "Up to date": "最新です",
  "This connection can create access links but cannot view authorized clients.":
    "この接続ではアクセスリンクを作成できますが、承認済みクライアントは表示できません。",
  "Enable network access?": "ネットワークアクセスを有効にしますか？",
  "Disable network access?": "ネットワークアクセスを無効にしますか？",
  "Let your other devices connect to SpecWithCode over your local network. This mode uses plain HTTP, so its traffic is not encrypted: anyone on the same network can capture the sign-in and use it to control the app. Turn it on only on a network you trust, and use SpecWithCode Connect or Tailscale HTTPS for remote access. Pair devices to give them access. The app will restart.":
    "他のデバイスからローカルネットワーク経由で SpecWithCode に接続できるようにします。このモードは通常の HTTP を使うため通信は暗号化されません。同じネットワーク上の誰でもサインイン情報を取得し、アプリを操作できてしまいます。信頼できるネットワークでのみオンにし、リモートアクセスには SpecWithCode Connect か Tailscale HTTPS を使ってください。アクセスを許可するにはデバイスをペアリングします。アプリは再起動します。",
  "Devices connected over your local network will disconnect. Existing tunnels, such as SpecWithCode Connect or Tailscale HTTPS, keep working. SpecWithCode will restart.":
    "ローカルネットワーク経由で接続しているデバイスは切断されます。SpecWithCode Connect や Tailscale HTTPS などの既存のトンネルは引き続き動作します。SpecWithCode は再起動します。",
  "Restarting…": "再起動しています…",
  "Restart and enable": "再起動して有効にする",
  "Restart and disable": "再起動して無効にする",
  "Turn off WSL and switch back to Windows?": "WSL をオフにして Windows に戻しますか？",
  "Disable WSL backend?": "WSL バックエンドを無効にしますか？",
  "Switch WSL distro?": "WSL のディストリビューションを切り替えますか？",
  "Start the WSL backend": "WSL バックエンドを起動",
  "Run only the WSL backend?": "WSL バックエンドのみ実行しますか？",
  "Re-enable the Windows backend?": "Windows バックエンドを再び有効にしますか？",
  "SpecWithCode will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.":
    "SpecWithCode は Windows バックエンドで再起動します。WSL で開いたスレッドとプロジェクトはディストリビューション内に安全に残り、WSL を再び有効にすると使えるようになります。",
  "The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in SpecWithCode until you re-enable WSL.":
    "WSL バックエンドは停止します。WSL で開いたスレッドとプロジェクトはディストリビューション内に安全に残りますが、WSL を再び有効にするまで SpecWithCode では使えません。",
  "SpecWithCode will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.":
    "SpecWithCode は新しいディストリビューションで WSL バックエンドを再起動します。現在のディストリビューションで実行中のセッションは中断されます。",
  "Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.":
    "WSL バックエンドを Windows バックエンドと並行して実行しますか、それとも Windows バックエンドを止めて WSL のみ使いますか？ 後から設定で変更できます。",
  "SpecWithCode will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.":
    "SpecWithCode は再起動して WSL バックエンドのみを起動します。これをオフに戻すまで、Windows 側のプロジェクトにはアクセスできません。",
  "SpecWithCode will restart and bring the Windows backend back up alongside WSL.":
    "SpecWithCode は再起動し、WSL と並行して Windows バックエンドを再び起動します。",
  "Applying…": "適用しています…",
  "Use only WSL": "WSL のみ使う",
  "Run both backends": "両方のバックエンドを実行",
  "Disable WSL": "WSL を無効にする",
  "Switch distro": "ディストリビューションを切り替え",
  "Disable Tailscale HTTPS?": "Tailscale HTTPS を無効にしますか？",
  "SpecWithCode will restart the local backend without Tailscale Serve.":
    "SpecWithCode は Tailscale Serve なしでローカルバックエンドを再起動します。",
  "Tailscale will stop serving HTTPS for the SpecWithCode service on this computer.":
    "Tailscale は、このコンピューターの SpecWithCode サービス向けの HTTPS 提供を停止します。",
  "Set up Tailscale HTTPS?": "Tailscale HTTPS を設定しますか？",
  "SpecWithCode will restart the local backend with Tailscale Serve enabled and ask Tailscale to proxy HTTPS traffic to this backend.":
    "SpecWithCode は Tailscale Serve を有効にしてローカルバックエンドを再起動し、このバックエンドへの HTTPS 通信のプロキシを Tailscale に依頼します。",
  "Tailscale will serve HTTPS on your tailnet and forward it to the SpecWithCode service on this computer.":
    "Tailscale は tailnet 上で HTTPS を提供し、このコンピューターの SpecWithCode サービスへ転送します。",
  "HTTPS port": "HTTPS ポート",
  "Enter a port from 1 to 65535.": "1 から 65535 までのポートを入力してください。",
  "HTTPS endpoint": "HTTPS のアドレス",
  "Pending MagicDNS endpoint": "保留中の MagicDNS アドレス",
  Enable: "有効にする",
  "Pair this machine again over another address, such as its Tailscale name. It joins the existing routes instead of adding a second machine.":
    "このマシンを、Tailscale 名など別のアドレスで再度ペアリングします。2 台目のマシンとして追加するのではなく、既存のルートに加わります。",
  value: "値",
  "Choice value": "選択肢の値",
  "Choice label": "選択肢のラベル",
  "{switch}Default": "{switch}既定",
  "Default choice": "既定の選択肢",
  "Remove choice": "選択肢を削除",
  "Option {value}": "オプション {value}",
  "Option id": "オプション ID",
  "Custom…": "カスタム…",
  "Option label": "オプションのラベル",
  "Option type": "オプションの種類",
  Toggle: "トグル",
  Choices: "選択肢",
  "Add choice": "選択肢を追加",
  "Options shown in the composer": "入力欄に表示するオプション",
  "Copy options from a built-in model": "組み込みモデルからオプションをコピー",
  "Copy from…": "コピー元…",
  "No custom options. The composer uses the provider's default options.":
    "カスタムオプションはありません。入力欄ではプロバイダーの既定のオプションを使います。",
  "Custom option": "カスタムオプション",
  "Jev, from TypeSafe, picks one option from a fixed list in well under a second and costs almost nothing. When the coordinator does not say whether a task is complex or routine, Jev picks the lane, and it settles the kind of work when the keyword rules are unsure. The coordinator can also ask it any multiple-choice question. If Jev is slow or unreachable, routing keeps the rules' answer.":
    "TypeSafe の Jev は、固定リストから 1 つの選択肢を 1 秒もかからずに選び、コストもほとんどかかりません。コーディネーターがタスクが複雑か定型かを示さないとき、Jev がレーンを選び、キーワードのルールで判断がつかないときは作業の種類も決めます。コーディネーターは任意の選択式の質問もできます。Jev が遅いか応答しない場合、ルーティングはルールの答えを使います。",
  "Decision model provider": "判定モデルのプロバイダー",
  "Jev answers once a key is saved. Create one at {a}. It stays in this machine's secret store and is only sent to {label}.":
    "キーを保存すると Jev が応答します。{a} で作成してください。キーはこのマシンのシークレットストアに保存され、{label} にのみ送信されます。",
  Saved: "保存済み",
  "Connect to this machine to see design systems.":
    "デザインシステムを表示するには、このマシンに接続してください。",
  "This window may not read design systems.": "このウィンドウはデザインシステムを読み取れません。",
  "Open {title}": "{title} を開く",
  "Add device host": "デバイスホストを追加",
  "Edit device host": "デバイスホストを編集",
  "{value} Hosts on the same machine are skipped.":
    "{value} 同じマシン上のホストはスキップされます。",
  "Mac mini": "Mac mini",
  "SSH target": "SSH の接続先",
  "user@host or SSH alias": "user@host または SSH エイリアス",
  "SSH options": "SSH オプション",
  "Identity file": "ID ファイル",
  "SSH config default": "SSH 設定の既定値",
  "Optional. Resolved separately on each environment.": "任意。環境ごとに個別に解決されます。",
  "Checking environments…": "環境を確認しています…",
  "Connection checks passed": "接続チェックに合格しました",
  "Check access before saving": "保存前にアクセスを確認",
  "Already available locally": "ローカルですでに利用可能",
  Failed: "失敗",
  Connected: "接続済み",
  "Show error": "エラーを表示",
  "Save host": "ホストを保存",
  "Add host": "ホストを追加",
  "Connect a selected environment to manage device hosts.":
    "デバイスホストを管理するには、選択した環境を接続してください。",
  "No device hosts.": "デバイスホストはありません。",
  "iOS available": "iOS 利用可能",
  "Android available": "Android 利用可能",
  "The Android device list may be incomplete. Refresh devices to try again.":
    "Android のデバイス一覧が不完全な可能性があります。デバイスを更新してもう一度お試しください。",
  "Connection failed": "接続に失敗しました",
  Edit: "編集",
  "Copied trace ID": "トレース ID をコピーしました",
  "Copy full trace ID": "トレース ID 全体をコピー",
  Memory: "メモリ",
  Type: "種類",
  Kill: "強制終了",
  "No live descendant processes found.": "実行中の子孫プロセスは見つかりませんでした。",
  "Avg {value}%, peak {value2}%": "平均 {value}%、ピーク {value2}%",
  "Process history period": "プロセス履歴の期間",
  Process: "プロセス",
  "CPU Time": "CPU 時間",
  Current: "現在",
  Average: "平均",
  Peak: "ピーク",
  "Max Mem": "最大メモリ",
  "Checked unavailable": "確認済み（利用不可）",
  Checked: "確認済み",
  "Connect an environment to see diagnostics.": "診断を表示するには環境を接続してください。",
  "Checking diagnostics access…": "診断へのアクセスを確認しています…",
  "Refresh process diagnostics": "プロセス診断を更新",
  "Child Processes": "子プロセス",
  "Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "現在のサーバープロセスの実行中の子プロセスの CPU 合計です。デスクトップシェルやその他の親プロセスは含みません。",
  "Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.":
    "現在のサーバープロセスの実行中の子プロセスの常駐メモリ合計です。デスクトップシェルやその他の親プロセスは含みません。",
  "Server PID": "サーバーの PID",
  "Loading live processes...": "実行中のプロセスを読み込んでいます...",
  "Refresh resource history": "リソース履歴を更新",
  "Approximate active CPU time for the SpecWithCode server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.":
    "選択した期間における SpecWithCode サーバーのルートプロセスとその子孫の、おおよそのアクティブ CPU 時間です。サンプル対象のプロセスが CPU を使っている間だけ増え、期間の移動に伴い古いサンプルは外れます。",
  Samples: "サンプル",
  "In-memory process samples retained by the server. This resets when the server restarts.":
    "サーバーがメモリに保持しているプロセスのサンプル。サーバーの再起動でリセットされます。",
  Interval: "間隔",
  Processes: "プロセス",
  "Collecting process resource samples...": "プロセスのリソースサンプルを収集しています...",
  "No process resource samples found for this window.":
    "この期間のプロセスのリソースサンプルはありません。",
  "Open logs folder": "ログフォルダーを開く",
  "Refresh trace diagnostics": "トレース診断を更新",
  Spans: "スパン",
  Failures: "失敗",
  "Slow Spans": "遅いスパン",
  "Spans at or above the configured slow-span threshold.":
    "設定された遅いスパンのしきい値以上のスパン。",
  "Parse Errors": "解析エラー",
  "Loading failures...": "失敗を読み込んでいます...",
  "No failed spans found.": "失敗したスパンは見つかりませんでした。",
  "Loading failure groups...": "失敗のグループを読み込んでいます...",
  "No repeated failures found.": "繰り返し発生した失敗は見つかりませんでした。",
  "Loading slow spans...": "遅いスパンを読み込んでいます...",
  "No spans found.": "スパンが見つかりません。",
  Time: "時刻",
  Level: "レベル",
  Span: "スパン",
  Message: "メッセージ",
  Trace: "トレース",
  "Loading recent logs...": "最近のログを読み込んでいます...",
  "No warnings or errors found.": "警告やエラーは見つかりませんでした。",
  "Loading span names...": "スパン名を読み込んでいます...",
  Icon: "アイコン",
  detected: "検出済み",
  default: "既定",
  "Connection paths to {destinationLabel}": "{destinationLabel} への接続経路",
  "Tried in preference order. If one cannot connect, another is tried. Drag to change the order. An address may forward through another machine; the destination identity must still match.":
    "優先順に試します。接続できない場合は別の経路を試します。ドラッグで順序を変更できます。アドレスは別のマシンを経由することがありますが、接続先の ID は一致する必要があります。",
  "Add connection path": "接続経路を追加",
  "Remove route": "ルートを削除",
  "In use": "使用中",
  "Saved alternative": "保存済みの代替",
  "Connected to": "接続先",
  Destination: "宛先",
  "Address: {address}": "アドレス: {address}",
  "Identity verified by the current connection.": "現在の接続で ID を確認済みです。",
  "Used when selected by connection order and availability. Identity checked when connecting.":
    "接続順と利用可否によって選ばれたときに使われます。ID は接続時に確認されます。",
  " Found automatically.": " 自動的に見つかりました。",
  "Featured ACP providers": "おすすめの ACP プロバイダー",
  "Added · check setup": "追加済み · 設定を確認してください",
  "Checking registry…": "レジストリを確認しています…",
  "Registry unavailable": "レジストリを利用できません",
  "Unavailable on this environment": "この環境では利用できません",
  "Add another GitHub account": "別の GitHub アカウントを追加",
  "Preparing…": "準備しています…",
  Manage: "管理",
  "Add an agent, complete its sign-in, then choose its models in chat. Registry agents work in the project folder; projects with additional approved folders currently require Codex, Claude or Muse Code.":
    "エージェントを追加してサインインを完了し、チャットでモデルを選んでください。レジストリのエージェントはプロジェクトのフォルダーで作業します。承認済みの追加フォルダーがあるプロジェクトでは、現在 Codex、Claude、Muse Code のいずれかが必要です。",
  "Main machine": "メインマシン",
  "Another machine": "別のマシン",
  "Invitation line for the main machine": "メインマシン用の招待行",
  " Use it within an hour; it works once.":
    " 1 時間以内に使ってください。使えるのは 1 回だけです。",
  "Revoke this line": "この行を取り消す",
  "Name on the main machine (optional)": "メインマシンでの名前（任意）",
  "Revoked. That line no longer works anywhere.":
    "取り消しました。その行はもうどこでも使えません。",
  "Making the line…": "行を作成しています…",
  "Manage access required": "アクセス管理の権限が必要です",
  "Tailscale is off here, so the line uses SpecWithCode Connect.":
    "ここでは Tailscale がオフのため、行は SpecWithCode Connect を使います。",
  "Install Tailscale": "Tailscale をインストール",
  "Or in Terminal:": "またはターミナルで:",
  "Command that installs Tailscale with Homebrew":
    "Homebrew で Tailscale をインストールするコマンド",
  "Opening Tailscale…": "Tailscale を開いています…",
  "Sign in to Tailscale": "Tailscale にサインイン",
  "Open the sign-in page again": "サインインページをもう一度開く",
  "Checking SpecWithCode Connect…": "SpecWithCode Connect を確認しています…",
  "Link SpecWithCode Connect first": "先に SpecWithCode Connect をリンクしてください",
  "The line carries this machine’s SpecWithCode Connect address, so your main machine can reach it from anywhere. This updates on its own once Connect is linked here. Your main machine does not need to be signed in.":
    "この行にはこのマシンの SpecWithCode Connect アドレスが含まれるため、メインマシンはどこからでもアクセスできます。ここで Connect をリンクすると自動で更新されます。メインマシンでのサインインは不要です。",
  "SpecWithCode Connect is linked on this machine, so you can make the line now. No sign-in is needed in this window.":
    "このマシンでは SpecWithCode Connect がリンク済みなので、今すぐ行を作成できます。このウィンドウでのサインインは不要です。",
  "Your main machine can then start work here. The line carries this machine’s SpecWithCode Connect address, so link Connect here first. After that, the main machine’s own keys reach this machine; no one needs to stay signed in.":
    "その後、メインマシンからここで作業を開始できます。この行にはこのマシンの SpecWithCode Connect アドレスが含まれるため、先にここで Connect をリンクしてください。以降はメインマシン自身の鍵でこのマシンにアクセスでき、誰もサインインしたままでいる必要はありません。",
  "Search fonts…": "フォントを検索…",
  "No fonts found.": "フォントが見つかりません。",
  "Hidden account": "非表示のアカウント",
  "Choose which {code} login each GitHub host uses, or turn a host off.":
    "各 GitHub ホストが使う {code} のログインを選ぶか、ホストをオフにします。",
  "Hide GitHub accounts": "GitHub アカウントを隠す",
  "Reveal GitHub accounts": "GitHub アカウントを表示",
  "Signed in as": "サインイン中のアカウント",
  "Active gh account{value}": "アクティブな gh アカウント{value}",
  "The chosen login is no longer signed in, so the active gh login is used.":
    "選んだログインはサインインが切れているため、アクティブな gh ログインを使います。",
  "Use active login": "アクティブなログインを使う",
  "can't be used: {value}": "使用できません: {value}",
  "{environmentVariable} is set on the server, so it overrides the account chosen here until it is unset.":
    "サーバーで {environmentVariable} が設定されているため、解除されるまでここで選んだアカウントより優先されます。",
  "When adding a machine, copy this machine's GitHub sign-in":
    "マシンを追加するときに、このマシンの GitHub サインインをコピーする",
  "The token goes to that machine's secret store over the tailnet and is used by SpecWithCode only. Off: a one-time code is offered first.":
    "トークンは tailnet 経由でそのマシンのシークレットストアに送られ、SpecWithCode だけが使います。オフの場合は、まずワンタイムコードを提示します。",
  "Ask before copying": "コピーする前に確認",
  "Ask before copying this machine's GitHub sign-in":
    "このマシンの GitHub サインインをコピーする前に確認",
  "gh on {environmentLabel}: {value}. SpecWithCode never switches or removes it.":
    "{environmentLabel} の gh: {value}。SpecWithCode が切り替えたり削除したりすることはありません。",
  "SpecWithCode's pull requests and reviews on {environmentLabel}, and the agents, terminals and git it starts there, use the copied sign-in for github.com over HTTPS; it wins over GH_TOKEN and gh there. {environmentLabel2}'s gh logins, git config and credential helpers stay as they were, and SSH remotes keep using SSH keys.":
    "{environmentLabel} での SpecWithCode のプルリクエストとレビュー、そこで起動するエージェント、ターミナル、git は、HTTPS 経由の github.com にコピーしたサインインを使い、そこでの GH_TOKEN や gh より優先されます。{environmentLabel2} の gh ログイン、git の設定、認証情報ヘルパーはそのままで、SSH のリモートは引き続き SSH 鍵を使います。",
  " (one for github.com)": " （github.com 用に 1 つ）",
  "Confirm copying the GitHub sign-in": "GitHub サインインのコピーを確認",
  "Copy {login}'s GitHub sign-in ({value}) from {sourceLabel}? It is stored only in {environmentLabel}'s secret store and can be removed here; revoking it on GitHub signs out every machine using it.{value2}":
    "{sourceLabel} から {login} の GitHub サインイン（{value}）をコピーしますか？ {environmentLabel} のシークレットストアにのみ保存され、ここで削除できます。GitHub で取り消すと、それを使うすべてのマシンでサインアウトされます。{value2}",
  "Copy sign-in": "サインインをコピー",
  "{checkbox}Don't ask again": "{checkbox}今後は確認しない",
  "Don't ask again": "今後は確認しない",
  "Remove copied sign-in": "コピーしたサインインを削除",
  "Use gh's {otherGhLogin} for SpecWithCode instead":
    "代わりに gh の {otherGhLogin} を SpecWithCode に使う",
  "Machines you trust here can read PR data through each other's GitHub access. Enable both machines. Read and act may use broader permissions than the machine that owns them. This applies only to this device.":
    "ここで信頼するマシン同士は、互いの GitHub アクセスを通じて PR データを読めます。両方のマシンを有効にしてください。読み取りと操作には、所有するマシンより広い権限が使われる場合があります。このデバイスにのみ適用されます。",
  "Sign in from here: {environmentLabel} runs gh, you approve it on github.com in this browser. The sign-in stays on {environmentLabel2}.":
    "ここからサインイン: {environmentLabel} が gh を実行し、このブラウザーで github.com 上で承認します。サインイン情報は {environmentLabel2} に残ります。",
  "Starting gh on {environmentLabel}…": "{environmentLabel} で gh を起動しています…",
  "Open {value} on this device, enter this code and approve. The sign-in is saved on {environmentLabel} only.":
    "このデバイスで {value} を開き、このコードを入力して承認してください。サインイン情報は {environmentLabel} にのみ保存されます。",
  "Code copied": "コードをコピーしました",
  "Open {value}": "{value} を開く",
  "Waiting for GitHub to confirm…": "GitHub の確認を待っています…",
  "Checking the sign-in on {environmentLabel}…": "{environmentLabel} のサインインを確認しています…",
  "The GitHub sign-in stopped.": "GitHub のサインインが中断されました。",
  "A token saved here is used before {code} and the {code2} login, so GitHub works without the GitHub CLI. Give it read and write access to pull requests and contents. {inlineButton}":
    "ここで保存したトークンは {code} や {code2} のログインより先に使われるため、GitHub CLI がなくても GitHub が使えます。プルリクエストとコンテンツの読み書き権限を付与してください。{inlineButton}",
  "Create a token": "トークンを作成",
  Token: "トークン",
  "No token saved; the server uses GH_TOKEN or the gh login.":
    "トークンは保存されていません。サーバーは GH_TOKEN または gh のログインを使います。",
  "Default account": "既定のアカウント",
  "Make default": "既定にする",
  "Morning briefing": "朝のブリーフィング",
  "Not connected": "未接続",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.":
    "このアプリが接続している SpecWithCode サービス（バージョン {serverVersion}）は Google アカウントに対応する前のものです。使うにはそのサービスを更新してください。",
  "Your own OAuth client": "独自の OAuth クライアント",
  "{value}In Google Cloud Console, enable the Gmail, Google Calendar and Google Drive APIs, set up the consent screen, then create credentials of type {span} and application type {span2}. Paste its ID and secret here.":
    "{value}Google Cloud Console で Gmail、Google Calendar、Google Drive の API を有効にし、同意画面を設定してから、種類が {span}、アプリケーションの種類が {span2} の認証情報を作成します。その ID とシークレットをここに貼り付けてください。",
  "OAuth client ID": "OAuth クライアント ID",
  "Desktop app": "デスクトップ アプリ",
  "Google OAuth client ID": "Google OAuth クライアント ID",
  "Google OAuth client secret": "Google OAuth クライアント シークレット",
  "A client ID ends in .apps.googleusercontent.com.":
    "クライアント ID は .apps.googleusercontent.com で終わります。",
  "Save client": "クライアントを保存",
  "Your OAuth client {span}": "OAuth クライアント {span}",
  "Replace client": "クライアントを置き換える",
  "not connected": "未接続",
  "Label, such as Work or Personal": "ラベル（例: 仕事、個人）",
  "Save label": "ラベルを保存",
  "Signed in as {span}. SpecWithCode can read {value}.":
    "{span} としてサインイン中。SpecWithCode は {value} を読み取れます。",
  "your account": "あなたのアカウント",
  "Connect your Google account": "Google アカウントを接続",
  "Pick what SpecWithCode may read. Gmail drafts lets your assistant save replies and send an exact copy only after you choose Send on its review card. The original draft stays in Gmail. Google asks you to confirm access in your browser.":
    "SpecWithCode が読み取れるものを選んでください。Gmail の下書きを許可すると、アシスタントは返信を保存し、確認カードで「送信」を選んだ後でのみ同じ内容を送信します。元の下書きは Gmail に残ります。Google からブラウザーでアクセスの確認を求められます。",
  "Connect Google": "Google を接続",
  "Add another Google account": "別の Google アカウントを追加",
  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.":
    "Google が SpecWithCode をまだ確認していないと表示した場合は、「詳細」を選び、「SpecWithCode に移動」を選んでください。",
  "Finish in the {a}. This page updates when Google sends you back.":
    "{a}で完了してください。Google から戻るとこのページが更新されます。",
  "Google sign-in tab": "Google のサインインタブ",
  "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Google は {redirectUri} に戻ります。SpecWithCode が別のマシンで動いている場合、そのページは読み込まれません。ブラウザーからアドレスをコピーしてここに貼り付けてください。",
  "Address Google sent you to": "Google から送られたアドレス",
  "Finish sign-in": "サインインを完了",
  "Projects that may read each account": "各アカウントを読み取れるプロジェクト",
  "Projects that may read it": "読み取れるプロジェクト",
  "Let Percy and the projects you choose read your Gmail, Calendar and Drive, so Percy can brief you on your day, find a document or check who is coming to a meeting.":
    "Percy と選んだプロジェクトに Gmail、Calendar、Drive の読み取りを許可すると、Percy が 1 日の予定のまとめ、ドキュメントの検索、会議の参加者の確認をできます。",
  "Agents in a project see only the services you turn on for it.":
    "プロジェクトのエージェントは、そのプロジェクトでオンにしたサービスだけを見られます。",
  "Agents use the default account unless asked for another, and may read every account turned on here.":
    "エージェントは別のアカウントを指定されない限り既定のアカウントを使い、ここでオンにしたすべてのアカウントを読み取れます。",
  "Your personal assistant. It starts with access when you connect an account.":
    "あなたのパーソナルアシスタントです。アカウントを接続するとすぐにアクセスできます。",
  "Hidden on this machine. You can still turn its access off here.":
    "このマシンでは非表示です。ここからアクセスをオフにすることはできます。",
  "Proactive briefing": "プロアクティブなブリーフィング",
  "No projects yet. Percy above can already use this account.":
    "まだプロジェクトはありません。上の Percy はすでにこのアカウントを使えます。",
  "No projects yet. Add one to let its agents read this account.":
    "まだプロジェクトはありません。追加すると、そのエージェントがこのアカウントを読み取れます。",
  "Enable {service} for all active projects":
    "すべてのアクティブなプロジェクトで {service} を有効にする",
  "Disable {service} for all projects": "すべてのプロジェクトで {service} を無効にする",
  "{service} for {title}": "{title} の {service}",
  "Make {account} the default for {title}": "{account} を {title} の既定にする",
  "this account": "このアカウント",
  "Percy is opened from its own entry, not as a project":
    "Percy はプロジェクトとしてではなく、専用の入口から開きます",
  "Agents read. With Gmail drafts on they save reply drafts, and send one only when you choose Send for it on a reply card; they never change or delete anything. SpecWithCode talks Google from this machine, keeps the sign-in in a private file on this machine, and gives a project nothing until you turn it on below. Only Percy starts with access.":
    "エージェントは読み取ります。Gmail の下書きをオンにすると返信の下書きを保存し、返信カードで「送信」を選んだときだけ送信します。何かを変更・削除することはありません。SpecWithCode はこのマシンから Google と通信し、サインイン情報をこのマシンの非公開ファイルに保存し、下でオンにするまでプロジェクトには何も渡しません。最初からアクセスできるのは Percy だけです。",
  "Enable for all active projects": "すべてのアクティブなプロジェクトで有効にする",
  "Not now": "今はしない",
  "{span} · {onCount} of {length} active": "{span} · アクティブ {length} 件中 {onCount} 件",
  "No active projects of your own here.": "ここにはあなたのアクティブなプロジェクトがありません。",
  automated: "自動",
  "Use your own OAuth client": "独自の OAuth クライアントを使う",
  "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.":
    "削除すると、すべてのサインイン、保存した独自の OAuth クライアント、このマシン上のすべてのプロジェクトのアクセスが消去されます。",
  "Move running threads…": "実行中のスレッドを移動…",
  "Projects set differently": "設定が異なるプロジェクト",
  "A removed project": "削除されたプロジェクト",
  "Use default": "既定を使う",
  "A removed machine": "削除されたマシン",
  "More options": "その他のオプション",
  "inactive chat archiving": "非アクティブなチャットのアーカイブ",
  "After 30 days": "30 日後",
  Never: "しない",
  "{input} days": "{input} 日",
  "Archive after days": "アーカイブまでの日数",
  "Machine sending work": "作業を送るマシン",
  "Choose a machine": "マシンを選択",
  "Most access for this work{select}": "この作業の最大アクセス{select}",
  "Most access for incoming work": "受け取る作業の最大アクセス",
  "Setting up…": "設定しています…",
  "Allow {coordinatorLabel}": "{coordinatorLabel} を許可",
  Allowed: "許可済み",
  Expiring: "まもなく期限切れ",
  "Not allowed": "許可されていません",
  Revoked: "取り消し済み",
  Expired: "期限切れ",
  "On {coordinatorLabel}: done": "{coordinatorLabel} 側: 完了",
  "{coordinatorLabel} can run work here · {access} · until {date}":
    "{coordinatorLabel} はここで作業を実行できます · {access} · {date} まで",
  "{coordinatorLabel} can run work here · {access}":
    "{coordinatorLabel} はここで作業を実行できます · {access}",
  "Open the installed desktop app to set this up.":
    "設定するには、インストール済みのデスクトップアプリを開いてください。",
  "Connect to {coordinatorLabel} first.": "先に {coordinatorLabel} に接続してください。",
  "Manage access is needed on {hereLabel}.": "{hereLabel} でアクセス管理の権限が必要です。",
  "default browser viewport": "既定のブラウザーのビューポート",
  "Fill panel": "パネルに合わせる",
  Responsive: "レスポンシブ",
  "Default viewport width": "既定のビューポートの幅",
  "Default viewport height": "既定のビューポートの高さ",
  Rotate: "回転",
  "default browser zoom": "既定のブラウザーの拡大率",
  "default browser appearance": "既定のブラウザーの外観",
  "browser recording frame rate": "ブラウザー録画のフレームレート",
  "{frameRate} fps": "{frameRate} fps",
  "{rate} fps": "{rate} fps",
  "Updating…": "更新しています…",
  "Check versions": "バージョンを確認",
  "simulator limit": "シミュレーターの上限",
  "auto-show floating preview": "フローティングプレビューを自動表示",
  "Add profile": "プロファイルを追加",
  "Blank profile": "空のプロファイル",
  "You’ve reached the profile limit": "プロファイルの上限に達しました",
  "Import from": "インポート元",
  "Looking for browsers…": "ブラウザーを探しています…",
  "No supported browsers found": "対応しているブラウザーが見つかりません",
  "Connect to an environment to import cookies":
    "Cookie をインポートするには環境に接続してください",
  "Stop using for agents": "エージェントでの使用をやめる",
  "Use for agents": "エージェントで使う",
  "Clear cookies and cache": "Cookie とキャッシュを消去",
  "Remove profile and data": "プロファイルとデータを削除",
  "Update the server to share logins with agents":
    "ログインをエージェントと共有するにはサーバーを更新してください",
  "Connect to an environment to clear profile data":
    "プロファイルのデータを消去するには環境に接続してください",
  "Remove “{name}”?": "「{name}」を削除しますか？",
  "Its cookies and logins are deleted. Desktop tabs already open in this profile stay open until you close them; server browser tabs close now.":
    "Cookie とログイン情報は削除されます。このプロファイルですでに開いているデスクトップのタブは閉じるまで開いたままです。サーバーのブラウザーのタブはすぐに閉じます。",
  "Connect to an environment to remove this profile and its data.":
    "このプロファイルとデータを削除するには環境に接続してください。",
  "Remove profile": "プロファイルを削除",
  "Clear “{name}”’s cookies and cache?": "「{name}」の Cookie とキャッシュを消去しますか？",
  "You are signed out of its sites. Server browser tabs open in this profile close now.":
    "そのサイトからサインアウトされます。このプロファイルで開いているサーバーのブラウザーのタブはすぐに閉じます。",
  "Clear data": "データを消去",
  "Only available in the desktop app.": "デスクトップアプリでのみ利用できます。",
  "Search keybindings": "キーボードショートカットを検索",
  "SpecWithCode does not recognize this condition yet. It can still be saved, but it may not match unless the runtime provides it.":
    "SpecWithCode はこの条件をまだ認識していません。保存はできますが、ランタイムが提供しない限り一致しない場合があります。",
  "{description} The most recent matching binding wins when both conditions can apply.":
    "{description} 両方の条件が当てはまる場合は、最も新しく一致したバインドが優先されます。",
  Condition: "条件",
  Not: "否定",
  "Negate group": "グループを否定",
  and: "かつ",
  or: "または",
  Group: "グループ",
  When: "条件",
  Always: "常に",
  "When expression": "条件式",
  "Fix the expression above to continue editing visually.":
    "ビジュアル編集を続けるには、上の式を修正してください。",
  "Press shortcut": "ショートカットを押す",
  Unassigned: "未割り当て",
  "Reset to default": "既定に戻す",
  "Cancel new keybinding": "新しいショートカットをキャンセル",
  "Add keybinding": "ショートカットを追加",
  "Open keybindings.json": "keybindings.json を開く",
  "This connection can view keybindings but cannot change them.":
    "この接続ではキーボードショートカットを表示できますが、変更はできません。",
  "No keybindings match your search.": "検索に一致するショートカットはありません。",
  "Automatically balance load": "負荷を自動で分散",
  "New threads in shared projects start on the machine with the most free CPU and memory, weighted by each machine's preference.":
    "共有プロジェクトの新しいスレッドは、各マシンの優先度で重み付けしたうえで、空き CPU とメモリが最も多いマシンで開始されます。",
  "SpecWithCode will restart and start running a server on this computer again.":
    "SpecWithCode は再起動し、このコンピューターで再びサーバーを実行します。",
  "Restart and turn off": "再起動してオフにする",
  "Restart and turn on": "再起動してオンにする",
  "other machines": "他のマシン",
  "No paired machines": "ペアリング済みのマシンはありません",
  "Couldn't read paired machines": "ペアリング済みのマシンを読み取れませんでした",
  "Checking paired machines": "ペアリング済みのマシンを確認しています",
  "Machine targets": "対象マシン",
  "Order tried": "試す順序",
  "try first": "最初に試す",
  "unknown usage": "使用量不明",
  "different rules": "ルールが異なる",
  "not paired": "未ペアリング",
  offline: "オフライン",
  "Ready to work on {environmentLabel}?": "{environmentLabel} で作業する準備はできていますか？",
  "Check readiness": "準備状況を確認",
  "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.":
    "コーディングエージェントのサインインはマシン間でコピーされません。それぞれ {environmentLabel} 自体でサインインします。",
  "Sign in on {environmentLabel}": "{environmentLabel} でサインイン",
  "GitHub CLI: not installed": "GitHub CLI: 未インストール",
  "GitHub CLI: not signed in": "GitHub CLI: 未サインイン",
  "GitHub CLI: sign-in unknown": "GitHub CLI: サインイン状態不明",
  "Git uses the GitHub CLI's sign-in": "Git は GitHub CLI のサインインを使います",
  "Git has its own credential helper for GitHub":
    "Git には GitHub 用の独自の認証情報ヘルパーがあります",
  "Git has no credential helper for GitHub": "Git には GitHub 用の認証情報ヘルパーがありません",
  "Git credential helper: unknown": "Git の認証情報ヘルパー: 不明",
  "no origin": "origin なし",
  "Every tool the project's actions call is installed":
    "プロジェクトの操作が呼び出すツールはすべてインストール済みです",
  "{length} folders": "{length} 個のフォルダー",
  Archived: "アーカイブ済み",
  "Search projects and threads": "プロジェクトとスレッドを検索",
  "Nothing matches “{value}”.": "「{value}」に一致するものはありません。",
  "No projects on {name} yet.": "{name} にはまだプロジェクトがありません。",
  "Temporary workspaces": "一時的なワークスペース",
  "Hide temporary workspaces": "一時的なワークスペースを隠す",
  "Recent threads": "最近のスレッド",
  "No threads on {name} yet.": "{name} にはまだスレッドがありません。",
  "Agents on {name}": "{name} のエージェント",
  "Opens setup on this machine. It does not start an agent.":
    "このマシンで設定を開きます。エージェントは起動しません。",
  "Add a project": "プロジェクトを追加",
  Online: "オンライン",
  "Close terminal": "ターミナルを閉じる",
  "This connection cannot control terminals on this machine.":
    "この接続では、このマシンのターミナルを操作できません。",
  Close: "閉じる",
  "Allow again": "もう一度許可",
  "Allowed before work could be limited, so it may use every project and sign-in here until you change it.":
    "作業を制限できるようになる前に許可されたため、変更するまでここのすべてのプロジェクトとサインインを使えます。",
  "Whose machine is it": "このマシンの所有者",
  "Projects it may run work in": "作業を実行できるプロジェクト",
  "Sign-ins its work may use": "作業で使えるサインイン",
  "Could not read who can run work here. Refresh to retry.":
    "ここで作業を実行できるユーザーを読み取れませんでした。更新して再試行してください。",
  "Checking who can run work here…": "ここで作業を実行できるユーザーを確認しています…",
  "Checking your machines…": "マシンを確認しています…",
  "No machines yet.": "マシンはまだありません。",
  "Advanced connection settings": "接続の詳細設定",
  "also on {value}": "{value} にもあり",
  "also on": "ほかにもあり:",
  "Same account on {value}": "{value} でも同じアカウント",
  "Connecting…": "接続しています…",
  "rules {fingerprint}": "ルール {fingerprint}",
  "No projects of your own here.": "ここにはあなたのプロジェクトがありません。",
  "Connect to see its projects.": "接続するとプロジェクトを表示できます。",
  Accounts: "アカウント",
  "Connect to see its accounts.": "接続するとアカウントを表示できます。",
  "No account reported.": "報告されたアカウントはありません。",
  "allow workers": "ワーカーを許可してください",
  "Works once, until {expiresAt}. Paste it only into SpecWithCode on {machineLabel}, not into a chat.":
    "{expiresAt} まで 1 回だけ使えます。{machineLabel} の SpecWithCode にのみ貼り付け、チャットには貼り付けないでください。",
  Updates: "アップデート",
  "Service {currentVersion}": "サービス {currentVersion}",
  "Machine unreachable. Saved update permission has not changed.":
    "マシンに接続できません。保存済みのアップデート権限は変わっていません。",
  "Update status unavailable. Permission has not been changed.":
    "アップデートの状態を取得できません。権限は変更されていません。",
  "Reading update status…": "アップデートの状態を読み込んでいます…",
  "This machine does not have a managed service installation.":
    "このマシンには管理されたサービスのインストールがありません。",
  "Managed updates are unavailable on this installation.":
    "このインストールでは管理されたアップデートを利用できません。",
  "Managed by this machine's updater.": "このマシンのアップデーターで管理されています。",
  "Automatic updates on {label}: {value}. Permission changes preserve this setting.":
    "{label} の自動アップデート: {value}。権限を変更してもこの設定は保持されます。",
  "Last result: {value}{value2}. Last check: {value3}.":
    "前回の結果: {value}{value2}。前回の確認: {value3}。",
  "Update permission is separate from connection and agent work access.":
    "アップデート権限は、接続やエージェントの作業アクセスとは別です。",
  "Refresh status": "状態を更新",
  Repair: "修復",
  "Revoke update permission": "アップデート権限を取り消す",
  "Grant update permission": "アップデート権限を付与",
  "Check for updates": "アップデートを確認",
  " Use the installed app on this machine.":
    " このマシンにインストールされたアプリを使ってください。",
  " Being connected does not grant update permission.":
    " 接続しているだけではアップデート権限は付与されません。",
  "Checking for updates requires permission for this connection.":
    "アップデートを確認するには、この接続に権限が必要です。",
  "This connection does not have maintenance access to check for updates.":
    "この接続には、アップデートを確認するためのメンテナンス権限がありません。",
  "Check for updates finds releases; it does not download or install them.":
    "「アップデートを確認」はリリースを探すだけで、ダウンロードやインストールはしません。",
  "Update request was refused or failed. Refresh status and try again; changed permissions require fresh approval.":
    "アップデートの要求は拒否されたか失敗しました。状態を更新してもう一度お試しください。権限を変更した場合は改めて承認が必要です。",
  "Talk to a project's coordinator from your phone, like a personal agent. Messages you send become work for the coordinator on this machine, and its answers, your routines' results and waiting approvals come back to the chat.":
    "個人用エージェントのように、スマートフォンからプロジェクトのコーディネーターと話せます。送ったメッセージはこのマシンのコーディネーターの作業になり、その回答、ルーティンの結果、承認待ちの項目がチャットに返ってきます。",
  "This machine calls Telegram; nothing on it is opened to the internet. Only the one chat that sends the pairing code can reach the coordinator, and approvals still happen in SpecWithCode. Answers arrive while this machine is awake.":
    "このマシンから Telegram に接続するため、このマシンの何かがインターネットに公開されることはありません。コーディネーターに届くのはペアリングコードを送ったチャットだけで、承認は引き続き SpecWithCode で行います。回答はこのマシンがスリープしていない間に届きます。",
  "The SpecWithCode service this app is connected to (version {serverVersion}) is older than the Telegram channel. Update that service to use it.":
    "このアプリが接続している SpecWithCode サービス（バージョン {serverVersion}）は Telegram チャンネルに対応する前のものです。使うにはそのサービスを更新してください。",
  "Bot token": "ボットのトークン",
  "Telegram bot token": "Telegram ボットのトークン",
  "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on this machine.":
    "Telegram で @BotFather にメッセージを送り、/newbot を送信して、受け取ったトークンを貼り付けてください。トークンはこのマシンに残ります。",
  "That does not look like a bot token. It has digits, a colon, then letters.":
    "ボットのトークンではないようです。数字、コロン、文字の順に並びます。",
  "Project for the Telegram channel": "Telegram チャンネルのプロジェクト",
  "{value}Messages go to this project's coordinator. {value2}":
    "{value}メッセージはこのプロジェクトのコーディネーターに届きます。{value2}",
  "Off stops listening; the pairing is kept.":
    "オフにすると受信を停止します。ペアリングは保持されます。",
  "Telegram channel on": "Telegram チャンネル オン",
  "Connect bot": "ボットを接続",
  "Unpair chat": "チャットのペアリングを解除",
  "Paired with {span}{value}.": "{span}{value} とペアリング済み。",
  "your chat": "あなたのチャット",
  "Open the bot in Telegram": "Telegram でボットを開く",
  "Pair your phone": "スマートフォンをペアリング",
  "Scan the code with your phone, or open {value} and send:":
    "スマートフォンでコードをスキャンするか、{value} を開いて次を送信してください:",
  "The code works once and expires in 30 minutes. This page updates when the chat pairs.":
    "コードは 1 回だけ使え、30 分で期限切れになります。チャットがペアリングされるとこのページが更新されます。",
  "The pairing code expired. Press Save to get a new one.":
    "ペアリングコードの期限が切れました。「保存」を押すと新しいコードを取得できます。",
  "No models configured for this lane. Workers keep their baseline model.":
    "このレーンにはモデルが設定されていません。ワーカーは基本のモデルを使い続けます。",
  "everyday work": "日常の作業",
  "Seed from favorites": "お気に入りから設定",
  "hardest work": "最も難しい作業",
  "learned preferences": "学習した好み",
  "No learned model preferences yet. Rules are learned when you give feedback in chat, or can be recorded by the coordinator.":
    "学習したモデルの好みはまだありません。チャットでフィードバックするとルールが学習されます。コーディネーターが記録することもできます。",
  "Feedback: “{note}”": "フィードバック: 「{note}」",
  "Turn on": "オンにする",
  "Review and approve": "確認して承認",
  "Turn off": "オフにする",
  "Draws its own commands and panes only.": "自身のコマンドとペインだけを描画します。",
  "Stopped with an error: {runtimeError}": "エラーで停止しました: {runtimeError}",
  "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.":
    "Mod はワークベンチにコマンド、ペイン、ステータスを追加します。それぞれネットワーク、ファイル、認証情報のないサンドボックスで、内容をそのまま承認した後にだけ実行されます。編集すると、再び承認するまで一時停止します。",
  "{value} {span}. Check a mod with {span2}.":
    "{value} {span}。{span2} で Mod をチェックしてください。",
  "Folder on this host:": "このホストのフォルダー:",
  "The SpecWithCode service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.":
    "このアプリが接続している SpecWithCode サービス{value}は Mod に対応する前のものなので、表示できる Mod がありません。Mod の一覧表示、承認、実行にはそのサービスを更新してください。",
  "No mods on this host yet.": "このホストにはまだ Mod がありません。",
  "Approve {name}?": "{name} を承認しますか？",
  "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.":
    "まず {value}/{name} のファイルを読んでください。このフィンガープリントを持つ内容だけを承認します。CLI の validate コマンドも同じ値を出力します。",
  "It asks for no permissions beyond drawing its own UI.":
    "独自の UI を描画する以外の権限は求めません。",
  "A mod can never answer approvals, grant folders, choose accounts or start a turn.":
    "Mod が承認に応答したり、フォルダーを付与したり、アカウントを選んだり、ターンを開始したりすることはできません。",
  Approve: "承認",
  "Send test": "テストを送信",
  "Connect notifications": "通知を接続",
  "Project source": "プロジェクトのソース",
  "Search open-source licenses": "オープンソースのライセンスを検索",
  "Search licenses": "ライセンスを検索",
  "Open-source notices are unavailable": "オープンソースの通知を利用できません",
  "No licenses match that search.": "検索に一致するライセンスはありません。",
  "Loading open-source notices…": "オープンソースの通知を読み込んでいます…",
  "Replay panel animation preview": "パネルのアニメーションのプレビューを再生",
  "Turning on…": "オンにしています…",
  "This phone": "このスマートフォン",
  "Remove phone": "スマートフォンを削除",
  "Pair with a private QR code": "非公開の QR コードでペアリング",
  "Computer address · no pairing code": "コンピューターのアドレス · ペアリングコードなし",
  "Copy computer address": "コンピューターのアドレスをコピー",
  "This window cannot create pairing codes. Reopen SpecWithCode with access to this computer.":
    "このウィンドウではペアリングコードを作成できません。このコンピューターにアクセスできる状態で SpecWithCode を開き直してください。",
  "Ready to scan. The phone has not confirmed a connection yet.":
    "スキャンの準備ができました。スマートフォンはまだ接続を確認していません。",
  "This code expired. Generate a new code when your phone is ready.":
    "このコードの期限が切れました。スマートフォンの準備ができたら新しいコードを生成してください。",
  "The computer address changed. Generate a new code for this address.":
    "コンピューターのアドレスが変わりました。このアドレス用に新しいコードを生成してください。",
  "Set up Tailscale HTTPS": "Tailscale HTTPS を設定",
  "Copy pairing link": "ペアリングリンクをコピー",
  "Generate pairing code": "ペアリングコードを生成",
  "Generate new code": "新しいコードを生成",
  "This is the entire report. It contains versions, diagnostic counts, and failure categories. Conversation content, raw logs, files, credentials, paths, and identifiers are excluded.":
    "これがレポートのすべてです。バージョン、診断の件数、失敗の分類が含まれます。会話の内容、生のログ、ファイル、認証情報、パス、識別子は除外されます。",
  "Diagnostics report preview": "診断レポートのプレビュー",
  "I reviewed this report": "このレポートを確認しました",
  "I reviewed this report and want to save a copy.": "このレポートを確認し、コピーを保存します。",
  "Save report": "レポートを保存",
  "The file is saved on your device. Share it with support only if you choose.":
    "ファイルはデバイスに保存されます。サポートと共有するかどうかはあなたが決めます。",
  "Data and privacy": "データとプライバシー",
  "You control what you share.": "何を共有するかはあなたが決めます。",
  "Chat history, uploaded attachments, server settings, and diagnostic logs are stored on the environment you use. Provider logs and terminal output can contain conversation content or sensitive data.":
    "チャット履歴、アップロードした添付ファイル、サーバー設定、診断ログは、使用している環境に保存されます。プロバイダーのログやターミナルの出力には、会話の内容や機密データが含まれることがあります。",
  "Drafts, preferences, and cached interface data can also remain on the device where you use the app, including with a remote environment. Drafts can contain prompts, attachment details, and selected terminal text.":
    "下書き、設定、キャッシュされた画面データも、アプリを使うデバイスに残ることがあります（リモート環境を使う場合を含む）。下書きにはプロンプト、添付ファイルの詳細、選択したターミナルのテキストが含まれることがあります。",
  "When you start an agent turn or use a connected service, the selected provider receives the context needed for that request under its own privacy policy.":
    "エージェントのターンを開始したり接続済みのサービスを使ったりすると、選択したプロバイダーは、そのリクエストに必要なコンテキストを自社のプライバシーポリシーに基づいて受け取ります。",
  "Send crash and error reports automatically": "クラッシュとエラーのレポートを自動送信",
  "On by default. Sends the app version, OS, architecture, failure category, provider and model when relevant, a sanitized error and stack with home paths removed, and a random install id. Never sends prompts, responses, files, tokens, or account or conversation ids. Setting STUDIO_CRASH_REPORTS=false on the server also turns it off.":
    "既定でオンです。アプリのバージョン、OS、アーキテクチャ、失敗の種類、必要に応じてプロバイダーとモデル、ホームパスを除いた整形済みのエラーとスタック、ランダムなインストール ID を送信します。プロンプト、応答、ファイル、トークン、アカウントや会話の ID は送信しません。サーバーで STUDIO_CRASH_REPORTS=false を設定してもオフになります。",
  "Turned off by STUDIO_CRASH_REPORTS or team rules on this server.":
    "このサーバーでは STUDIO_CRASH_REPORTS またはチームのルールによりオフです。",
  "Update this server to change crash report settings.":
    "クラッシュレポートの設定を変更するには、このサーバーを更新してください。",
  "Product usage collection": "製品の利用状況の収集",
  "Collection is off by default. If enabled by the server operator, usage events include provider and model choices, turn results, durations, and token totals. They exclude prompts, responses, and file contents.":
    "収集は既定でオフです。サーバーの運用者が有効にした場合、利用イベントにはプロバイダーとモデルの選択、ターンの結果、所要時間、トークンの合計が含まれます。プロンプト、応答、ファイルの内容は含まれません。",
  "Local diagnostic collection helps troubleshoot problems. External trace, metric, and log export is separate from product usage collection and can be configured by the server operator.":
    "ローカルの診断収集は問題の解決に役立ちます。外部へのトレース、メトリクス、ログのエクスポートは製品の利用状況の収集とは別で、サーバーの運用者が設定できます。",
  "Connect an environment to inspect its diagnostic export settings.":
    "診断のエクスポート設定を確認するには環境を接続してください。",
  "Technical details": "技術的な詳細",
  "There is no built-in analytics destination. Enabling collection requires STUDIO_TELEMETRY_ENABLED=true and a PostHog host and key on the server. To disable it, set STUDIO_TELEMETRY_ENABLED=false and restart the server. External OpenTelemetry export is configured separately. These indicators show startup settings, not confirmed delivery.":
    "組み込みの分析の送信先はありません。収集を有効にするには、サーバーで STUDIO_TELEMETRY_ENABLED=true と PostHog のホストとキーが必要です。無効にするには STUDIO_TELEMETRY_ENABLED=false を設定してサーバーを再起動します。外部への OpenTelemetry のエクスポートは別に設定します。これらの表示は起動時の設定を示すもので、送信が確認されたことを示すものではありません。",
  "Create a report from the selected environment, review every field, then save it if you want to share it. Creating a report does not upload it.":
    "選択した環境からレポートを作成し、すべての項目を確認してから、共有したい場合は保存してください。レポートを作成してもアップロードはされません。",
  "Preparing report…": "レポートを準備しています…",
  "Preview diagnostic report": "診断レポートをプレビュー",
  "Could not prepare the report. Reconnect the environment and try again.":
    "レポートを準備できませんでした。環境に再接続してもう一度お試しください。",
  "Send SIGINT": "SIGINT を送信",
  "Send SIGKILL": "SIGKILL を送信",
  "No actions configured.": "アクションは設定されていません。",
  setup: "セットアップ",
  "preview · desktop only": "プレビュー · デスクトップのみ",
  "Import scripts": "スクリプトをインポート",
  "Import from studio.json": "studio.json からインポート",
  "Add actions declared by this checkout without editing them first.":
    "このチェックアウトで宣言されたアクションを、編集せずにそのまま追加します。",
  "Add action": "アクションを追加",
  "default model": "既定のモデル",
  "Open Projects": "「プロジェクト」を開く",
  "Open project settings": "プロジェクトの設定を開く",
  "new worktrees start from origin": "新しいワークツリーは origin から開始",
  "Start new worktrees from origin by default": "既定で新しいワークツリーを origin から開始",
  "default permissions": "既定の権限",
  "Default permissions": "既定の権限",
  "worktree submodules": "ワークツリーのサブモジュール",
  "Worktree submodules": "ワークツリーのサブモジュール",
  "startup upstream refresh": "起動時の upstream の更新",
  "Reset startup upstream refresh to off": "起動時の upstream の更新をオフに戻す",
  "agent credit removal": "エージェントのクレジットの削除",
  "Keep agent credits": "エージェントのクレジットを残す",
  "default merge method": "既定のマージ方法",
  "Reset to last selected": "前回の選択に戻す",
  "Default pull request merge method": "プルリクエストの既定のマージ方法",
  "Last selected": "前回の選択",
  "default browser access": "既定のブラウザーアクセス",
  "default computer access": "既定のコンピューターアクセス",
  "browser profile": "ブラウザーのプロファイル",
  "Isolated, no logins": "分離、ログインなし",
  "Choose project icon": "プロジェクトのアイコンを選択",
  "Default ({defaultText})": "既定（{defaultText}）",
  "Monogram letters": "モノグラムの文字",
  "Search icons": "アイコンを検索",
  "Search or paste an emoji": "絵文字を検索または貼り付け",
  Icons: "アイコン",
  "No icons found.": "アイコンが見つかりません。",
  Emoji: "絵文字",
  "No emoji found. Paste any emoji to use it.":
    "絵文字が見つかりません。任意の絵文字を貼り付けて使えます。",
  "Icon color": "アイコンの色",
  "Icon type": "アイコンの種類",
  "Image…": "画像…",
  "Reset icon and color": "アイコンと色をリセット",
  "Use app setting": "アプリの設定を使う",
  "Keep it to {MAX_PROJECT_SECRET_FILES} entries.":
    "{MAX_PROJECT_SECRET_FILES} 件までにしてください。",
  "Save secret files": "シークレットファイルを保存",
  "Add a project from the sidebar to configure it here.":
    "ここで設定するには、サイドバーからプロジェクトを追加してください。",
  "This project is no longer available.": "このプロジェクトはもう利用できません。",
  "Shared settings require permission to change every checkout in this group.":
    "共有設定を変更するには、このグループのすべてのチェックアウトを変更する権限が必要です。",
  "This connection cannot change this project.": "この接続ではこのプロジェクトを変更できません。",
  "Change the project icon": "プロジェクトのアイコンを変更",
  "Change icon": "アイコンを変更",
  "Open skills": "スキルを開く",
  "Remove checkout": "チェックアウトを削除",
  "Remove all entries": "すべてのエントリを削除",
  "Remove project": "プロジェクトを削除",
  Dismiss: "閉じる",
  Apply: "適用",
  "Install {span} {span2} on other machines.": "他のマシンに {span} {span2} をインストールします。",
  "Reading the fleet…": "フリートを読み込んでいます…",
  "No other machines are in this machine's fleet.":
    "このマシンのフリートには他のマシンがありません。",
  unreachable: "接続できません",
  "project not there": "プロジェクトがありません",
  "Install for": "インストール先",
  "{radio} This project": "{radio} このプロジェクト",
  "{radio} User": "{radio} ユーザー",
  Results: "結果",
  failed: "失敗",
  "Needs permission to maintain machines.": "マシンを保守する権限が必要です。",
  "Bump, publish and submit a new version in Skill Studio.":
    "Skill Studio でバージョンを上げて公開し、新しいバージョンを提出します。",
  "Release in Skill Studio": "Skill Studio でリリース",
  "Push to machines…": "マシンにプッシュ…",
  "Open source": "ソースを開く",
  "Open on verified-skill.com": "verified-skill.com で開く",
  "Change version…": "バージョンを変更…",
  "Remove…": "削除…",
  "Copy path": "パスをコピー",
  "Local skill. No registry versions.":
    "ローカルのスキルです。レジストリのバージョンはありません。",
  "pinned {value}": "{value} に固定",
  "Versions could not be read: {error}": "バージョンを読み取れませんでした: {error}",
  "No versions": "バージョンなし",
  installed: "インストール済み",
  Install: "インストール",
  Unpin: "固定を解除",
  Pin: "固定",
  "Update to {latest}": "{latest} に更新",
  "Choose a project to see which skills each agent loads in its folder.":
    "プロジェクトを選ぶと、各エージェントがそのフォルダーで検出するスキルを確認できます。",
  "lock says {lock}": "lock では {lock}",
  pinned: "固定済み",
  "agent only": "エージェントのみ",
  "Also listed as {value}.": "{value} としても表示されています。",
  Problems: "問題",
  "Discovered by": "検出元",
  "No agent reports this skill in this folder.":
    "このフォルダーでこのスキルを報告しているエージェントはありません。",
  "Declared dependencies present": "宣言された依存関係あり",
  "Cannot run here": "ここでは実行できません",
  "Readiness unknown": "準備状況は不明",
  "Identity not reported": "識別情報が報告されていません",
  Folder: "フォルダー",
  "Native thread": "ネイティブ スレッド",
  "No live session selected": "実行中のセッションが選択されていません",
  Thread: "スレッド",
  "Capability evidence stages": "機能の証拠の段階",
  Discovered: "検出済み",
  "Registered in session": "セッションに登録済み",
  "Last safe check": "最後の安全なチェック",
  "Workflow dependencies": "ワークフローの依存関係",
  "{label} workflow capabilities": "{label} のワークフロー機能",
  "{label} dependency checks": "{label} の依存関係チェック",
  "Discovery does not prove instructions loaded or service access. Checks apply only to the machine, provider, folder and session shown.":
    "検出されても、指示が読み込まれたことやサービスにアクセスできることは保証されません。チェックは表示中のマシン、プロバイダー、フォルダー、セッションにのみ適用されます。",
  "Readiness unknown. This machine has not supplied dependency evidence; refresh or update its server.":
    "準備状況は不明です。このマシンは依存関係の証拠を提供していません。更新するか、サーバーを更新してください。",
  "Tools from another machine or account do not satisfy these checks. Configure missing dependencies on this machine; sign-in and access remain under your control.":
    "別のマシンやアカウントのツールでは、これらのチェックを満たせません。不足している依存関係はこのマシンで設定してください。サインインとアクセスは引き続きあなたが管理します。",
  "plugin ": "プラグイン ",
  "as {name}": "{name} として",
  off: "オフ",
  "{copies} separate copies on disk{value}": "ディスク上に {copies} 個の別々のコピー{value}",
  "Agents: {value}. Lockfiles: {value2}. {value3}":
    "エージェント: {value}。ロックファイル: {value2}。{value3}",
  "Every skill each agent discovers for you on this machine, in every project. Turning one off changes only that agent's own settings, so other agents keep it and nothing is deleted. Pick a project to see its project skills too. Click a skill for details.":
    "このマシンで、各エージェントがすべてのプロジェクトで検出するすべてのスキルです。オフにしてもそのエージェント自身の設定が変わるだけなので、他のエージェントでは残り、何も削除されません。プロジェクトを選ぶと、そのプロジェクトのスキルも表示されます。スキルをクリックすると詳細を確認できます。",
  "Which skills each agent discovers in {span}, and whether each still matches the version vskill installed. Filter by agent or by level: project skills live in this folder, user skills apply to every project. Click a skill for details.":
    "各エージェントが {span} で検出するスキルと、それぞれが vskill のインストールしたバージョンと一致しているかを示します。エージェントまたはレベルで絞り込めます。プロジェクトのスキルはこのフォルダーにあり、ユーザーのスキルはすべてのプロジェクトに適用されます。スキルをクリックすると詳細を確認できます。",
  "· showing {length}": "· {length} 件を表示",
  "Search skills": "スキルを検索",
  "Search skills, agents, sources": "スキル、エージェント、ソースを検索",
  "{switch}Only problems{value}": "{switch}問題のみ{value}",
  "Only problems": "問題のみ",
  Agent: "エージェント",
  Tier: "レベル",
  "Scanning skill folders and lockfiles…":
    "スキルのフォルダーとロックファイルをスキャンしています…",
  "The last rescan failed ({error}); showing the previous result.":
    "前回の再スキャンに失敗しました（{error}）。前の結果を表示しています。",
  "Project skills": "プロジェクトのスキル",
  Skill: "スキル",
  Scope: "範囲",
  "Nothing needs attention.": "対応が必要なものはありません。",
  "No skills match these filters.": "条件に一致するスキルはありません。",
  "Choose a project to manage its name, icon, checkouts and actions.":
    "プロジェクトを選ぶと、名前、アイコン、チェックアウト、アクションを管理できます。",
  "Accent color hue": "アクセントカラーの色相",
  "Custom hex accent color": "カスタムの 16 進アクセントカラー",
  "Change accent color": "アクセントカラーを変更",
  "Clear color": "色をクリア",
  "Provider sign-in terminal": "プロバイダーのサインイン用ターミナル",
  "Signed in as {redactedSensitiveText}": "{redactedSensitiveText} としてサインイン中",
  "Signed in as {value}": "{value} としてサインイン中",
  "Sign-in method": "サインイン方法",
  "Provider default": "プロバイダーの既定",
  "Open browser": "ブラウザーを開く",
  "Copy sign-in link": "サインインリンクをコピー",
  "Open docs": "ドキュメントを開く",
  "Cancel sign-in": "サインインをキャンセル",
  "Retry sign-in": "サインインを再試行",
  "Sign out": "サインアウト",
  "Sign in to {value} on {environmentLabel}": "{environmentLabel} で {value} にサインイン",
  "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.":
    "このデバイスでサインインページを開き、このコードを入力して、{environmentLabel} で使うアカウントのアクセスを承認してください。",
  "If the provider asks for confirmation, use the sign-in terminal below.":
    "プロバイダーから確認を求められた場合は、下のサインイン用ターミナルを使ってください。",
  "Loading sign-in terminal…": "サインイン用ターミナルを読み込んでいます…",
  "If the final localhost page does not load, paste its full URL here.{input}":
    "最後の localhost ページが読み込まれない場合は、その完全な URL をここに貼り付けてください。{input}",
  "Sensitive, stored separately": "機密、別に保存",
  "Plain text": "プレーンテキスト",
  "Sensitive values are stored separately and never returned to the app.":
    "機密の値は別に保存され、アプリに返されることはありません。",
  Updating: "更新中",
  "Update now": "今すぐ更新",
  "{span}or, update manually using{span2}": "{span}または次のコマンドで手動更新{span2}",
  "Copy update command": "更新コマンドをコピー",
  "Turned on automatically because its CLI is signed in.{button}":
    "CLI がサインイン済みのため自動でオンになりました。{button}",
  "This instance uses {code}, which is not available in this build. Its configuration is preserved.":
    "このインスタンスは {code} を使いますが、このビルドでは利用できません。設定は保持されます。",
  "Continue authentication": "認証を続ける",
  "Instance label": "インスタンスのラベル",
  "usage limit rule": "使用量上限のルール",
  "only these models": "これらのモデルのみ",
  "excluded models": "除外するモデル",
  "switch threshold": "切り替えのしきい値",
  "reset wait": "リセットの待機",
  "subscription change approval": "サブスクリプション変更の承認",
  "Continue on a new subscription automatically": "新しいサブスクリプションで自動的に続行",
  "banked reset use": "貯めたリセットの利用",
  "Keep banked resets for manual use": "貯めたリセットは手動で使うために残す",
  "credit spending": "クレジットの消費",
  "Stop spending credits automatically": "クレジットの消費を自動で停止",
  "API credit use": "API クレジットの利用",
  "Stop using API credits automatically": "API クレジットの利用を自動で停止",
  "Use machine settings": "マシンの設定を使う",
  "Reset to built-in": "組み込みに戻す",
  custom: "カスタム",
  "Add argument": "引数を追加",
  "No connected devices": "接続済みのデバイスはありません",
  "Loading devices": "デバイスを読み込み中",
  "Connect an execution environment before configuring providers.":
    "プロバイダーを設定する前に実行環境を接続してください。",
  "Reading connected execution environments.": "接続済みの実行環境を読み込んでいます。",
  "Refresh provider status": "プロバイダーの状態を更新",
  "Refreshing providers": "プロバイダーを更新中",
  "Configure agents on {environmentLabel}. Add Copilot, Grok Build, Gemini or another agent, complete setup, then choose its models in chat.":
    "{environmentLabel} のエージェントを設定します。Copilot、Grok Build、Gemini などのエージェントを追加し、設定を完了してから、チャットでモデルを選んでください。",
  "This provider instance is no longer available on this device.":
    "このプロバイダーのインスタンスはこのデバイスではもう利用できません。",
  "No providers configured.": "プロバイダーは設定されていません。",
  "This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "この間隔はここで設定し、タイマー発火時にプロバイダーの確認を実行できるかは共有のバックグラウンド活動ポリシーが決めます。カスタムの間隔は一般設定で「詳細」として表示されます。",
  "provider health check interval": "プロバイダーの状態確認の間隔",
  "Decrease provider health check interval": "プロバイダーの状態確認の間隔を短くする",
  "Provider health check interval in seconds": "プロバイダーの状態確認の間隔（秒）",
  "Increase provider health check interval": "プロバイダーの状態確認の間隔を長くする",
  seconds: "秒",
  "Antigravity setup": "Antigravity の設定",
  "Enable Antigravity": "Antigravity を有効にする",
  "Uses the custom binary path below. Installation keeps that path.":
    "下のカスタムのバイナリパスを使います。インストールしてもそのパスは保持されます。",
  "Automatic installation unavailable. Set a binary path or use another environment.":
    "自動インストールは利用できません。バイナリのパスを設定するか、別の環境を使ってください。",
  "Antigravity download": "Antigravity のダウンロード",
  "Cancel installation": "インストールをキャンセル",
  "Update Antigravity": "Antigravity を更新",
  "Reinstall Antigravity": "Antigravity を再インストール",
  "Retry installation": "インストールを再試行",
  "Install managed runtime": "管理されたランタイムをインストール",
  "Install Antigravity": "Antigravity をインストール",
  "Remove downloaded runtime": "ダウンロードしたランタイムを削除",
  "Retry setup status": "設定状態を再確認",
  "Skip for now": "今はスキップ",
  "One step needs the administrator password": "1 つの手順で管理者パスワードが必要です",
  "SpecWithCode never asks for it. In a terminal on {environmentLabel}, read the script, run this line, then press Retry.":
    "SpecWithCode がパスワードを求めることはありません。{environmentLabel} のターミナルでスクリプトを読み、この行を実行してから「再試行」を押してください。",
  "Your steps": "あなたの手順",
  "Provisioning never signs in, copies sign-ins, allows workers or turns on billing.":
    "プロビジョニングでは、サインイン、サインインのコピー、ワーカーの許可、課金の有効化は一切行いません。",
  "Log: {logPath}": "ログ: {logPath}",
  "Provision {environmentLabel}": "{environmentLabel} をプロビジョニング",
  "Installs the tools workers need, at the versions this release pins, on {environmentLabel} itself. It never restarts the SpecWithCode server there, signs in, allows workers or turns on billing.":
    "ワーカーに必要なツールを、このリリースで固定されたバージョンで {environmentLabel} 自体にインストールします。そこで SpecWithCode サーバーを再起動したり、サインイン、ワーカーの許可、課金の有効化をしたりすることはありません。",
  "Checking {environmentLabel}…": "{environmentLabel} を確認しています…",
  "Check and finish": "確認して完了",
  "Provisioning…": "プロビジョニングしています…",
  "Run again": "もう一度実行",
  "Needs permission to maintain that machine": "そのマシンを保守する権限が必要です",
  Provision: "プロビジョニング",
  "provider order": "プロバイダーの順序",
  "Providers for the recommended model": "推奨モデルのプロバイダー",
  "Rename machine": "マシン名を変更",
  "Runs on, thread rows, the sidebar and your other devices show this name.":
    "実行先、スレッドの行、サイドバー、ほかのデバイスにこの名前が表示されます。",
  "Short name": "短い名前",
  "Computer name: {hostLabel}, unchanged.": "コンピュータ名: {hostLabel}（変更されません）",
  "Call it {name}": "{name} と呼ぶ",
  "An old record of this computer, which can't connect, is still called {name}. Remove it so only this machine has the name.":
    "接続できないこのコンピュータの古い記録が、まだ {name} という名前です。このマシンだけがこの名前になるよう削除してください。",
  "Another record of this computer is already called {name}. If it is an old copy, remove it under Other machines.":
    "このコンピュータの別の記録がすでに {name} という名前です。古いコピーなら「ほかのマシン」で削除してください。",
  "{host} is already called {name}. Two machines with one name are hard to tell apart.":
    "{host} がすでに {name} という名前です。同じ名前のマシンが2台あると見分けにくくなります。",
  "{host}, which can't connect now, is already called {name}. If it is gone, remove it under Other machines.":
    "今は接続できない {host} がすでに {name} という名前です。もう使っていないなら「ほかのマシン」で削除してください。",
  "Use the computer name": "コンピュータ名を使う",
  "Chip letters": "チップの文字",
  "Narrow chip": "狭いチップ",
  "Customize chip letters, color and icon": "チップの文字・色・アイコンをカスタマイズ",
  "2 or 3 characters for a chip too narrow for the name. Empty follows the name.":
    "名前が入らない狭いチップに表示する2〜3文字。空欄なら名前から決まります。",
  "Old record": "古い記録",
  "Old record: this machine joined again as a new one":
    "古い記録: このマシンは新しいマシンとして再参加しました",
  "Remove old record": "古い記録を削除",
  "Could not remove the old record": "古い記録を削除できませんでした",
  "Remove the old record of {name} ({host}) from this device?\nThis machine joined again as a new one and keeps working; only the dead record and its cached threads here go.":
    "{name}（{host}）の古い記録をこのデバイスから削除しますか？\nこのマシンは新しいマシンとして再参加し、引き続き動作します。削除されるのは使われなくなった記録と、ここにキャッシュされたスレッドだけです。",
  "Use 2 or 3 characters.": "2〜3文字にしてください。",
  "{name} wears {color}": "{name} の色は {color}",
  "Change the color of {name}, now {color}": "{name} の色を変更（現在は {color}）",
  "Change color": "色を変更",
  "Color of {name}": "{name} の色",
  "{color}, also on {names}": "{color}（{names} も使用中）",
  "Letters under a color name the machines that wear it.":
    "色の下の文字は、その色を使っているマシンを示します。",
  Violet: "バイオレット",
  Teal: "ティール",
  Amber: "アンバー",
  Rose: "ローズ",
  Blue: "ブルー",
  Green: "グリーン",
  Orange: "オレンジ",
  Slate: "スレート",
  "Computer name {hostLabel}": "コンピュータ名 {hostLabel}",
  "Use {defaultName}": "{defaultName} を使う",
  "Waiting for sample": "サンプルを待っています",
  "Updated {span}{value}": "更新: {span}{value}",
  process: "プロセス",
  processes: "プロセス",
  Read: "読み取り",
  Write: "書き込み",
  "Available when this page runs inside the desktop app.":
    "このページがデスクトップアプリ内で動作している場合に利用できます。",
  "Resource history period": "リソース履歴の期間",
  "{span} CPU average": "{span} CPU 平均",
  "{span} I/O reads": "{span} I/O 読み取り",
  "{span} I/O writes": "{span} I/O 書き込み",
  "CPU avg {value}%": "CPU 平均 {value}%",
  "CPU peak {value}%": "CPU ピーク {value}%",
  "Read {value}": "読み取り {value}",
  "Write {value}": "書き込み {value}",
  Category: "カテゴリー",
  "Read Total": "読み取り合計",
  "Write Total": "書き込み合計",
  "Waiting for the native process monitor.": "ネイティブのプロセスモニターを待っています。",
  "Peak CPU": "ピーク CPU",
  "Peak Mem": "ピークメモリ",
  "No retained process samples in this window.":
    "この期間に保持されたプロセスのサンプルはありません。",
  Component: "コンポーネント",
  Operation: "操作",
  "Logical Read": "論理読み取り",
  "Logical Write": "論理書き込み",
  Count: "件数",
  "No instrumented application I/O has been recorded yet.":
    "計測対象のアプリの I/O はまだ記録されていません。",
  Native: "ネイティブ",
  "Refresh resource telemetry": "リソースのテレメトリを更新",
  "Refresh telemetry snapshot": "テレメトリのスナップショットを更新",
  "SpecWithCode system footprint": "SpecWithCode のシステム使用量",
  "Live native counters for the server, providers, terminals, desktop processes, and the monitor itself.":
    "サーバー、プロバイダー、ターミナル、デスクトップのプロセス、モニター自体のリアルタイムのネイティブカウンター。",
  "{span}Sampling every {value}": "{span}{value} ごとにサンプリング",
  "Current CPU": "現在の CPU",
  "Resident memory": "常駐メモリ",
  "Process count": "プロセス数",
  "Read throughput": "読み取りスループット",
  "Write throughput": "書き込みスループット",
  "CPU speed limit": "CPU 速度の制限",
  "Backend + agents": "バックエンド + エージェント",
  Desktop: "デスクトップ",
  "Monitor overhead": "モニターのオーバーヘッド",
  "Retry monitor": "モニターを再試行",
  "{span}Host state": "{span}ホストの状態",
  "Power source": "電源",
  "Low power mode": "低電力モード",
  Thermal: "温度",
  "Desktop host signals not connected": "デスクトップホストの信号が接続されていません",
  "Power, idle, lock, and thermal state are supplied by the desktop host. Process telemetry remains fully active in this browser session.":
    "電源、アイドル、ロック、温度の状態はデスクトップホストから提供されます。プロセスのテレメトリはこのブラウザセッションで引き続き完全に動作します。",
  "{span}Collection health": "{span}収集の状態",
  "Native process monitor": "ネイティブプロセスモニター",
  "Electron main process": "Electron メインプロセス",
  "Collection time": "収集時間",
  "Process scan": "プロセススキャン",
  Inaccessible: "アクセス不可",
  Sidecar: "Sidecar",
  Restarts: "再起動回数",
  "Waiting for collector health.": "コレクターの状態を待っています。",
  "Identity: {span}": "識別子: {span}",
  "PID + start time": "PID + 開始時刻",
  "Logical bytes by operation": "操作ごとの論理バイト数",
  "Native counters identify which process is reading or writing. These application-level counters identify known SpecWithCode operations so process spikes can be correlated with specific persistence and logging paths.":
    "ネイティブカウンターは、どのプロセスが読み書きしているかを示します。これらのアプリケーションレベルのカウンターは既知の SpecWithCode の操作を識別し、プロセスの急増を特定の永続化やログの経路と結び付けられるようにします。",
  "Delete finished ({length})": "完了済みを削除（{length}）",
  "Search routines": "ルーティンを検索",
  Provider: "プロバイダー",
  State: "状態",
  "Group by {value}": "{value}でグループ化",
  "paused and finished": "一時停止中と完了済み",
  Run: "実行",
  Pause: "一時停止",
  Resume: "再開",
  Deliveries: "配信",
  "Deliveries · {title}": "配信 · {title}",
  "Recent requests to this routine's webhook URL.":
    "このルーティンの Webhook URL への最近のリクエスト。",
  "Loading delivery…": "配信を読み込み中…",
  "Signature verified": "署名を検証済み",
  "No run was started for this request.": "このリクエストでは実行は開始されませんでした。",
  "Empty placeholders: {value}": "空のプレースホルダー: {value}",
  "Body (truncated)": "本文（切り詰め）",
  Body: "本文",
  "Loading deliveries…": "配信を読み込み中…",
  "No requests yet.": "まだリクエストはありません。",
  "{length} empty placeholder": "空のプレースホルダー {length} 件",
  "New routine": "新しいルーティン",
  "No environments available": "利用できる環境がありません",
  "Connect an environment to manage routines.": "ルーティンを管理するには環境を接続してください。",
  "The URL appears after you save.": "URL は保存後に表示されます。",
  "Webhook URL": "Webhook URL",
  "Held for up to 24 hours while this environment is offline. ":
    "この環境がオフラインの間、最大 24 時間保持されます。 ",
  "Forwarded live. Requests fail while this environment is offline. ":
    "即時に転送されます。この環境がオフラインの間はリクエストが失敗します。 ",
  "Change in Connections": "接続で変更",
  "Edit routine": "ルーティンを編集",
  "Run a prompt automatically — on an interval, at a fixed time, or when a webhook is called.":
    "プロンプトを自動で実行します。一定間隔、決まった時刻、または Webhook が呼ばれたときに実行します。",
  "Reconnect this environment before saving.": "保存する前にこの環境を再接続してください。",
  "Runs on": "実行先",
  "Unavailable environment": "利用できない環境",
  "This routine no longer exists.": "このルーティンはもう存在しません。",
  "e.g. Check for Sentry issues": "例: Sentry の問題を確認",
  "Select a project": "プロジェクトを選択",
  "Create a new worktree": "新しい worktree を作成",
  "Use the project checkout": "プロジェクトの checkout を使用",
  "Use a specific checkout": "特定の checkout を使用",
  "Runs in its own thread, which keeps this routine's history apart from the coordinator.":
    "専用のスレッドで実行されるため、このルーティンの履歴はコーディネーターと分けて保たれます。",
  "Runs in a thread of its own, named after the routine: the first run starts it in this workspace and later runs continue it.":
    "ルーティン名のついた専用スレッドで実行されます。初回の実行でこのワークスペースに作成され、以降の実行はそれを続けます。",
  "Continues the worker thread it was set up from.": "設定元のワーカースレッドを続けます。",
  "Base branch": "ベースブランチ",
  "Checkout path": "Checkout のパス",
  Prompt: "プロンプト",
  "What should the agent do each time this runs?": "実行のたびにエージェントは何をすべきですか？",
  "Use a specific model": "特定のモデルを使用",
  "Every run uses this model.": "すべての実行でこのモデルを使います。",
  "The routine's thread starts on this model, then each run uses what its next turn would, switching to a provider with room when one runs out.":
    "ルーティンのスレッドはこのモデルで始まり、その後の各実行は次のターンが使うモデルを使います。上限に達したら余裕のあるプロバイダーに切り替えます。",
  "This routine uses a legacy interval below one minute. Saving updates it to at least one minute.":
    "このルーティンは 1 分未満の旧形式の間隔を使っています。保存すると 1 分以上に更新されます。",
  Schedule: "スケジュール",
  "Schedule type": "スケジュールの種類",
  Once: "1 回",
  "At a time": "指定時刻",
  "Every interval": "一定間隔",
  "On webhook": "Webhook 時",
  "When I ask": "依頼したとき",
  Monthly: "毎月",
  "Skip requests older than": "次より古いリクエストをスキップ",
  "minutes, optional": "分（任意）",
  "Run every request": "すべてのリクエストを実行",
  "Require signature": "署名を必須にする",
  "Reject requests without a valid HMAC-SHA256 signature of the body.":
    "本文の有効な HMAC-SHA256 署名がないリクエストを拒否します。",
  Header: "ヘッダー",
  Prefix: "プレフィックス",
  Encoding: "エンコーディング",
  hex: "hex",
  Secret: "シークレット",
  Unchanged: "変更なし",
  "Shared secret": "共有シークレット",
  "Runs only when you press Run now, or an agent runs it for you.":
    "「今すぐ実行」を押したとき、またはエージェントが代わりに実行したときだけ実行されます。",
  "Run once at": "1 回だけ実行する日時",
  "then it turns off": "その後オフになります",
  Day: "日",
  at: "時刻",
  "Run at": "実行時刻",
  on: "曜日",
  "Days to run": "実行する曜日",
  "Run every": "実行間隔",
  minutes: "分",
  Enabled: "有効",
  "Paused routines stay saved but do not run.":
    "一時停止中のルーティンは保存されたままですが実行されません。",
  "Save routine": "ルーティンを保存",
  "Create routine": "ルーティンを作成",
  "Overridden by": "上書き元",
  "Terminal font preview": "ターミナルフォントのプレビュー",
  "What's new": "新機能",
  Nightly: "Nightly",
  Latest: "Latest",
  "Background Activity": "バックグラウンドアクティビティ",
  "Tune the shared power policy and the background intervals that feed it.":
    "共有の電源ポリシーと、それに使われるバックグラウンド間隔を調整します。",
  "Shared policy": "共有ポリシー",
  "Controls whether background work may run after a subscribed interval fires.":
    "登録された間隔が経過した後にバックグラウンド作業を実行できるかを制御します。",
  "Shared background policy": "共有バックグラウンドポリシー",
  "Refresh remote branch status in the background.":
    "リモートブランチの状態をバックグラウンドで更新します。",
  "Decrease Git fetch interval": "Git fetch の間隔を短くする",
  "Git fetch interval in seconds": "Git fetch の間隔（秒）",
  "Increase Git fetch interval": "Git fetch の間隔を長くする",
  "Provider health interval": "プロバイダーのヘルスチェック間隔",
  "Refresh provider availability, versions, auth state, and model metadata.":
    "プロバイダーの可用性、バージョン、認証状態、モデルのメタデータを更新します。",
  "Decrease provider health interval": "プロバイダーのヘルスチェック間隔を短くする",
  "Provider health interval in seconds": "プロバイダーのヘルスチェック間隔（秒）",
  "Increase provider health interval": "プロバイダーのヘルスチェック間隔を長くする",
  "Host power monitor": "ホストの電源モニター",
  "Poll host power state while clients are active.":
    "クライアントがアクティブな間、ホストの電源状態を確認します。",
  "Decrease active host power interval": "アクティブ時のホスト電源間隔を短くする",
  "Active host power interval in seconds": "アクティブ時のホスト電源間隔（秒）",
  "Increase active host power interval": "アクティブ時のホスト電源間隔を長くする",
  "Idle host monitor": "アイドル時のホストモニター",
  "Poll host power state when no foreground client is active.":
    "前面のクライアントがアクティブでないときにホストの電源状態を確認します。",
  "Decrease idle host power interval": "アイドル時のホスト電源間隔を短くする",
  "Idle host power interval in seconds": "アイドル時のホスト電源間隔（秒）",
  "Increase idle host power interval": "アイドル時のホスト電源間隔を長くする",
  "Reset all": "すべてリセット",
  contrast: "コントラスト",
  "glass opacity": "ガラスの不透明度",
  "environment identification": "環境の識別表示",
  "diff colors": "差分の色",
  "Blue & orange": "青とオレンジ",
  "Red & green": "赤と緑",
  "Red & green (default)": "赤と緑（デフォルト）",
  "composer context": "入力欄のコンテキスト",
  "Keep composer context visible in active threads":
    "アクティブなスレッドで入力欄のコンテキストを表示したままにする",
  "chat width": "チャットの幅",
  "Comfortable (default)": "標準（デフォルト）",
  Wide: "広い",
  Full: "全幅",
  "what threads show": "スレッドに表示する内容",
  "{panelAnimationDurationMs} ms": "{panelAnimationDurationMs} ミリ秒",
  "Panel animation duration": "パネルアニメーションの長さ",
  "panel animations": "パネルアニメーション",
  "font smoothing": "フォントのスムージング",
  "word wrapping": "折り返し",
  "Wrap code, diffs, and file previews by default":
    "コード、差分、ファイルプレビューをデフォルトで折り返す",
  "Advanced{switch}": "詳細{switch}",
  "Show advanced typography settings": "詳細なタイポグラフィ設定を表示",
  "{value} px": "{value} px",
  "{px} px": "{px} px",
  "Legacy features": "旧機能",
  "project grouping": "プロジェクトのグループ化",
  "project order": "プロジェクトの並び順",
  "working section": "「作業中」セクション",
  "auto-resolve on verified merge": "検証済みマージで自動完了",
  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.":
    "放置しても作業が完了扱いになることはありません。スヌーズは作業中のスレッドを一時的に隠すだけで、完了、エラー、承認リクエストがあれば早めに戻ります。",
  "time format": "時刻の形式",
  "Timestamp format": "タイムスタンプの形式",
  "response streaming": "応答のストリーミング",
  "diff whitespace changes": "差分の空白の変更",
  "Hide whitespace changes by default": "空白の変更をデフォルトで隠す",
  "default diff file state": "差分ファイルのデフォルト状態",
  Collapsed: "折りたたみ",
  Expanded: "展開",
  "diff layout": "差分のレイアウト",
  "proactive panels": "先回りパネル",
  "skills in slash menu": "スラッシュメニューのスキル",
  "rich text composer": "リッチテキスト入力欄",
  "collapse composer on scroll": "スクロール時に入力欄を折りたたむ",
  "context window indicator": "コンテキストウィンドウ表示",
  "send shortcut": "送信のショートカット",
  "follow-up behavior": "追加入力の扱い",
  Queue: "キュー",
  Steer: "誘導",
  "suggested prompts": "おすすめプロンプト",
  "provider update checks": "プロバイダーの更新確認",
  "Check provider versions": "プロバイダーのバージョンを確認",
  "continue threads after restarts": "再起動後にスレッドを続行",
  "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.":
    "この共有ポリシーは、Git の更新やプロバイダーのヘルスチェックなどのバックグラウンド作業を、それぞれの間隔が経過した後に実行するかを決めます。",
  "background activity": "バックグラウンドアクティビティ",
  "Background activity profile": "バックグラウンドアクティビティのプロファイル",
  "Configure advanced background activity": "詳細なバックグラウンドアクティビティを設定",
  "Configure background activity": "バックグラウンドアクティビティを設定",
  "add project base directory": "プロジェクトのベースディレクトリを追加",
  "Add project base directory": "プロジェクトのベースディレクトリを追加",
  "unpin confirmation": "固定解除の確認",
  "Confirm thread unpinning": "スレッドの固定解除を確認する",
  "archive confirmation": "アーカイブの確認",
  "Confirm thread archiving": "スレッドのアーカイブを確認する",
  "delete confirmation": "削除の確認",
  "Confirm thread deletion": "スレッドの削除を確認する",
  "quit shortcut behavior": "終了ショートカットの動作",
  "Quit shortcut behavior": "終了ショートカットの動作",
  "text generation model": "テキスト生成モデル",
  "Connect an environment to choose its text generation model.":
    "テキスト生成モデルを選ぶには環境を接続してください。",
  "No text generation providers available.": "利用できるテキスト生成プロバイダーがありません。",
  "View diagnostics": "診断を表示",
  "View licenses": "ライセンスを表示",
  "Loading archived threads": "アーカイブ済みスレッドを読み込み中",
  "Could not load archived threads": "アーカイブ済みスレッドを読み込めませんでした",
  "No archived threads": "アーカイブ済みスレッドはありません",
  "Archived {value} · Created {value2}": "アーカイブ {value} · 作成 {value2}",
  Unarchive: "アーカイブを解除",
  "No {noun} match “{value}”.": "「{value}」に一致する{noun}はありません。",
  "{first}–{last} of {total}": "{first}–{last} / {total}",
  "Previous page": "前のページ",
  "Page {value} of {pageCount}": "{value} / {pageCount} ページ",
  "Next page": "次のページ",
  "Open all environments": "すべての環境を開く",
  "Nothing to choose yet.": "まだ選べるものがありません。",
  "Applying settings {connective}": "設定を適用中{connective}",
  "Applying settings for": "設定の適用先",
  "No environments": "環境なし",
  "All environments": "すべての環境",
  "No checkout": "Checkout なし",
  "Unavailable project": "利用できないプロジェクト",
  "All projects": "すべてのプロジェクト",
  "Enable snapshots": "スナップショットを有効にする",
  "Include app text in snapshots": "スナップショットにアプリのテキストを含める",
  "Change shortcut": "ショートカットを変更",
  "Shortcut permissions": "ショートカットの権限",
  "Whoosh {span}": "Whoosh {span}",
  Click: "Click",
  "Play Whoosh": "Whoosh を再生",
  "Play Click": "Click を再生",
  "Flash captured window": "キャプチャしたウィンドウを点滅させる",
  "Animate snapshots": "スナップショットをアニメーション表示",
  "Set up snapshots": "スナップショットを設定",
  "Reinstall helper": "ヘルパーを再インストール",
  "Capture needs attention. Go back to check access.":
    "キャプチャに対応が必要です。戻ってアクセス権を確認してください。",
  "Couldn't finish this step. Try again or check Advanced for help.":
    "この手順を完了できませんでした。もう一度試すか、「詳細」でヘルプを確認してください。",
  "Included with SpecWithCode. No download needed.":
    "SpecWithCode に含まれています。ダウンロードは不要です。",
  "Disable extension": "拡張機能を無効にする",
  "Remove capture helper": "キャプチャヘルパーを削除",
  "Update helper": "ヘルパーを更新",
  "Install helper": "ヘルパーをインストール",
  "Enabling…": "有効化中…",
  "Working…": "処理中…",
  "Update extension": "拡張機能を更新",
  "Install extension": "拡張機能をインストール",
  "Enable extension": "拡張機能を有効にする",
  "Test capture and continue": "キャプチャをテストして続行",
  "Allow capture": "キャプチャを許可",
  "Save and finish": "保存して完了",
  "Coming Soon": "近日公開",
  "This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in General settings.":
    "この間隔は Git 専用です。タイマーが作動したときに Git を更新できるかは、共有のバックグラウンドアクティビティポリシーが引き続き決めます。カスタム間隔は一般設定で「詳細」と表示されます。",
  "fetch interval": "fetch の間隔",
  "Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.":
    "リモートブランチをバックグラウンドで更新します。0 にすると Git の自動プロンプトを避けられます。",
  "Decrease fetch interval": "fetch の間隔を短くする",
  "Automatic Git fetch interval in seconds": "Git の自動 fetch の間隔（秒）",
  "Increase fetch interval": "fetch の間隔を長くする",
  "Could not scan the server environment": "サーバー環境をスキャンできませんでした",
  "Nothing detected yet": "まだ何も検出されていません",
  "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.":
    "サーバーに Git をインストールし、ワークスペースに必要なホスティング連携や認証情報を追加してから、再スキャンしてください。",
  Scan: "スキャン",
  "Rescan server environment": "サーバー環境を再スキャン",
  "Rescan Git and hosting integrations": "Git とホスティング連携を再スキャン",
  "Connect an environment to inspect its version control tools and hosting integrations.":
    "バージョン管理ツールとホスティング連携を確認するには環境を接続してください。",
  "source control writing style": "バージョン管理の文章スタイル",
  "Custom source control instructions for all selected environments":
    "選択したすべての環境に対するバージョン管理のカスタム指示",
  "Write the instructions each selected environment should use.":
    "選択した各環境で使う指示を書いてください。",
  "Apply instructions to all": "指示をすべてに適用",
  "Write custom instructions for all": "すべてにカスタム指示を書く",
  "Keep titles concise. Use short bullet points in descriptions.":
    "タイトルは簡潔に。説明では短い箇条書きを使う。",
  "Custom source control writing instructions": "バージョン管理の文章に関するカスタム指示",
  "change request templates": "変更リクエストのテンプレート",
  "Connect an environment to choose its source control writer model.":
    "バージョン管理の文章用モデルを選ぶには環境を接続してください。",
  "Use a separate source control writer model": "バージョン管理の文章に別のモデルを使う",
  "worktree storage": "worktree の保存場所",
  "Inside project": "プロジェクト内",
  "Custom folder": "カスタムフォルダー",
  "App-managed": "アプリが管理",
  "Worktree location": "Worktree の場所",
  "Storage differs across selected machines.": "選択したマシンで保存場所が異なります。",
  "Each selected machine uses its own worktree storage. Select one machine to inspect its resolved path.":
    "選択した各マシンは独自の worktree 保存場所を使います。1 台を選ぶと解決済みのパスを確認できます。",
  days: "日",
  "Update the selected machines to configure project worktree cleanup.":
    "プロジェクトの worktree のクリーンアップを設定するには、選択したマシンを更新してください。",
  "Update the selected environments to use storage cleanup, or choose a machine that supports it.":
    "保存領域のクリーンアップを使うには選択した環境を更新するか、対応しているマシンを選んでください。",
  Inherit: "継承",
  "{path}, checked {value}{value2}. Copies that share disk space (APFS clones) count in full here, so the disk may use less.":
    "{path}、確認日時 {value}{value2}。ディスク領域を共有するコピー（APFS クローン）はここでは全量で数えられるため、実際の使用量はもっと少ない場合があります。",
  Workers: "ワーカー",
  workers: "ワーカー",
  " Allowing them needs Manage access.": " 許可するには管理権限が必要です。",
  "Most access a worker gets": "ワーカーの最大アクセス",
  "the most access a worker gets": "ワーカーの最大アクセス",
  "The most a worker started on {label} may do, even when its coordinator has more.":
    "{label} で起動したワーカーができることの上限です。コーディネーターの権限がそれより大きくても変わりません。",
  "Change access": "アクセスを変更",
  "Private machines could not be checked. Refresh to retry.":
    "プライベートマシンを確認できませんでした。更新して再試行してください。",
  "Saved for the machine picker": "マシン選択用に保存済み",
  "Approve again": "もう一度承認",
  "Connect machine": "マシンを接続",
  "Stop workers": "ワーカーを停止",
  "Coordinators on this machine can no longer start threads on {label}. Workers already running there keep running.":
    "このマシンのコーディネーターは {label} でスレッドを開始できなくなります。すでにそこで動いているワーカーは動き続けます。",
  "Remove machine": "マシンを削除",
  "Hide readiness": "準備状況を隠す",
  "Checking your private machines…": "プライベートマシンを確認中…",
  "No other machines yet. Add another computer or a server you rent below.":
    "ほかのマシンはまだありません。下で別のコンピューターかレンタルサーバーを追加してください。",
  "Connect automatically": "自動で接続",
  "Let agents on this machine start work on another computer.":
    "このマシンのエージェントが別のコンピューターで作業を開始できるようにします。",
  "Connect command": "接続コマンド",
  "this machine's ID": "このマシンの ID",
  "Without its window, run this command on that machine instead:":
    "そのウィンドウがない場合は、代わりにそのマシンで次のコマンドを実行してください:",
  "join line command": "参加用コマンド",
  "It works once, within an hour.": "1 時間以内に 1 回だけ使えます。",
  "Invitation from the other machine": "別のマシンからの招待",
  "swc-machine-…": "swc-machine-…",
  "Add machine": "マシンを追加",
  "Adding a Linux server you rent? Start with the {a}.":
    "レンタルした Linux サーバーを追加しますか？ まず{a}をご覧ください。",
  "Linux worker guide": "Linux ワーカーガイド",
  "Link SpecWithCode Connect here first, then make a line to paste on your main machine.":
    "まずここで SpecWithCode Connect をリンクし、メインのマシンに貼り付ける行を作成してください。",
  "Make a join line": "参加用の行を作成",
  "Turn Auto off": "Auto をオフにする",
  "Long audio is transcribed first (speech to text), the transcript is split into chunks that fit the model's context, and the cheaper model works through the chunks. Auto never sends audio to a model that cannot hear it.":
    "長い音声はまず文字起こしされ（音声からテキスト）、文字起こしはモデルのコンテキストに収まるチャンクに分割され、より安いモデルが順に処理します。Auto は音声を聞けないモデルに音声を送ることはありません。",
  "A failure on the cheaper model gets one retry on the model the work would have used without Auto. Model changes happen only between turns.":
    "より安いモデルで失敗した場合、Auto なしで使われていたはずのモデルで 1 回だけ再試行します。モデルの切り替えはターンの合間にのみ行われます。",
  "Routing conflicts": "ルーティングの競合",
  "task tiers": "タスクのティア",
  "Default ({value})": "デフォルト（{value}）",
  "Let Auto use paid API models?": "Auto に有料 API モデルの使用を許可しますか？",
  "Workers in this project may run on providers billed per token, up to the tier you picked. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "このプロジェクトのワーカーは、選んだティアまでのトークン課金のプロバイダーで実行される場合があります。それらのターンは API 料金でプロバイダーの API アカウントに請求されます。SpecWithCode はその残高を読み取ったり上限を設けたりできないため、プロバイダー側で支出上限を設定してください。",
  "Workers may run on providers billed per token, up to the tier you picked, in every project that does not override this. Those turns are billed to the provider's API account at API rates. SpecWithCode cannot read or cap that balance; set a spend limit with the provider.":
    "ワーカーは、これを上書きしていないすべてのプロジェクトで、選んだティアまでのトークン課金のプロバイダーで実行される場合があります。それらのターンは API 料金でプロバイダーの API アカウントに請求されます。SpecWithCode はその残高を読み取ったり上限を設けたりできないため、プロバイダー側で支出上限を設定してください。",
  "Allow paid API": "有料 API を許可",
  "The team rules file has an error, so no agent turn can start on this machine. Fixing the file resumes agents without a restart.{value}":
    "チームのルールファイルにエラーがあるため、このマシンではエージェントのターンを開始できません。ファイルを修正すると再起動なしでエージェントが再開します。{value}",
  "See {contact}.": "{contact} を参照してください。",
  "{value}Your own choices come back if the rules are removed.":
    "{value}ルールが削除されると、あなた自身の選択が戻ります。",
  "Why this is locked: {contact}.": "ロックされている理由: {contact}。",
  "Choose a color": "色を選択",
  "Theme name": "テーマ名",
  "e.g. Aurora": "例: Aurora",
  Light: "ライト",
  Dark: "ダーク",
  "Theme appearance": "テーマの外観",
  Colors: "色",
  "Two colors, rest derived": "2 色を指定、残りは自動生成",
  "Filter colors": "色を絞り込む",
  "Use advanced theme colors": "テーマの詳細な色を使う",
  "No matches.": "一致するものはありません。",
  Background: "背景",
  Accent: "アクセント",
  "Edit theme": "テーマを編集",
  "Create theme": "テーマを作成",
  "Select an element · Esc to cancel": "要素を選択 · Esc でキャンセル",
  "Select a color below": "下で色を選択",
  "Cancel inspecting app colors": "アプリの色の検査をキャンセル",
  "Inspect app colors": "アプリの色を検査",
  Inspect: "検査",
  "Cancel and clear the selection": "キャンセルして選択を解除",
  "Pick a color from the app": "アプリから色を取得",
  "Expand the theme editor": "テーマエディターを展開",
  "Minimize the theme editor": "テーマエディターを最小化",
  "Close the theme editor": "テーマエディターを閉じる",
  "Save changes": "変更を保存",
  "Theme JSON": "テーマの JSON",
  "Add a theme": "テーマを追加",
  "or import a file": "またはファイルをインポート",
  "Reading…": "読み込み中…",
  "Already installed": "インストール済み",
  "Keep both": "両方を残す",
  "Update existing": "既存のものを更新",
  "Theme file": "テーマファイル",
  "Drop SpecWithCode or VS Code .json files":
    "SpecWithCode または VS Code の .json ファイルをドロップ",
  "Add theme": "テーマを追加",
  "Use for light mode only": "ライトモードのみに使用",
  "Use for dark mode only": "ダークモードのみに使用",
  "Search community themes": "コミュニティのテーマを検索",
  "Find open-source themes from Open VSX.": "Open VSX からオープンソースのテーマを探します。",
  "Search Open VSX themes": "Open VSX のテーマを検索",
  "Search themes...": "テーマを検索...",
  Popular: "人気",
  Sort: "並べ替え",
  "Sort themes": "テーマを並べ替え",
  "Searching themes...": "テーマを検索中...",
  "No supported open-source themes found": "対応するオープンソースのテーマが見つかりません",
  "{publisher} · {value} downloads": "{publisher} · {value} ダウンロード",
  "A community color theme for your editor.": "エディター向けのコミュニティ製カラーテーマ。",
  "Update “{name}”?": "「{name}」を更新しますか？",
  "This replaces its installed variants, including any local edits. Variants no longer in the extension will be removed.":
    "インストール済みのバリアントがローカルの編集も含めて置き換えられます。拡張機能にもう含まれないバリアントは削除されます。",
  "Update theme": "テーマを更新",
  "Light and dark theme variants": "ライトとダークのテーマバリアント",
  "Duplicate theme": "テーマを複製",
  "Export theme file": "テーマファイルをエクスポート",
  "Remove themes": "テーマを削除",
  "Remove theme": "テーマを削除",
  "Use the first variants for light and dark": "最初のバリアントをライトとダークに使う",
  "Use for both light and dark": "ライトとダークの両方に使う",
  "Appearance mode": "外観モード",
  "Follow the system appearance": "システムの外観に合わせる",
  System: "システム",
  "Select the variants you want to remove. You can restore them by importing the extension again.":
    "削除するバリアントを選んでください。拡張機能をもう一度インポートすると復元できます。",
  "You can bring it back anytime by importing its JSON file.":
    "JSON ファイルをインポートすれば、いつでも元に戻せます。",
  "Download updates in the background": "バックグラウンドで更新をダウンロード",
  "Install updates automatically": "更新を自動でインストール",
  "Install now": "今すぐインストール",
  "Check now": "今すぐ確認",
  "Set up chat providers": "チャットのプロバイダーを設定",
  Running: "実行中",
  "Not running": "停止中",
  ". Adding it reads the management key on that machine; the key never reaches this browser.":
    "。追加するとそのマシンの管理キーが読み取られます。キーがこのブラウザーに届くことはありません。",
  ". Its management key is not stored beside it, so paste the key to add it.":
    "。管理キーが横に保存されていないため、キーを貼り付けて追加してください。",
  "Add this hub": "このハブを追加",
  "Add with key": "キーで追加",
  "CLIProxyAPI · Usage reporting{value}{value2}{value3}":
    "CLIProxyAPI · 使用状況レポート{value}{value2}{value3}",
  "Remove {label}?": "{label} を削除しますか？",
  "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.":
    "ハブの管理キーがこのサーバーから削除されます。そのアカウントは「制限」ビューから外れますが、ハブ自体には影響しません。URL とキーで再度追加すれば元に戻ります。",
  "Remove hub": "ハブを削除",
  "Background policy details": "バックグラウンドポリシーの詳細",
  override: "上書き",
  "Reset to inherited value": "継承値にリセット",
  "Restore device defaults": "デバイスのデフォルトに戻す",
  "Reconnect {label} to change its settings.": "設定を変更するには {label} を再接続してください。",
  "{length} empty placeholders": "空のプレースホルダー {length} 件",
  "{threadLabel} · {tabs} tabs · last action {value2}":
    "{threadLabel} · {tabs} タブ · 最後の操作 {value2}",
  "in use by {count} thread": "{count} 件のスレッドで使用中",
  "in use by {count} threads": "{count} 件のスレッドで使用中",
  "{count} agent tab": "エージェントのタブ {count} 個",
  "{count} agent tabs": "エージェントのタブ {count} 個",
  idle: "アイドル",
  "{value} is built in": "{value} は組み込み済みです",
  "{value} are built in": "{value} は組み込み済みです",
  "Choose it under Built-in providers above.": "上の「組み込みプロバイダー」で選択してください。",
  "Choose them under Built-in providers above.": "上の「組み込みプロバイダー」で選択してください。",
  "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "上でサインインするか、{environmentLabel} で {code} を実行してから再スキャンし、ここでアカウントを選んでください。上で保存したトークンも使えます。",
  "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.":
    "{environmentLabel} で {code} を実行してサインインし、再スキャンしてここでアカウントを選んでください。上で保存したトークンも使えます。",
  "gh reports this login as invalid.": "gh はこのログインを無効と報告しています。",
  "Already signed in as {login} on {environmentLabel}.":
    "{environmentLabel} で {login} としてサインイン済みです。",
  "Already signed in on {environmentLabel}.": "{environmentLabel} でサインイン済みです。",
  "Signed in as {login} on {environmentLabel}.":
    "{environmentLabel} で {login} としてサインインしました。",
  "Signed in on {environmentLabel}.": "{environmentLabel} でサインインしました。",
  nothing: "何も",
  "Connected. Let the active project read {value2}?":
    "接続しました。アクティブなプロジェクトに{value2}の読み取りを許可しますか？",
  "Connected. Let all {length} active projects read {value2}?":
    "接続しました。アクティブな {length} 件のプロジェクトすべてに{value2}の読み取りを許可しますか？",
  "Reset it": "リセット",
  " · {version} available": " · {version} が利用可能",
  never: "なし",
  " through @{bot}": "（@{bot} 経由）",
  ", and their contents differ.": "。内容は異なります。",
  ", all identical.": "。すべて同一です。",
  " · Disabled": " · 無効",
  " · Not running": " · 停止中",
  "Or, in a terminal on {environmentLabel}, run gh auth login.":
    "または、{environmentLabel} のターミナルで gh auth login を実行してください。",
  "In a terminal on {environmentLabel}, run gh auth login.":
    "{environmentLabel} のターミナルで gh auth login を実行してください。",
  "Ready to work on {environmentLabel}": "{environmentLabel} で作業する準備",
  "Turn on plugin {name}": "プラグイン {name} をオンにする",
  "Turn off plugin {name}": "プラグイン {name} をオフにする",
  'No hosts match "{value}".': "「{value}」に一致するホストはありません。",
  "Branch changed — was": "ブランチが変更されました。元は",
  "This thread last ran on {threadBranch}. Sending will continue on {currentBranch}.":
    "このスレッドは前回 {threadBranch} で実行されました。送信すると {currentBranch} で続行します。",
  "Restore branch": "ブランチを戻す",
  "Pull requests unavailable": "プルリクエストを利用できません",
  "Drop files to attach": "ファイルをドロップして添付",
  "Switch to {code}?": "{code} に切り替えますか？",
  "You have uncommitted changes. They'll carry over to the other branch, or block the switch if they conflict.":
    "コミットされていない変更があります。変更は別のブランチに引き継がれるか、競合する場合は切り替えを妨げます。",
  "Switch branch": "ブランチを切り替え",
  "Edit from here?": "ここから編集しますか？",
  "Rewind chat to before this message. Your prompt and attachments return to the composer.":
    "このメッセージの前までチャットを巻き戻します。プロンプトと添付ファイルは入力欄に戻ります。",
  "Revert files too": "ファイルも元に戻す",
  "Revert and keep changes": "元に戻して変更を保持",
  "Asked for": "要求内容",
  Deny: "拒否",
  "Allow for this session": "このセッションで許可",
  "Always allow on this machine": "このマシンで常に許可",
  "on {hostLabel}": "{hostLabel} 上",
  "Confirm and continue": "確認して続行",
  "Link and consolidate on {destName}": "{destName} でリンクして統合",
  "{targetFolder} on {destName} already has this repository. Review what comes over from {sourceName}; nothing there is overwritten without your choice.":
    "{destName} の {targetFolder} にはすでにこのリポジトリがあります。{sourceName} から来る内容を確認してください。あなたが選ばない限り何も上書きされません。",
  "{destName} needs {value} free for this copy and has {value2}.":
    "このコピーには {destName} に {value} の空き容量が必要ですが、{value2} しかありません。",
  "Secret files to send: {value}": "送信するシークレットファイル: {value}",
  "The copy stopped.": "コピーが停止しました。",
  "Secret files sent": "シークレットファイルを送信しました",
  " was already the same.": " はすでに同じでした。",
  " is in place, readable only by you.": " は配置済みで、あなただけが読み取れます。",
  "{targetFolder} on {destName} is back to how it was before the copy.":
    "{destName} の {targetFolder} はコピー前の状態に戻りました。",
  "{targetFolder} on {destName} is back to how it was before the copy, and not linked to {sourceName}.":
    "{destName} の {targetFolder} はコピー前の状態に戻り、{sourceName} とはリンクされていません。",
  "Cancel copy": "コピーをキャンセル",
  "Apply and link": "適用してリンク",
  "Undo and keep edited files aside": "元に戻し、編集済みファイルは別に保管",
  "Undo the copy": "コピーを元に戻す",
  "Undo…": "元に戻す…",
  "Link…": "リンク…",
  "Link and consolidate": "リンクして統合",
  "Clone to {destName}": "{destName} にクローン",
  "Prepare {title} on {destName}": "{destName} で {title} を準備",
  "{destName} gets its own checkout. Preparing it does not start work or move this thread. The coordinator stays on {sourceName}.":
    "{destName} には専用の checkout が作られます。準備しても作業は始まらず、このスレッドも移動しません。コーディネーターは {sourceName} に残ります。",
  to: "→",
  "Cloning on {destName}…": "{destName} にクローン中…",
  "Checking that {destName} can read the repository…":
    "{destName} がリポジトリを読み取れるか確認中…",
  "Clone with": "クローン方法",
  "{radio}Clone over SSH": "{radio}SSH でクローン",
  "Clone from": "クローン元",
  "Folder on {destName}": "{destName} 上のフォルダー",
  "Use {suggestion}": "{suggestion} を使用",
  "{checkbox}Copy ignored files": "{checkbox}無視されたファイルもコピー",
  "Looking for secret files on {sourceName}…": "{sourceName} でシークレットファイルを探しています…",
  "{message} Cloning still works; only extra files can't be copied.":
    "{message} クローンは引き続き可能です。追加ファイルだけがコピーできません。",
  "Have API credits? Add an API key and this turn can continue on them, billed per token to that account.":
    "API クレジットがありますか？ API キーを追加すると、このターンはそのクレジットで続行でき、そのアカウントにトークン単位で課金されます。",
  "Continue on API credits: the same model, billed per token to that API account at API prices, not to your subscription. Nothing is bought, and the thread stays there until you switch its model back.":
    "API クレジットで続行: 同じモデルを使い、サブスクリプションではなくその API アカウントに API 料金でトークン単位で課金されます。何も購入されず、モデルを戻すまでスレッドはそのままです。",
  "Continuing…": "続行中…",
  "Continue on API credits": "API クレジットで続行",
  "Add an API key": "API キーを追加",
  "Add another API key": "別の API キーを追加",
  "Search artifacts": "成果物を検索",
  "No artifacts match “{query}”.": "「{query}」に一致する成果物はありません。",
  "View source": "ソースを表示",
  "Edit citation comment": "引用コメントを編集",
  "Add comment to citation": "引用にコメントを追加",
  "Comment on selected text": "選択したテキストにコメント",
  "Add an optional comment...": "任意のコメントを追加...",
  "Comments can contain up to {value} characters.": "コメントは最大 {value} 文字です。",
  "Shorten comment": "コメントを短くする",
  "Selection is too long to cite": "選択範囲が長すぎて引用できません",
  "Cite selection in composer": "選択範囲を入力欄に引用",
  "Shorten selection": "選択範囲を短くする",
  Cite: "引用",
  "Background work": "バックグラウンド作業",
  "{length} changed file": "変更されたファイル {length} 件",
  "{length} changed files": "変更されたファイル {length} 件",
  "{failedCount} failed": "{failedCount} 件失敗",
  "+{length} not from edit tools": "+{length} 件は編集ツール以外",
  "Collapse all folders": "すべてのフォルダーを折りたたむ",
  "Expand all folders": "すべてのフォルダーを展開",
  "Open diff": "差分を開く",
  "Open the full diff": "完全な差分を開く",
  Plan: "プラン",
  Build: "ビルド",
  "Open provider settings": "プロバイダー設定を開く",
  "No provider available": "利用できるプロバイダーがありません",
  "Write custom answer": "自分で回答を書く",
  "Dismiss this error": "このエラーを閉じる",
  "Expand composer": "入力欄を広げる",
  "Choose an option above": "上の選択肢から選んでください",
  "Type your own answer, or leave this blank to use the selected option":
    "自分の回答を入力するか、空欄のままにして選択した選択肢を使います",
  "Message the project coordinator…": "プロジェクトのコーディネーターにメッセージ…",
  "Enable a provider in Settings": "設定でプロバイダーを有効にしてください",
  "Ask anything...": "何でも質問してください...",
  "Send with credits": "クレジットで送信",
  "Send to this thread on {machine}": "{machine} のこのスレッドに送信",
  "Start a thread on {machine}": "{machine} でスレッドを開始",
  "Start one thread per model on {machine}": "{machine} でモデルごとにスレッドを開始",
  "Finding pull request...": "プルリクエストを検索中...",
  "Searching workspace files...": "ワークスペースのファイルを検索中...",
  "Draft attachment may not persist": "下書きの添付ファイルが保持されない可能性があります",
  "Draft attachment could not be saved locally and may be lost on navigation.":
    "下書きの添付ファイルをローカルに保存できませんでした。移動すると失われる可能性があります。",
  "Attach again": "もう一度添付",
  "Remove to send": "削除して送信",
  "Resolve this approval request to continue": "続行するにはこの承認リクエストに対応してください",
  "Reply in chat, or pick an option above": "チャットで返信するか、上の選択肢を選んでください",
  "Add feedback to refine the plan, or leave this blank to implement it":
    "プランを改善するフィードバックを追加するか、空欄のままにして実装します",
  "Choose a project above to start a thread":
    "スレッドを始めるには上でプロジェクトを選んでください",
  "Enable a provider in Settings to send a message":
    "メッセージを送るには設定でプロバイダーを有効にしてください",
  "Ask anything, @tag files/folders, $use skills, or / for commands":
    "何でも質問。@ でファイル/フォルダーを指定、$ でスキル、/ でコマンド",
  "Attach files": "ファイルを添付",
  "{openAI}Using ChatGPT plan": "{openAI}ChatGPT プランを使用中",
  "New thread in {activeProjectName}": "{activeProjectName} の新しいスレッド",
  "Thread title": "スレッドのタイトル",
  "Chrome is not connected on {machine}": "{machine} で Chrome が接続されていません",
  "Copy the pairing code from Settings › Chrome and paste it into the SpecWithCode Browser popup in the Chrome profile agents should use, then ask the agent to try again.":
    "設定 › Chrome からペアリングコードをコピーし、エージェントが使う Chrome プロファイルの SpecWithCode Browser ポップアップに貼り付けてから、エージェントにもう一度試すよう依頼してください。",
  "Connect Chrome on {machine}": "{machine} で Chrome を接続",
  "More composer controls": "入力欄のその他のコントロール",
  Mode: "モード",
  Chat: "チャット",
  Access: "アクセス",
  "Show fewer notices": "通知を少なく表示",
  Notices: "通知",
  "Show notice details": "通知の詳細を表示",
  "Notice details": "通知の詳細",
  "Dismiss notice": "通知を閉じる",
  "Searching workspace skills...": "ワークスペースのスキルを検索中...",
  "No skills found. Try / to browse provider commands.":
    "スキルが見つかりません。/ でプロバイダーのコマンドを表示できます。",
  "No matching files or folders.": "一致するファイルやフォルダーはありません。",
  "No matching command.": "一致するコマンドはありません。",
  " Skill": " スキル",
  "Approves this and future requests in this chat":
    "このリクエストと、このチャットでの今後のリクエストを承認します",
  "Switch chat to Full access": "チャットをフルアクセスに切り替え",
  "Preview unavailable": "プレビューを利用できません",
  "1 of {pendingCount}": "1 / {pendingCount}",
  "Provider process is gone — interrupt or restart the run to respond.":
    "プロバイダーのプロセスが終了しています。応答するには実行を中断または再開してください。",
  "File path": "ファイルパス",
  "Supplied patch": "提供されたパッチ",
  "Previous file path": "以前のファイルパス",
  "Show the question and its options": "質問と選択肢を表示",
  "Question:": "質問:",
  "Can't steer now": "今は誘導できません",
  "Show the full description": "説明をすべて表示",
  "Hide the full description": "説明を隠す",
  "Hide the question and its options": "質問と選択肢を隠す",
  "+{waitingCount} more": "ほか {waitingCount} 件",
  "Dismiss question without answering": "回答せずに質問を閉じる",
  "Select one or more options.": "1 つ以上選択してください。",
  Recommended: "おすすめ",
  "Or just {button}.": "または {button}。",
  "reply in chat": "チャットで返信",
  "or reply in chat": "またはチャットで返信",
  "Plan ready": "プランの準備完了",
  "Stop generation": "生成を停止",
  Interrupt: "中断",
  "Previous question": "前の質問",
  Previous: "前へ",
  Refine: "改善",
  Implement: "実装",
  "Implementation actions": "実装アクション",
  "Implement in a new thread": "新しいスレッドで実装",
  "Waiting for {waitingFor}": "{waitingFor} を待っています",
  "No skills match.": "一致するスキルはありません。",
  "Built into the agent, such as Codex skills in ~/.codex/skills/.system.":
    "エージェントに組み込まれたもの。例: ~/.codex/skills/.system にある Codex のスキル。",
  "Open Skills settings": "スキル設定を開く",
  Stash: "一時保存",
  "Close stash": "一時保存を閉じる",
  "Stashed prompts": "一時保存したプロンプト",
  "Nothing stashed yet.{value}": "まだ一時保存はありません。{value}",
  "saving {pendingImageCount} image…": "画像 {pendingImageCount} 枚を保存中…",
  "saving {pendingImageCount} images…": "画像 {pendingImageCount} 枚を保存中…",
  "{value} image dropped": "画像 {value} 枚が失われました",
  "{value} images dropped": "画像 {value} 枚が失われました",
  "Delete stashed prompt": "一時保存したプロンプトを削除",
  Tasks: "タスク",
  now: "たった今",
  "Compact the conversation or start a new thread with a shorter prompt to continue.":
    "続けるには会話を圧縮するか、短いプロンプトで新しいスレッドを始めてください。",
  "Start a new thread with a shorter prompt to continue.":
    "続けるには短いプロンプトで新しいスレッドを始めてください。",
  "Compact context": "コンテキストを圧縮",
  "New thread": "新しいスレッド",
  "Context Window": "コンテキストウィンドウ",
  "Context window usage": "コンテキストウィンドウの使用量",
  "Total processed": "処理済み合計",
  Cost: "コスト",
  "{value}Your included allowance is separate. Continuing uses existing paid credits for this request; it does not buy credits or enable automatic reload.":
    "{value}プランに含まれる利用枠は別です。続行すると、このリクエストに既存の有料クレジットを使います。クレジットの購入や自動チャージの有効化は行いません。",
  "{balance} credits reported available. ":
    "利用可能なクレジットは {balance} と報告されています。 ",
  "Credit balance unavailable. ": "クレジット残高を取得できません。 ",
  "Continue using credits": "クレジットを使って続行",
  "Refresh Providers to verify this account, model and credit balance before continuing.":
    "続行する前に、プロバイダーを更新してこのアカウント、モデル、クレジット残高を確認してください。",
  Decision: "決定",
  "Decision{value}": "決定{value}",
  " · {count} answered": " · {count} 件回答済み",
  "Answered by an agent": "エージェントが回答",
  "Answered in chat": "チャットで回答済み",
  "Sent to the agent": "エージェントに送信済み",
  replied: "返信しました",
  chose: "選択しました",
  "Choose a project": "プロジェクトを選択",
  "or start without a project": "またはプロジェクトなしで開始",
  "What should we work on?": "何に取り組みますか？",
  "What should we build in {projectSelector}?": "{projectSelector} で何を作りますか？",
  "{projectSelector} to start": "{projectSelector}して開始",
  "Add a project to start": "開始するにはプロジェクトを追加",
  "Selected machine": "選択中のマシン",
  Fix: "修正",
  "Run this draft on": "この下書きを実行するマシン",
  "Auto balance matching projects": "一致するプロジェクトを自動で分散",
  "Add to another machine…": "別のマシンに追加…",
  Link: "リンク",
  "Leave this machine…": "このマシンを離れる…",
  "Another project or no project": "別のプロジェクトまたはプロジェクトなし",
  "Rename a machine": "マシンの名前を変更",
  "Add {title} to": "{title} の追加先",
  "Choose a project on": "プロジェクトを選択:",
  "Project on {name}": "{name} 上のプロジェクト",
  "No active checkout of {title} is saved on {name}. Choose another project or No project. Your draft stays here until you choose.":
    "{name} に {title} の有効な checkout が保存されていません。別のプロジェクトか「プロジェクトなし」を選んでください。選ぶまで下書きはここに残ります。",
  "No project is available on this machine.": "このマシンで利用できるプロジェクトはありません。",
  "Run on": "実行先",
  "Can't reach": "接続不可",
  "Not saved": "未保存",
  Auto: "自動",
  "Preparing machine…": "マシンを準備中…",
  "Connect machines…": "マシンを接続…",
  "Copy full path": "フルパスをコピー",
  "{value} of {imageCount}": "{value} / {imageCount}",
  "Previous media": "前のメディア",
  "Next media": "次のメディア",
  "Copy image": "画像をコピー",
  "Open in file viewer": "ファイルビューアーで開く",
  "This image could not be loaded.": "この画像を読み込めませんでした。",
  "Image unavailable. The file may have been moved or deleted.":
    "画像を利用できません。ファイルが移動または削除された可能性があります。",
  "Expanded {mediaLabel} preview": "{mediaLabel} の拡大プレビュー",
  "Switch model": "モデルを切り替え",
  Now: "現在",
  "Meant for": "本来の用途",
  Return: "戻り先",
  "By hand": "手動",
  Order: "順序",
  "Fallback order": "フォールバックの順序",
  "Harness: {name} {span}": "ハーネス: {name} {span}",
  "The harness runs tools and keeps the native session. The model below supplies the responses; its vendor can differ from the harness.":
    "ハーネスはツールを実行し、ネイティブセッションを保持します。応答は下のモデルが生成します。モデルの提供元はハーネスと異なる場合があります。",
  "Billing comes from the configured account or model endpoint. A model name or catalog entry does not prove subscription access or a free turn.":
    "課金は設定されたアカウントまたはモデルのエンドポイントから行われます。モデル名やカタログの項目は、サブスクリプションでの利用や無料のターンを保証しません。",
  "Models and capabilities come from this runtime. Local, subscription and API models can have different tool, image and billing support.":
    "モデルと機能はこのランタイムから取得されます。ローカル、サブスクリプション、API のモデルでは、ツール、画像、課金への対応が異なる場合があります。",
  "Made a visual": "ビジュアルを作成しました",
  "Loading visual…": "ビジュアルを読み込み中…",
  Report: "レポート",
  "Earlier version. The newest is further down.":
    "以前のバージョンです。最新版はこの下にあります。",
  "Motion presentation": "モーションプレゼンテーション",
  Play: "再生",
  "Plays full size with sound. Press Escape to close.":
    "音声付きで全面表示します。Escape キーで閉じます。",
  "Open report": "レポートを開く",
  "Open in reader": "リーダーで開く",
  "Loading report…": "レポートを読み込み中…",
  "A preview. Open the report to click its links, tabs and evidence files.":
    "プレビューです。リンク、タブ、証拠ファイルを使うにはレポートを開いてください。",
  "Stop command": "コマンドを停止",
  "Run command": "コマンドを実行",
  "Stop the command": "コマンドを停止",
  "Confirm command": "コマンドを確認",
  "Command output": "コマンドの出力",
  Stop: "停止",
  Clear: "クリア",
  "Jump to latest, new messages below": "最新へ移動、下に新しいメッセージがあります",
  "Jump to latest": "最新へ移動",
  "Jump to latest{value}": "最新へ移動{value}",
  New: "新着",
  "No other machine can take this thread now.": "現在このスレッドを引き継げるマシンはありません。",
  "Link increment": "インクリメントをリンク",
  "Choose the SpecWeave increment this thread's plan card follows. SpecWithCode reads its spec and ledger and never writes to them.":
    "このスレッドのプランカードが追う SpecWeave インクリメントを選んでください。SpecWithCode はその仕様と台帳を読み取るだけで、書き込むことはありません。",
  "Search increments by number or title": "番号またはタイトルでインクリメントを検索",
  Increments: "インクリメント",
  "Showing {length} of {total}.{value}": "{total} 件中 {length} 件を表示。{value}",
  "Search to narrow the list.": "検索して一覧を絞り込んでください。",
  "No increment matches.": "一致するインクリメントはありません。",
  "No increments in this thread's checkout (.specweave/increments).":
    "このスレッドの checkout にインクリメントはありません（.specweave/increments）。",
  "Could not list the increments.": "インクリメントを一覧表示できませんでした。",
  "Open with the default app": "デフォルトのアプリで開く",
  "{name} could not be read here: {error}": "ここでは {name} を読み取れませんでした: {error}",
  "Loading {name}…": "{name} を読み込み中…",
  "1 file": "1 ファイル",
  "Unable to render diagram: {message}": "図を描画できません: {message}",
  "Expand diagram": "図を拡大",
  "Copy message": "メッセージをコピー",
  "Send a message to start the conversation.": "メッセージを送って会話を始めましょう。",
  "Load earlier turns": "以前のターンを読み込む",
  "Loading earlier turns…": "以前のターンを読み込み中…",
  "User message": "ユーザーのメッセージ",
  "Download {name}": "{name} をダウンロード",
  "Message from coordinator": "コーディネーターからのメッセージ",
  "Message from another thread": "別のスレッドからのメッセージ",
  "Message from another agent": "別のエージェントからのメッセージ",
  Coordinator: "コーディネーター",
  You: "あなた",
  "Queued behind the active turn": "実行中のターンの後ろに待機中",
  "Originally queued, then promoted to steer the active turn":
    "待機中だったが、実行中のターンの誘導に昇格",
  "Steered the active turn": "実行中のターンを誘導しました",
  "Edit from here": "ここから編集",
  "Load earlier steps": "以前のステップを読み込む",
  "Loading earlier steps…": "以前のステップを読み込み中…",
  "Collapse · {label}": "折りたたむ · {label}",
  "Partial output retained": "一部の出力を保持",
  "Fork from this response": "この応答から分岐",
  Inherited: "継承",
  Synthetic: "合成",
  "From {sourceThreadId}": "{sourceThreadId} から",
  Activity: "アクティビティ",
  "Tool calls": "ツール呼び出し",
  "Working for {workingTimer}": "{workingTimer} 作業中",
  " offline, status may be stale": " オフライン。状態が古い可能性があります",
  "Waiting on": "待機中",
  "No activity {value}": "{value}アクティビティなし",
  "Quiet run actions": "静かな実行のアクション",
  "Compacting…": "圧縮中…",
  "No new events": "新しいイベントはありません",
  Thinking: "思考中",
  "Tool call failed": "ツール呼び出しに失敗しました",
  "Thinking {liveDuration}": "思考中 {liveDuration}",
  note: "件のメモ",
  notes: "件のメモ",
  "Annotated preview crop": "注釈付きプレビューの切り抜き",
  "Screenshot unavailable": "スクリーンショットを利用できません",
  "Preview annotation": "プレビューの注釈",
  "{value} more selected elements": "ほかに選択された要素 {value} 個",
  "This context is no longer available.": "このコンテキストはもう利用できません。",
  "· earlier turn": "· 以前のターン",
  "+{moreCount} more": "ほか {moreCount} 件",
  "Open chat": "チャットを開く",
  "Open subagent thread": "サブエージェントのスレッドを開く",
  "Open subagent": "サブエージェントを開く",
  "Copy paths": "パスをコピー",
  "Copy script": "スクリプトをコピー",
  "Checking where the file is…": "ファイルの場所を確認中…",
  "Files with similar names in {folder}:": "{folder} 内の似た名前のファイル:",
  "New model": "新しいモデル",
  "Ready on {value}. Accounts and sign-ins are per machine.":
    "{value} で準備完了。アカウントとサインインはマシンごとに設定されます。",
  "Retry install": "インストールを再試行",
  "Provider setup": "プロバイダーの設定",
  "Only the owner of {machine} can install providers there.":
    "{machine} にプロバイダーをインストールできるのは所有者だけです。",
  "Ready now instead. Picking one switches this chat to that provider.":
    "こちらはすぐに使えます。選ぶとこのチャットがそのプロバイダーに切り替わります。",
  "No other provider is ready here.": "ここで使えるほかのプロバイダーはありません。",
  "Search models or providers": "モデルまたはプロバイダーを検索",
  "Legacy models": "旧モデル",
  "{count} models": "{count} 個のモデル",
  Effort: "推論の強さ",
  Fast: "高速",
  "Open provider setup": "プロバイダーの設定を開く",
  "No models found": "モデルが見つかりません",
  "Turned on {value}": "{value} をオンにしました",
  "On your other machines": "ほかのマシン",
  "· ready on {value}": "· {value} で準備完了",
  "Turn on here": "ここでオンにする",
  "Add or manage providers": "プロバイダーを追加・管理",
  "1 provider": "1 プロバイダー",
  "Hide older": "古いものを隠す",
  "Connection: {connection}": "接続: {connection}",
  "Reset, not read since": "リセット済み、次の時点以降未取得",
  "Shared by every model": "すべてのモデルで共有",
  "Limits for one model family": "1 つのモデルファミリーの制限",
  "{span} Your pick, {pickLabel}, starts with your next message.":
    "{span} 選択した {pickLabel} は次のメッセージから使われます。",
  "This turn stays on {runningLabel}.": "このターンは {runningLabel} のままです。",
  "Picks apply from your next message.": "選択は次のメッセージから適用されます。",
  "New messages": "新しいメッセージ",
  "No SSH route to {environmentLabel}": "{environmentLabel} への SSH ルートがありません",
  "No installed editors found": "インストール済みのエディターが見つかりません",
  "Opens over SSH. Needs your key on {environmentLabel}":
    "SSH で開きます。{environmentLabel} にあなたのキーが必要です",
  "Open in {label}": "{label} で開く",
  "Open in…": "開く…",
  "Open in editor": "エディターで開く",
  "Open file in preferred editor": "優先エディターでファイルを開く",
  "Choose editor": "エディターを選択",
  "Toggle thread details panel": "スレッドの詳細パネルを切り替え",
  "Toggle thread details{value}": "スレッドの詳細を切り替え{value}",
  "Toggle terminal drawer": "ターミナルドロワーを切り替え",
  "Terminal drawer is unavailable": "ターミナルドロワーは利用できません",
  "Toggle right panel": "右パネルを切り替え",
  "Plan actions": "プランの操作",
  "Copied!": "コピーしました！",
  "Copy to clipboard": "クリップボードにコピー",
  "Download as markdown": "markdown としてダウンロード",
  "Save to workspace": "ワークスペースに保存",
  "Collapse plan": "プランを折りたたむ",
  "Expand plan": "プランを展開",
  "Save plan to workspace": "プランをワークスペースに保存",
  "Enter a path relative to {code}.": "{code} からの相対パスを入力してください。",
  "the workspace": "ワークスペース",
  "Workspace path": "ワークスペース内のパス",
  "Runs on its own": "単独で実行",
  "Open parent thread": "親スレッドを開く",
  "Queued by you": "あなたがキューに追加",
  "Queued by": "キューに追加した人",
  "Dismiss queue error": "キューのエラーを閉じる",
  Discard: "破棄",
  "Collapse queued messages": "キューのメッセージを折りたたむ",
  "Expand queued messages": "キューのメッセージを展開",
  "Reorder queued message (drag, or press the arrow keys)":
    "キューのメッセージを並べ替え（ドラッグまたは矢印キー）",
  "Editing queued message:": "キューのメッセージを編集中:",
  "Saving queued message": "キューのメッセージを保存中",
  "Delivered by the server": "サーバーが配信",
  "on {pickedModel}": "{pickedModel} で",
  "An automatic delivery cannot be edited, steered, removed or moved.":
    "自動配信は編集、誘導、削除、移動ができません。",
  "Delivers after this turn": "このターンの後に配信",
  "Steering…": "誘導中…",
  "Remove queued message": "キューのメッセージを削除",
  "Remove from queue": "キューから外す",
  "Cancel editing queued message": "キューのメッセージの編集をキャンセル",
  "Edit queued message": "キューのメッセージを編集",
  "Steer now": "今すぐ誘導",
  "Run now": "今すぐ実行",
  "Report · {value} words": "レポート · {value} 語",
  "Save to increment": "インクリメントに保存",
  "Save to reports": "レポートに保存",
  Increment: "インクリメント",
  Outline: "目次",
  "Find in report": "レポート内を検索",
  "Previous match": "前の一致",
  "Next match": "次の一致",
  "Close find": "検索を閉じる",
  "Copy report": "レポートをコピー",
  "More actions": "その他の操作",
  "Show in chat": "チャットで表示",
  "Copy saved path": "保存先のパスをコピー",
  "Save securely": "安全に保存",
  Decline: "断る",
  "View accessibility data": "アクセシビリティデータを表示",
  "No accessibility data": "アクセシビリティデータなし",
  "Accessibility data": "アクセシビリティデータ",
  "Structured accessibility elements were included, but they have no readable names or values.":
    "構造化されたアクセシビリティ要素が含まれていますが、読み取れる名前や値がありません。",
  "The app or capture backend did not provide verified accessibility data.":
    "アプリまたはキャプチャのバックエンドが、検証済みのアクセシビリティデータを提供しませんでした。",
  "Captured window": "キャプチャしたウィンドウ",
  Yes: "はい",
  empty: "空",
  none: "なし",
  "{value} more rows in the raw view": "未加工表示にあと {value} 行",
  "{value} more entries in the raw view": "未加工表示にあと {value} 件",
  "Captured terminal output": "キャプチャしたターミナル出力",
  "{value}. {name} can be opened once it is back.": "{value}。復帰すると {name} を開けます。",
  "The machine is offline": "マシンがオフラインです",
  "{value} of {count}": "{value} / {count}",
  "Previous artifact": "前の成果物",
  "Next artifact": "次の成果物",
  "Open in panel": "パネルで開く",
  "Open this file from a thread to preview it.":
    "プレビューするには、スレッドからこのファイルを開いてください。",
  "Open in browser": "ブラウザーで開く",
  "{name} could not be loaded from the host.": "ホストから {name} を読み込めませんでした。",
  Attachments: "添付ファイル",
  "Artifacts in this thread": "このスレッドの成果物",
  "Artifacts {span}": "成果物 {span}",
  "Manage routines": "ルーティンを管理",
  "Could not load routines: {error}": "ルーティンを読み込めませんでした: {error}",
  " · paused": " · 一時停止中",
  Blocked: "ブロック中",
  "Blocked:": "ブロック中:",
  "Thread details": "スレッドの詳細",
  "Chat folder": "チャットのフォルダー",
  "Version Control": "バージョン管理",
  "Merge conflicts with {baseBranch}": "{baseBranch} とのマージコンフリクト",
  file: "ファイル",
  files: "ファイル",
  "Watching: the agent wakes when checks finish, someone comments, or the branch conflicts. Click to stop.":
    "監視中: チェックの完了、コメント、ブランチの競合があるとエージェントが起動します。クリックで停止。",
  "Merge pull request?": "プルリクエストをマージしますか？",
  "This merges #{number} using {selectedMergeMethod}.":
    "{selectedMergeMethod} で #{number} をマージします。",
  Merge: "マージ",
  "ChatGPT usage limit reached": "ChatGPT の使用上限に達しました",
  "Review your usage settings in ChatGPT to continue.":
    "続けるには ChatGPT の使用量設定を確認してください。",
  "Dismiss error": "エラーを閉じる",
  "Turn timing": "ターンの所要時間",
  "Current turn elapsed": "現在のターンの経過時間",
  "Last turn elapsed": "前回のターンの経過時間",
  "Not started": "未開始",
  "Recorded turn elapsed": "記録されたターンの経過時間",
  "Turns with timing": "時間を記録したターン",
  "{timedCount} of {recordedCount} recorded": "{recordedCount} 件中 {timedCount} 件を記録",
  "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.":
    "開始から終了までの経過時間には、ツール、プロバイダー、回答の待ち時間が含まれます。実際に作業した時間の計測ではありません。ターン間の空き時間とターン外のバックグラウンド監視は除外され、重なる区間は 1 回だけ数えます。",
  "Only the available history is included. This is not a lifetime total.":
    "利用できる履歴のみが含まれます。全期間の合計ではありません。",
  "Subagent of": "親スレッド:",
  "Show fewer pull requests": "表示するプルリクエストを減らす",
  Fewer: "少なく",
  unverified: "未検証",
  "this thread": "このスレッド",
  "Agent checklist progress": "エージェントのチェックリストの進捗",
  "Plan progress": "プランの進捗",
  "Now:": "現在:",
  "No increment": "インクリメントなし",
  "Next: {next}": "次: {next}",
  "{verified} of {total} acceptance criteria verified":
    "受け入れ基準 {total} 件中 {verified} 件を検証済み",
  "· verify {span}": "· {span} を検証",
  passed: "合格",
  "The agent's own checklist from its provider. It is not a SpecWeave increment.":
    "プロバイダーから提供されたエージェント独自のチェックリストです。SpecWeave のインクリメントではありません。",
  "This thread changed code without a SpecWeave increment. Increments are recommended, not required: link the one it works on, or mark it as not needing one.":
    "このスレッドは SpecWeave のインクリメントなしでコードを変更しました。インクリメントは推奨ですが必須ではありません。作業中のものをリンクするか、不要とマークしてください。",
  Steps: "ステップ",
  "No SpecWeave increment and no checklist from the agent yet. Link the increment this thread works on, or the steps appear when the agent writes its checklist.":
    "SpecWeave のインクリメントもエージェントのチェックリストもまだありません。このスレッドが取り組むインクリメントをリンクするか、エージェントがチェックリストを書くとステップが表示されます。",
  "The increment's tasks or ledger could not be read.":
    "インクリメントのタスクまたは台帳を読み取れませんでした。",
  "No steps yet.": "まだステップはありません。",
  "Acceptance criteria{span}": "受け入れ基準{span}",
  "Open spec": "仕様を開く",
  "Open spec in editor": "エディターで仕様を開く",
  editor: "エディター",
  "Open increment": "インクリメントを開く",
  "Change increment": "インクリメントを変更",
  Unlink: "リンク解除",
  "No increment needed": "インクリメント不要",
  "{length} accepted skip{value2}": "承認済みのスキップ {length} 件{value2}",
  "{length} accepted skips{value2}": "承認済みのスキップ {length} 件{value2}",
  "; other requirements remain open": "。ほかの要件は未完了です",
  "Accepted by {acceptedBy} · {time}": "{acceptedBy} が承認 · {time}",
  "Authorization: {authorization}": "承認根拠: {authorization}",
  "Recorded by {by} · {at}": "{by} が記録 · {at}",
  "Acceptance criteria": "受け入れ基準",
  "No story": "ストーリーなし",
  "Related threads": "関連スレッド",
  "Show {value} more": "さらに {value} 件表示",
  Lineage: "系譜",
  "More thread actions": "スレッドのその他の操作",
  "Disconnect agent session": "エージェントのセッションを切断",
  "Merge back to source conversation": "元の会話にマージして戻す",
  "Complete a run in this fork before merging it back":
    "マージして戻す前に、この分岐で実行を 1 回完了してください",
  "Merge this conversation back into its source": "この会話を元の会話にマージして戻す",
  "Stop {childNoun}": "{childNoun}を停止",
  "Agent replies in this project": "このプロジェクトでのエージェントの返信",
  "This connection cannot change project settings.":
    "この接続ではプロジェクト設定を変更できません。",
  "Conversation shows": "会話に表示する内容",
  "Applies to": "適用先",
  "This thread": "このスレッド",
  "Every thread": "すべてのスレッド",
  "Other threads show {value}.": "ほかのスレッドの表示: {value}。",
  "Next level": "次のレベル",
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.':
    'プロンプトの本文に "ultrathink" が含まれています。この設定を変えるには削除してください。',
  "Not set: follows the Claude workflow mode": "未設定: Claude のワークフローモードに従う",
  "Ultrafast mode on": "Ultrafast モードがオン",
  "Fast mode on": "高速モードがオン",
  "Turning into project...": "プロジェクトに変換中...",
  "Now a project": "プロジェクトになりました",
  "Turn into project": "プロジェクトに変換",
  "This chat continued. The original provider's included allowance may still be exhausted.":
    "このチャットは続行されました。元のプロバイダーのプラン内利用枠はまだ使い切ったままの可能性があります。",
  "Usage limit resolved — chat continued.": "使用上限が解消され、チャットを続行しました。",
  "Execution environment: {environmentId}": "実行環境: {environmentId}",
  "Open routing thread": "ルーティング元のスレッドを開く",
  "Open sending thread": "送信元のスレッドを開く",
  "via another thread": "別のスレッド経由",
  "from coordinator": "コーディネーターから",
  "from another agent": "別のエージェントから",
  "Sent by routine": "ルーティンが送信",
  "Message received from coordinator · View coordinator":
    "コーディネーターからのメッセージ · コーディネーターを表示",
  "Sent by another agent": "別のエージェントが送信",
  "Copy details": "詳細をコピー",
  "Tool output image": "ツール出力の画像",
  Output: "出力",
  "Loading output…": "出力を読み込み中…",
  "Couldn't load output: {error}": "出力を読み込めませんでした: {error}",
  "No output.": "出力はありません。",
  Input: "入力",
  "exit {exitCode}": "終了コード {exitCode}",
  "Copying…": "コピー中…",
  "Couldn't copy": "コピーできませんでした",
  "Copy full": "すべてコピー",
  patch: "パッチ",
  "Too large to show here": "大きすぎてここには表示できません",
  Patch: "パッチ",
  "Couldn't load: {error}": "読み込めませんでした: {error}",
  "The provider's old and new text could not be compared.":
    "プロバイダーの変更前と変更後のテキストを比較できませんでした。",
  "No inline patch for this edit.": "この編集にはインラインのパッチがありません。",
  "Show all {length} files": "{length} 個のファイルをすべて表示",
  "Loading patch…": "パッチを読み込み中…",
  "Couldn't load the patch: {error}": "パッチを読み込めませんでした: {error}",
  "Search result": "検索結果",
  "{value} · {length} files": "{value} · {length} ファイル",
  "Roll back": "ロールバック",
  "Open fork": "分岐を開く",
  "Transfer {value} · {status}": "転送 {value} · {status}",
  "Interrupt requested": "中断を要求しました",
  "Run interrupted": "実行を中断しました",
  "Switched model": "モデルを切り替えました",
  "{model} limit": "{model} の上限",
  "{model} limit until {date}": "{model} の上限（{date} まで）",
  "Forked from conversation": "会話から分岐",
  "Conversation fork": "会話の分岐",
  "Open source conversation": "元の会話を開く",
  "Created thread": "スレッドを作成しました",
  "Created thread{value}": "スレッドを作成しました{value}",
  "Open with default app": "デフォルトのアプリで開く",
  "Copy name": "名前をコピー",
  "Image controls": "画像の操作",
  "Zoom out": "縮小",
  "Zoom in": "拡大",
  "Fit to view": "全体を表示",
  Reveal: "表示",
  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:":
    "{name} が見つかりません。リンクには名前しかなく場所が示されていません。また、次のどの場所にもありません:",
  "Ask the worker for its full path, or look in its worktree.":
    "ワーカーにフルパスを尋ねるか、その worktree を探してください。",
  "This is a folder. Open it in the panel to browse it.":
    "これはフォルダーです。パネルで開いて中身を見てください。",
  "This is a folder, so there is nothing to read here.":
    "これはフォルダーなので、ここに読むものはありません。",
  "Use the project folder": "プロジェクトのフォルダーを使う",
  "Use worktree": "worktree を使う",
  "Current checkout": "現在の checkout",
  Branch: "ブランチ",
  Base: "ベース",
  Path: "パス",
  "Worktree setup": "Worktree の設定",
  Details: "詳細",
  "Open terminal": "ターミナルを開く",
  "Work locally": "ローカルで作業",
  "{value}% zoom": "ズーム {value}%",
  "Load earlier": "以前のものを読み込む",
  Raw: "未加工",
  Wrap: "折り返し",
  Collapse: "折りたたむ",
  Expand: "展開",
  "Couldn't copy. Select the text and copy it manually.":
    "コピーできませんでした。テキストを選択して手動でコピーしてください。",
  "No projects yet. Create one or open a folder.":
    "まだプロジェクトはありません。作成するかフォルダーを開いてください。",
  "Run this command on {where}?": "{where} でこのコマンドを実行しますか？",
  "Run this command?": "このコマンドを実行しますか？",
  On: "オン",
  "Saving...": "保存中...",
  "Sending...": "送信中...",
  "Restoring...": "復元中...",
  "Continuing...": "続行中...",
  " Press {shortcut} with a prompt in the composer to stash it.":
    " 入力欄にプロンプトがある状態で {shortcut} を押すと一時保存できます。",
  "{host} in {cwd}": "{host} の {cwd}",
  "Toggle main sidebar": "メインサイドバーの表示を切り替え",
  "Toggle main sidebar ({shortcut})": "メインサイドバーの表示を切り替え（{shortcut}）",
  "Projects and chats": "プロジェクトとチャット",
  "Agents on this machine cannot see or control its desktop.":
    "このマシンのエージェントはデスクトップを表示も操作もできません。",
  "Project configuration includes user declarations and project overrides.":
    "プロジェクト構成には、ユーザーの宣言とプロジェクトの上書きが含まれます。",
  "User configurations, plugins and folder-only Claude Code entries on this machine.":
    "このマシン上のユーザー構成、プラグイン、フォルダー限定の Claude Code エントリ。",
  "Only the registered project root is inspected. ":
    "登録済みのプロジェクトルートのみを調べます。 ",
  "Select a project to inspect its project files and overrides. ":
    "プロジェクトを選ぶと、そのプロジェクトファイルと上書きを調べられます。 ",
  "{label}: version {version}. Show details": "{label}: バージョン {version}。詳細を表示",
  "{label}: not installed. Show details": "{label}: 未インストール。詳細を表示",
  "{label}: version unknown. Show details": "{label}: バージョン不明。詳細を表示",
  "Version unknown": "バージョン不明",
  "Versions unavailable": "バージョンを取得できません",
  Versions: "バージョン",
  "Device tools": "デバイスツール",
  Required: "必須",
  Installed: "インストール済み",
  "Versions have not been checked.": "バージョンはまだ確認されていません。",
  "Managed by {owner}. Tools update automatically on this host when needed.":
    "{owner} が管理しています。ツールは必要に応じてこのホストで自動更新されます。",
  "Tools update automatically on this host when needed.":
    "ツールは必要に応じてこのホストで自動更新されます。",
  "Additional rules for this project. Global instructions are always included before these additions.":
    "このプロジェクトの追加ルール。グローバルな指示は常にこれらの追加より前に含まれます。",
  "Your own rules, sent with every coordinator and worker request, on every provider, in every project on each selected environment. Empty by default.":
    "あなた自身のルール。コーディネーターとワーカーのすべてのリクエストに付けて、すべてのプロバイダー、選択した各環境のすべてのプロジェクトで送信されます。既定では空です。",
  "Effective instructions for {label}": "{label} の有効な指示",
  "Ask Google for {service}": "Google に依頼: {service}",
  "Edit shortcut for {command}: {shortcut}": "{command} のショートカットを編集: {shortcut}",
  "Edit when clause for {command}": "{command} の条件を編集",
  "Paired machines a limited thread can move to, best first. The thread resumes there from its last checkpoint. A machine counts only when its account differs from the one that ran out, its usage is below the switch threshold, it is online, signed in to the provider, and its work grant covers this project.":
    "上限に達したスレッドが移動できるペアリング済みマシン（良い順）。スレッドは最後のチェックポイントからそこで再開します。対象になるのは、アカウントが上限に達したものと異なり、使用量が切り替えしきい値未満で、オンラインかつプロバイダーにサインイン済みで、作業許可がこのプロジェクトを含むマシンだけです。",
  "Which list a limited thread tries first: other machines, or this machine's fallback order. When nothing qualifies, the thread waits and the limit banner names the reason for each machine.":
    "上限に達したスレッドが最初に試すリスト: 他のマシンか、このマシンのフォールバック順か。条件に合うものがない場合、スレッドは待機し、上限バナーに各マシンの理由が表示されます。",
  "Count a machine whose provider reports no usage as having room. Off by default: a machine that may be on the same account, or near its limit, is skipped.":
    "プロバイダーが使用量を報告しないマシンを余裕ありとみなします。既定ではオフ: 同じアカウントの可能性があるマシンや上限に近いマシンはスキップされます。",
  "{reason}. Choose another project to save, or turn the channel off. ":
    "{reason}。保存先に別のプロジェクトを選ぶか、チャンネルをオフにしてください。 ",
  "A personal assistant works best for everyday errands; a code project works for checking on builds from your phone.":
    "パーソナルアシスタントは日々の用事に最適で、コードプロジェクトはスマートフォンからビルドを確認するのに向いています。",
  "A code project works for checking on builds from your phone.":
    "コードプロジェクトはスマートフォンからビルドを確認するのに向いています。",
  "Your models for regular, well-specified tasks in this project, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work.":
    "このプロジェクトで通常の明確なタスクに使うモデル（良い順）。新しいタスクは最初に利用できるモデルで始まります。フォールバック順がない場合、上限に達したスレッドはこのリストを順に進み、各モデルを提供するどのプロバイダーでも使い、その後に最難関の作業へ進みます。",
  "Your models for regular, well-specified tasks, best first. A new task starts on the first available one. With no fallback order, a thread that runs out continues down this list, each model on any provider that serves it, then hardest work. Projects can override it.":
    "通常の明確なタスクに使うモデル（良い順）。新しいタスクは最初に利用できるモデルで始まります。フォールバック順がない場合、上限に達したスレッドはこのリストを順に進み、各モデルを提供するどのプロバイダーでも使い、その後に最難関の作業へ進みます。プロジェクトで上書きできます。",
  "Add model to everyday work": "日常の作業にモデルを追加",
  "Your best models for architecture, design, deep debugging and open-ended work in this project, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work.":
    "このプロジェクトでアーキテクチャ、設計、詳細なデバッグ、自由度の高い作業に使う最良のモデル（良い順）。難しいタスクとコーディネーターは最初に利用できるモデルで始まります。フォールバック順がない場合、上限に達したスレッドはこのリストを順に進み、その後に日常の作業へ進みます。",
  "Your best models for architecture, design, deep debugging and open-ended work, best first. Hard tasks and the coordinator start on the first available one. With no fallback order, a thread that runs out continues down this list, then everyday work. Projects can override it.":
    "アーキテクチャ、設計、詳細なデバッグ、自由度の高い作業に使う最良のモデル（良い順）。難しいタスクとコーディネーターは最初に利用できるモデルで始まります。フォールバック順がない場合、上限に達したスレッドはこのリストを順に進み、その後に日常の作業へ進みます。プロジェクトで上書きできます。",
  "Add model to hardest work": "最難関の作業にモデルを追加",
  "Rules learned from your feedback in this project, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "このプロジェクトでのフィードバックから学んだルール、またはコーディネーターが記録したルール。一致する「優先」ルールが先に試され、「回避」ルールはスキップされます。",
  "Rules learned from your feedback, or recorded by the coordinator. Matching prefer rules are tried first; avoid rules are skipped.":
    "フィードバックから学んだルール、またはコーディネーターが記録したルール。一致する「優先」ルールが先に試され、「回避」ルールはスキップされます。",
  "Alerts on this device from connected machines while a SpecWithCode window is open or minimized. No mobile app needed.":
    "SpecWithCode のウィンドウが開いているか最小化されている間、接続中のマシンからの通知をこのデバイスに表示します。モバイルアプリは不要です。",
  "Alerts on this device from connected machines while this browser page is open. Closing it stops delivery.":
    "このブラウザページが開いている間、接続中のマシンからの通知をこのデバイスに表示します。閉じると配信が止まります。",
  "This window cannot create pairing codes. Quit and reopen SpecWithCode so it signs in with full access to this computer.":
    "このウィンドウではペアリングコードを作成できません。SpecWithCode を終了して開き直し、このコンピューターへのフルアクセスでサインインさせてください。",
  "Selected environment: local tracing on; external diagnostic export configured.":
    "選択した環境: ローカルトレースはオン、外部診断エクスポートは設定済みです。",
  "Selected environment: local tracing on; external diagnostic export off.":
    "選択した環境: ローカルトレースはオン、外部診断エクスポートはオフです。",
  "Selected environment: local tracing off; external diagnostic export configured.":
    "選択した環境: ローカルトレースはオフ、外部診断エクスポートは設定済みです。",
  "Selected environment: local tracing off; external diagnostic export off.":
    "選択した環境: ローカルトレースはオフ、外部診断エクスポートはオフです。",
  "Thread and worker model": "スレッドとワーカーのモデル",
  "New threads in this project, and every worker started here without a named model. Model lanes and Auto apply only when this is unset; a worker moved off it at a usage limit is marked on its thread.":
    "このプロジェクトの新しいスレッドと、モデルを指定せずにここで起動するすべてのワーカーで使うモデル。モデルレーンと Auto は未設定のときだけ適用されます。使用上限でこのモデルから外れたワーカーはスレッドに表示されます。",
  "Default model for new threads. Projects can override it.":
    "新しいスレッドの既定のモデル。プロジェクトで上書きできます。",
  "Permissions for all existing and future chats in this project. Active provider turns finish before restarting. App approvals remain separate.":
    "このプロジェクトの既存および今後のすべてのチャットの権限。実行中のプロバイダーのターンは再起動前に終了します。アプリの承認は別に管理されます。",
  "Default permissions for new threads. Projects can override them.":
    "新しいスレッドの既定の権限。プロジェクトで上書きできます。",
  "How new worktrees in this project populate git submodules.":
    "このプロジェクトの新しい worktree が git サブモジュールを取り込む方法。",
  "How new worktrees populate git submodules. Projects and their specweave-studio.json can override it.":
    "新しい worktree が git サブモジュールを取り込む方法。プロジェクトとその specweave-studio.json で上書きできます。",
  "Fetches this project's upstream refs when SpecWithCode starts. Use Pull to update the checkout.":
    "SpecWithCode の起動時にこのプロジェクトの upstream 参照を取得します。チェックアウトを更新するには Pull を使います。",
  "Fetches upstream refs when SpecWithCode starts. Use Pull to update checkouts. Projects can override it.":
    "SpecWithCode の起動時に upstream 参照を取得します。チェックアウトを更新するには Pull を使います。プロジェクトで上書きできます。",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets this repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed.":
    "専用の worktree にあるスレッドがキューなしで終了すると、そのブランチはこのリポジトリの既定ブランチを対象にします。マージは必須チェックとブランチ保護を待ち、強制プッシュは一切行いません。",
  "When a thread in its own worktree finishes, with nothing queued, its branch targets the repository's default branch. Merging waits for required checks and branch protection; nothing is force-pushed. New projects start on Open PR and auto-merge.":
    "専用の worktree にあるスレッドがキューなしで終了すると、そのブランチはリポジトリの既定ブランチを対象にします。マージは必須チェックとブランチ保護を待ち、強制プッシュは一切行いません。新しいプロジェクトは「PR を開く」と自動マージで始まります。",
  "Pull requests in this project start with this method.":
    "このプロジェクトのプルリクエストはこの方法で始まります。",
  "Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.":
    "プルリクエストはこの方法で始まります。「前回の選択」は、このデバイスで最後に選んだものを再利用します。",
  "Allow agents in this project to use the shared browser. Applies when the agent session next starts.":
    "このプロジェクトのエージェントに共有ブラウザの使用を許可します。エージェントセッションの次回起動時に適用されます。",
  "Allow agents to use the shared browser. Projects can override it.":
    "エージェントに共有ブラウザの使用を許可します。プロジェクトで上書きできます。",
  "Let agents on this machine, in every project and with every provider, see and control its desktop through the SpecWithCode app, for System Settings and other native apps. Available on macOS only for now; Windows and Linux are not supported yet. macOS needs Screen Recording and Accessibility for SpecWithCode; allow them below. Applies when an agent session next starts.":
    "このマシンのエージェントが、すべてのプロジェクトとすべてのプロバイダーで、SpecWithCode アプリを通じてデスクトップを表示・操作できるようにします（システム設定やその他のネイティブアプリ用）。現在は macOS のみ対応で、Windows と Linux はまだ対応していません。macOS では SpecWithCode に画面収録とアクセシビリティの許可が必要です。下で許可してください。エージェントセッションの次回起動時に適用されます。",
  "The SpecWithCode browser profile this project's agents open pages in, with its saved logins. Isolated tabs keep no logins.":
    "このプロジェクトのエージェントがページを開く SpecWithCode ブラウザプロファイル（保存済みログインを含む）。分離タブはログインを保持しません。",
  "The SpecWithCode browser profile agents open pages in, with its saved logins. Projects can choose their own.":
    "エージェントがページを開く SpecWithCode ブラウザプロファイル（保存済みログインを含む）。プロジェクトごとに独自のものを選べます。",
  "Change accent color for {name}": "{name} のアクセントカラーを変更",
  "Add accent color for {name}": "{name} にアクセントカラーを追加",
  "{summary} · {count} project override": "{summary} · プロジェクトの上書き {count} 件",
  "{summary} · {count} project overrides": "{summary} · プロジェクトの上書き {count} 件",
  "{summary}. Show where this value comes from": "{summary}。この値の出どころを表示",
  "Choose how much agent work threads and project coordinators show; agents write the same either way. {detail}.":
    "スレッドとプロジェクトのコーディネーターに表示するエージェントの作業量を選びます。エージェントが書く内容はどちらでも同じです。{detail}。",
  "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.":
    "エージェントの実行中にフォローアップをキューに入れるか、現在の実行を誘導します。1 行のプロンプトは {modifier} + Enter、複数行のプロンプトは {modifier} + Shift + Enter で、1 件のメッセージだけ逆の動作になります。",
  "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.":
    "エージェントの実行中にフォローアップをキューに入れるか、現在の実行を誘導します。{shortcut} + Enter で、1 件のメッセージだけ逆の動作になります。",
  'Leave empty to use "~/" when the Add Project browser opens.':
    "空のままにすると、「プロジェクトを追加」のブラウザを開いたときに「~/」を使います。",
  "Inspect processes, resource use, and logs on this environment.":
    "この環境のプロセス、リソース使用量、ログを調べます。",
  "Inspect processes, resource use, and logs on one environment at a time.":
    "環境ごとにプロセス、リソース使用量、ログを調べます。",
  "Support for {label} is coming soon.": "{label} のサポートは近日対応予定です。",
  "Not available on this server: {hint}": "このサーバーでは利用できません: {hint}",
  as: "アカウント:",
  "Available. {hint}": "利用可能。{hint}",
  "Every {label} host is turned off.": "{label} のホストはすべてオフです。",
  "{label} is not authenticated on this server. Sign in or configure credentials using the {tool} tool on the server host to enable change request features.":
    "{label} はこのサーバーで認証されていません。変更リクエスト機能を有効にするには、サーバーホストで {tool} ツールを使ってサインインするか認証情報を設定してください。",
  "Could not verify {label}. {detail}": "{label} を確認できませんでした。{detail}",
  "Open Settings > Machines > SpecWithCode Connect there, or run this command. Any Connect account works. This machine does not need to be signed in.":
    "そちらで 設定 > マシン > SpecWithCode Connect を開くか、このコマンドを実行してください。どの Connect アカウントでも構いません。このマシンはサインイン不要です。",
  "There, choose Join one of your machines under Settings > Machines and enter this machine’s ID:":
    "そちらで 設定 > マシン の「自分のマシンのいずれかに参加する」を選び、このマシンの ID を入力してください:",
  "Picks the model for this project's delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call.":
    "タスクの必要に応じて、このプロジェクトの委任ワーカーのモデルを選びます。翻訳、文字起こし、アニメーションの初稿などの定型作業は安いモデルで実行し、最終コード、レビュー、デザインは強いモデルのままにします。スレッドに指定したモデルが常に優先されます。モデル呼び出しなしで、ルールによって決まります。",
  "Picks the model for delegated workers by what the task needs: routine work such as translation, transcripts or a first animation draft can run on a cheaper model, while final code, review and design stay on a strong one. A model named for a thread always wins. Decided by rules, without a model call. Projects can override it.":
    "タスクの必要に応じて、委任ワーカーのモデルを選びます。翻訳、文字起こし、アニメーションの初稿などの定型作業は安いモデルで実行し、最終コード、レビュー、デザインは強いモデルのままにします。スレッドに指定したモデルが常に優先されます。モデル呼び出しなしで、ルールによって決まります。プロジェクトで上書きできます。",
  "the environment": "環境",
  "Mixed across selected environments": "選択した環境間で異なります",
  "Overridden for this project": "このプロジェクトで上書き済み",
  "Inherited from the repository's specweave-studio.json":
    "リポジトリの specweave-studio.json から継承",
  "Inherited from {source}": "{source}から継承",
  "Set on the environment": "環境で設定",
  "Built-in default": "組み込みの既定値",
  "Hosts & capacity": "ホストとキャパシティ",
  "Manage connections": "接続を管理",
  "Independent capacity unknown": "独立したキャパシティは不明",
  "{count} verified quota pool": "検証済みのクォータプール {count} 件",
  "{count} verified quota pools": "検証済みのクォータプール {count} 件",
  "{eligible} eligible · {unknownPools} unverified":
    "対象 {eligible} 件 · 未検証 {unknownPools} 件",
  "Hosts and prepared slots do not create additional subscriptions.":
    "ホストと準備済みスロットが追加のサブスクリプションを作ることはありません。",
  "Eligible profiles map to a verified quota pool. Hosts and prepared slots do not create additional subscriptions.":
    "対象のプロファイルは検証済みのクォータプールに対応します。ホストと準備済みスロットが追加のサブスクリプションを作ることはありません。",
  "Connect a host.": "ホストを接続してください。",
  "Add a private pairing connection to see its native sessions and observed capacity.":
    "プライベートなペアリング接続を追加すると、そのネイティブセッションと観測されたキャパシティを確認できます。",
  "Open Connections": "接続を開く",
  "This action could not be completed. Check the connection or its permissions.":
    "この操作を完了できませんでした。接続またはその権限を確認してください。",
  "Reconnect this host to observe current capacity.":
    "現在のキャパシティを観測するには、このホストを再接続してください。",
  "Capacity read failed or was denied. No available capacity is assumed.":
    "キャパシティの読み取りが失敗したか、拒否されました。利用可能なキャパシティはないものとみなします。",
  "The local Switch service is unavailable. Start Switch on this machine, then choose Refresh observations.":
    "ローカルの Switch サービスを利用できません。このマシンで Switch を起動してから、「観測を更新」を選んでください。",
  "The local Switch service timed out. Choose Refresh observations to try again. If it keeps timing out, restart Switch on this machine.":
    "ローカルの Switch サービスがタイムアウトしました。「観測を更新」を選んでもう一度お試しください。タイムアウトが続く場合は、このマシンで Switch を再起動してください。",
  "The local Switch response could not be verified. Update Switch on this machine, then choose Refresh observations.":
    "ローカルの Switch の応答を検証できませんでした。このマシンの Switch をアップデートしてから、「観測を更新」を選んでください。",
  "No providers signed in yet.": "サインイン済みのプロバイダーはまだありません。",
  "Set up providers": "プロバイダーを設定",
  "Capacity is unavailable with this connection’s session read permission.":
    "この接続のセッション読み取り権限ではキャパシティを取得できません。",
  "Client not supported": "未対応のクライアント",
  "Reading host-local observations…": "ホストのローカル観測を読み取り中…",
  "No native profiles were reported.": "ネイティブプロファイルは報告されていません。",
  "Show {value} more prepared profiles": "準備済みプロファイルをさらに {value} 件表示",
  "Show primary profiles": "主要なプロファイルを表示",
  "Capacity policy": "キャパシティポリシー",
  "No eligible native instance for this policy.":
    "このポリシーに該当するネイティブインスタンスはありません。",
  "How selection works": "選択の仕組み",
  "{value} {value2} Applies to new sessions. Existing sessions keep their account and provider to preserve cache affinity.":
    "{value} {value2} 新しいセッションに適用されます。既存のセッションは、キャッシュの親和性を保つためにアカウントとプロバイダーを維持します。",
  "Use eligible quota that resets soonest; equal resets prefer the one with less left.":
    "最も早くリセットされる対象クォータを使います。リセットが同時なら、残りが少ない方を優先します。",
  "Use the eligible quota with the least left first.": "残りが最も少ない対象クォータから使います。",
  "Use the eligible quota with the most left first.": "残りが最も多い対象クォータから使います。",
  "A pinned account waits if it is unavailable.":
    "固定したアカウントが利用できない場合は待機します。",
  "Selection is automatic.": "選択は自動です。",
  "Draft using capacity policy": "キャパシティポリシーで下書き",
  "Return to Automatic": "自動に戻す",
  "Refresh observations": "観測を更新",
  "Provider spend control blocks new work":
    "プロバイダーの支出管理により新しい作業がブロックされています",
  "Not observed": "未観測",
  " · pool verified": " · プール検証済み",
  " · pool unverified": " · プール未検証",
  "Spend limit reached": "支出上限に達しました",
  "Provider allows new work": "プロバイダーは新しい作業を許可しています",
  "Included usage unavailable": "付属の使用量は利用できません",
  "Provider allowance unknown": "プロバイダーの割り当ては不明",
  " · provider reported a limit": " · プロバイダーが上限を報告しました",
  "Banked resets unknown": "蓄積されたリセット数は不明",
  "No supported quota observation": "対応しているクォータの観測はありません",
  "Pool identity unknown": "プールの識別情報は不明",
  "Open native draft": "ネイティブの下書きを開く",
  Preferred: "優先",
  Prefer: "優先する",
  Unknown: "不明",
  "Resets {value}": "{value}にリセット",
  "This capacity choice is no longer available. Refresh observations or check the host connection and permissions, then choose again.":
    "このキャパシティの選択は利用できなくなりました。観測を更新するか、ホストの接続と権限を確認してから、もう一度選んでください。",
  "The draft could not be opened. Reconnect the host or check the project, then try again.":
    "下書きを開けませんでした。ホストを再接続するかプロジェクトを確認してから、もう一度お試しください。",
  "Private workspace": "プライベートワークスペース",
  Connections: "接続",
  "New session": "新しいセッション",
  "The project’s native provider and permission settings apply.":
    "プロジェクトのネイティブなプロバイダーと権限の設定が適用されます。",
  "No connected project is available with this connection’s operating permission. {link} or {link2}.":
    "この接続の操作権限で利用できる接続済みプロジェクトはありません。{link}または{link2}。",
  "Choose a registered project…": "登録済みプロジェクトを選択…",
  "Opening…": "開いています…",
  "A clear desk.": "デスクはすっきりしています。",
  "Add your first project.": "最初のプロジェクトを追加しましょう。",
  "Untitled session": "無題のセッション",
  "Project unavailable": "プロジェクトを利用できません",
  "What you can do": "できること",
  "{done} of {total} done": "{done}/{total} 完了",
  "Dismiss What you can do": "「できること」を閉じる",
  "Toggle Sidebar": "サイドバーの表示を切り替え",
  "Resize Sidebar": "サイドバーのサイズを変更",
  "Drag to resize sidebar": "ドラッグしてサイドバーのサイズを変更",
  "Each paragraph or code block appears as soon as it is complete.":
    "各段落やコードブロックは完成し次第表示されます。",
  "Text appears once the agent finishes its turn.":
    "テキストはエージェントがターンを終えた時点で表示されます。",
  "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.":
    "返信のたびに次のプロンプトを提案します。Claude 自身のもの、または他のプロバイダー向けにテキスト生成モデルが書いたものです。Tab で使用します。",
  "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.":
    "Claude が返信と一緒に送ったときだけ次のプロンプトを提案します。Tab で使用します。",
  "Never suggest a next prompt.": "次のプロンプトを提案しません。",
  "Pauses probes for idle clients, locked hosts, or low power mode.":
    "アイドル状態のクライアント、ロック中のホスト、低電力モードでは確認を一時停止します。",
  "Allows scoped background probes while any subscribed client remains connected.":
    "購読中のクライアントが接続している間は、範囲を限定したバックグラウンド確認を許可します。",
  "Also pauses background probes when the host or client is on battery.":
    "ホストまたはクライアントがバッテリー駆動のときもバックグラウンド確認を一時停止します。",
  "Hide thinking, tool runs and in-between messages; one line per turn, opened on click":
    "思考、ツール実行、途中のメッセージを非表示にし、ターンごとに 1 行にまとめてクリックで開きます",
  "Fold finished turns and tool groups": "完了したターンとツールのグループを折りたたむ",
  "Open every turn, tool call and thought": "すべてのターン、ツール呼び出し、思考を展開する",
  "In each project, matches recent change descriptions and change request titles.":
    "各プロジェクトで、最近の変更説明と変更リクエストのタイトルに合わせます。",
  "Use Conventional Commit prefixes and keep change request text concise.":
    "Conventional Commits のプレフィックスを使い、変更リクエストの文章を簡潔にします。",
  "Use your instructions for change descriptions and change requests in every project.":
    "すべてのプロジェクトで、変更説明と変更リクエストにあなたの指示を使います。",
  "Network settings are managed where this server runs.":
    "ネットワーク設定は、このサーバーが動作している場所で管理されます。",
  "Bound to this machine. Private HTTPS and SSH tunnels can still provide remote access.":
    "このマシンに限定されています。プライベートな HTTPS や SSH トンネルなら引き続きリモートアクセスできます。",
  "Remote connections are enabled. Pairing is required for access.":
    "リモート接続が有効です。アクセスにはペアリングが必要です。",
  "Check the server launch settings for its listener address.":
    "待ち受けアドレスはサーバーの起動設定で確認してください。",
  "Automatic capture isn't available here. Choose a window instead.":
    "ここでは自動キャプチャを利用できません。代わりにウィンドウを選んでください。",
  "Capture a window and attach it to your current draft.":
    "ウィンドウをキャプチャして現在の下書きに添付します。",
  "This desktop only provides a screenshot.":
    "このデスクトップではスクリーンショットのみ取得できます。",
  "Update the desktop app to use snapshots.":
    "スナップショットを使うにはデスクトップアプリを更新してください。",
  "Unknown — this environment does not report its usage collection settings.":
    "不明 — この環境は使用状況の収集設定を報告していません。",
  "On — usage events are enabled for a configured destination.":
    "オン — 設定済みの送信先に対して使用状況イベントが有効です。",
  "Unknown — collection configuration is incomplete.": "不明 — 収集の設定が不完全です。",
  "Off — a destination is configured, but collection is disabled.":
    "オフ — 送信先は設定されていますが、収集は無効です。",
  "Off — no analytics destination is configured.": "オフ — 分析の送信先は設定されていません。",
  "Account not reported": "アカウントは報告されていません",
  "Apps allowed on this machine": "このマシンで許可されたアプリ",
  "No apps allowed on this machine yet. When an agent asks to use an app, choose Always on this machine to stop it asking again.":
    "このマシンで許可されたアプリはまだありません。エージェントがアプリの使用を求めたときに「このマシンで常に許可」を選ぶと、再度確認されなくなります。",
  "Devices allowed on this machine": "このマシンで許可されたデバイス",
  "No devices allowed on this machine yet. When an agent asks to use a device, choose Always on this machine to stop it asking again.":
    "このマシンで許可されたデバイスはまだありません。エージェントがデバイスの使用を求めたときに「このマシンで常に許可」を選ぶと、再度確認されなくなります。",
  "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.":
    "この環境で、ここまたはリモートのデバイスホストで動くシミュレーターとエミュレーターを開けるようにします。",
  "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.":
    "この環境の新しいエージェントセッションが、ローカルおよびリモートのデバイスを起動・操作できるようにします。必要なツールは自動で設定されます。",
  "Each AI tool keeps its own MCP list, so a server enabled in Claude Code is not available in Codex until it is added there too.":
    "AI ツールごとに MCP リストは別なので、Claude Code で有効にしたサーバーも、Codex に追加するまでは Codex で使えません。",
  "Claude Code loads these only when it runs in that folder. Other folders, projects and providers do not get them. They are stored in your ~/.claude.json.":
    "Claude Code はそのフォルダーで実行するときだけこれらを読み込みます。他のフォルダー、プロジェクト、プロバイダーには渡りません。これらは ~/.claude.json に保存されています。",
  "Codex user config.toml": "Codex のユーザー config.toml",
  "Project .codex/config.toml": "プロジェクトの .codex/config.toml",
  "Codex plugins": "Codex プラグイン",
  "Claude user .claude.json": "Claude のユーザー .claude.json",
  "This folder's entry in ~/.claude.json": "~/.claude.json 内のこのフォルダーのエントリ",
  "Folder-only entries in ~/.claude.json": "~/.claude.json 内のフォルダー限定のエントリ",
  "Project .mcp.json": "プロジェクトの .mcp.json",
  "Claude Code plugins": "Claude Code プラグイン",
  "Claude user settings.json": "Claude のユーザー settings.json",
  "Native configuration": "ネイティブ構成",
  "This agent is unavailable on this machine.": "このエージェントはこのマシンでは利用できません。",
  "Connect an agent": "エージェントを接続",
  "Sign in to Claude, Codex or another provider.":
    "Claude、Codex、または他のプロバイダーにサインインします。",
  "Open Providers": "プロバイダーを開く",
  "Point SpecWithCode at a folder or repository.":
    "SpecWithCode にフォルダーまたはリポジトリを指定します。",
  "Start a session": "セッションを始める",
  "Describe a task and an agent works on it.": "タスクを説明すると、エージェントが取り組みます。",
  "Set up a routine": "ルーティンを設定",
  "Run a task on a schedule, without asking each time.":
    "毎回確認せずに、スケジュールでタスクを実行します。",
  "Open Routines": "ルーティンを開く",
  "Add another machine": "別のマシンを追加",
  "See it from here, then let agents work on it.":
    "ここから確認し、エージェントにそのマシンで作業させます。",
  "Open Machines": "マシンを開く",
  "Agent device": "エージェントデバイス",
  Gmail: "Gmail",
  Calendar: "カレンダー",
  Drive: "ドライブ",
  "Gmail drafts": "Gmail の下書き",
  "Keybinding for {command}": "{command} のキーバインド",
  "Actions for {command}": "{command} の操作",
  "No models reported yet. Refresh provider status after completing setup.":
    "まだモデルが報告されていません。セットアップの完了後にプロバイダーの状態を更新してください。",
  "Pinned: {account} · ": "固定: {account} · ",
  "Recommended: {label} · next reset {time}": "推奨: {label} · 次回リセット {time}",
  "Recommended: {label} · next reset unknown": "推奨: {label} · 次回リセットは不明",
  "{count} banked reset": "蓄積リセット {count} 回",
  "{count} banked resets": "蓄積リセット {count} 回",
  " · next expires {time}": " · 次回期限 {time}",
  "Manual observation · {time}": "手動観測 · {time}",
  "Native observation · {time}": "ネイティブ観測 · {time}",
  " · stale": " · 古い情報",
  "Pool identity verified · {time}": "プールの識別を確認済み · {time}",
  "{left}% left": "残り {left}%",
  "limit reached": "上限に到達",
  " · last observed": " · 最終観測",
  "Time unknown": "時刻不明",
  "Just now": "たった今",
  "{count}m ago": "{count} 分前",
  "{count}h ago": "{count} 時間前",
  "{count}d ago": "{count} 日前",
  "Native instance: {instance} · {model}": "ネイティブインスタンス: {instance} · {model}",
  "No project, not available here": "プロジェクトなし、ここでは利用不可",
  "Archived project, not available here": "アーカイブ済みのプロジェクト、ここでは利用不可",
  "Automated project, not available here": "自動化プロジェクト、ここでは利用不可",
  "Not a code project, not available here": "コードプロジェクトではありません、ここでは利用不可",
  "Could not load the apps allowed on this machine.":
    "このマシンで許可されたアプリを読み込めませんでした。",
  "Could not load the devices allowed on this machine.":
    "このマシンで許可されたデバイスを読み込めませんでした。",
  "Project .claude/settings.json": "プロジェクトの .claude/settings.json",
  "Project .claude/settings.local.json": "プロジェクトの .claude/settings.local.json",
  "Signed in": "サインイン済み",
  "Not reported": "報告なし",
  "Set up here": "ここで設定",
  "Percy is the same on each machine where you turned it on. A chat stays on the machine it was started on.":
    "Percy は、オンにした各マシンで同じです。チャットは開始したマシンに残ります。",
  "This assistant lives on {name}.": "このアシスタントは{name}にあります。",
  "Open this machine's assistant": "このマシンのアシスタントを開く",
  "Optional. Reach this computer from your phone and other machines.":
    "任意。スマートフォンや他のマシンからこのコンピューターにアクセスできます。",
  "Sign-in did not load": "サインインを読み込めませんでした",
  "Connect sign-in did not load, so check this computer's network.":
    "Connect のサインインを読み込めませんでした。このコンピューターのネットワークを確認してください。",
  "You can add a computer with a pairing link instead.":
    "代わりにペアリングリンクでコンピューターを追加できます。",
  "Continue without an agent": "エージェントなしで続行",
  "Checking which agents can run…": "実行できるエージェントを確認しています…",
  "No agent is ready yet, so chats will not start. Sign in or install one above.":
    "まだ準備できたエージェントがないため、チャットは開始されません。上でサインインするか、インストールしてください。",
  "Ready: {agents}.": "準備完了: {agents}。",
  "Could not confirm {agents}; your first chat will tell.":
    "{agents} を確認できませんでした。最初のチャットでわかります。",
  "Nothing is ready on {machines}, so chats there will not start.":
    "{machines} では何も準備できていないため、そこではチャットは開始されません。",
  "{agent} on {machine}": "{machine} の {agent}",
  "Catching up": "同期中",
  "Chats that need you": "対応が必要なチャット",
  "Chats that need you or are working are listed above.":
    "対応が必要なチャットと作業中のチャットは上に表示されます。",
  "Chats you start or continue show here while they work.":
    "開始または再開したチャットは、作業中ここに表示されます。",
  "Check connection": "接続を確認",
  "Choose New chat above. Plans, approvals and checkpoints stay with the chat.":
    "上の「新しいチャット」を選んでください。プラン、承認、チェックポイントはチャットに残ります。",
  "Connect this machine or another one in Connections.":
    "「接続」でこのマシンか別のマシンを接続してください。",
  "Connection settings for {machine}": "{machine} の接続設定",
  "Each connected machine reports its chats.": "接続済みの各マシンが自分のチャットを報告します。",
  Earlier: "それ以前",
  "Filter chats": "チャットを絞り込む",
  "New chat in {project}": "{project} で新しいチャット",
  "No approvals, questions or plans reported by connected machines need a decision.":
    "接続済みマシンから報告された承認、質問、プランで判断が必要なものはありません。",
  "No chats match.": "一致するチャットはありません。",
  "No finished chats yet.": "完了したチャットはまだありません。",
  "No other open chats.": "ほかに未完了のチャットはありません。",
  "None working": "作業中なし",
  "Nothing is running.": "実行中のものはありません。",
  "Nothing needs you": "対応が必要なものはありません",
  "Project and machine": "プロジェクトとマシン",
  "Projects and machines": "プロジェクトとマシン",
  "Reading your chats…": "チャットを読み込み中…",
  Recent: "最近",
  Reconnecting: "再接続中",
  "Register a folder on a connected machine to start chats in it.":
    "接続済みマシンのフォルダーを登録すると、そこでチャットを開始できます。",
  "Show all {count}": "すべて表示 ({count})",
  "Show only chats that need you in {project}": "{project} で対応が必要なチャットのみ表示",
  "Showing chats in {name}": "{name} のチャットを表示中",
  "Showing chats on {name}": "{name} のチャットを表示中",
  "Some machines are still reporting, so these counts may be incomplete.":
    "まだ報告中のマシンがあるため、件数が不完全な場合があります。",
  "The next chat starts here.": "次のチャットはここから始まります。",
  "This device is offline. Saved chats may be out of date; reconnect before starting work.":
    "このデバイスはオフラインです。保存済みのチャットは古い可能性があります。作業を始める前に再接続してください。",
  "Try a shorter name, or switch between Open and Done.":
    "短い名前を試すか、「未完了」と「完了」を切り替えてください。",
  move: "移動",
  open: "開く",
  "this machine": "このマシン",
  "{count} chat": "チャット {count} 件",
  "{count} chats": "チャット {count} 件",
  "{count} machine": "マシン {count} 台",
  "{count} machines": "マシン {count} 台",
  "{count} project": "プロジェクト {count} 件",
  "{count} projects": "プロジェクト {count} 件",
  "{count} working": "作業中 {count} 件",
  "{em} need you": "{em}が対応待ちです",
  "{em} needs you": "{em}が対応待ちです",
  "{machines} are not current, so their chats may be missing from these counts.":
    "{machines} は最新ではないため、そのチャットがこの件数に含まれていない可能性があります。",
  "{machine} is {status}, so its chats may be missing from these counts.":
    "{machine} は{status}のため、そのチャットがこの件数に含まれていない可能性があります。",
  "{shown} of {total}": "{shown} / {total}",
  "{working} · {chats} in {projects} on {machines}":
    "{working} · {chats} · {projects} · {machines}",
  "Access requested": "アクセスを依頼",
  "Answer needed": "回答が必要",
  "Approval requested": "承認を依頼",
  "No recent activity": "最近の動きなし",
  "Plan ready to review": "プランの確認待ち",
  "Queued messages held": "キューのメッセージを保留中",
  "Queue held": "キュー保留中",
  "Reply needed": "返信が必要",
  "Sign-in needed": "サインインが必要",
  "Usage limit reached": "利用上限に到達",
  "Each new thread gets its own branch and worktree, so parallel threads never share a checkout. Off: threads work in the project folder.":
    "新しいスレッドはそれぞれ専用のブランチと worktree を持つため、並行するスレッドがチェックアウトを共有することはありません。オフ：スレッドはプロジェクトフォルダで作業します。",
  "Adding a machine to this one?": "このマシンに別のマシンを追加しますか？",
  "Agents on {here} already start work on {machines}. A line made here lets the machine you pick start work on {here}. To add a new machine to {here} instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "{here} のエージェントは、すでに {machines} で作業を開始できます。ここで作成した行を使うと、選んだマシンが {here} で作業を開始できるようになります。新しいマシンを {here} に追加する場合は、新しいマシンで SpecWithCode を開き、そこで「自分のマシンのいずれかに参加する」を選んで、その行をここの「マシンを追加」に貼り付けてください。",
  "Agents here already start work on {machines}. A line made here lets the machine you pick start work on this one. To add a new machine to this one instead, open SpecWithCode on the new machine, choose Join one of your machines there and paste its line here under Add a machine.":
    "このマシンのエージェントは、すでに {machines} で作業を開始できます。ここで作成した行を使うと、選んだマシンがこのマシンで作業を開始できるようになります。新しいマシンをこのマシンに追加する場合は、新しいマシンで SpecWithCode を開き、そこで「自分のマシンのいずれかに参加する」を選んで、その行をここの「マシンを追加」に貼り付けてください。",
  "{count} more": "ほか {count} 台",
  "The app updates when idle if enabled below, or the next time you quit it. The service updates once no session is working. With “Pause running work for updates” on, running work pauses for it after the wait below and continues after the update. Off means you install from here.":
    "下で有効にしていればアプリはアイドル時に更新され、そうでなければ次に終了したときに更新されます。サービスは作業中のセッションがないときに更新されます。「更新のために実行中の作業を一時停止」がオンなら、実行中の作業は下の待ち時間の後に一時停止し、更新後に再開します。「オフ」はここからインストールすることを意味します。",
  "Applies once “Pause running work for updates” is on: how long an automatic update of the SpecWithCode service waits for running work. Then the running turns pause, the service updates, and they continue where they left off. Later in the sidebar waits another hour.":
    "「更新のために実行中の作業を一時停止」がオンのときに使われます。SpecWithCode サービスの自動アップデートが実行中の作業を待つ時間です。その後、実行中のターンは一時停止し、サービスが更新され、中断したところから再開します。サイドバーの「あとで」はさらに 1 時間待ちます。",
  "Pause running work for updates": "更新のために実行中の作業を一時停止",
  "After the wait set in “Pause running work after”, running turns pause, the update installs, and they continue where they left off.":
    "「実行中の作業を一時停止するまでの時間」の待ち時間が過ぎると、実行中のターンは一時停止し、更新がインストールされ、中断したところから再開します。",
  "After 30 minutes of waiting, running turns pause, the update installs, and they continue where they left off.":
    "30 分待った後、実行中のターンは一時停止し、更新がインストールされ、中断したところから再開します。",
  "After the wait, running turns pause, the update installs, and they continue where they left off. On a Mac the wait is “Pause running work after”; on Linux it is 30 minutes.":
    "待ち時間が過ぎると、実行中のターンは一時停止し、更新がインストールされ、中断したところから再開します。Mac では待ち時間は「実行中の作業を一時停止するまでの時間」、Linux では 30 分です。",
  "An update waits until {machine} has no running work, however long that takes. Update now still installs right away.":
    "更新は {machine} で実行中の作業がなくなるまで、どれだけかかっても待ちます。「今すぐ更新」は引き続きすぐにインストールします。",
  "An update waits up to 30 minutes for {machine} to have no running work. If it is still busy then, {machine} stays on its version until the next update. Update now still installs right away.":
    "更新は {machine} で実行中の作業がなくなるまで最大 30 分待ちます。それでも作業中なら、{machine} は次の更新まで今のバージョンのままです。「今すぐ更新」は引き続きすぐにインストールします。",
  "An update waits for {machine} to have no running work. A Mac keeps waiting as long as that takes; a Linux machine waits up to 30 minutes and, if still busy, stays on its version until the next update. Update now still installs right away.":
    "更新は {machine} で実行中の作業がなくなるまで待ちます。Mac は必要なだけ待ち、Linux マシンは最大 30 分待って、それでも作業中なら次の更新まで今のバージョンのままです。「今すぐ更新」は引き続きすぐにインストールします。",
  "Has no effect on {machine} while “Continue threads after restarts” is off there: paused turns would not continue, so updates wait for quiet. Turn that on in Settings > General.":
    "{machine} で「再起動後にスレッドを続行」がオフの間は効果がありません。一時停止したターンが再開しないため、更新は作業がなくなるまで待ちます。設定 > 一般 でオンにしてください。",
  "{machine} is unreachable, so this setting cannot be changed now.":
    "{machine} に接続できないため、今はこの設定を変更できません。",
  "This connection cannot change settings on {machine}.":
    "この接続では {machine} の設定を変更できません。",
  "Could not save update settings": "アップデート設定を保存できませんでした",
  "The change could not be confirmed on {machine}. The switch shows what {machine} reports.":
    "{machine} で変更を確認できませんでした。スイッチは {machine} が報告する状態を表示しています。",
  "{machine} runs a SpecWithCode version without this setting. Update {machine} first.":
    "{machine} の SpecWithCode にはこの設定がありません。先に {machine} を更新してください。",
  "{name} can only run a project it has a copy of. Open a project on this machine first, then add it to {name} here.":
    "{name} が実行できるのは、コピーを持っているプロジェクトだけです。まずこのマシンでプロジェクトを開いてから、ここで {name} に追加してください。",
  "{name} can only run a project it has a copy of. Add one, then choose {name} under Run on in a chat, or list it under Machines for workers in the project's settings.":
    "{name} が実行できるのは、コピーを持っているプロジェクトだけです。プロジェクトを追加してから、チャットの「実行先」で {name} を選ぶか、プロジェクト設定の「Machines for workers」に登録してください。",
  "Add {project} to {name}": "{project} を {name} に追加",
  "Add a project to {name}": "プロジェクトを {name} に追加",
  "Once {machineLabel} is open on {coordinatorLabel}, you can add a project copy there. In the project’s machine menu, choose “{addAction}”. In a new chat, choose {machineLabel} under “{runOn}”.":
    "{coordinatorLabel} で {machineLabel} を開くと、プロジェクトのコピーを追加できます。プロジェクトのマシンメニューから「{addAction}」を選びます。新しいチャットの「{runOn}」で {machineLabel} を選んでください。",
  "Signed in as {account}": "{account} としてサインイン済み",
  "Loading sign-in…": "サインインを読み込み中…",
  "New here? This also creates your account, one for all your machines and your phone.":
    "初めての方も、ここでアカウントを作成できます。すべてのマシンとスマートフォンで使える1つのアカウントです。",
  "On {hereLabel}, open Settings > Machines > Join one of your machines, pick {coordinatorLabel} and copy the line. On {coordinatorLabel}, open Settings > Machines > Add a machine, paste it, then choose Allow on {hereLabel}'s card.":
    "{hereLabel} で「設定 > マシン > 自分のマシンのいずれかに参加する」を開き、{coordinatorLabel} を選んで行をコピーします。{coordinatorLabel} で「設定 > マシン > マシンを追加」を開いて行を貼り付け、{hereLabel} のカードで「許可」を選びます。",
  "Join one of your machines": "自分のマシンのいずれかに参加する",
  "Your other machines are listed here once this {machine} is linked.":
    "この{machine}がリンクされると、ほかのマシンがここに表示されます。",
  "{label} can start work on this {machine}": "{label} はこの{machine}で作業を開始できます",
  "{count} of your machines can start work on this {machine}":
    "あなたのマシン {count} 台がこの{machine}で作業を開始できます",
  "Pick it below and press Allow. Nothing to copy or paste.":
    "下から選んで「許可」を押してください。コピーも貼り付けも不要です。",
  "If this is your first machine, there is nothing to choose: continue.":
    "これが最初のマシンなら、選ぶものはありません。続けてください。",
  "Your phone: get SpecWithCode at specwithcode.com/get and sign in as {account}. This {machine} shows up there by itself.":
    "スマートフォン: specwithcode.com/get で SpecWithCode を入手し、{account} でサインインします。この{machine}は自動的に表示されます。",
  "Sign in once. This {machine} then links to your account and lists your other machines by itself.":
    "一度サインインしてください。この{machine}は自動でアカウントにリンクされ、ほかのマシンが表示されます。",
  "Turn on SpecWithCode Connect": "SpecWithCode Connect をオンにする",
  "Set up other computers too": "ほかのコンピューターもセットアップ",
  "Use without an account": "アカウントなしで使う",
  "Link this {machine}": "この{machine}をリンク",
  "Happens by itself after you sign in.": "サインイン後に自動で行われます。",
  "Checking this {machine}…": "この{machine}を確認中…",
  "Linking this {machine}…": "この{machine}をリンク中…",
  "Getting the Connect helper: checking what is installed (step 1 of 7)":
    "Connect ヘルパーを取得中: インストール済みの内容を確認 (ステップ 1/7)",
  "Getting the Connect helper: waiting for another install to finish (step 2 of 7)":
    "Connect ヘルパーを取得中: 別のインストールの完了を待機 (ステップ 2/7)",
  "Getting the Connect helper: downloading (step 3 of 7)":
    "Connect ヘルパーを取得中: ダウンロード中 (ステップ 3/7)",
  "Getting the Connect helper: checking the download (step 4 of 7)":
    "Connect ヘルパーを取得中: ダウンロードを検証中 (ステップ 4/7)",
  "Getting the Connect helper: installing (step 5 of 7)":
    "Connect ヘルパーを取得中: インストール中 (ステップ 5/7)",
  "Getting the Connect helper: testing it (step 6 of 7)":
    "Connect ヘルパーを取得中: 動作を確認中 (ステップ 6/7)",
  "Getting the Connect helper: turning it on (step 7 of 7)":
    "Connect ヘルパーを取得中: 有効化中 (ステップ 7/7)",
  "Still linking. This can take a minute on a new {machine}. You can continue: it finishes by itself.":
    "まだリンク中です。新しい{machine}では 1 分ほどかかることがあります。続行しても自動で完了します。",
  "This {machine} is linked": "この{machine}はリンク済みです",
  "Your other machines and your phone can reach it.":
    "ほかのマシンとスマートフォンから接続できます。",
  "This {machine} could not be linked": "この{machine}をリンクできませんでした",
  "SpecWithCode Connect could not be read on this {machine}. Check its internet connection.":
    "この{machine}の SpecWithCode Connect を読み取れませんでした。インターネット接続を確認してください。",
  "SpecWithCode Connect is off on this {machine}":
    "この{machine}では SpecWithCode Connect がオフです",
  "Turn it on and your other machines can reach this one.":
    "オンにすると、ほかのマシンからこのマシンに接続できます。",
  "Team rules keep it off here, so your other machines cannot reach this one.":
    "チームのルールによりここではオフのため、ほかのマシンからこのマシンに接続できません。",
  "This window is not allowed to turn it on.": "このウィンドウにはオンにする権限がありません。",
  "Done:": "完了:",
  "Linking…": "リンク中…",
  "Signed in here. This links the machine without leaving this window.":
    "ここでサインイン済みです。このウィンドウを離れずにマシンをリンクします。",
  "Connect admin": "Connect 管理",
  Totals: "合計",
  "Tunnel address": "トンネルのアドレス",
  "No tunnel address": "トンネルのアドレスなし",
  "Machine id": "マシン ID",
  Linked: "リンク日時",
  "Last update": "最終更新",
  Unlinked: "リンク解除済み",
  "Connection last changed": "接続の最終変化",
  "App {version}": "アプリ {version}",
  "Last seen {time}": "最終アクセス: {time}",
  "Never seen": "アクセスなし",
  "Loading machines and phones…": "マシンと電話を読み込んでいます…",
  "No machine has been linked to this account.": "このアカウントにリンクされたマシンはありません。",
  Phones: "電話",
  "No phone is signed in to this account.": "このアカウントにサインインしている電話はありません。",
  "Founder #{number}": "ファウンダー #{number}",
  "Machines: {count}": "マシン: {count}",
  "Phones: {count}": "電話: {count}",
  "First seen {time}": "初回アクセス: {time}",
  "Loading totals…": "合計を読み込んでいます…",
  "Search accounts": "アカウントを検索",
  "Email, name or account id": "メール、名前、アカウント ID",
  "Loading accounts…": "アカウントを読み込んでいます…",
  "Names and emails could not be read from Clerk. Account ids are shown instead.":
    "Clerk から名前とメールを読み取れませんでした。代わりにアカウント ID を表示しています。",
  "More accounts match than are shown. Narrow the search.":
    "表示されている以上のアカウントが一致します。検索を絞り込んでください。",
  "No account matches that search.": "この検索に一致するアカウントはありません。",
  "No one has signed in to SpecWithCode Connect yet.":
    "まだ誰も SpecWithCode Connect にサインインしていません。",
  "Checking this account…": "このアカウントを確認しています…",
  "Could not check whether this account is an owner.":
    "このアカウントがオーナーかどうかを確認できませんでした。",
  "This page is only for the owners of SpecWithCode Connect.":
    "このページは SpecWithCode Connect のオーナー専用です。",
  "No machine limit, set by an owner": "マシン数の上限なし（オーナーが設定）",
  "No machine limit": "マシン数の上限なし",
  "Machine limit: {count}, set by an owner": "マシン数の上限: {count}（オーナーが設定）",
  "Machine limit: {count}, founder": "マシン数の上限: {count}（ファウンダー）",
  "Machine limit: {count}, free plan": "マシン数の上限: {count}（無料プラン）",
  "Linked machines": "リンク済みのマシン",
  "Tunnels ready / allocated": "トンネル: 準備済み / 割り当て済み",
  "Founder seats taken": "使用済みのファウンダー枠",
  "Machine limit on the free plan": "無料プランのマシン数の上限",
  "Tunnel cap for all accounts": "全アカウントのトンネル上限",
  "No cap": "上限なし",
  "Linked without a Connect tunnel": "Connect トンネルなしでリンク",
  "Tunnel is being set up": "トンネルを準備中",
  "Offline: the machine gave its tunnel back": "オフライン: マシンがトンネルを返却しました",
  "Online, connection degraded": "オンライン（接続が不安定）",
  "Offline: the tunnel is down": "オフライン: トンネルが停止しています",
  "Offline: the tunnel never connected": "オフライン: トンネルは一度も接続されていません",
  "Tunnel ready, live status not read": "トンネル準備済み、現在の状態は未取得",
  "This page needs a Connect session in this window.":
    "このページには、このウィンドウでの Connect セッションが必要です。",
  "This account is not a Connect owner": "このアカウントは Connect のオーナーではありません",
  "SpecWithCode Connect does not list this account as an owner.":
    "SpecWithCode Connect はこのアカウントをオーナーとして登録していません。",
  "No Connect account has that id": "その ID の Connect アカウントはありません",
  "It may have been deleted since the list was read.":
    "一覧の読み込み後に削除された可能性があります。",
  "SpecWithCode Connect could not read its data":
    "SpecWithCode Connect がデータを読み取れませんでした",
  "Nothing was changed. Try again in a moment.":
    "何も変更されていません。少ししてからもう一度お試しください。",
  "SpecWithCode Connect did not answer in time":
    "SpecWithCode Connect が時間内に応答しませんでした",
  "Could not reach SpecWithCode Connect": "SpecWithCode Connect に接続できませんでした",
  "Could not read this window's Connect session":
    "このウィンドウの Connect セッションを読み取れませんでした",
  "Check this computer's connection, then try again.":
    "このコンピューターの接続を確認して、もう一度お試しください。",
  "SpecWithCode Connect sent an answer this page could not read":
    "SpecWithCode Connect から、このページで読み取れない応答が返されました",
  "Get SpecWithCode on your phone": "SpecWithCode をスマートフォンで使う",
  "It gets a private address that only your account can use.":
    "あなたのアカウントだけが使えるプライベートなアドレスが割り当てられます。",
  "It links {machine} to your account in the same click. No VPN, open ports or terminal.":
    "同じ操作で {machine} をアカウントにリンクします。VPN、ポートの開放、ターミナルは不要です。",
  "Linked as {account}. Reachable from anywhere, by your account only.":
    "{account} としてリンク済み。どこからでもアクセスでき、使えるのはあなたのアカウントだけです。",
  "Pair over your own network instead.": "代わりに自分のネットワークでペアリングする。",
  "Reachable from anywhere, by its account only.":
    "どこからでもアクセスでき、使えるのはそのアカウントだけです。",
  "Scan this with the phone's camera. It opens the App Store on an iPhone and Google Play on Android. Or search the store for “SpecWithCode”.":
    "スマートフォンのカメラでスキャンしてください。iPhone では App Store、Android では Google Play が開きます。ストアで「SpecWithCode」を検索しても入手できます。",
  "Sign in on the phone as {account}": "スマートフォンで {account} としてサインイン",
  "Sign in on the phone with the same account": "スマートフォンで同じアカウントにサインイン",
  "Signed in as {account}. It gets a private address that only your account can use.":
    "{account} としてサインイン済み。あなたのアカウントだけが使えるプライベートなアドレスが割り当てられます。",
  "SpecWithCode Connect is not in this build":
    "このビルドには SpecWithCode Connect が含まれていません",
  "To add another phone, scan this with its camera. It opens the App Store on an iPhone and Google Play on Android.":
    "別のスマートフォンを追加するには、そのカメラでこれをスキャンしてください。iPhone では App Store、Android では Google Play が開きます。",
  "Turn on SpecWithCode Connect for {machine}": "{machine} で SpecWithCode Connect をオンにする",
  "Your phone": "あなたのスマートフォン",
  "iPhone or Android. The store code shows here once this machine is on SpecWithCode Connect.":
    "iPhone または Android。このマシンが SpecWithCode Connect を使うようになると、ストア用のコードがここに表示されます。",
  "{machine} is on SpecWithCode Connect": "{machine} は SpecWithCode Connect を使っています",
  "{machine} shows up on the phone by itself, and the phone shows up here. Nothing to scan or type.":
    "{machine} は自動でスマートフォンに表示され、スマートフォンもここに表示されます。スキャンも入力も不要です。",
  "{machine} shows up there by itself.": "{machine} は自動でそこに表示されます。",
  "Next step": "次のステップ",
  "Open SpecWithCode on {machine} to do this.":
    "これを行うには、{machine} で SpecWithCode を開いてください。",
  "Waiting for your phone…": "スマートフォンを待っています…",
  "You are set": "設定完了です",
  "Agents run on this machine. Turn off and they run only on your other machines.":
    "エージェントはこのマシンで実行されます。オフにすると、ほかのマシンでのみ実行されます。",
  "Run agents on this machine": "このマシンでエージェントを実行",
  "Run agents on this machine again?": "このマシンでエージェントを再び実行しますか？",
  "SpecWithCode will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history and other machines are unaffected.":
    "SpecWithCode は、このコンピューターでサーバーを実行しない状態で再起動します。ここで実行中のエージェントとターミナルはすべて停止し、ほかのデバイスはこのコンピューターに接続できなくなります。プロジェクト、履歴、ほかのマシンには影響しません。",
  "Stop running agents on this machine?": "このマシンでのエージェントの実行を停止しますか？",
  "Turned off. Agents run only on your other machines.":
    "オフにしました。エージェントはほかのマシンでのみ実行されます。",
  "App Store · Google Play": "App Store · Google Play",
  "Code that opens the App Store or Google Play": "App Store または Google Play を開くコード",
  "Main machine ID": "メインマシンの ID",
  "This machine’s ID: {code}": "このマシンの ID：{code}",
  "Copy the computer address below and open it in the phone's browser. If it does not load, check Tailscale on both devices before making a code.":
    "下のコンピューターのアドレスをコピーして、スマートフォンのブラウザーで開いてください。読み込めない場合は、コードを作る前に両方のデバイスで Tailscale を確認してください。",
  "For when you cannot use SpecWithCode Connect. Your phone must reach this computer directly, on the same network or over Tailscale. Prepare the connection first, then make a one-time code.":
    "SpecWithCode Connect を使えない場合のためのものです。スマートフォンから同じネットワークまたは Tailscale 経由でこのコンピューターに直接接続できる必要があります。先に接続を準備してから、1 回限りのコードを作成してください。",
  "If scanning fails, check the address in the phone's browser, the VPN connection and the code's expiry. A working address on this computer does not prove your phone can reach it.":
    "スキャンに失敗する場合は、スマートフォンのブラウザーでのアドレス、VPN 接続、コードの有効期限を確認してください。このコンピューターでアドレスが使えても、スマートフォンから接続できるとは限りません。",
  "Install Tailscale on your phone. Sign in to the same Tailscale network as this computer and turn the VPN on.":
    "スマートフォンに Tailscale をインストールします。このコンピューターと同じ Tailscale ネットワークにサインインし、VPN をオンにしてください。",
  "Network access, for a phone on the same Wi-Fi or network.":
    "ネットワークアクセス。同じ Wi-Fi またはネットワークにあるスマートフォン向けです。",
  "Open SpecWithCode on your phone, choose Pair a machine, then Scan QR code.":
    "スマートフォンで SpecWithCode を開き、「マシンをペアリング」、「QR コードをスキャン」の順に選びます。",
  "Open the computer address in the phone's browser. Once it loads, open SpecWithCode and choose Pair a machine, then Scan QR code.":
    "スマートフォンのブラウザーでコンピューターのアドレスを開きます。読み込めたら SpecWithCode を開き、「マシンをペアリング」、「QR コードをスキャン」の順に選びます。",
  "Pair over your own network": "自分のネットワークでペアリング",
  "Pairing code for the SpecWithCode phone app":
    "SpecWithCode スマートフォンアプリ用のペアリングコード",
  "Scan with your phone": "スマートフォンでスキャン",
  "Show Network access and Tailscale HTTPS": "ネットワークアクセスと Tailscale HTTPS を表示",
  "Tailscale HTTPS, for a phone on your Tailscale network, anywhere.":
    "Tailscale HTTPS。どこにいても、Tailscale ネットワークのスマートフォン向けです。",
  "This window cannot change how this computer is reached. Open SpecWithCode on this computer and turn on Network access or Tailscale HTTPS there, or sign in to SpecWithCode Connect, which needs neither.":
    "このウィンドウでは、このコンピューターへの接続方法を変更できません。このコンピューターで SpecWithCode を開いてネットワークアクセスまたは Tailscale HTTPS をオンにするか、どちらも不要な SpecWithCode Connect にサインインしてください。",
  "Turn on Network access": "ネットワークアクセスをオンにする",
  "Your phone needs an address for this computer. Turn on one of these first:":
    "スマートフォンにはこのコンピューターのアドレスが必要です。先にどちらかをオンにしてください：",
  "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.":
    "マシンの追加、ルートの管理、ワーカーの許可と停止は {link} で行えます。ここで作業を実行できるマシンは「ここで作業を実行できるユーザー」にあります。接続を解除するには、そこにあるカードを使います。「マシンを削除」を選ぶと、ここのエージェントがそのマシンを使えなくなり、「保存済みの接続」の「削除」を選ぶと、このアプリからそのマシンが見えなくなります。",
  "Projects and accounts on this machine": "このマシンのプロジェクトとアカウント",
  "Activity for phone notifications": "スマートフォン通知用のアクティビティ",
  "Machine icon": "マシンのアイコン",
  "Saved connections": "保存済みの接続",
  "Advanced: run agents on this machine, network access, Tailscale, signed-in browsers and apps, saved connections":
    "詳細：このマシンでのエージェント実行、ネットワークアクセス、Tailscale、サインイン済みのブラウザーとアプリ、保存済みの接続",
  "Keep webhook requests for up to 24 hours while this machine is offline, then deliver them. Turn off and SpecWithCode Connect only forwards requests and stores nothing.":
    "このマシンがオフラインの間、Webhook リクエストを最大 24 時間保留し、オンラインになったら配信します。オフにすると、SpecWithCode Connect はリクエストを転送するだけで、何も保存しません。",
  "Optional. Sign in to reach your machines from anywhere and to change the settings below.":
    "任意。どこからでもマシンにアクセスし、下の設定を変更するにはサインインします。",
  "Send activity for phone notifications": "スマートフォン通知用にアクティビティを送信",
  "Send agent activity to your phone's notifications and Live Activities, even while SpecWithCode Connect is off for this machine. Turn off and your phone shows no activity from this machine.":
    "このマシンで SpecWithCode Connect がオフでも、エージェントのアクティビティをスマートフォンの通知とライブアクティビティに送信します。オフにすると、スマートフォンにこのマシンのアクティビティは表示されません。",
  "Sign in to SpecWithCode Connect to change this. Notifications go to the phones signed in to your account.":
    "これを変更するには SpecWithCode Connect にサインインしてください。通知は、アカウントにサインインしているスマートフォンに届きます。",
  "Turn on to reach this machine from your phone and your other machines, from anywhere.":
    "オンにすると、スマートフォンやほかのマシンから、どこからでもこのマシンにアクセスできます。",
  "Your phone and your other machines reach this machine from anywhere. Turn off and they can no longer reach it this way.":
    "スマートフォンやほかのマシンから、どこからでもこのマシンにアクセスできます。オフにすると、この方法ではアクセスできなくなります。",
  "Current machine": "現在のマシン",
  "To connect one, open a pairing link from this server’s owner with {value}, or use Add connection with that machine’s own link.":
    "接続するには、このサーバーの所有者から {value} 付きのペアリングリンクを開くか、そのマシン自身のリンクで「接続を追加」を使ってください。",
  "Cannot use Connect? Pair over your own network":
    "Connect を使えない場合は、自分のネットワークでペアリング",
  "Cannot use Connect? Pair over your own network.":
    "Connect を使えない場合は、自分のネットワークでペアリングします。",
  "Scan a one-time code with the SpecWithCode app on your phone. It connects to {url}.":
    "スマートフォンの SpecWithCode アプリで 1 回限りのコードをスキャンします。{url} に接続します。",
  "To pair over your own network, open these settings in the SpecWithCode desktop app on this computer and turn on Network access or Tailscale HTTPS.":
    "自分のネットワークでペアリングするには、このコンピューターの SpecWithCode デスクトップアプリでこれらの設定を開き、ネットワークアクセスまたは Tailscale HTTPS をオンにしてください。",
  "To pair over your own network, your phone needs an address for this computer. Turn on Network access or Tailscale HTTPS first.":
    "自分のネットワークでペアリングするには、スマートフォンにこのコンピューターのアドレスが必要です。先にネットワークアクセスまたは Tailscale HTTPS をオンにしてください。",
  "Your phone must be able to open this address. Keep this computer awake and online.":
    "スマートフォンでこのアドレスを開ける必要があります。このコンピューターをスリープさせず、オンラインのままにしてください。",
  "Your phone needs the Tailscale app, signed in to the same Tailscale network as this computer.":
    "スマートフォンには Tailscale アプリが必要です。このコンピューターと同じ Tailscale ネットワークにサインインしてください。",
  "Your phone needs to be on the same Wi-Fi as this computer. To reach it from anywhere, sign in to SpecWithCode Connect instead.":
    "スマートフォンをこのコンピューターと同じ Wi-Fi に接続する必要があります。どこからでもアクセスするには、代わりに SpecWithCode Connect にサインインしてください。",
  "Add a connection": "接続を追加",
  "Add connection": "接続を追加",
  "Click “Add connection” to pair another machine, or connect one from SpecWithCode Connect.":
    "「接続を追加」をクリックして別のマシンをペアリングするか、SpecWithCode Connect から接続します。",
  "Click “Add connection” to pair another machine.":
    "「接続を追加」をクリックして別のマシンをペアリングします。",
  "Connect a machine to see its settings and access.":
    "マシンを接続すると、その設定とアクセスを確認できます。",
  "No machine connected": "接続されたマシンはありません",
  "No saved connections": "保存済みの接続はありません",
  "Not encrypted: anyone on the same network can capture the sign-in. Turn off and only this machine can open the app. For remote access, use SpecWithCode Connect or Tailscale HTTPS.":
    "暗号化されていません。同じネットワークにいる人なら誰でもサインインを読み取れます。オフにすると、このマシンだけがアプリを開けます。リモートアクセスには SpecWithCode Connect または Tailscale HTTPS を使ってください。",
  "Pair another machine with this app.": "このアプリで別のマシンをペアリングします。",
  "Run only the WSL backend. Turn off and the Windows backend runs beside it again. SpecWithCode restarts when this changes.":
    "WSL バックエンドだけを実行します。オフにすると、Windows バックエンドが再び並行して実行されます。変更すると SpecWithCode が再起動します。",
  "Turn on to reach this machine at an HTTPS address on your tailnet, through Tailscale Serve.":
    "オンにすると、Tailscale Serve を使って、tailnet 上の HTTPS アドレスでこのマシンにアクセスできます。",
  "Add your phone": "スマートフォンを追加",
  "Connect: checking…": "Connect：確認中…",
  "Connect: could not check": "Connect：確認できませんでした",
  "Connect: linked as {account}": "Connect：{account} としてリンク済み",
  "Connect: linked to another account": "Connect：別のアカウントにリンク済み",
  "Connect: not in this build": "Connect：このビルドには含まれていません",
  "Connect: not signed in": "Connect：サインインしていません",
  "Connect: off by your team's rules": "Connect：チームのルールによりオフ",
  "Connect: off for this machine": "Connect：このマシンではオフ",
  "Connect: on": "Connect：オン",
  "Helper for {machine}": "{machine} のヘルパー",
  "Helper for {machine} and {count} more": "{machine} ほか {count} 台のヘルパー",
  "Not set up": "未設定",
  "Other machines: none": "ほかのマシン：なし",
  "Other machines: {count}": "ほかのマシン：{count} 台",
  "Phone: 1 linked": "スマートフォン：1 台リンク済み",
  "Phone: checking…": "スマートフォン：確認中…",
  "Phone: none yet": "スマートフォン：まだありません",
  "Phone: sign in to see": "スマートフォン：サインインして確認",
  "Phones: {count} linked": "スマートフォン：{count} 台リンク済み",
  "Turn on SpecWithCode Connect for this machine": "このマシンで SpecWithCode Connect をオンにする",
  "{version}, up to date": "{version}、最新です",
  "{version}, update to {next} available": "{version}、{next} へのアップデートがあります",
  "{url}. Turn off and this address stops answering.":
    "{url}。オフにすると、このアドレスは応答しなくなります。",
  "Unlink {machine}": "{machine} のリンクを解除",
  "Remove {phone}": "{phone} を削除",
  "Change the machine limit for {account}": "{account} のマシン数の上限を変更",
  "Change limit": "上限を変更",
  "Machine limit": "マシン数の上限",
  "Machine limit for {account}": "{account} のマシン数の上限",
  "It applies to the account's next link. Machines already linked stay linked.":
    "このアカウントの次回のリンクから適用されます。リンク済みのマシンはそのままです。",
  "Now: {limit}": "現在: {limit}",
  "Plan default": "プランの既定値",
  "This many machines": "この台数まで",
  "Number of machines": "マシンの台数",
  "Enter a whole number from 0 to {max}.": "0 から {max} までの整数を入力してください。",
  "Account id: {id}": "アカウント ID: {id}",
  "The change is recorded with your account id.":
    "この変更はあなたのアカウント ID とともに記録されます。",
  "Unlink “{machine}” from {account}?": "「{machine}」と {account} のリンクを解除しますか？",
  "The machine loses its Connect link, its credentials and its tunnel. The account can link it again from that machine.":
    "このマシンは Connect のリンク、認証情報、トンネルを失います。アカウントはそのマシンから再びリンクできます。",
  "Unlink machine": "マシンのリンクを解除",
  "Unlinking…": "リンクを解除中…",
  "Remove “{phone}” from {account}?": "「{phone}」を {account} から削除しますか？",
  "The phone is signed out of SpecWithCode Connect, and the account's machines stop accepting its keys.":
    "この電話は SpecWithCode Connect からサインアウトされ、アカウントのマシンはそのキーを受け付けなくなります。",
  "That machine or phone is no longer on this account":
    "そのマシンまたは電話は、もうこのアカウントにありません",
  "Refresh to see the account as it is now.": "更新すると、現在のアカウントの状態が表示されます。",
  "SpecWithCode Connect could not record the change":
    "SpecWithCode Connect は変更を記録できませんでした",
  "The change stopped part way": "変更は途中で止まりました",
  "It is recorded as failed. Check the account, then send it again if needed.":
    "失敗として記録されています。アカウントを確認し、必要ならもう一度送信してください。",
  "No clear answer from SpecWithCode Connect": "SpecWithCode Connect から明確な応答がありません",
  "The change may or may not have been made. Close this and check the account.":
    "変更は行われた可能性も、行われていない可能性もあります。これを閉じてアカウントを確認してください。",
  "Recent changes": "最近の変更",
  "Loading recent changes…": "最近の変更を読み込み中…",
  "No owner has changed anything yet.": "オーナーによる変更はまだありません。",
  "Unlinked machine {name}": "マシン {name} のリンクを解除",
  "Removed phone {name}": "電話 {name} を削除",
  "Changed the machine limit": "マシン数の上限を変更",
  "Set the machine limit to {count}": "マシン数の上限を {count} に設定",
  "Removed the machine limit": "マシン数の上限を解除",
  "Reset the machine limit to the plan default": "マシン数の上限をプランの既定値に戻しました",
  "Account {id}": "アカウント {id}",
  "By {id}": "実行者: {id}",
  "Not finished": "未完了",
  "Setup can be closed once the import finishes.":
    "インポートが終わると、セットアップを閉じられます。",
  "Add a folder on this machine": "このマシンのフォルダを追加",
  "Start with SpecWeave, for plans and a board": "SpecWeave で始める（計画とボード用）",
  "Type a path, browse or drop a folder": "パスを入力、参照、またはフォルダをドロップ",
  "Starting from nothing?": "ゼロから始めますか？",
  "New empty project or clone a repository": "新しい空のプロジェクト、またはリポジトリをクローン",
  "Add {folder}": "{folder} を追加",
  "That drop held no folder. Type or paste the path instead.":
    "ドロップされたものにフォルダがありません。パスを入力するか貼り付けてください。",
  "Used the folder that holds the dropped file.":
    "ドロップしたファイルのあるフォルダを使用しました。",
  "This machine keeps its folders inside WSL. Type or paste the path instead.":
    "このマシンのフォルダは WSL 内にあります。パスを入力するか貼り付けてください。",
  "Shown on the device you are using. Your other computers show a badge.":
    "使用中のデバイスに表示されます。ほかのコンピューターにはバッジが表示されます。",
  "{count} more on {machine}, in use there": "{machine} にあと {count} 件、そちらで使用中",
  "Agents found on {machine}": "{machine} で見つかったエージェント",
  "Looking for {agents}…": "{agents} を探しています…",
  "{found} of {count} agents found on {machine}.":
    "{machine} で {count} 個中 {found} 個のエージェントが見つかりました。",
  "Find agents": "エージェントを探す",
  "Installed, not added.": "インストール済み、未追加。",
  "Signed in, not turned on.": "サインイン済み、オフ。",
  "Installed, not signed in.": "インストール済み、未サインイン。",
  "Installed, not turned on.": "インストール済み、オフ。",
  "Muse Code can share your code with Meta when its Contributor mode is on. Check that setting before you turn it on.":
    "Muse Code は Contributor モードがオンのとき、コードを Meta と共有することがあります。オンにする前にその設定を確認してください。",
  "Add agent": "エージェントを追加",
  "Not found: {agents}.": "見つかりません: {agents}。",
  "No answer from: {agents}.": "応答なし: {agents}。",
  "Where it looked": "探した場所",
  "{names} and {count} more": "{names} ほか {count} 件",
  "Turn on {agent}": "{agent} をオンにする",
  "Add {agent}": "{agent} を追加",
  "Sign-in failed. Try again.": "サインインできませんでした。もう一度お試しください。",
  "That is not the whole code. Copy it from the page again: it has two parts joined by #.":
    "コードが途中までです。ページからもう一度コピーしてください。# でつながった 2 つの部分があります。",
  "Could not copy. Select the text and copy it.":
    "コピーできませんでした。テキストを選択してコピーしてください。",
  "Signed in as {account}.": "{account} としてサインイン済みです。",
  "Signed in.": "サインイン済みです。",
  "Plan: {plan}.": "プラン: {plan}。",
  "Its limits now show under Usage > Limits.": "上限は「使用状況 > 上限」に表示されます。",
  "Run the command below once in a terminal on {machine}. It opens Claude's page in the browser.":
    "{machine} のターミナルで下のコマンドを一度実行してください。ブラウザで Claude のページが開きます。",
  "A sign-in for this account is in progress in another window.":
    "このアカウントのサインインが別のウィンドウで進行中です。",
  "Starting Claude Code's sign-in…": "Claude Code のサインインを開始しています…",
  "Sign in on the page that opened. If it shows a code, paste it here.":
    "開いたページでサインインしてください。コードが表示されたら、ここに貼り付けてください。",
  "Claude's sign-in page opens in your browser. No terminal needed.":
    "Claude のサインインページがブラウザで開きます。ターミナルは不要です。",
  "Finish in your browser": "ブラウザで完了してください",
  "Could not open the page. Copy the link.":
    "ページを開けませんでした。リンクをコピーしてください。",
  "Open the page again": "ページをもう一度開く",
  "Link copied": "リンクをコピーしました",
  "Copy the link": "リンクをコピー",
  "Sign in with Claude": "Claude でサインイン",
  "Code from the page": "ページのコード",
  "The Claude desktop app has its own sign-in, and it does not count here.":
    "Claude デスクトップアプリのサインインは別のもので、ここでは使われません。",
  "A sign-in inside WSL or under another Windows user does not count either.":
    "WSL 内や別の Windows ユーザーでのサインインも使われません。",
  "Show command": "コマンドを表示",
  "After a sign-in in a terminal, the app checks again when you come back to this window.":
    "ターミナルでサインインした後は、このウィンドウに戻ったときにアプリが再確認します。",
  "Add another ChatGPT account": "別の ChatGPT アカウントを追加",
  "More for Codex": "Codex のその他の操作",
  "Not installed: {agents}.": "未インストール: {agents}。",
  "Pi signs in from inside. Type /login once it has opened.":
    "Pi は中からサインインします。開いたら /login と入力してください。",
  "Sign in to {agent}": "{agent} にサインイン",
  "Sign in with ChatGPT": "ChatGPT でサインイン",
  "The existing Codex sign-in is used.": "既存の Codex のサインインを使います。",
  "Use another account": "別のアカウントを使う",
  "Uses its own sign-in": "独自のサインインを使います",
  "Uses the accounts set up in OpenCode": "OpenCode で設定したアカウントを使います",
  "Uses the accounts set up in Pi": "Pi で設定したアカウントを使います",
  "Uses your ChatGPT plan": "ChatGPT のプランを使います",
  "Uses your Claude plan": "Claude のプランを使います",
  "Uses your Cursor plan": "Cursor のプランを使います",
  "Uses your GitHub Copilot plan": "GitHub Copilot のプランを使います",
  "Uses your Google account": "Google アカウントを使います",
  "Uses your Grok account": "Grok アカウントを使います",
  "Uses your Meta account": "Meta アカウントを使います",
  "{agent}'s sign-in is running here. Its row updates when it is done.":
    "{agent} のサインインをここで実行しています。終わるとその行が更新されます。",
  "The sign-in ended before {agent} was signed in. Try again.":
    "{agent} にサインインする前にサインインが終了しました。もう一度お試しください。",
  Usage: "利用状況",
  "Loading usage…": "利用状況を読み込んでいます…",
  "Signed up in total": "登録者の合計",
  "Last 24 hours": "過去24時間",
  "New sign-ups": "新規登録",
  "People active": "アクティブな人数",
  "New accounts on Connect": "Connect の新規アカウント",
  "Accounts seen by Connect": "Connect が確認したアカウント",
  "Machines linked": "リンクされたマシン",
  "Sign-ups could not be read from Clerk. The numbers from SpecWithCode Connect are shown.":
    "登録者数を Clerk から読み取れませんでした。SpecWithCode Connect の数値を表示しています。",
  "Clerk returned only part of the people in these periods. The sign-up numbers are at least this many.":
    "Clerk はこれらの期間の一部の人しか返しませんでした。登録者数は少なくともこの数です。",
  "Sign-ups per week": "週ごとの登録数",
  "New accounts on Connect per week": "週ごとの Connect 新規アカウント",
  "Week of {date}: {count}": "{date} の週: {count}",
  "These numbers count people signed in to SpecWithCode Connect. The app sends no usage data, so use without signing in is not counted.":
    "これらの数値は SpecWithCode Connect にサインインした人を数えています。アプリは利用データを送信しないため、サインインなしの利用は含まれません。",
  "As of {time}": "{time} 時点",
  Downloads: "ダウンロード",
  "Loading downloads…": "ダウンロード数を読み込んでいます…",
  "Installer downloads could not be read from GitHub.":
    "インストーラーのダウンロード数を GitHub から読み取れませんでした。",
  "Mac installer": "Mac インストーラー",
  "Windows installer": "Windows インストーラー",
  "Linux packages": "Linux パッケージ",
  "Installer downloads added up over {count} releases on GitHub. Mac counts new installs. Windows and Linux also count updates.":
    "GitHub の {count} 件のリリースを合計したインストーラーのダウンロード数です。Mac は新規インストールの数です。Windows と Linux はアップデートも含みます。",
  "Older releases were not counted.": "古いリリースは含まれていません。",
  "Installs from npm could not be read.": "npm からのインストール数を読み取れませんでした。",
  "Installs from npm": "npm からのインストール",
  "Machine access settings": "マシンのアクセス設定",
  "{machine} offline": "{machine} はオフライン",
  coordinator: "コーディネーター",
  "Link them below to make one project.": "下でリンクすると 1 つのプロジェクトになります。",
  "{value}Messages go to Percy. {value2}": "{value}メッセージは Percy に届きます。{value2}",
  "Show only topics that need you in {project}": "{project} で対応が必要なトピックのみ表示",
  "New topic in {title}": "{title} で新しいトピック",
  Percy: "Percy",
  "Ask again": "もう一度確認する",
  "Asking macOS to install its developer tools, which carry Git. This is its log.":
    "macOS に、Git を含む開発者ツールのインストールを依頼しています。これがそのログです。",
  "Install Git": "Git をインストール",
  "Install and sign in": "インストールしてサインイン",
  "Install {agent} and sign in": "{agent} をインストールしてサインイン",
  "An install is running. Wait for it to end, or close its log to stop it.":
    "インストールを実行中です。終わるまで待つか、ログを閉じて停止してください。",
  "Installing {agent}. This is its log.": "{agent} をインストールしています。これがそのログです。",
  "Installing {agent}. This is its log. Its sign-in opens when the install is done.":
    "{agent} をインストールしています。これがそのログです。インストールが終わるとサインインが開きます。",
  "Installing. Its log is below, and its sign-in opens when the install is done.":
    "インストールしています。ログは下にあります。インストールが終わるとサインインが開きます。",
  "Not installed yet. One click installs it, then opens its sign-in.":
    "まだインストールされていません。ワンクリックでインストールし、サインインを開きます。",
  "Not installed. Install Git, then press Check again.":
    "未インストールです。Git をインストールしてから「もう一度確認」を押してください。",
  "Recommended. Agents use Git to track and undo their changes.":
    "おすすめです。エージェントは Git で変更を記録し、元に戻します。",
  "The install of {agent} ended with an error (exit code {code}). Its log is below.":
    "{agent} のインストールがエラーで終了しました（終了コード {code}）。ログは下にあります。",
  "The install of {agent} stopped before it was done. Its log is below.":
    "{agent} のインストールが完了する前に停止しました。ログは下にあります。",
  "Not installed. On a Mac it comes with Apple's developer tools. Without them, macOS shows its own prompt the first time something runs Git.":
    "未インストールです。Mac では Apple の開発者ツールに含まれています。ツールがない場合、初めて何かが Git を実行したときに macOS が独自の案内を表示します。",
  "Confirm in the macOS window that opened. The download can take a few minutes, and this row updates when it is done.":
    "開いた macOS のウインドウで確認してください。ダウンロードには数分かかることがあり、完了するとこの行が更新されます。",
  "The install ended with an error. Its log is below. Press Retry there, or run the command in a terminal.":
    "インストールがエラーで終了しました。ログは下にあります。そこで「再試行」を押すか、ターミナルでコマンドを実行してください。",
  "Want another agent or a custom provider, such as Muse Code? Add it any time after setup in Settings > Providers.":
    "Muse Code など、別のエージェントやカスタムプロバイダーを使いたい場合は、セットアップ後にいつでも「設定 > プロバイダー」から追加できます。",
  "Connect automatically is off.": "自動接続はオフです。",
  "SpecWithCode Connect did not answer for it.":
    "SpecWithCode Connect がこのマシンについて応答しませんでした。",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow this machine to run work there.":
    "一覧にないマシン: {names}。ここで使うには、そのマシンで 設定 > マシン を開き、このマシンが作業を実行することを許可してください。",
  "Not listed: {names}. This app has no connection to them yet. Sign in to SpecWithCode Connect here with the same account, or connect them in":
    "一覧にないマシン: {names}。このアプリはまだ接続していません。ここで同じアカウントで SpecWithCode Connect にサインインするか、次の場所で接続してください:",
  "Settings > Machines": "設定 > マシン",
  "Connecting over SpecWithCode Connect…": "SpecWithCode Connect で接続しています…",
  "Not connected to this app yet.": "このアプリにはまだ接続されていません。",
  "Removed from this app.": "このアプリから削除済みです。",
  "SpecWithCode Connect cannot be reached right now.":
    "現在 SpecWithCode Connect に接続できません。",
  "Could not connect over SpecWithCode Connect.": "SpecWithCode Connect で接続できませんでした。",
  "SpecWithCode Connect took it, but it was not added here.":
    "SpecWithCode Connect は受け付けましたが、ここには追加されませんでした。",
  "Not listed: {names}. To use one here, open Settings > Machines on it and allow {machine} to run work there.":
    "一覧にないマシン: {names}。ここで使うには、そのマシンで 設定 > マシン を開き、{machine} が作業を実行することを許可してください。",
  "This machine is reached over SpecWithCode Connect only, and this app's Connect account does not list it yet. Sign in to SpecWithCode Connect here with the same account, wait a moment, then press Connect again.":
    "このマシンには SpecWithCode Connect 経由でしか接続できず、このアプリの Connect アカウントにはまだ表示されていません。ここで同じアカウントで SpecWithCode Connect にサインインし、少し待ってからもう一度「接続」を押してください。",
  "1 chosen project (could not read this machine's projects)":
    "選択したプロジェクト 1 件（このマシンのプロジェクトを読み取れませんでした）",
  "1 more machine": "ほかに 1 台のマシン",
  "1 running thread": "実行中のスレッド 1 件",
  "1 running thread stops at {time}": "実行中のスレッド 1 件は {time} に停止します",
  "Active until {time}": "{time} まで有効",
  "Add {machineLabel}": "{machineLabel} を追加",
  "Added {machineLabel}. Choose Allow on this line after Refresh.":
    "{machineLabel} を追加しました。更新したあと、この行で「許可」を選んでください。",
  "After each turn, copies this machine's threads, existing ones too, to your other machines with the same project, so any of them can pick up. Uses a few more tokens.":
    "各ターンのあと、このマシンのスレッドを既存のものも含めて、同じプロジェクトを持つほかのマシンにコピーし、どのマシンでも続きを引き継げるようにします。トークンを少し多く使います。",
  "After you left with Away. Ask shows one button to bring it back.":
    "不在モードで離れたあとの動作です。「確認」では、作業を戻すボタンを 1 つ表示します。",
  "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.":
    "ふたを閉じても何も移動しないことを、このマシンはまだ確認していません。このマシンの応答が途絶えると、別のマシンがスレッドを続行する可能性があります。その可能性があるとき、このコピーは一時停止します。",
  "{machine} may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update {machine} to end this.":
    "{machine} では、このマシンの応答が途絶えるとスレッドを続行する古いバージョンがまだ動いている可能性があります。{machine} が確認するまで、そのようなスレッドはここで一時停止します。これを解消するには {machine} を更新してください。",
  "Agents on {hereLabel} can start work on {thereLabel}":
    "{hereLabel} のエージェントは {thereLabel} で作業を開始できます",
  "All sign-ins": "すべてのサインイン",
  "All sign-ins on this machine": "このマシンのすべてのサインイン",
  Allow: "許可",
  "Allow all projects": "すべてのプロジェクトを許可",
  "Allow another machine": "別のマシンを許可",
  "Allowing them needs Manage access on this machine.":
    "許可するには、このマシンでアクセス管理の権限が必要です。",
  "Already connected to it? Open {link} and choose Add on its card. There is nothing to copy. Otherwise, follow these steps:":
    "すでに接続済みですか？ {link} を開き、そのカードで「追加」を選んでください。コピーするものはありません。接続していない場合は、次の手順に従ってください:",
  "Away target": "不在時の移動先",
  "Can manage routines": "ルーティンを管理できる",
  "Cannot manage routines": "ルーティンを管理できない",
  "Changing this needs Manage access on this machine.":
    "これを変更するには、このマシンでアクセス管理の権限が必要です。",
  "Checking your SpecWithCode Connect sign-in…":
    "SpecWithCode Connect のサインインを確認しています…",
  "Choose Allow on its card above, on the line about agents here starting work on it.":
    "上のそのマシンのカードで、ここのエージェントがそのマシンで作業を開始する行の「許可」を選んでください。",
  Chosen: "選択済み",
  "Chosen projects": "選択したプロジェクト",
  "Connection details": "接続の詳細",
  "Connects this app to your machines that answer, so their projects show here. Off: you connect each one yourself. Changes no permissions. This device only.":
    "応答するあなたのマシンにこのアプリを接続し、そのプロジェクトをここに表示します。オフ: 各マシンに自分で接続します。権限は変わりません。このデバイスのみ。",
  "Could not open {label} through SpecWithCode Connect. Check that it is online, then choose it again.":
    "SpecWithCode Connect 経由で {label} を開けませんでした。オンラインであることを確認してから、もう一度選んでください。",
  "Could not read this machine's projects. The grant keeps its choices.":
    "このマシンのプロジェクトを読み取れませんでした。許可の選択内容はそのまま残ります。",
  "Every other machine this app knows is already listed under Who can run work here in Settings > Machines. Change, revoke or restore it there.":
    "このアプリが把握しているほかのマシンは、すでに 設定 > マシン の「ここで作業を実行できるユーザー」に表示されています。変更、取り消し、復元はそこで行ってください。",
  "Expired: that machine must allow workers here again":
    "期限切れ: そのマシンでもう一度ワーカーを許可する必要があります",
  Filter: "フィルター",
  "Filter: {label}": "フィルター: {label}",
  "Its app sees this machine": "そのアプリからこのマシンが見える",
  "Its work may use any sign-in on this machine.":
    "その作業は、このマシンのどのサインインでも使えます。",
  "Its work may use no sign-in here, so every launch is refused.":
    "その作業はここのサインインを使えないため、すべての起動が拒否されます。",
  Lasts: "有効期間",
  "Let another of your machines run work here": "自分の別のマシンにここで作業を実行させる",
  "Let {machine} manage scheduled routines": "{machine} に予定されたルーティンの管理を許可",
  Limits: "制限",
  "Linked projects": "リンクされたプロジェクト",
  "Linked to it": "リンク済み",
  "Looking for your other machines…": "ほかのマシンを探しています…",
  "Make pairing link": "ペアリングリンクを作成",
  "Most access for agents from {hereLabel}": "{hereLabel} からのエージェントの最大アクセス",
  "Most its work may do": "その作業の最大アクセス",
  "My machine": "自分のマシン",
  "No longer answers. If it was wiped or reinstalled, remove it here; a fresh install joins as a new machine.":
    "応答しなくなりました。消去または再インストールした場合は、ここで削除してください。新しくインストールすると新しいマシンとして参加します。",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Another account, or no Connect below.":
    "選べるマシンはまだありません。このビルドには SpecWithCode Connect がないため、マシンはコードか参加用の行で参加します。下の「別のアカウント、または Connect なし」を開いてください。",
  "No machine to choose yet. This build has no SpecWithCode Connect, so a machine joins with a code or a join line: open Settings > Machines, then Another account, or no Connect.":
    "選べるマシンはまだありません。このビルドには SpecWithCode Connect がないため、マシンはコードか参加用の行で参加します。設定 > マシン を開いてから、「別のアカウント、または Connect なし」を開いてください。",
  "No other machine can start work here. To allow one, choose Allow on its card above, on the line that says its agents can start work on this machine.":
    "ここで作業を開始できるほかのマシンはありません。許可するには、上のそのマシンのカードで、そのエージェントがこのマシンで作業を開始できるという行の「許可」を選んでください。",
  "No other machine is on your SpecWithCode Connect account yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "SpecWithCode Connect アカウントにほかのマシンはまだありません。もう一方のマシンに SpecWithCode をインストールし、このアカウントで SpecWithCode Connect にサインインしてください。すると、ここに表示されます。",
  "No other machine is signed in to {account} yet. On the other machine, install SpecWithCode and sign in to SpecWithCode Connect with this account. It is then listed here.":
    "{account} にサインインしているほかのマシンはまだありません。もう一方のマシンに SpecWithCode をインストールし、このアカウントで SpecWithCode Connect にサインインしてください。すると、ここに表示されます。",
  "No project folder (chats)": "プロジェクトフォルダーなし（チャット）",
  "No projects": "プロジェクトなし",
  "No projects allowed": "許可されたプロジェクトなし",
  "No sign-ins": "サインインなし",
  "No sign-ins on this machine yet. Add one under Settings > Providers.":
    "このマシンにはまだサインインがありません。設定 > プロバイダー で追加してください。",
  "No sign-ins: every launch is refused": "サインインなし: すべての起動が拒否されます",
  "Couldn't check. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "確認できませんでした。{machineLabel} からこのマシンのプロジェクトを開くには、ここで 1 回限りのリンクを作成し、そちらで開いてください。",
  "No. To open this machine's projects from {machineLabel}, make a one-time link here and open it there.":
    "いいえ。{machineLabel} からこのマシンのプロジェクトを開くには、ここで 1 回限りのリンクを作成し、そちらで開いてください。",
  "Yes. {machineLabel} already lists this machine; open it there from Settings > Machines.":
    "はい。{machineLabel} にはこのマシンがすでに表示されています。そちらの設定 > マシンから開いてください。",
  "Not set up yet.": "まだ設定されていません。",
  "Nothing allowed yet: tick a project or pick All projects":
    "まだ何も許可されていません: プロジェクトにチェックを入れるか、「すべてのプロジェクト」を選んでください",
  "Nothing matches.": "一致するものはありません。",
  "Nothing to choose on this machine yet.": "このマシンにはまだ選べるものがありません。",
  "Off: agents on {machine} can start work here, but cannot create, change, run or delete scheduled routines on this machine. Turn it on if {machine} should set up recurring work here.":
    "オフ: {machine} のエージェントはここで作業を開始できますが、このマシンの予定されたルーティンを作成、変更、実行、削除することはできません。{machine} にここで繰り返しの作業を設定させる場合はオンにしてください。",
  "On {coordinatorLabel}, agents can pick this machine now. Keep SpecWithCode open here; while this machine sleeps or the app is closed it shows there as not answering. To stop it, choose Revoke under Who can run work here in Settings > Machines.":
    "{coordinatorLabel} のエージェントは、このマシンを選べるようになりました。ここでは SpecWithCode を開いたままにしてください。このマシンがスリープ中、またはアプリを閉じている間は、そちらで応答なしと表示されます。停止するには、設定 > マシン の「ここで作業を実行できるユーザー」で「取り消す」を選んでください。",
  "On: agents on {machine} may create, change, run and delete scheduled routines on this machine, in the projects it may use. Turn it off to let them start work here but leave the schedules alone.":
    "オン: {machine} のエージェントは、使えるプロジェクト内で、このマシンの予定されたルーティンを作成、変更、実行、削除できます。ここでの作業の開始は許可しつつスケジュールには触れさせない場合は、オフにしてください。",
  "Opening {label} through SpecWithCode Connect…":
    "SpecWithCode Connect 経由で {label} を開いています…",
  "Pick the machine whose agents may start work here.":
    "ここで作業を開始できるエージェントのマシンを選んでください。",
  "Pick the machine whose agents may start work here. Machines on your SpecWithCode Connect account show up by themselves.":
    "ここで作業を開始できるエージェントのマシンを選んでください。SpecWithCode Connect アカウントのマシンは自動で表示されます。",
  "Projects linked to {machine} (could not read this machine's projects)":
    "{machine} にリンクされたプロジェクト（このマシンのプロジェクトを読み取れませんでした）",
  "Projects linked to {machine} (none yet)":
    "{machine} にリンクされたプロジェクト（まだありません）",
  "Projects linked to {machine}: {projects}": "{machine} にリンクされたプロジェクト: {projects}",
  "Projects {machine} may use": "{machine} が使えるプロジェクト",
  "Refuses new work at once. Threads it started here stop in 2 minutes; their worktrees and changes stay.":
    "新しい作業をすぐに拒否します。ここで開始したスレッドは 2 分後に停止します。ワークツリーと変更は残ります。",
  "Search sign-ins": "サインインを検索",
  Secrets: "シークレット",
  "Set when it first starts work": "最初に作業を開始したときに設定されます",
  Shared: "共有",
  "Show the switch": "スイッチを表示",
  "Sign in to SpecWithCode Connect on this machine. Your other machines on the same account are then listed here.":
    "このマシンで SpecWithCode Connect にサインインしてください。すると、同じアカウントのほかのマシンがここに表示されます。",
  "Sign-ins": "サインイン",
  "Sign-ins {machine} may use": "{machine} が使えるサインイン",
  Skip: "スキップ",
  "Someone else's machine": "他の人のマシン",
  "SpecWithCode Connect cannot be reached right now, so your machines cannot be listed. Check this machine's internet connection, then choose Check again.":
    "現在 SpecWithCode Connect に接続できないため、マシンを一覧表示できません。このマシンのインターネット接続を確認してから、「もう一度確認」を選んでください。",
  "SpecWithCode Connect is off on this machine, so your other machines cannot reach it. Turn on the SpecWithCode Connect switch in Settings > Machines, then choose Allow.":
    "このマシンでは SpecWithCode Connect がオフのため、ほかのマシンから接続できません。設定 > マシン で SpecWithCode Connect のスイッチをオンにしてから、「許可」を選んでください。",
  "The most a thread {machine} starts here may do without asking. A thread can run with less, never more. Chosen on {machine}, on this machine's card; change it there.":
    "{machine} がここで開始するスレッドが確認なしでできることの上限です。スレッドはそれより少ない権限では実行できますが、それを超えることはありません。{machine} 上のこのマシンのカードで選びます。変更はそちらで行ってください。",
  "The same choice as in a chat.": "チャットと同じ選択肢です。",
  "These machines are signed in to {account}, like this one. Pick whose agents may start work here.":
    "これらのマシンは、このマシンと同じく {account} にサインインしています。ここで作業を開始できるエージェントのマシンを選んでください。",
  "This machine has no projects yet. Add a project folder here, or hand a project off to it, then tick it.":
    "このマシンにはまだプロジェクトがありません。ここにプロジェクトフォルダーを追加するか、プロジェクトをこのマシンに引き継いでから、チェックを入れてください。",
  "Until you stop it here or on {coordinatorLabel}. After Allow, this card says whether it renews by itself or ends on a date.":
    "ここか {coordinatorLabel} で停止するまで。許可したあと、自動で更新されるか特定の日に終了するかがこのカードに表示されます。",
  "Until you stop it here or on {coordinatorLabel}. It renews by itself.":
    "ここか {coordinatorLabel} で停止するまで。自動で更新されます。",
  "Until you stop it, here or on that machine.": "ここかそのマシンで停止するまで。",
  "When this machine wakes": "このマシンがスリープから復帰したとき",
  "Where Away sends your threads, routines and coordinators when you leave this machine.":
    "このマシンを離れるときに、スレッド、ルーティン、コーディネーターを送る先です。",
  "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.":
    "このマシンを離れるときに、スレッド、ルーティン、コーディネーターを送る先です。ふたを閉じても何も移動しません。",
  "Who is it for": "対象者",
  "Whose machine {machine} is": "{machine} の所有者",
  "Work from {machine}": "{machine} からの作業",
  "Work {machine} starts here may itself start work on one more machine, and no further. It can never loop back to {machine}.":
    "{machine} がここで開始した作業は、さらにもう 1 台のマシンで作業を開始できますが、それ以上はできません。{machine} に戻ることはありません。",
  "Work {machine} starts here may itself start work on {count} more machines, and no further. It can never loop back to {machine}.":
    "{machine} がここで開始した作業は、さらに {count} 台のマシンで作業を開始できますが、それ以上はできません。{machine} に戻ることはありません。",
  "Work {machine} starts here stays here: it cannot start work on another machine from this one.":
    "{machine} がここで開始した作業はここにとどまります。このマシンから別のマシンで作業を開始することはできません。",
  "archived, uncheck to remove": "アーカイブ済み、チェックを外すと削除",
  "automated, uncheck to remove": "自動化、チェックを外すと削除",
  "checking…": "確認中…",
  "folder for chats, uncheck to remove": "チャット用フォルダー、チェックを外すと削除",
  "not answering right now": "現在応答なし",
  "not connected in this app": "このアプリでは未接続",
  "not signed in": "未サインイン",
  online: "オンライン",
  "renews automatically": "自動で更新",
  "until {date}": "{date} まで",
  "up to {access}": "最大 {access}",
  "{count} chosen projects (could not read this machine's projects)":
    "選択したプロジェクト {count} 件（このマシンのプロジェクトを読み取れませんでした）",
  "{count} more machines": "ほかに {count} 台のマシン",
  "{count} running threads": "実行中のスレッド {count} 件",
  "{count} running threads stop at {time}": "実行中のスレッド {count} 件は {time} に停止します",
  "{machine} sets it the next time it starts work here. It is the most a thread it starts here may do without asking.":
    "{machine} が次にここで作業を開始するときに設定します。そのマシンがここで開始するスレッドが確認なしでできることの上限です。",
  "{title} (archived)": "{title}（アーカイブ済み）",
  "{title} (automated)": "{title}（自動化）",
  "This window is signed out": "このウィンドウはサインアウトしています",
  "Quit and reopen the app to sign in again.":
    "アプリを終了して開き直し、もう一度サインインしてください。",
  "SpecWithCode on this machine stopped answering":
    "このマシンの SpecWithCode が応答しなくなりました",
  "Quit and reopen the app to continue.": "続けるにはアプリを終了して開き直してください。",
  "SpecWithCode on this machine is busy": "このマシンの SpecWithCode は処理中です",
  "You can send once it catches up. Your draft stays here.":
    "追いつけば送信できます。下書きはここに残ります。",
  "Catching up…": "追いついています…",
  "Signed out of {machine}": "{machine} からサインアウトしました",
  "Signed out of this host": "このホストからサインアウトしました",
  "Reload the page to sign in again.": "ページを再読み込みして、もう一度サインインしてください。",
  "Connecting to {machine}…": "{machine} に接続しています…",
  "Connecting to this host…": "このホストに接続しています…",
  "This device is offline": "このデバイスはオフラインです",
  "Nothing is sent until it is back online. Your draft stays here.":
    "オンラインに戻るまで何も送信されません。下書きはここに残ります。",
  "{machine} is offline": "{machine} はオフラインです",
  "This host is offline": "このホストはオフラインです",
  "Reconnecting…": "再接続しています…",
  "This page shows the copy synced here, read-only.":
    "このページにはここで同期したコピーが読み取り専用で表示されます。",
  "Never synced on this device.": "このデバイスでは一度も同期していません。",
  "Last synced {age}.": "最終同期: {age}。",
  "Synced just now.": "たった今同期しました。",
  "Hide details": "詳細を隠す",
  connected: "接続済み",
  "Last viewed machine not listed": "最後に表示したマシンが一覧にありません",
  "Viewing {machine}. Choose a machine to view": "{machine} を表示中。表示するマシンを選択",
  "{machine}: this project's machines": "{machine}: このプロジェクトのマシン",
  "Nothing is sent to another machine.": "他のマシンには何も送信されません。",
  "Your draft stays here until it reconnects.": "再接続するまで下書きはここに残ります。",
  "You can start these once it reconnects.": "再接続したら開始できます。",
  "If this does not clear, reload the page.": "解消しない場合は、ページを再読み込みしてください。",
  "You can start these once it catches up.": "追いついたら開始できます。",
  Connecting: "接続中",
  Disconnected: "切断",
  "Signed out": "サインアウト済み",
  "Get {tool}": "{tool} を入手",
  "Recommended. SpecWeave runs on Node.js, and many agent tools need it.":
    "おすすめです。SpecWeave は Node.js で動作し、多くのエージェントツールにも必要です。",
  "Publishes projects to GitHub and opens pull requests from the app.":
    "プロジェクトを GitHub に公開し、アプリからプルリクエストを作成します。",
  "Installed. Sign in to GitHub with gh auth login when you want to publish.":
    "インストール済みです。公開するときは gh auth login で GitHub にサインインしてください。",
  "Installing. Its log is below.": "インストールしています。ログは下にあります。",
  "The install ended with an error. Its log is below.":
    "インストールがエラーで終了しました。ログは下にあります。",
  "Not installed. One click installs it with winget, and Windows asks for your permission.":
    "未インストールです。ワンクリックで winget を使ってインストールし、Windows が許可を求めます。",
  "Not installed. Download Git for Windows, install it, then press Check again.":
    "未インストールです。Git for Windows をダウンロードしてインストールし、「もう一度確認」を押してください。",
  "Not installed. Run this command in a terminal, then press Check again.":
    "未インストールです。ターミナルでこのコマンドを実行してから「もう一度確認」を押してください。",
  "Not installed. Install Git with your system's package manager, then press Check again.":
    "未インストールです。システムのパッケージマネージャーで Git をインストールしてから「もう一度確認」を押してください。",
  "Not installed. One click installs Node.js 22 in SpecWithCode's own folder, with no admin password. A Node.js you install yourself later still comes first.":
    "未インストールです。ワンクリックで Node.js 22 を SpecWithCode 専用のフォルダーにインストールします。管理者パスワードは不要です。後から自分でインストールした Node.js があれば、そちらが優先されます。",
  "Not installed. One click installs it in SpecWithCode's own folder, with no admin password.":
    "未インストールです。ワンクリックで SpecWithCode 専用のフォルダーにインストールします。管理者パスワードは不要です。",
  "Not installed. Get it from its own site, then press Check again.":
    "未インストールです。公式サイトから入手してから「もう一度確認」を押してください。",
  "Install {tool}": "{tool} をインストール",
  "Git, Node.js and GitHub CLI are ready.": "Git、Node.js、GitHub CLI の準備ができています。",
  "Git and Node.js are ready.": "Git と Node.js の準備ができています。",
  "Optional, for publishing to GitHub: GitHub CLI": "任意、GitHub への公開用: GitHub CLI",
  "Install log": "インストールログ",
  "Starting…": "開始しています…",
  "Install {tool} on {machine}": "{machine} に {tool} をインストール",
  "SpecWeave runs on Node.js. Once it is installed, set SpecWeave up again.":
    "SpecWeave は Node.js で動作します。インストールが終わったら、SpecWeave をもう一度セットアップしてください。",
  "A new project is a Git repository. Once Git is installed, create it again.":
    "新しいプロジェクトは Git リポジトリです。Git をインストールしたら、もう一度作成してください。",
  "Publishing to GitHub uses the GitHub CLI.": "GitHub への公開には GitHub CLI を使います。",
  "This machine runs an older SpecWithCode that cannot install it. Update SpecWithCode there, or install it yourself.":
    "このマシンでは、これをインストールできない古い SpecWithCode が動いています。そのマシンの SpecWithCode を更新するか、自分でインストールしてください。",
  "{tool} is already on this machine.": "{tool} はこのマシンにすでにあります。",
  "Not installed. Run this command in a terminal on that Mac, then press Check again.":
    "未インストールです。その Mac のターミナルでこのコマンドを実行してから、「もう一度確認」を押してください。",
  "Not installed. Get it from its own site, or ask someone who can maintain this machine to install it from here.":
    "未インストールです。公式サイトから入手するか、このマシンを管理できる人にここからインストールしてもらってください。",
  "Browse…": "参照…",
  "Add to this machine…": "このマシンに追加…",
  "Agent status": "エージェントの状態",
  "Last time it was not signed in.": "前回はサインインしていませんでした。",
  "Last time it was signed in as {account}.": "前回は {account} としてサインインしていました。",
  "Last time it was signed in.": "前回はサインインしていました。",
  "Not signed in": "未サインイン",
  "Sign in with {account}": "{account} でサインイン",
  "Switch account": "アカウントを切り替える",
  "This is the Codex command line's sign-in on this machine. The Codex app signs in separately, so changing accounts there does not change it here.":
    "これはこのマシンの Codex コマンドラインのサインインです。Codex アプリは別にサインインするため、そちらでアカウントを変えてもここは変わりません。",
  "Using another ChatGPT account in the Codex app? It signs in separately. Switch account to use it here.":
    "Codex アプリで別の ChatGPT アカウントを使っていますか？アプリは別にサインインします。ここで使うにはアカウントを切り替えてください。",
  "Turn it on to use it in chat.": "チャットで使うにはオンにしてください。",
  "On other machines": "他のマシン上",
  "Reviewed by {model}": "{model} がレビュー済み",
  "Reviewed by {model} at {commit}": "{model} が {commit} でレビュー済み",
  ship: "リリース可",
  "fix first": "先に修正",
  "same family as the author": "作成者と同じモデル系統",
  "Review by another model family required": "別のモデル系統によるレビューが必要",
  "{family} review required": "{family} のレビューが必要",
  "Reviewed, model not recorded": "レビュー済み、モデル未記録",
  "Stopped {time}. New work is refused": "{time} に停止しました。新しい作業は拒否されます",
  "Stopped. New work is refused": "停止しました。新しい作業は拒否されます",
  "Time limit ended {time}. New work is refused":
    "{time} に期限が終了しました。新しい作業は拒否されます",
  "Until {date}": "{date} まで",
  "Until I stop it": "停止するまで",
  "Allow for": "許可する期間",
  "1 hour": "1 時間",
  "1 day": "1 日",
  "1 week": "1 週間",
  "Allow {machine} again for": "{machine} を再び許可する期間",
  "How long {machine} may start work here": "{machine} がここで作業を開始できる期間",
  "GitHub Copilot CLI runs on Node.js. Once it is installed, sign in again.":
    "GitHub Copilot CLI は Node.js で動作します。インストール後、もう一度サインインしてください。",
  "Plans and tracks work in SpecWeave projects.":
    "SpecWeave プロジェクトの作業を計画・追跡します。",
  "Recommended. Plans and tracks work in SpecWeave projects.":
    "推奨。SpecWeave プロジェクトの作業を計画・追跡します。",
  "Version {version} is older than SpecWeave and Copilot need (Node.js 20 or newer). Update it where you installed it.":
    "バージョン {version} は SpecWeave と Copilot に必要なバージョン (Node.js 20 以降) より古いです。インストールした場所で更新してください。",
  "Version {version} is older than SpecWithCode needs. Update it where you installed it.":
    "バージョン {version} は SpecWithCode に必要なバージョンより古いです。インストールした場所で更新してください。",
  "SpecWithCode's copy is version {version}. One click replaces it with the version this release uses.":
    "SpecWithCode のコピーはバージョン {version} です。ワンクリックでこのリリースが使うバージョンに置き換えます。",
  "Not installed. One click installs it in SpecWithCode's own folder with Node.js, with no admin password.":
    "未インストール。ワンクリックで Node.js と一緒に SpecWithCode 専用フォルダーにインストールします。管理者パスワードは不要です。",
  "Update {tool}": "{tool} を更新",
  "After the update to {version}, SpecWithCode checks these again once no work runs on this machine.":
    "{version} への更新後、このマシンで作業が実行されていないときに SpecWithCode がこれらを再確認します。",
  "After the update to {version}, an install did not finish: {detail}":
    "{version} への更新後、インストールが完了しませんでした: {detail}",
  "After the update to {version}, SpecWithCode installed {tools}.":
    "{version} への更新後、SpecWithCode が {tools} をインストールしました。",
  "Git, Node.js, SpecWeave and GitHub CLI are ready.":
    "Git、Node.js、SpecWeave、GitHub CLI の準備ができています。",
  "Git, Node.js and SpecWeave are ready.": "Git、Node.js、SpecWeave の準備ができています。",
  "{count} tools are missing or out of date on this machine.":
    "このマシンで {count} 個のツールが不足しているか古くなっています。",
  "Install everything missing": "不足しているものをすべてインストール",
  "GitHub Copilot in VS Code": "VS Code の GitHub Copilot",
  "GitHub CLI signed in as {account} on {host}":
    "GitHub CLI は {host} で {account} としてサインイン済み",
  "Copilot CLI keeps its own sign-in. Sign in once with the same account; the code goes to {host}.":
    "Copilot CLI は独自のサインインを使います。同じアカウントで一度サインインしてください。コードは {host} に送られます。",
  "Copilot CLI keeps its own sign-in, and SpecWithCode never copies another app's. Sign in once with the same account.":
    "Copilot CLI は独自のサインインを使い、SpecWithCode が他のアプリのサインインをコピーすることはありません。同じアカウントで一度サインインしてください。",
  "Machine basics": "マシンの基本ツール",
  "SpecWithCode's copy is version {version}, older than this release uses.":
    "SpecWithCode のコピーはバージョン {version} で、このリリースが使うものより古いです。",
  "Tools stay on each machine and are not copied. {machineName} still needs some before agents can work on this project there.":
    "ツールは各マシンに残り、コピーされません。{machineName} でエージェントがこのプロジェクトを扱うには、まだいくつか必要です。",
  Other: "その他",
  Total: "合計",
  "Remove chart": "グラフを削除",
  "This chart's range is not valid.": "このグラフの範囲が正しくありません。",
  "This chart has no numbers to draw.": "このグラフには描画する数値がありません。",
  "This sheet could not be read.": "このシートを読み込めませんでした。",
  "The chart could not be saved.": "グラフを保存できませんでした。",
  "Formula bar": "数式バー",
  "Select the cells to chart first.": "先にグラフにするセルを選択してください。",
  "Insert chart": "グラフを挿入",
  "Chart type": "グラフの種類",
  Bar: "棒",
  Line: "折れ線",
  Donut: "ドーナツ",
  "Chart title": "グラフのタイトル",
  "Add chart": "グラフを追加",
  "Showing the first {rows} rows and {columns} columns.":
    "最初の {rows} 行と {columns} 列を表示しています。",
  "Sheet tabs": "シートのタブ",
  "This sheet is too large to open here.": "このシートは大きすぎてここでは開けません。",
  Sheet: "シート",
  "Can’t reach it · retrying": "接続できません · 再試行中",
  "Chats and projects not counted": "チャットとプロジェクトは未集計",
  "Nothing running": "実行中なし",
  "update available": "アップデートあり",
  current: "最新",
  "{version} is available": "{version} が利用可能",
  "still reading {machines}": "{machines} を読み込み中",
  "catching up": "更新中",
  connecting: "接続中",
  "not reachable": "接続不可",
  "unable to connect": "接続できない状態",
  extra: "追加",
  "Reconnecting to {machine}…": "{machine} に再接続中…",
  "Catching up with {machine}…": "{machine} と同期中…",
  "{machine} isn't answering": "{machine} が応答しません",
  "Can't reach {machine}": "{machine} に接続できません",
  "This device has no network": "このデバイスはネットワークに接続していません",
  "Connection to {machine} failed": "{machine} への接続に失敗しました",
  "{machine} is not connected": "{machine} は接続されていません",
  "{machine} needs an app update": "{machine} はアプリの更新が必要です",
  "{machine} is connected": "{machine} は接続済みです",
  "Not answering": "応答なし",
  "No network": "ネットワークなし",
  "Retrying by itself": "自動で再試行しています",
  "Reconnects when the network is back": "ネットワークが戻ると再接続します",
  "Last answered just now": "最後の応答: たった今",
  "Last answered {age} ago": "最後の応答: {age} 前",
  "Reconnecting to this host…": "このホストに再接続中…",
  "This host isn't answering": "このホストは応答しません",
  "Can't reach this host": "このホストに接続できません",
  "Some machines can't be reached": "一部のマシンに接続できません",
  "not answering": "応答なし",
  reconnecting: "再接続中",
  "This host is connected": "このホストは接続済みです",
  "Catching up with this host…": "このホストと同期中…",
  "Connection to this host failed": "このホストへの接続に失敗しました",
  "This host is not connected": "このホストは接続されていません",
  "Installed, matches this app ({version}).":
    "インストール済み。このアプリと同じバージョンです（{version}）。",
  "Installed, version {version}; this app is {appVersion}.":
    "インストール済み（{version}）。このアプリは {appVersion} です。",
  "Installed.": "インストール済み。",
  "Installed, but it runs another copy of the app at {path}.":
    "インストール済みですが、{path} にある別のアプリを実行します。",
  "The command points at a copy of the app that is gone ({path}). Repair points it at this app.":
    "コマンドは、もう存在しないアプリ（{path}）を指しています。修復するとこのアプリを指すようになります。",
  "{path} comes from the command-line install of SpecWithCode, which keeps it up to date. The app leaves it as it is.":
    "{path} は SpecWithCode のコマンドラインインストールによるもので、そちらが最新に保ちます。アプリは変更しません。",
  "Something else is already at {path}. The app will not replace it; move it away to install the app's command there.":
    "{path} には別のものがあります。アプリは置き換えません。そこにアプリのコマンドを入れるには、移動してください。",
  "Not installed.": "未インストール。",
  "Open a new terminal window to use it.": "使うには新しいターミナルウィンドウを開いてください。",
  "{folder} is not on your terminal's PATH yet, so a new terminal will not find the command.":
    "{folder} はまだターミナルの PATH に入っていないため、新しいターミナルではコマンドが見つかりません。",
  "The app could not read your terminal's PATH. If a new terminal says command not found, add this line.":
    "アプリはターミナルの PATH を読み取れませんでした。新しいターミナルで command not found と出たら、この行を追加してください。",
  "Add it to {file}": "{file} に追加",
  "Adds only this line, marked as added by SpecWithCode. Remove takes it out again.":
    "この1行だけを SpecWithCode が追加した印付きで追加します。削除で元に戻ります。",
  "Added to {file}. Open a new terminal window to use it.":
    "{file} に追加しました。新しいターミナルウィンドウを開いてください。",
  "The specwithcode command is this app driven from a terminal: the same version as the app, talking to the app that is already running. It is not a second copy and needs no separate sign-in. Use it over SSH, on a machine with no screen, or in scripts and agents.":
    "specwithcode コマンドは、このアプリをターミナルから操作するものです。アプリと同じバージョンで、起動中のアプリと通信します。別のコピーではなく、別途サインインも不要です。SSH 経由、画面のないマシン、スクリプトやエージェントで使えます。",
  "What is this?": "これは何？",
  "Installing writes {path}, which runs the command inside the app, and adds {folder} to your user PATH. No administrator password.":
    "インストールすると、アプリ内のコマンドを実行する {path} を作成し、{folder} をユーザーの PATH に追加します。管理者パスワードは不要です。",
  "Installing adds {path}, a link to the command inside the app. Nothing else changes, and no administrator password is needed.":
    "インストールすると、アプリ内のコマンドへのリンク {path} を追加します。ほかは何も変わらず、管理者パスワードも不要です。",
  "Install command-line tool": "コマンドラインツールをインストール",
  "Use this copy": "このアプリを使う",
  "A different specwithcode at {path} comes first on your PATH, so a terminal runs that one instead. The app did not change it.":
    "{path} にある別の specwithcode が PATH の先にあるため、ターミナルではそちらが実行されます。アプリは変更していません。",
  "Command line": "コマンドライン",
  "A development build has no command to install.":
    "開発ビルドにはインストールできるコマンドがありません。",
  "This copy of the app runs from a disk image or a temporary folder. Move SpecWithCode to Applications and open it from there first.":
    "このアプリはディスクイメージか一時フォルダから実行されています。先に SpecWithCode をアプリケーションに移動し、そこから開いてください。",
  "This copy of the app has no specwithcode command inside it. Reinstall the app.":
    "このアプリには specwithcode コマンドが入っていません。アプリを再インストールしてください。",
  "Add to PATH": "PATH に追加",
  "permission denied": "アクセス権がありません",
  "not found": "見つかりません",
  "Something changed at {path} while the app was working, so nothing was replaced. Check it and try again.":
    "処理中に {path} が変更されたため、何も置き換えていません。確認してからもう一度お試しください。",
  "The app does not know this shell's startup file. Add the line yourself.":
    "このシェルの起動ファイルが分かりません。行を自分で追加してください。",
  "{path} already exists and was not changed. Add the line yourself.":
    "{path} は既にあるため変更していません。行を自分で追加してください。",
  "{path} could not be read in full, so the app did not change it. Add the line yourself.":
    "{path} を最後まで読めなかったため変更していません。行を自分で追加してください。",
  "Could not change {path} ({error}). Add the line yourself.":
    "{path} を変更できませんでした（{error}）。行を自分で追加してください。",
  "The command was removed, but the line in {path} could not be taken out ({error}). Delete the line marked Added by SpecWithCode yourself.":
    "コマンドは削除しましたが、{path} の行を取り除けませんでした（{error}）。Added by SpecWithCode と書かれた行を自分で削除してください。",
  "The command was removed, but {folder} is still on your user PATH. Remove it in Environment Variables yourself.":
    "コマンドは削除しましたが、{folder} がユーザー PATH に残っています。環境変数から自分で削除してください。",
  "Could not read your user PATH.": "ユーザー PATH を読み取れませんでした。",
  "Could not update your user PATH. Add {folder} to it yourself.":
    "ユーザー PATH を更新できませんでした。{folder} を自分で追加してください。",
  "Your user PATH changed while the app was updating it. Nothing was changed; try again.":
    "更新中にユーザー PATH が変わりました。何も変更していません。もう一度お試しください。",
  "The AppImage's path cannot be written into the command. Move the AppImage to a simpler folder and open it from there.":
    "AppImage のパスをコマンドに書き込めません。AppImage を単純なフォルダーに移動し、そこから開いてください。",
  "Could not write {path} ({error}).": "{path} を書き込めませんでした（{error}）。",
  "until you stop it": "停止するまで",
  "renews by itself": "自動で更新",
  "{from} can now start work on {to}": "{from} は {to} で作業を開始できるようになりました",
  "Could not allow {machine}": "{machine} を許可できませんでした",
  "1 running thread stops at {time}.": "実行中のスレッド 1 件が {time} に停止します。",
  "{count} running threads stop at {time}.": "実行中のスレッド {count} 件が {time} に停止します。",
  "Its access ran out {date}.": "アクセスは {date} に期限切れになりました。",
  "Its access ran out.": "アクセスの期限が切れました。",
  "Time limit ended {date}.": "期限は {date} に終了しました。",
  "Stopped {date}.": "{date} に停止しました。",
  "Stopped.": "停止しました。",
  "{there} stopped it.": "{there} が停止しました。",
  "{there} has not allowed it yet.": "{there} はまだ許可していません。",
  "Allow…": "許可…",
  "Set up…": "設定…",
  "Change…": "変更…",
  "Allow {there} to start work here for": "{there} にここで作業の開始を許可する期間",
  "More for {machine}": "{machine} のその他",
  "Hide connection details": "接続の詳細を隠す",
  "Let {thereLabel} start work here": "{thereLabel} にここで作業を開始させる",
  "Allow {there} to start work here": "{there} にここで作業の開始を許可",
  "Stop {there} starting work here": "{there} によるここでの作業開始を停止",
  "Allow {there} again to start work here": "{there} にここで作業の開始を再び許可",
  Advisor: "アドバイザー",
  "Let threads ask a stronger model": "スレッドがより強いモデルに相談できるようにする",
  "A thread can ask a stronger model to review its approach, then keep working. Each consult spends the advisor model's usage.":
    "スレッドはより強いモデルに進め方の確認を頼み、そのまま作業を続けられます。相談のたびにアドバイザーモデルの使用量を消費します。",
  advisor: "アドバイザー",
  "Advisor model": "アドバイザーモデル",
  "Claude's own advisor can be the thread's own model. A brief always goes to another model, the next one in the order.":
    "Claude 自身のアドバイザーは、スレッドと同じモデルの場合があります。要約は常に別のモデル、つまり順序の次のモデルに送られます。",
  "advisor model": "アドバイザーモデル",
  "Use the default advisor order": "既定のアドバイザー順序を使う",
  "The Complex track": "Complex トラック",
  "Advisor: {model}": "Advisor: {model}",
  "Advisor: {model}, same model as this thread": "Advisor: {model}（このスレッドと同じモデル）",
  "Past {limit} tokens: {model}": "{limit} トークン超: {model}",
  "No model can advise this thread right now.": "今このスレッドに助言できるモデルはありません。",
  "Claude's own advisor setting answered here: {model}":
    "ここでは Claude 自身の advisor 設定が回答しました: {model}",
  "On Claude threads, Claude's built-in advisor reads the whole conversation on each consult. A Fable advisor is billed to Claude usage credits.":
    "Claude のスレッドでは、Claude に組み込まれたアドバイザーが相談のたびに会話全体を読み直します。Fable のアドバイザーは Claude の使用クレジットに請求されます。",
  "Claude's own advisor": "Claude 自身のアドバイザー",
  "Context limit for Claude's advisor": "Claude のアドバイザーのコンテキスト上限",
  "Above this many tokens of context, a Claude thread sends the budgeted brief instead.":
    "コンテキストがこのトークン数を超えると、Claude のスレッドは代わりに上限付きの要約を送ります。",
  "context limit": "コンテキスト上限",
  tokens: "トークン",
  "Consults per run": "1 回の実行あたりの相談回数",
  "Further consults in the same run are refused.": "同じ実行内でそれ以上の相談は拒否されます。",
  "consults per run": "1 回の実行あたりの相談回数",
  "Brief size": "要約のサイズ",
  "The most a consult sends to the advisor. Older activity is left out first.":
    "1 回の相談でアドバイザーに送る上限です。古いアクティビティから省かれます。",
  "brief size": "要約のサイズ",
  "Asking the advisor": "アドバイザーに相談中",
  "Asked the advisor": "アドバイザーに相談しました",
  "Did not ask the advisor": "アドバイザーに相談しませんでした",
  "The advisor gave no advice": "アドバイザーから助言はありませんでした",
  "Advisor unavailable": "アドバイザーを利用できません",
  "Claude built-in": "Claude 組み込み",
  "The advisor is still working. Its advice arrives as a new message.":
    "アドバイザーはまだ作業中です。助言は新しいメッセージで届きます。",
  "Still working": "作業中",
  "{count} left this run": "この実行で残り {count} 回",
  "Advice applied (hidden by Claude)": "助言を適用済み (Claude により非表示)",
  "Advisor consult": "アドバイザーへの相談",
  "Follow project (on)": "プロジェクトに従う (オン)",
  "Follow project (off)": "プロジェクトに従う (オフ)",
  "Lets this thread ask a stronger model to check its work.":
    "このスレッドが、より強力なモデルに作業の確認を頼めるようにします。",
  "Has a model from another family review this thread's work when its feature is finished.":
    "このスレッドの機能が完成したら、別系統のモデルに作業をレビューさせます。",
  "Remove worktrees whose chats are resolved or archived and have been inactive for this many days. Branches and chat history are kept.":
    "チャットが解決済みまたはアーカイブ済みで、この日数のあいだ非アクティブなワークツリーを削除します。ブランチとチャットの履歴は残ります。",
  "Remove worktrees whose pull request is merged and whose commits are included in the default branch, or closed without merging with every commit pushed, after 2 quiet days. A chat that is running or waiting always keeps its folder. The branch stays, so a reopened chat gets its folder back. Also removes clean, pushed worktrees agents made without a chat once their pull request is merged or closed and they have been idle for a day.":
    "プルリクエストがマージされ、コミットが既定のブランチに含まれているか、マージせずにクローズされすべてのコミットがプッシュ済みのワークツリーを、2 日間動きがなければ削除します。実行中または待機中のチャットは常にフォルダーを残します。ブランチは残るので、再開したチャットはフォルダーを取り戻せます。エージェントがチャットなしで作った、変更がなくプッシュ済みのワークツリーも、プルリクエストがマージまたはクローズされ 1 日アイドルなら削除します。",
  "Remove worktrees of resolved or archived chats whose branch has no commits beyond the default branch, after 2 quiet days.":
    "解決済みまたはアーカイブ済みのチャットのうち、ブランチに既定のブランチより先のコミットがないワークツリーを、2 日間動きがなければ削除します。",
  "What cleanup would remove": "クリーンアップで削除されるもの",
  "Chat worktrees and leftover downloads": "チャットのワークツリーとダウンロードの残り",
  "Shows what the cleanup would remove and what it keeps, and why. The check asks the Git host about each finished folder, so it runs only when you press Check.":
    "クリーンアップで削除されるものと残るもの、その理由を表示します。確認では完了した各フォルダーについて Git ホストに問い合わせるため、「確認」を押したときだけ実行されます。",
  Check: "確認",
  "Clean up now": "今すぐクリーンアップ",
  "Cleaning up…": "クリーンアップ中…",
  "Would be removed": "削除対象",
  Kept: "残すもの",
  "At least {size} would be freed.": "少なくとも {size} が空きます。",
  "Dependency folders are left out: their files are shared with the package store.":
    "依存関係のフォルダーは含みません。そのファイルはパッケージストアと共有されています。",
  "Some folders could not be fully checked.": "一部のフォルダーは完全に確認できませんでした。",
  "size unknown": "サイズ不明",
  "Leftover files of stopped downloads": "中断したダウンロードの残りファイル",
  "Nothing to remove right now.": "今は削除するものはありません。",
  "Nothing was removed.": "何も削除されませんでした。",
  "Removed 1 folder, at least {size}.": "1 個のフォルダーを削除しました（少なくとも {size}）。",
  "Removed {count} folders, at least {size}.":
    "{count} 個のフォルダーを削除しました（少なくとも {size}）。",
  "The check could not finish.": "確認を完了できませんでした。",
  "This connection cannot change this machine's storage.":
    "この接続では、このマシンのストレージを変更できません。",
  "Delete worktrees of resolved chats": "解決済みチャットのワークツリーを削除",
  "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.":
    "解決済みまたはアーカイブ済みのチャットのワークツリーを、検証済みの Git 無視ビルド出力（dist、dist-electron、.astro、.build、.generated、plugins/*/lib、*.tsbuildinfo）を含め、中身がすべてコミットされプッシュされていて 2 日間動きがなければ削除します。プロジェクトでワークツリーの自動整理が有効な場合、残された完了済みワークツリーでも 2 日間動きがなければ未使用の Git 無視 node_modules は整理されます（再開時は依存関係を再インストールしてください）。ブランチは残るので、再開したチャットはフォルダーを取り戻せます。",
  "Its pull request merged.": "プルリクエストがマージされました。",
  "Its pull request closed and every commit is on the remote.":
    "プルリクエストがクローズされ、すべてのコミットがリモートにあります。",
  "Its chats are resolved or archived and everything is pushed.":
    "チャットは解決済みかアーカイブ済みで、すべてプッシュ済みです。",
  "Its chat was deleted.": "チャットが削除されました。",
  "Its chats are resolved or archived and it has been inactive.":
    "チャットは解決済みかアーカイブ済みで、しばらく使われていません。",
  "Its branch has no commits of its own.": "ブランチに独自のコミットがありません。",
  "Leftover files of stopped downloads.": "中断したダウンロードの残りファイルです。",
  "Work in it has not finished.": "その中の作業がまだ終わっていません。",
  "A chat that is still open works in it or near it.":
    "まだ開いているチャットが、その中か近くで作業しています。",
  "It was used less than 2 days ago.": "最後に使われてから 2 日たっていません。",
  "It has uncommitted changes.": "コミットされていない変更があります。",
  "It has files Git does not track.": "Git が追跡していないファイルがあります。",
  "It has commits that exist only on this machine.": "このマシンにしかないコミットがあります。",
  "A stash was made on its branch.": "ブランチで stash が作成されています。",
  "It has ignored files outside verified build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo) that may hold data.":
    "検証済みのビルド出力（dist、dist-electron、.astro、.build、.generated、plugins/*/lib、*.tsbuildinfo）以外の、データを含む可能性のある無視ファイルがあります。",
  "It holds more media than is copied automatically.":
    "自動でコピーされる量を超えるメディアがあります。",
  "Something is working in it, or it is locked.":
    "何かがその中で動いているか、ロックされています。",
  "Its Git registration is broken. Check it by hand.":
    "Git の登録が壊れています。手動で確認してください。",
  "Another repository or hidden changes sit inside it.":
    "中に別のリポジトリまたは隠れた変更があります。",
  "No cleanup rule covers it.": "当てはまるクリーンアップのルールがありません。",
  "It could not be fully checked, so it is kept.": "すべてを確認できなかったため、残します。",
  "Installed, but it does not start": "インストール済みですが起動しません",
  "Install {agent} on {machine} with this command:":
    "このコマンドで {machine} に {agent} をインストールします:",
  "Run its installer again:": "インストーラーをもう一度実行してください:",
  "Install {agent} on {machine} from its own site.":
    "{agent} の公式サイトから {machine} にインストールしてください。",
  "Open its install guide": "インストールガイドを開く",
  "Run in terminal": "ターミナルで実行",
  "Waiting for the install. This page updates by itself.":
    "インストールを待っています。このページは自動で更新されます。",
  "After it installs, choose Check again.":
    "インストールが終わったら「もう一度確認」を選んでください。",
  "Switching…": "切り替え中…",
  "Link {machine} to this project…": "{machine} をこのプロジェクトにリンク…",
  "Link {machine} to this project": "{machine} をこのプロジェクトにリンク",
  "Link {machine}": "{machine} をリンク",
  "Review each finished increment automatically": "完了したインクリメントを毎回自動でレビュー",
  "Review each finished increment": "完了したインクリメントを毎回レビュー",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this machine's projects unless a project overrides it. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "自分で始めたスレッドが終わり、そのインクリメントのタスクがすべて完了またはスキップになると、別ファミリーのモデルが新しいスレッドで作業をレビューします。インクリメントごとに 1 回です。プロジェクトが個別に設定しない限り、このマシンのプロジェクトに適用されます。あなたやエージェントが依頼するレビューと、インクリメント終了時のレビューは、この設定に関係なく実行されます。",
  "When a thread you started finishes and every task of its increment is done or skipped, a model from another family reviews the work in a new thread, once per increment. Applies to this project only. Reviews you or an agent ask for, and the review at increment close, run either way.":
    "自分で始めたスレッドが終わり、そのインクリメントのタスクがすべて完了またはスキップになると、別ファミリーのモデルが新しいスレッドで作業をレビューします。インクリメントごとに 1 回です。このプロジェクトにのみ適用されます。あなたやエージェントが依頼するレビューと、インクリメント終了時のレビューは、この設定に関係なく実行されます。",
  "Nothing on {machine} is replaced without asking.":
    "{machine} 上のものが確認なしに置き換えられることはありません。",
  "the other machine": "別のマシン",
  "Link with a project on another machine": "別のマシンのプロジェクトとリンク",
  "No project on another connected machine. Add the folder on that machine first, then link it here.":
    "接続中の他のマシンにプロジェクトがありません。先にそのマシンでフォルダーを追加してから、ここでリンクしてください。",
  "{project} on {machine}": "{machine} の {project}",
  "Not a copy:": "コピーではありません:",
  "Compared when you review the link.": "リンクの確認時に比較します。",
  "Reading folders…": "フォルダーを読み込んでいます…",
  "Other projects ({count})": "その他のプロジェクト ({count})",
  "Not copies of {project} as far as their folders show. Pick one only if it is a renamed or re-cloned copy.":
    "フォルダーを見るかぎり、{project} のコピーではありません。名前を変えたコピーやクローンし直したコピーの場合だけ選んでください。",
  "Review link": "リンクを確認",
  "1 device waiting": "1 台のデバイスが待機中",
  "A Linux computer": "Linux コンピューター",
  "A Mac": "Mac",
  "A Windows PC": "Windows PC",
  "A computer": "コンピューター",
  "A device cannot approve itself. Type this code on another device or on the machine.":
    "デバイスは自分自身を承認できません。このコードを別のデバイスかマシンで入力してください。",
  "A new device wants to use {machine}": "新しいデバイスが {machine} の使用を求めています",
  "{count} devices want to use {machine}": "{count} 台のデバイスが {machine} の使用を求めています",
  "Each one shows its own code. Type the code from the device you want to allow.":
    "デバイスごとに固有のコードが表示されます。許可するデバイスのコードを入力してください。",
  "Type the code shown on the device you want to allow": "許可するデバイスに表示されたコードを入力",
  "Allowed {device}. It can now use {machine}.":
    "{device} を許可しました。{machine} を使えるようになりました。",
  "ID {id}": "ID {id}",
  "Deny {device}": "{device} を拒否",
  "Signed in to SpecWithCode Connect as {account}":
    "SpecWithCode Connect に {account} としてサインイン",
  "Signed in to your SpecWithCode Connect account":
    "あなたの SpecWithCode Connect アカウントにサインイン",
  "Paired through {hub}": "{hub} 経由でペアリング",
  "Paired through another of your machines": "別のマシン経由でペアリング",
  "Waiting for approval": "承認待ち",
  "This device's ID is {id}. The machine shows the same ID next to it.":
    "このデバイスの ID は {id} です。マシン側でも同じ ID が横に表示されます。",
  "Open SpecWithCode on each machine below and type its code:":
    "下の各マシンで SpecWithCode を開き、それぞれのコードを入力してください:",
  "This device connects on its own once a machine allows it.":
    "いずれかのマシンが許可すると、このデバイスは自動で接続します。",
  "A phone": "スマートフォン",
  "A tablet": "タブレット",
  "Allow {coordinatorLabel} to run work on {hereLabel}?":
    "{coordinatorLabel} に {hereLabel} での作業の実行を許可しますか？",
  "Allowing…": "許可しています…",
  "An Android phone": "Android スマートフォン",
  "An Android tablet": "Android タブレット",
  "An iPad": "iPad",
  "An iPhone": "iPhone",
  "Approve this device on the machine.": "このデバイスをマシンで承認してください。",
  "Approved {date} by {approver}": "{date} に {approver} が承認",
  "Checking devices…": "デバイスを確認しています…",
  "Could not reach this machine.": "このマシンに接続できませんでした。",
  "Could not reach this machine. Try again.":
    "このマシンに接続できませんでした。もう一度お試しください。",
  "Could not remove {device}": "{device} を削除できませんでした",
  "Could not repair the list": "一覧を修復できませんでした",
  "Could not save the list": "一覧を保存できませんでした",
  "Could not turn that device away": "そのデバイスを拒否できませんでした",
  "Deny turns it away for a day.": "拒否すると、1 日接続できなくなります。",
  "Devices that can use this machine": "このマシンを使えるデバイス",
  "First seen {date}": "初回検出 {date}",
  "It also gets a key to this machine for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Project limits stay in force.":
    "さらに、このマシンのキーを 1 年間受け取ります。対象はターミナル、ファイル、設定、サインインに加え、アクセス、アップデート、スキルです。プロジェクトの制限は引き続き適用されます。",
  "It stops using {machine} right away. To use it again, it asks with a new code.":
    "すぐに {machine} を使えなくなります。再び使うには、新しいコードで申請します。",
  "Its app was approved here with a code, so it can open this machine. Agents here can now run work on {label}; its agents can't run work here unless you allow that in Settings > Machines. To open {label} from this app, type the code shown here into {label} once.":
    "そのアプリはここでコードによって承認されたため、このマシンを開けます。このマシンのエージェントは {label} で作業を実行できるようになりました。{label} のエージェントは、設定 > マシン で許可しない限りここで作業できません。このアプリから {label} を開くには、ここに表示されるコードを {label} で一度入力してください。",
  "Kept by the update": "アップデートで保持",
  "Kept by the update. Check this list.":
    "アップデートで保持されました。この一覧を確認してください。",
  Later: "あとで",
  "New device approved on {machine} by {approver}":
    "{approver} が {machine} で新しいデバイスを承認しました",
  "No device is waiting with that code. Check the code shown on the device that asked for {machine}.":
    "そのコードで待機中のデバイスはありません。{machine} の使用を求めたデバイスに表示されたコードを確認してください。",
  "No other devices yet. A phone or computer signed in to SpecWithCode Connect asks here first, with a code.":
    "ほかのデバイスはまだありません。SpecWithCode Connect にサインインしたスマートフォンやコンピューターは、まずここでコードを使って申請します。",
  "Not sent on their own. Each secret transfer asks first, and that card appears on the machine that asks, not on this one.":
    "自動では送信されません。シークレットの転送は毎回まず確認され、その確認カードはこのマシンではなく、要求したマシンに表示されます。",
  "Open SpecWithCode on {machine} and type this code:":
    "{machine} で SpecWithCode を開き、このコードを入力してください:",
  "Remove {device}?": "{device} を削除しますか？",
  "Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.":
    "{machine} に承認を求めるには、このデバイスで SpecWithCode Connect にもう一度サインインしてください。",
  "The device list on {machine} is damaged, so other devices are turned away until it is repaired. Repair starts an empty list; devices then ask again with a code.":
    "{machine} のデバイス一覧が破損しているため、修復するまでほかのデバイスは拒否されます。修復すると空の一覧から始まり、デバイスはもう一度コードで申請します。",
  "The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.":
    "{machine} のデバイス一覧が破損しています。修復するには {machine} で SpecWithCode を開いてください。",
  "The list is right": "一覧は正しい",
  "These devices were in use when {machine} updated, so they were kept. Remove any you do not know.":
    "これらのデバイスは {machine} のアップデート時に使用中だったため、保持されました。心当たりのないものは削除してください。",
  "This device connects on its own once {machine} allows it.":
    "{machine} が許可すると、このデバイスは自動で接続します。",
  "This machine cannot check new devices yet. Open SpecWithCode on it and update.":
    "このマシンはまだ新しいデバイスを確認できません。このマシンで SpecWithCode を開いてアップデートしてください。",
  "This machine does not ask before new devices connect yet. Update it to choose which devices can use it.":
    "このマシンはまだ、新しいデバイスが接続する前に確認しません。使えるデバイスを選ぶには、アップデートしてください。",
  "Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.":
    "間違ったコードが多すぎます。{machine} 本体でコードを入力するか、10 分待ってください。",
  "Try again.": "もう一度お試しください。",
  "Turning away…": "拒否しています…",
  "6 characters": "6文字",
  "Type the code shown on {device}": "{device} に表示されたコードを入力",
  "another device": "別のデバイス",
  "the update": "アップデート",
  "{coordinatorLabel} receives a key to {hereLabel} for a year: terminals, files, settings and sign-ins, plus access, updates and skills. Its work is capped at {cap}. Project limits stay in force. Each secret transfer asks first, on {coordinatorLabel}.":
    "{coordinatorLabel} は {hereLabel} のキーを 1 年間受け取ります。対象はターミナル、ファイル、設定、サインインに加え、アクセス、アップデート、スキルです。作業の上限は {cap} です。プロジェクトの制限は引き続き適用されます。シークレットの転送は毎回まず {coordinatorLabel} で確認されます。",
  "{count} devices waiting": "{count} 台のデバイスが待機中",
  "{device} can now use {machine}": "{device} が {machine} を使えるようになりました",
  "{device} is asking. It signed in to SpecWithCode Connect as {account}.":
    "{device} が申請しています。SpecWithCode Connect に {account} としてサインインしています。",
  "{device} is asking. It signed in to your SpecWithCode Connect account.":
    "{device} が申請しています。あなたの SpecWithCode Connect アカウントにサインインしています。",
  "{device} is waiting to use {machine}.": "{device} が {machine} の使用を待っています。",
  "{label} joined": "{label} が参加しました",
  "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.":
    "{machine} はこのデバイスの接続を許可しなくなりました。{machine} の SpecWithCode でもう一度承認してください。",
  "Allow lets that device's SpecWithCode app open {machine} and use its chats and the work they start, terminals, files, settings and sign-ins, and approve or remove other devices. Letting another machine's agents run work here is a separate choice.":
    "許可すると、そのデバイスの SpecWithCode アプリが {machine} を開き、チャットとそこから始まる作業、ターミナル、ファイル、設定、サインインを使い、ほかのデバイスを承認または削除できるようになります。別のマシンのエージェントにここで作業させるかどうかは、別の設定です。",
  "Asked at {time}": "{time} に申請",
  "The name is what the device calls itself. The code is what proves it is the device in front of you, so allow only a code you can read on it.":
    "名前はデバイスが自分で付けたものです。目の前のデバイスであることを証明するのはコードだけなので、そのデバイスに表示されたコードだけを許可してください。",
  "Too many devices are waiting for approval on {machine}. Try again in a few minutes.":
    "{machine} で承認を待っているデバイスが多すぎます。数分後にもう一度お試しください。",
  "{device} is asking. It was paired through another of your machines.":
    "{device} が申請しています。別のマシン経由でペアリングされています。",
  "{device} is asking. It was paired through {hub}.":
    "{device} が申請しています。{hub} 経由でペアリングされています。",
  "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.":
    "{machine} がこのデバイスを拒否しました。明日もう一度申請するか、{machine} の SpecWithCode で承認してください。",
  "Different machine at address": "アドレスに別のマシン",
  "{machine}'s address now answers as a different SpecWithCode":
    "{machine} のアドレスは現在、別の SpecWithCode として応答しています",
  "This host's address now answers as a different SpecWithCode":
    "このホストのアドレスは現在、別の SpecWithCode として応答しています",
  "Open Settings > Machines to fix it.": "修正するには「設定 > マシン」を開いてください。",
  "Resolved history from {machines} could not be loaded.":
    "{machines} の解決済み履歴を読み込めませんでした。",
  "Resolved history from another machine could not be loaded.":
    "別のマシンの解決済み履歴を読み込めませんでした。",
  "Set up for {project} on {machine}": "{machine} の {project} 用に設定",
  "Unavailable machine": "利用できないマシン",
  "No machines": "マシンがありません",
  "Each machine keeps its own. Changes here only affect {machine}.":
    "マシンごとに別々に保持されます。ここでの変更は {machine} にのみ反映されます。",
  "Not on {machine}": "{machine} にはありません",
  "Needs sign-in": "サインインが必要",
  "Update available {version}": "更新あり {version}",
  "Built into the agent": "エージェントに組み込み",
  "Read {time}, scan incomplete": "{time} に読み取り、スキャン未完了",
  "Read {time}": "{time} に読み取り",
  "Offline, not read": "オフライン、未読み取り",
  "No project there, not read": "プロジェクトがないため未読み取り",
  "Could not be read": "読み取れませんでした",
  "copies differ": "コピーに差異あり",
  "Across machines": "マシン間の比較",
  "No skills reported in these reads.": "今回の読み取りではスキルが報告されませんでした。",
  "Showing the first 32 machines. Open Connections to inspect the rest.":
    "最初の 32 台を表示しています。残りは「接続」で確認できます。",
  "The machine list could not be refreshed. Listed machines may be out of date.":
    "マシンの一覧を更新できませんでした。表示中のマシンは古い可能性があります。",
  "These come with the agent or its account. They are listed so you can see what it loads, and cannot be installed, switched off or edited here.":
    "エージェントまたはそのアカウントに付属するものです。読み込まれる内容がわかるよう一覧にしていますが、ここではインストール、オフへの切り替え、編集はできません。",
  "{agent}: no skills installed on {machine}":
    "{agent}: {machine} にスキルはインストールされていません",
  "This project has no folder on {machine}. Pick another machine above.":
    "このプロジェクトのフォルダーは {machine} にありません。上で別のマシンを選んでください。",
  "Nothing is installed on {machine} yet.": "{machine} にはまだ何もインストールされていません。",
  "Skills view": "スキルの表示",
  "You are on {machine}": "現在のマシン: {machine}",
  "{machine} is offline. Its settings show when it reconnects.":
    "{machine} はオフラインです。再接続すると設定が表示されます。",
  "You can look at {machine}'s settings from this sign-in, but not change them.":
    "このサインインでは {machine} の設定を見られますが、変更はできません。",
  "Needs permission to change files and run vskill here.":
    "ここでファイルを変更して vskill を実行する権限が必要です。",
  "Needs permission to change settings on this machine.":
    "このマシンの設定を変更する権限が必要です。",
  "Loaded now": "読み込み済み",
  "Next message": "次のメッセージから",
  "Next session": "次のセッションから",
  "Update available": "更新があります",
  "Changed at source": "ソース側で変更あり",
  "Not updated from here": "ここからは更新しません",
  "Needs GitHub sign-in": "GitHub へのサインインが必要",
  "Name the repo as owner/repo or paste its GitHub link.":
    "リポジトリを owner/repo の形で入力するか、GitHub のリンクを貼り付けてください。",
  "Sign in to GitHub on {machine} to read {repo}":
    "{repo} を読み込むには {machine} で GitHub にサインインしてください",
  "GitHub has no {repo} for the account signed in on {machine}.":
    "{machine} でサインイン中のアカウントでは、GitHub に {repo} が見つかりません。",
  "GitHub is limiting reads from {machine}. Sign in to GitHub there or try again later.":
    "GitHub が {machine} からの読み取りを制限しています。そのマシンで GitHub にサインインするか、後でもう一度お試しください。",
  "GitHub could not be reached from {machine}.": "{machine} から GitHub に接続できませんでした。",
  "Installed {skill} {version}": "{skill} {version} をインストールしました",
  "Updated {skill} to {version}": "{skill} を {version} に更新しました",
  "{skill} is already up to date": "{skill} はすでに最新です",
  "Skipped {skill}": "{skill} をスキップしました",
  "{skill} was not changed": "{skill} は変更されませんでした",
  "Search skills and notes": "スキルとノートを検索",
  "Search installed skills, connected repos and notes":
    "インストール済みスキル、接続済みリポジトリ、ノートを検索",
  "Installed on {machine}": "{machine} にインストール済み",
  "No installed skill matches.": "一致するインストール済みスキルはありません。",
  "Available in a connected repo": "接続済みリポジトリで利用可能",
  "No skill in a connected repo matches.": "接続済みリポジトリに一致するスキルはありません。",
  Private: "非公開",
  Notes: "ノート",
  "No Obsidian vault on {machine}.": "{machine} に Obsidian の保管庫がありません。",
  "No note matches.": "一致するノートはありません。",
  "Open in Obsidian": "Obsidian で開く",
  "More notes may match. Narrow the search.":
    "ほかにも一致するノートがあるかもしれません。検索を絞り込んでください。",
  "Obsidian on {machine} did not open the note.":
    "{machine} の Obsidian でノートを開けませんでした。",
  "When each agent has it": "各エージェントで使えるタイミング",
  "Versions and updates": "バージョンと更新",
  "Update all ({count})": "すべて更新（{count}）",
  "No skill on {machine} records a source yet.":
    "{machine} にはソースが記録されたスキルがまだありません。",
  "Skill repos": "スキルリポジトリ",
  "Connected on {machine} only. A private repo is read with the GitHub sign-in on {machine} and is never sent to a registry.":
    "{machine} でのみ接続されます。非公開リポジトリは {machine} の GitHub サインインで読み込まれ、レジストリには送信されません。",
  "Skill repo": "スキルリポジトリ",
  "owner/repo or a GitHub link": "owner/repo または GitHub のリンク",
  Suggested: "おすすめ",
  "Connect {repo}": "{repo} を接続",
  Public: "公開",
  "Skills: {count}": "スキル: {count}",
  "No skills found in this repo.": "このリポジトリにスキルは見つかりませんでした。",
  "This repo holds more skills than are listed here.":
    "このリポジトリには、ここに表示されている以外のスキルもあります。",
  "Agent access": "エージェントのアクセス",
  "MCP servers": "MCP サーバー",
  "Preview and recording": "プレビューと録画",
  "Integrations sections": "連携のセクション",
  "Set up on {machine}": "{machine} で設定",
  "Only in this app window": "このアプリウィンドウのみ",
  "Saved in the app on this computer. Other machines and your phone keep their own.":
    "このコンピューターのアプリに保存されます。ほかのマシンやスマートフォンはそれぞれ別に保持します。",
  "Its settings show when it reconnects. Pick another machine above to set that one up.":
    "再接続すると設定が表示されます。別のマシンを設定するには上で選んでください。",
  "Needs an app update": "アプリの更新が必要",
  "No permission": "権限なし",
  "Agents use your signed-in Chrome through the SpecWithCode extension. It has its own settings page.":
    "エージェントは SpecWithCode 拡張機能を通じて、サインイン済みの Chrome を使います。専用の設定ページがあります。",
  "Open Chrome settings": "Chrome の設定を開く",
  "Manage hosts": "ホストを管理",
  "Manage profiles": "プロファイルを管理",
  "Profiles: {count}": "プロファイル: {count}",
  "Device hosts: {count}": "デバイスホスト: {count}",
  "Let this machine continue a coordinator": "このマシンでコーディネーターを続行できるようにする",
  "Separate project · also on {machine}": "別プロジェクト · {machine} にもあり",
  "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.":
    "{machine} ではこのリポジトリが別プロジェクトになっています。プロジェクトメニューからリンクすると、コーディネーター、計画、メモリを共有できます。",
  "No other machine has this project.": "このプロジェクトは他のどのマシンにもありません。",
  "Connect to see its state": "接続すると状態が表示されます",
  "This app cannot see this machine, so it cannot tell what it does for this project.":
    "このアプリからはこのマシンが見えないため、このプロジェクトでの役割はわかりません。",
  "Continue here": "ここで続行",
  "{project} is on {machine}. The coordinator stays on {main}.":
    "{project} は {machine} にあります。コーディネーターは {main} のままです。",
  "{machine} has this repository as a separate project whose coordinator is on {main}. Nothing was linked.":
    "{machine} ではこのリポジトリが別プロジェクトになっており、そのコーディネーターは {main} にあります。何もリンクされませんでした。",
  "{machine} has this repository as a separate project. Nothing was linked.":
    "{machine} ではこのリポジトリが別プロジェクトになっています。何もリンクされませんでした。",
  "Continue the coordinator on {machine}": "{machine} でコーディネーターを続行",
  "{project} on your machines": "あなたのマシン上の {project}",
  "Separate project: {machine} added this repository on its own, with its own coordinator, threads and memory.":
    "別プロジェクト: {machine} はこのリポジトリを独自に追加しており、独自のコーディネーター、スレッド、メモリを持っています。",
  "Pick a machine to see its threads and files. Nothing moves until you sync or hand off.":
    "マシンを選ぶと、そのスレッドとファイルが表示されます。同期または引き継ぎをするまで何も移動しません。",
  "These are separate projects for this repository, each with its own coordinator, threads and memory. You can still open and message each one.":
    "これらはこのリポジトリ用の別々のプロジェクトで、それぞれ独自のコーディネーター、スレッド、メモリを持っています。それでも、どのプロジェクトも開いてメッセージを送れます。",
  "Connect…": "接続…",
  "Makes the project on {machine} part of this one. The coordinator stays where it is, and threads and files stay where they are. You confirm what {machine} gives up first.":
    "{machine} のプロジェクトをこのプロジェクトの一部にします。コーディネーターは今の場所のままで、スレッドとファイルもそのまま残ります。{machine} が手放すものを先に確認します。",
  "Work on {machine}": "{machine} での作業",
  "Continue in the folder already there": "すでにあるフォルダで続行",
  "Other machine": "もう一方のマシン",
  "{project} was not found on another machine.": "別のマシンに {project} は見つかりませんでした。",
  "Preparing the machine that keeps its coordinator…":
    "コーディネーターを保持するマシンを準備しています…",
  "Joining the other machine…": "もう一方のマシンを参加させています…",
  "Copying notes and listing both machines…": "ノートをコピーし、両方のマシンを登録しています…",
  "Reading both machines…": "両方のマシンを読み取っています…",
  "The coordinator cannot continue on {machine}: it has this repository as a separate project. Link it first.":
    "コーディネーターは {machine} で続行できません。そこではこのリポジトリが別プロジェクトになっています。先にリンクしてください。",
  "Continues in a folder already saved there, which updates from origin. Always moves the coordinator there.":
    "そのマシンに保存済みのフォルダーで続行し、フォルダーは origin から更新されます。コーディネーターは必ずそこに移動します。",
  "Not available: that machine already has the coordinator.":
    "利用できません: そのマシンにはすでにコーディネーターがあります。",
  "Not available: it would move the coordinator into a separate project.":
    "利用できません: コーディネーターが別プロジェクトに移ってしまいます。",
  "On {machine}. Not on this device.": "{machine} にあります。このデバイスにはありません。",
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "このマシンはコーディネーターの場所をまだ確認していません。メッセージを送るには再接続してください。",
  "Separate project": "別プロジェクト",
  "From {source}. {machine} has this repository as a separate project (coordinator on {main}).":
    "{source} から。{machine} ではこのリポジトリが別プロジェクトになっています(コーディネーター: {main})。",
  "From {source}. {machine} has this repository as a separate project.":
    "{source} から。{machine} ではこのリポジトリが別プロジェクトになっています。",
  "From {source}. The coordinator continues on {machine}.":
    "{source} から。コーディネーターは {machine} で続行します。",
  "From {source}. The coordinator continues on the machine you choose.":
    "{source} から。コーディネーターは選んだマシンで続行します。",
  "From {source}. The coordinator stays on {main}.":
    "{source} から。コーディネーターは {main} のままです。",
  "From {source}.": "{source} から。",
  "Only files go into {machine}'s folder. Its coordinator stays on {main}. To make them one project, link {source} to it from the machine menu.":
    "{machine} のフォルダーにはファイルだけが入ります。そのコーディネーターは {main} のままです。1 つのプロジェクトにするには、マシンメニューから {source} をリンクしてください。",
  "Only files go into {machine}'s folder. Its coordinator does not change. To make them one project, link {source} to it from the machine menu.":
    "{machine} のフォルダーにはファイルだけが入ります。そのコーディネーターは変わりません。1 つのプロジェクトにするには、マシンメニューから {source} をリンクしてください。",
  "The coordinator stays where it is.": "コーディネーターは今の場所のままです。",
  "Finishing the move…": "移動を完了しています…",
  "This window cannot open {machine}": "このウィンドウでは {machine} を開けません",
  "Offline · last seen {time}": "オフライン · 最終アクセス: {time}",
  "this project": "このプロジェクト",
  Send: "送信",
  "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.":
    "{machine} はコーディネーターの場所をまだ確認していません。メッセージを送るには再接続してください。",
  "Coordinator conversations": "コーディネーターの会話",
  Threads: "スレッド",
  "another machine": "別のマシン",
  "Coordinator on {machine}": "コーディネーターは {machine} 上",
  "On {here} and {machines}": "{here} と {machines} 上",
  "On {machines} and {last}": "{machines} と {last} 上",
  "On {coordinator} (coordinator) and {last}": "{coordinator}（コーディネーター）と {last} 上",
  "On {coordinator} (coordinator), {machines} and {last}":
    "{coordinator}（コーディネーター）、{machines}、{last} 上",
  "Connect {machine}": "{machine} を接続",
  "Project on another machine": "別のマシン上のプロジェクト",
  "Not reachable from here": "ここからは接続できません",
  "Sign in to reach {machine}": "サインインして {machine} に接続",
  "Can't reach {machine} from this window": "このウィンドウから {machine} に接続できません",
  "Signed out of SpecWithCode Connect": "SpecWithCode Connect からサインアウトしました",
  "This machine is not affected.": "このマシンには影響ありません。",
  "Needs sign-in. Sign in to SpecWithCode Connect to reach it from this window":
    "サインインが必要です。SpecWithCode Connect にサインインすると、このウィンドウから接続できます",
  "Sign in to SpecWithCode Connect to reach it from this window.":
    "SpecWithCode Connect にサインインすると、このウィンドウから接続できます。",
  "This window reaches it through SpecWithCode Connect and is signed out. Sign in to reach it again.":
    "このウィンドウは SpecWithCode Connect 経由で接続しますが、サインインしていません。サインインすると再び接続できます。",
  "{machines} can't be reached from this window until you sign in.":
    "{machines} はサインインするまでこのウィンドウから接続できません。",
  "Still connected: {machines}.": "接続中: {machines}。",
  "Some of your machines can't be reached from this window until you sign in. This machine is not affected.":
    "一部のマシンはサインインするまでこのウィンドウから接続できません。このマシンには影響ありません。",
  "{machine} is running, but this window can't reach it until you sign in.":
    "{machine} は動作中ですが、サインインするまでこのウィンドウから接続できません。",
  "{machines} are running, but this window can't reach them until you sign in.":
    "{machines} は動作中ですが、サインインするまでこのウィンドウから接続できません。",
  "Sign in to reach this machine": "サインインしてこのマシンに接続",
  // First-run setup: the Access step, its rows and the shared Chrome steps.
  "Chrome and Safari profiles and history": "Chrome と Safari のプロファイルと履歴",
  Mail: "メール",
  Messages: "メッセージ",
  "Photos library": "写真ライブラリ",
  "Time Machine backups": "Time Machine のバックアップ",
  "Other apps' data": "ほかのアプリのデータ",
  "Screen Recording": "画面収録",
  Accessibility: "アクセシビリティ",
  "Every agent on {machine}, in every project and with every provider, gets this until you turn it off in System Settings.":
    "{machine} 上のすべてのエージェントが、どのプロジェクトでもどのプロバイダーでも、システム設定でオフにするまでこの権限を持ちます。",
  "Setup works without Connect, and you can add it later in Settings > Machines.":
    "セットアップは Connect なしでも動作します。あとで 設定 > マシン から追加できます。",
  "Each row has its own button. Change any of it later in Settings.":
    "各行に専用のボタンがあります。どれも後で設定から変更できます。",
  "Continue changes nothing.": "「続ける」では何も変わりません。",
  "On {machines}.": "{machines} で。",
  "Full access: agents edit and run without asking each time.":
    "フルアクセス: エージェントは毎回確認せずに編集・実行します。",
  "What it allows": "許可される内容",
  "New chats start with Full access.": "新しいチャットはフルアクセスで始まります。",
  "New chats stay Supervised.": "新しいチャットは監督付きのままです。",
  "New chats keep their current access.": "新しいチャットは現在のアクセスのままです。",
  "Change it in Settings > General.": "設定 > 一般 で変更できます。",
  "Files and commands": "ファイルとコマンド",
  "Not changed": "変更なし",
  Change: "変更",
  "Checking Chrome…": "Chrome を確認中…",
  "{machine} is offline.": "{machine} はオフラインです。",
  "Turned off by your team's rules.": "チームのルールでオフになっています。",
  "This window cannot pair a browser with {machine}.":
    "このウィンドウからはブラウザを {machine} とペアリングできません。",
  "Chrome is not installed on {machine}.": "{machine} に Chrome がインストールされていません。",
  "{asking} asks to use this Chrome for its threads.":
    "{asking} がスレッドでこの Chrome を使う許可を求めています。",
  "{asking} asks to use this Chrome for its threads. This window cannot answer it: answer in Settings > Chrome where you can change access.":
    "{asking} がスレッドでこの Chrome を使う許可を求めています。このウィンドウからは応答できません。アクセスを変更できる 設定 > Chrome で応答してください。",
  "Paired, not answering. Open Chrome, or reconnect.":
    "ペアリング済み、応答なし。Chrome を開くか、再接続してください。",
  "{profiles}: an older extension.": "{profiles}: 古い拡張機能です。",
  "Update the extension": "拡張機能を更新",
  "{profiles}: not from the Chrome Web Store.":
    "{profiles}: Chrome ウェブストアからのものではありません。",
  "{profiles}: give it a name agents can tell apart.":
    "{profiles}: エージェントが区別できる名前を付けてください。",
  "Paired: {names}": "ペアリング済み: {names}",
  "Pair another profile": "別のプロファイルをペアリング",
  "Your browser": "ブラウザ",
  "That did not go through. Try again.": "うまくいきませんでした。もう一度お試しください。",
  "Screen Recording and Accessibility are allowed.":
    "画面収録とアクセシビリティが許可されています。",
  "Partly allowed: {missing} is still off.": "一部のみ許可: {missing} がまだオフです。",
  "Needs reopening: macOS applies Screen Recording after SpecWithCode reopens.":
    "再起動が必要: macOS は SpecWithCode を開き直したあとに画面収録を適用します。",
  "Could not check the Mac's permissions.": "Mac の権限を確認できませんでした。",
  "Agents see the screen and click and type in any app.":
    "エージェントが画面を見て、どのアプリでもクリックや入力をします。",
  "Mac apps": "Mac のアプリ",
  "Agents use only the Chrome profiles you pair, and only while they are paired.":
    "エージェントが使うのはペアリングした Chrome プロファイルだけで、ペアリング中に限られます。",
  "They work in the live browser, in a blue tab group you can pull a tab out of. They never read Chrome's files on disk, which Full Disk Access would open to every agent.":
    "エージェントは起動中のブラウザで、タブを引き出せる青いタブグループの中で作業します。Chrome のディスク上のファイルは決して読みません。フルディスクアクセスなら、それをすべてのエージェントに開くことになります。",
  "SpecWithCode reads Chrome's profile names to show this list.":
    "この一覧を表示するために、SpecWithCode は Chrome のプロファイル名を読み取ります。",
  "Pick the profile where the accounts agents need are signed in.":
    "エージェントが必要とするアカウントにサインインしているプロファイルを選んでください。",
  "One profile is enough when everything agents need is signed in there. Pair a second one for a work account or another brand's accounts. The browser tools never reach a profile you did not pair.":
    "エージェントに必要なものがすべてサインイン済みなら、プロファイルは 1 つで十分です。仕事用のアカウントや別ブランドのアカウントには 2 つ目をペアリングしてください。ペアリングしていないプロファイルにブラウザツールが届くことはありません。",
  "Agents use the profile you name.": "エージェントは指定したプロファイルを使います。",
  "It opens in the Chrome profile you used last. To pair another, switch to it in Chrome first.":
    "最後に使った Chrome プロファイルで開きます。別のプロファイルをペアリングするには、先に Chrome でそちらに切り替えてください。",
  "Anyone with this code can pair a browser with this computer.":
    "このコードを持つ人は誰でも、ブラウザをこのコンピュータとペアリングできます。",
  "Chrome profile": "Chrome プロファイル",
  "Pick a profile above first.": "先に上でプロファイルを選んでください。",
  "Opens the store page in {profile}.": "{profile} でストアのページを開きます。",
  "Opens the store page in Chrome.": "Chrome でストアのページを開きます。",
  "Paste it in the extension's page, or click its icon in Chrome's toolbar and paste it there.":
    "拡張機能のページに貼り付けるか、Chrome のツールバーにあるアイコンをクリックしてそこに貼り付けてください。",
  "Waiting for Chrome…": "Chrome を待っています…",
  "The pairing code could not be read. Try again.":
    "ペアリングコードを読み取れませんでした。もう一度お試しください。",
  "The code could not be copied. Press Show instead.":
    "コードをコピーできませんでした。代わりに「表示」を押してください。",
  "Developer: allow copies not from the Chrome Web Store":
    "開発者: Chrome ウェブストア以外のコピーを許可",
  "Off, only the SpecWithCode Browser from the Chrome Web Store can connect to {machine}. On, any other extension id can connect too, such as a copy loaded by hand in chrome://extensions, but still only with the pairing code, and it is marked not from the Chrome Web Store. Turning it off disconnects those copies.":
    "オフにすると、Chrome ウェブストアの SpecWithCode Browser だけが {machine} に接続できます。オンにすると、chrome://extensions で手動で読み込んだコピーなど、ほかの拡張機能 ID も接続できます。ただしペアリングコードが必要なのは変わらず、Chrome ウェブストア以外のものとして表示されます。オフに戻すと、それらのコピーは切断されます。",
  "Give it a name agents can tell apart": "エージェントが区別できる名前を付けてください",
  "What agents can use on this {machine}": "この{machine}でエージェントが使えるもの",
  "What agents can use": "エージェントが使えるもの",
  "Some tasks need it: listing Chrome profiles, reading Mail or Messages, searching Safari history, or working with another app's files. macOS blocks these for every app until you allow it.":
    "Chrome プロファイルの一覧、メールやメッセージの読み取り、Safari の履歴検索、別のアプリのファイルの操作など、必要になる作業があります。許可するまで、macOS はどのアプリにもこれらを禁止します。",
  "What it unlocks": "利用できるようになるもの",
  "A prompt hidden in a web page or file could ask an agent to read your mail. Turn it on only if you need it.":
    "Web ページやファイルに隠れた指示が、エージェントにメールを読むよう求めるおそれがあります。必要なときだけオンにしてください。",
  "In System Settings › Privacy & Security › Full Disk Access, turn on":
    "システム設定 › プライバシーとセキュリティ › フルディスクアクセス で、次をオンにしてください:",
  "Agents here run under a background service, so macOS asks about it, not the app. In System Settings › Privacy & Security › Full Disk Access, add":
    "ここではエージェントがバックグラウンドサービスの下で動くため、macOS はアプリではなくそのサービスについて確認します。システム設定 › プライバシーとセキュリティ › フルディスクアクセス に次を追加してください:",
  "How Full Disk Access works and how to turn it off":
    "フルディスクアクセスの仕組みとオフにする方法",
  "Full Disk Access for agents: allowed, restart running threads":
    "エージェントのフルディスクアクセス: 許可済み、実行中のスレッドを再起動してください",
  "Full Disk Access for agents: allowed": "エージェントのフルディスクアクセス: 許可済み",
  "Full Disk Access for agents: could not be checked":
    "エージェントのフルディスクアクセス: 確認できませんでした",
  "Full Disk Access for agents: off": "エージェントのフルディスクアクセス: オフ",
  "Privacy access": "プライバシーのアクセス",
  "Restart needed": "再起動が必要",
  Optional: "任意",
  "New agent runs have it. Threads that were already running get it after they restart.":
    "新しいエージェントの実行には適用されます。すでに実行中だったスレッドには再起動後に適用されます。",
  "Optional. Agents on": "任意です。",
  "can't read Chrome or Safari profiles, Mail, Messages, Notes or other apps' data.":
    "のエージェントは、Chrome や Safari のプロファイル、メール、メッセージ、メモ、ほかのアプリのデータを読み取れません。",
  "What this allows": "これで許可される内容",
  "Open System Settings": "システム設定を開く",
  "Open SpecWithCode on": "SpecWithCode を",
  "to allow it there.": "で開いて、そこで許可してください。",
  "Full Disk Access for agents (optional)": "エージェントのフルディスクアクセス (任意)",
  "Already allowed on this Mac.": "この Mac ではすでに許可されています。",
  "You can skip this. It is also in Settings › Machines, and agents ask when a task needs it.":
    "スキップしてもかまいません。設定 › マシン にもあり、作業で必要になるとエージェントが確認します。",
  "Use claude, codex and specweave in Terminal too. Adds one marked block to your shell startup file; turn it off any time in Settings > General.":
    "ターミナルでも claude、codex、specweave を使えます。シェルの起動ファイルに目印付きのブロックを 1 つ追加します。設定 > 一般 でいつでもオフにできます。",
  "Your Connect sign-in ends at {time}": "Connect のサインインは {time} に終了します",
  "Sign in again to keep reaching {machines} from this window.":
    "このウィンドウから {machines} に引き続きアクセスするには、もう一度サインインしてください。",
  "Sign in again now": "今すぐ再サインイン",
  "SpecWithCode Connect did not accept this sign-in":
    "SpecWithCode Connect はこのサインインを受け付けませんでした",
  "Sign in again to reach your machines through SpecWithCode Connect.":
    "SpecWithCode Connect 経由でマシンにアクセスするには、もう一度サインインしてください。",
  "Sign in again": "もう一度サインイン",
  first: "最初",
  "None of the ready agents runs a model on this list.":
    "準備できたエージェントのどれも、このリストのモデルを使っていません。",
  "No reviewer yet.": "レビュー担当はまだいません。",
  "A review needs a model from a second family, such as {first} or {second}.":
    "レビューには、{first} や {second} など別系統のモデルが必要です。",
  "Add one": "追加する",
  "+{n} more": "ほか {n} 件",
  "Ready once an agent is signed in.": "エージェントがサインインすると使えます。",
  // 1398: the first feature guide and its offer.
  "Your first feature": "最初の機能",
  "Turn SpecWeave on": "SpecWeave をオンにする",
  "Ask for it whole": "まとめて依頼する",
  "Read the review": "レビューを読む",
  "This project has no plans or board yet. Turn SpecWeave on.":
    "このプロジェクトにはまだ計画もボードもありません。SpecWeave をオンにしてください。",
  "Show me": "場所を見る",
  "Ask for the whole feature in one request. Your agents plan it, build it, review it and close it.":
    "機能全体を 1 回の依頼で頼みます。エージェントが計画、実装、レビュー、完了まで行います。",
  "Ask for the whole feature in one request. Your agents plan it, build it and close it.":
    "機能全体を 1 回の依頼で頼みます。エージェントが計画、実装、完了まで行います。",
  "Write it for me": "代わりに書く",
  "Open the thread": "スレッドを開く",
  Planning: "計画中",
  "Working: {done} of {total} tasks": "作業中: {total} 件中 {done} 件のタスク",
  "In review": "レビュー中",
  "Fixing what the review found": "レビューの指摘を修正中",
  "When the card is in Done, open it and read what the review found.":
    "カードが完了に移ったら、開いてレビューの内容を読んでください。",
  "Open the review": "レビューを開く",
  Ship: "出荷可",
  "Fix first": "先に修正",
  "No verdict": "判定なし",
  "A reviewer": "レビュー担当",
  "Reviewed by {model}, the same family that built it.":
    "{model} がレビューしました。作った側と同じファミリーです。",
  "No review ran. A review needs a model from a second family, such as {codex} or {muse}.":
    "レビューは行われていません。レビューには {codex} や {muse} など、別のファミリーのモデルが必要です。",
  "No review is recorded for this feature.": "この機能のレビュー記録はありません。",
  "Skip this step": "このステップを飛ばす",
  "Leave the guide": "ガイドを閉じる",
  "Waiting on this step. The Board tab says what went wrong.":
    "このステップで止まっています。原因はボードタブに表示されています。",
  "Waiting on this step. The coordinator's last message says why.":
    "このステップで止まっています。理由はコーディネーターの最後のメッセージにあります。",
  "That is the loop: plan, board, work, review, done.":
    "これが一連の流れです: 計画、ボード、作業、レビュー、完了。",
  "Review finished features in all projects on this Mac":
    "この Mac のすべてのプロジェクトで完成した機能をレビューする",
  "Each review uses the reviewer's plan.": "レビューごとにレビュー担当のプランを使います。",
  "On for all projects on this Mac. Each review uses the reviewer's plan.":
    "この Mac のすべてのプロジェクトでオンになりました。レビューごとにレビュー担当のプランを使います。",
  "Remove the sample project": "サンプルプロジェクトを削除",
  "Remove {name} from SpecWithCode? Its folder and files stay on disk.":
    "{name} を SpecWithCode から削除しますか？フォルダーとファイルはディスクに残ります。",
  "Build a first feature": "最初の機能を作る",
  "Your agents plan and build one small feature and another model reviews it, on your own plans.":
    "エージェントが小さな機能を 1 つ計画して作り、別のモデルがレビューします。あなた自身のプランで動きます。",
  "Try a first feature": "試してみる",
  "Sign in an agent first": "先にエージェントにサインイン",
  "Continue your first feature": "最初の機能を続ける",
  "Your sample project is where you left it.":
    "サンプルプロジェクトは中断したところから続けられます。",
  "Open it": "開く",
  "Dismiss Build a first feature": "「最初の機能を作る」を閉じる",
  "First feature guide": "最初の機能ガイド",
  "Automatic review is still on for the sample": "サンプルの自動レビューがオンのままです",
  done: "完了",
  skipped: "スキップ",
  Reviews: "レビュー",
  "Removed {name}": "{name} を削除しました",
  "Its folder and files stay on disk.": "フォルダーとファイルはディスクに残ります。",
  "The guide could not be updated. Try again.":
    "ガイドを更新できませんでした。もう一度お試しください。",
  "The setting was not saved. Try again.": "設定は保存されませんでした。もう一度お試しください。",
  "The sample project was not removed. Try again.":
    "サンプルプロジェクトは削除されませんでした。もう一度お試しください。",
  "Could not make the sample project": "サンプルプロジェクトを作成できませんでした",
  "The sample project has no first commit": "サンプルプロジェクトに最初のコミットがありません",
  "The sample project is ready": "サンプルプロジェクトの準備ができました",
  "It appears in the sidebar once this window catches up.":
    "このウィンドウが更新されるとサイドバーに表示されます。",
  "This connection cannot change the settings of this Mac.":
    "この接続では、この Mac の設定を変更できません。",
  "How much longer work takes with {setting}": "「{setting}」で作業がどれだけ長くなるか",
  "Can make work take much longer to finish: in measured runs, reviewed work took a median 2.6 times as long as the same work before review (half of runs 1.6 to 3.6 times), because each review round and its fixes add time.":
    "作業の完了までの時間が大幅に延びることがあります。計測では、レビューした作業はレビュー前の同じ作業と比べて中央値で 2.6 倍の時間がかかりました（半数の実行は 1.6〜3.6 倍）。レビューの各ラウンドと修正に時間がかかるためです。",
  "Can make work take longer: each consult adds about 2 minutes. In measured runs, threads that asked took about 1.1 times as long, and 1 in 10 took 1.4 times as long or more.":
    "作業時間が延びることがあります。相談 1 回あたり約 2 分かかります。計測では、相談したスレッドは約 1.1 倍の時間がかかり、10 件に 1 件は 1.4 倍以上でした。",
  "{count} not done": "未完了 {count} 件",
  "Project folder is {count} commit behind {branch}":
    "プロジェクトフォルダーは {branch} より {count} コミット遅れています",
  "Project folder is {count} commits behind {branch}":
    "プロジェクトフォルダーは {branch} より {count} コミット遅れています",
  "Last fetched just now.": "最終取得: たった今。",
  "Last fetched {age} ago.": "最終取得: {age} 前。",
  "From worktree {name}": "ワークツリー {name} から",
  "From {branch}": "{branch} から",
  "From {branch}, fetched just now": "{branch} から、たった今取得",
  "From {branch}, fetched {age} ago": "{branch} から、{age} 前に取得",
  "This is the newest copy of the increment. The project folder's copy is older or missing.":
    "これはインクリメントの最新のコピーです。プロジェクトフォルダーのコピーは古いか、ありません。",
  "This copy's files could not be read on this machine.":
    "このコピーのファイルはこのマシンでは読み取れませんでした。",
  "Review stays here: no permitted reviewer on {machine}":
    "レビューはここに残ります: {machine} に許可されたレビュアーがありません",
  "Review stays here: update SpecWithCode on {machine}":
    "レビューはここに残ります: {machine} の SpecWithCode を更新してください",
  "Close. The code stays in Settings > Machines.": "閉じる。コードは 設定 > マシン に残ります。",
  "Waiting for {machine}": "{machine} を待っています",
  "Waiting for machines to allow this device": "マシンがこのデバイスを許可するのを待っています",
  "Waiting to join": "参加を待っています",
  "Sign in or switch account": "サインインまたはアカウントを切り替え",
  "Reinstall or update": "再インストールまたは更新",
  "Pick command": "コマンドを選択",
  "The sign-in looks expired or missing. Sign in again, with this account or another.":
    "サインインが期限切れか、ありません。このアカウントか別のアカウントでもう一度サインインしてください。",
  "The install looks broken. Reinstall or update it, then check again.":
    "インストールが壊れているようです。再インストールまたは更新してから、もう一度確認してください。",
  "The command could not be started. Pick the command to run, or reinstall.":
    "コマンドを起動できませんでした。実行するコマンドを選ぶか、再インストールしてください。",
  "Checked at {time}. Still not working.": "{time} に確認しました。まだ動作しません。",
  "Checked at {time}.": "{time} に確認しました。",
  "This folder belongs to one terminal session and disappears when it closes. The app looks up the command again on the next check.":
    "このフォルダーは 1 つのターミナルセッションに属し、閉じると消えます。次回の確認でアプリがコマンドを探し直します。",
  Pending: "保留中",
  "Held on {machine}": "{machine} で保留中",
  "Waiting for confirmation": "確認待ち",
  Resumed: "再開済み",
  "Resumed on {machine}": "{machine} で再開",
  "Ready on {machine}": "{machine} で準備完了",
  Stayed: "残留",
  "Not held yet": "まだ保留されていません",
  "Paused on {machine}, not sent yet": "{machine} で一時停止中、まだ送信されていません",
  "{machine} has not answered yet": "{machine} からまだ応答がありません",
  "Sent at {time}. {machine} has not answered yet":
    "{time} に送信。{machine} からまだ応答がありません",
  "Its interrupted run continues there": "中断された実行はそこで続きます",
  "Idle. Installed on {machine}; nothing started":
    "アイドル。{machine} に配置済み。何も開始していません",
  "It stays on {machine}": "{machine} に残ります",
  "{target} did not accept it. It runs on {source} again":
    "{target} が受け入れませんでした。再び {source} で実行されます",
  "Same-account and unknown-usage machines are never chosen automatically, and no other track is used.":
    "同じアカウントのマシンや使用量が不明なマシンは自動では選ばれず、他のトラックも使われません。",
  "{track} track is out on every machine": "{track} トラックはすべてのマシンで使い切られました",
  "1 thread stays on {machine}. Nothing moves.":
    "1 件のスレッドが {machine} に残ります。何も移動しません。",
  "{n} threads stay on {machine}. Nothing moves.":
    "{n} 件のスレッドが {machine} に残ります。何も移動しません。",
  "Next reset: {machine} at {time}": "次のリセット: {machine}、{time}",
  "Checked again then.": "その時点で再確認します。",
  "Reset unknown": "リセット時刻は不明",
  "No eligible sign-in reports when it resets.":
    "対象となるサインインのいずれも、リセット時刻を報告していません。",
  "Threads finished": "完了したスレッド",
  Wait: "待機",
  "Open on {machine}": "{machine} で開く",
  "Resume here": "ここで再開",
  "It is being sent now, so it was not released. Nothing changed.":
    "現在送信中のため、解放されませんでした。何も変わっていません。",
  "Hand off progress": "引き継ぎの進行状況",
  "This machine keeps no record of that hand off any more.":
    "このマシンには、その引き継ぎの記録がもう残っていません。",
  "All {n} on {machine}": "{n} 件すべてが {machine} に",
  "{f} of {n} finished": "{n} 件中 {f} 件完了",
  "{f} of {n} finished: {counts}": "{n} 件中 {f} 件完了: {counts}",
  "{track} track out of tokens on {machine}": "{machine} で {track} トラックのトークンが尽きました",
  "Out of tokens on {machine}": "{machine} でトークンが尽きました",
  "You asked to hand off": "引き継ぎを依頼しました",
  "You asked to continue on {machine}": "{machine} での続行を依頼しました",
  "You asked to hand off to {machine}": "{machine} への引き継ぎを依頼しました",
  "Hand off “{project}”": "「{project}」を引き継ぐ",
  "Hand off “{project}” to {machine}": "「{project}」を {machine} に引き継ぐ",
  "Waiting is not failed. {source} runs none of these threads while {target} has not answered.":
    "待機は失敗ではありません。{target} が応答するまで、{source} はこれらのスレッドを実行しません。",
  "Ready means installed idle: nothing starts on {machine} until you write.":
    "準備完了とはアイドル状態で配置済みという意味です。書き込むまで {machine} では何も始まりません。",
  "{n} resumed": "再開 {n} 件",
  "{n} ready": "準備完了 {n} 件",
  "{n} stayed": "残留 {n} 件",
  "{n} failed": "失敗 {n} 件",
  "Hand off work from {machine}": "{machine} の作業を引き継ぐ",
  "Scope: {project}": "範囲: {project}",
  "Scope: every project on {machine}": "範囲: {machine} 上のすべてのプロジェクト",
  "Handing off…": "引き継いでいます…",
  "Nothing can go": "移せるものがありません",
  "Hand off to {machine}": "{machine} に引き継ぐ",
  "Hand off": "引き継ぐ",
  "Tick what goes. It continues on the machine you pick. Anything that cannot go stays here, untouched, with its reason.":
    "移すものにチェックを入れてください。選んだマシンで続行されます。移せないものは理由とともに、そのままここに残ります。",
  "Hand off to": "引き継ぎ先",
  "Running ({n})": "実行中 ({n})",
  "Running threads": "実行中のスレッド",
  Goes: "移動",
  "{machine} finishes this hand off by itself. You can close this.":
    "{machine} がこの引き継ぎを自分で完了します。これは閉じてかまいません。",
  "This machine can't hand threads off yet.": "このマシンはまだスレッドを引き継げません。",
  "Hand off work to another machine": "作業を別のマシンに引き継ぐ",
  "Hand off every project on this machine": "このマシンのすべてのプロジェクトを引き継ぐ",
  "{machine} no longer keeps every thread of this hand off, so this list is not all of it.":
    "{machine} にはこの引き継ぎの全スレッドの記録が残っていないため、この一覧は一部です。",
  "Show hand off progress": "引き継ぎの進行状況を表示",
  "Nothing in {project} on {machine} can go.": "{machine} の {project} に移せるものはありません。",
  "Nothing here can go.": "ここから移せるものはありません。",
  "Waiting for your next message ({n})": "次のメッセージを待っています ({n})",
  "Waiting for your next message": "次のメッセージを待っています",
  "Stays ({n})": "残る ({n})",
  "Stays here": "ここに残る",
  "Answer it first": "先に回答してください",
  "The personal assistant stays on this machine.": "パーソナルアシスタントはこのマシンに残ります。",
  "Its queued messages do not travel in a hand off by hand yet.":
    "手動の引き継ぎでは、キューにあるメッセージはまだ移りません。",
  "Up to {n} threads go in one hand off. Hand off the rest after.":
    "1 回の引き継ぎで移せるのは {n} 件のスレッドまでです。残りはその後に引き継いでください。",
  "{provider} sign-in expired on {machine}": "{machine} の {provider} のサインインが期限切れです",
  "{provider} sign-in expired": "{provider} のサインインが期限切れです",
  "{from} can start work on {to}": "{from} は {to} で作業を開始できます",
  "{from} can't start work on {to}": "{from} は {to} で作業を開始できません",
  "Allow it on {there} in Settings > Machines": "{there} の 設定 > マシン で許可してください",
  "Set up {here} to start work on {there}": "{here} が {there} で作業を開始できるよう設定",
  "Change what {here} may do on {there}": "{here} が {there} でできることを変更",
  "Only on {machine}": "{machine} のみ",
  "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.":
    "{there} は {here} で作業を開始できます: {there} のエージェントは {here} のプロジェクトでスレッドを開始できます。停止すると新しい作業はすぐに拒否され、実行中のスレッドは 2 分後に停止します。{here} は {there} で作業を開始できます: {here} のエージェントは {there} が許可するアクセスの範囲で、そこでスレッドを開始できます。",
  "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.":
    "許可できるのは {machineLabel} だけです。{machineLabel} で 設定 > マシン を開き、{hereLabel} のカードを探してください。「接続」が表示されていれば先に接続し、それから「許可…」を選んでください。",
  "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.":
    "まだ設定されていません。手順 1: {hereLabel} のサーバーが届くように {machineLabel} を追加します。手順 2: 許可。",
  "Its app": "そのアプリ",
  "When that machine's app opens this one, it asks once for a code: the code shows there, and you type it here.":
    "そのマシンのアプリがこのマシンを開くとき、一度だけコードを求めます。コードはあちらに表示され、ここで入力します。",
  Column: "縦棒",
  "Runs as administrator on {host}": "{host} で管理者として実行します",
  "Changes system settings: {items}": "システム設定を変更します: {items}",
  "A local password dialog on {host} will authenticate sudo. SpecWithCode's app, server, and logs never see it.":
    "{host} のローカルパスワードダイアログで sudo を認証します。SpecWithCode のアプリ、サーバー、ログがそれを見ることはありません。",
  "Open in Terminal": "ターミナルで開く",
  "Waiting for your password on {host}": "{host} でパスワードの入力を待っています",
  "Enter the password on {host}'s screen": "{host} の画面でパスワードを入力してください",
  "Password not given. Nothing has run.":
    "パスワードが入力されませんでした。何も実行されていません。",
  "Nobody answered on {host}. Nothing has run.":
    "{host} で応答がありませんでした。何も実行されていません。",
  "Password not accepted. Nothing has run.":
    "パスワードが受け付けられませんでした。何も実行されていません。",
  "This needs an administrator password. Run it in a terminal on {host}.":
    "管理者パスワードが必要です。{host} のターミナルで実行してください。",
  "Opened in Terminal on {host}. The output stays there. Terminal has its own Full Disk Access switch, separate from SpecWithCode's.":
    "{host} のターミナルで開きました。出力はそちらに残ります。ターミナルには SpecWithCode とは別のフルディスクアクセスの設定があります。",
  "This command is asking for an administrator password.":
    "このコマンドは管理者パスワードを求めています。",
  "Run again with the Mac's prompt": "Mac の確認画面でもう一度実行",
  "macOS blocked a protected file. {app} does not have Full Disk Access on {host}. Turning it on may not unlock this file.":
    "macOS が保護されたファイルをブロックしました。{app} には {host} でのフルディスクアクセスがありません。オンにしてもこのファイルは開けないことがあります。",
  "macOS blocked this file even for an administrator. Some system files are protected by macOS itself.":
    "macOS は管理者に対してもこのファイルをブロックしました。一部のシステムファイルは macOS 自体が保護しています。",
  "macOS blocked a protected file.": "macOS が保護されたファイルをブロックしました。",
  "Computer use": "コンピュータ操作",
  "In-app browser": "アプリ内ブラウザ",
  Simulators: "シミュレータ",
  "Agents use your signed-in Chrome, through the extension.":
    "エージェントは拡張機能を通じて、サインイン済みの Chrome を使います。",
  "Agents see the screen, click and type in Mac apps. Mac only.":
    "エージェントが画面を見て、Mac アプリでクリックや入力を行います。Mac のみ。",
  "A browser inside the app for testing sites and screenshots.":
    "サイトのテストやスクリーンショットに使う、アプリ内のブラウザです。",
  "iOS Simulator and Android Emulator. They need Xcode or Android Studio.":
    "iOS シミュレータと Android エミュレータ。Xcode または Android Studio が必要です。",
  "Chrome settings": "Chrome の設定",
  Paired: "ペアリング済み",
  "Needs setup": "設定が必要",
  "Mac only": "Mac のみ",
  "Built into SpecWithCode": "SpecWithCode に内蔵",
  "These are part of the app. You never add them as MCP servers, so they are not in the list below.":
    "これらはアプリの一部です。MCP サーバーとして追加することはないため、下の一覧には表示されません。",
  "Web address": "ウェブアドレス",
  "Program on this machine": "このマシン上のプログラム",
  "Web address (SSE)": "ウェブアドレス (SSE)",
  "Unknown kind": "種類不明",
  "{tool}: from the {plugin} plugin": "{tool}: {plugin} プラグインから",
  "{tool}: only in the folder {folder}": "{tool}: フォルダ {folder} のみ",
  "{tool}: from this project's folder": "{tool}: このプロジェクトのフォルダから",
  "No MCP servers on {machine} yet": "{machine} にはまだ MCP サーバーがありません",
  "Turn it on in {tool}.": "{tool} で有効にしてください。",
  "Search servers": "サーバーを検索",
  "No server matches the search.": "検索に一致するサーバーはありません。",
  "AI tools that have it": "これを持つ AI ツール",
  "{tool}, off": "{tool}、オフ",
  "{tool}, broken entry": "{tool}、壊れたエントリ",
  "MCP servers give your agents extra tools, like Higgsfield for video or Linear for issues.":
    "MCP サーバーは、動画用の Higgsfield や課題管理の Linear など、エージェントに追加のツールを与えます。",
  "Your servers on {machine}": "{machine} のサーバー",
  "Compare by AI tool": "AI ツール別に比較",
  "Enter details by hand": "詳細を手入力",
  Undone: "元に戻しました",
  "Turned off": "オフにしました",
  "Turned on": "オンにしました",
  Removed: "削除しました",
  "Some configuration files could not be read, so this list may be incomplete. “Compare by AI tool” shows which.":
    "一部の設定ファイルを読み取れなかったため、この一覧は不完全な可能性があります。「AI ツール別に比較」でどれかを確認できます。",
  "SpecWithCode reads each tool's own configuration files on {machine}. It cannot tell whether a server is signed in or running.":
    "SpecWithCode は {machine} 上の各ツール自身の設定ファイルを読み取ります。サーバーがサインイン済みか、実行中かは判別できません。",
  "Scanned {when}.": "スキャン日時: {when}。",
  "No MCP servers yet.": "まだ MCP サーバーがありません。",
  "Where is the code?": "コードはどこにありますか？",
  "Open SpecWithCode on {device}.": "{device} で SpecWithCode を開きます。",
  "The code for {machine} is at the top of the screen, under “Allow this phone”.":
    "{machine} のコードは画面上部の「Allow this phone」の下にあります。",
  "Check that it also shows ID {id}.": "ID {id} も表示されていることを確認します。",
  "On {device}, open a chat on {machine} in SpecWithCode. The code is there.":
    "{device} の SpecWithCode で {machine} のチャットを開きます。コードはそこにあります。",
  "No code there? Update SpecWithCode on {device}, then open it again.":
    "コードがない場合は、{device} の SpecWithCode を更新してから開き直してください。",
  "Open SpecWithCode on the device that is asking.":
    "アクセスを求めているデバイスで SpecWithCode を開きます。",
  "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.":
    "アクセスを求めているデバイスの SpecWithCode で {machine} のチャットを開きます。コードはそこにあります。",
  "No code there? Update SpecWithCode on that device, then open it again.":
    "コードがない場合は、そのデバイスの SpecWithCode を更新してから開き直してください。",
  "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.":
    "{machine} のコードはアプリ内のカード、または 設定 > マシン の「参加を待っています」にあります。",
  "The code is shown where it lists {machine} as waiting for approval.":
    "コードは、{machine} が承認待ちと表示されている場所にあります。",
  "Each device shows its code where it lists {machine} as waiting for approval. On an iPhone, look at the top of the screen or in a chat on {machine}.":
    "各デバイスは、{machine} が承認待ちと表示されている場所にコードを表示します。iPhone では画面上部、または {machine} のチャットを確認してください。",
  "Later hides it in every window of this machine.":
    "「あとで」を押すと、このマシンのすべてのウィンドウで非表示になります。",
  // Quick guides on Overview.
  "Plan an increment": "インクリメントを計画する",
  "Open your project's Board and select Set up SpecWeave if needed. Ask the coordinator to plan one feature. The increment records what to build, how to check it, and the tasks.":
    "プロジェクトのボードを開き、必要に応じて SpecWeave を設定します。コーディネーターに機能の計画を依頼します。インクリメントには目標、確認基準、タスクが記録されます。",
  "Follow it on the Board": "ボードで進捗を追う",
  "Open the increment card to read its spec and see tasks move as agents work. Check the acceptance criteria to see what has been verified.":
    "カードを開いて仕様とタスクの進捗を確認します。検証済みの内容は受け入れ基準で確認できます。",
  "Read the evidence": "検証結果を読む",
  "Before shipping, open the finished card and read its test evidence and any review findings.":
    "リリース前に完了したカードを開き、テスト結果とレビューの指摘を読みます。",
  Artifacts: "成果物",
  "Create an artifact": "成果物を作成する",
  "Artifacts are project outputs such as reports, spreadsheets, documents, and whiteboards. Ask an agent to make one, or use New on the Artifacts shelf.":
    "成果物にはレポート、表計算、文書、ホワイトボードなどがあります。エージェントに依頼するか、「成果物」で「新規」を選びます。",
  "Open it from Artifacts": "成果物から開く",
  "Open the project's Artifacts shelf and select the file. You can also open an artifact from the card an agent shares in a thread.":
    "プロジェクトの「成果物」でファイルを選びます。エージェントがスレッドに共有したカードからも開けます。",
  "Edit where supported": "対応するエディターで編集する",
  "Edit sheets, documents, and whiteboards in their own editors. Use Save when the editor shows it. For a preview-only file, edit the source or ask the agent to revise it.":
    "表計算、文書、ホワイトボードは専用エディターで編集できます。「保存」があれば選びます。プレビューのみのファイルは元のファイルを編集するか、エージェントに修正を依頼します。",
  "Multiple machines": "複数のマシン",
  "Join a machine": "マシンを接続する",
  "On the new machine, sign in to Connect and choose a machine to join. On the joined machine, enter the code shown on the new one. On the new machine, review access and select Allow.":
    "新しいマシンで Connect にサインインし、接続先を選びます。接続先で、新しいマシンに表示されたコードを入力します。新しいマシンでアクセス権を確認して許可します。",
  "Sync project files": "プロジェクトファイルを同期する",
  "In the project's machine menu, choose {sync} to update copies on linked machines, or {add} if the project is missing on the destination. Review the changes before confirming.":
    "プロジェクトのマシンメニューで、既存のコピーは{sync}、プロジェクトがない場合は{add}を選びます。変更を確認してから確定します。",
  "Hand off unfinished work": "未完了の作業を引き継ぐ",
  "On the source machine, open Hand off with /away. Choose the destination and review the threads before confirming. Follow their progress in the handoff view.":
    "移動元で /away を使って引き継ぎを開きます。移動先と対象スレッドを確認して確定します。進捗は引き継ぎ画面で追えます。",
  "Quick guides": "クイックガイド",
};
