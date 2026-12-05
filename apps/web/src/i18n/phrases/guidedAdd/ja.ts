import type { PhraseCatalog } from "../../phrases";

/** The guided add of an MCP server (1472): paste box, catalog, tools, machines, review and sign-in. */
export const guidedAddJa: PhraseCatalog = {
  "The machine did not confirm the change.": "マシンから変更の確認が返りませんでした。",
  "Use a name that starts with a letter: letters, digits, - and _.":
    "文字で始まる名前を使ってください。使えるのは文字、数字、-、_ です。",
  "Tick at least one tool.": "ツールを 1 つ以上チェックしてください。",
  "Fill in {key} first.": "先に {key} を入力してください。",
  "The machine did not show the change.": "マシンに変更が見つかりませんでした。",
  "Add a server": "サーバーを追加",
  "Add {server}": "{server} を追加",
  "Paste what the server's setup page gives you: a web address, a command, or a settings block.":
    "サーバーのセットアップページにあるものを貼り付けてください: ウェブアドレス、コマンド、または設定ブロック。",
  "Web address, command or settings block": "ウェブアドレス、コマンド、または設定ブロック",
  "Popular servers": "人気のサーバー",
  "What will be added": "追加される内容",
  Kind: "種類",
  Address: "アドレス",
  "In each tool, if the server asks for it.": "サーバーが求めた場合に、各ツールで。",
  "This is a program. It will run on each machine you tick, with your account's rights.":
    "これはプログラムです。チェックした各マシンで、あなたのアカウントの権限で実行されます。",
  "Which AI tools get it": "追加先の AI ツール",
  "SpecWithCode cannot add web addresses to {tool}":
    "SpecWithCode は {tool} にウェブアドレスを追加できません",
  "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.":
    "ツールごとに独自のリストがあります。スレッドを実行するツールにチェックが入っていれば、そのスレッドからこのサーバーが見えます。Grok Build のスレッドは Claude Code のリストを読みます。",
  "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.":
    "Cursor や Gemini CLI などの他の AI ツールは、{machine} にインストールするとここに表示されます。",
  Where: "場所",
  "Also add on": "ほかにも追加するマシン",
  "This overlaps with something built in": "組み込みの機能と重複しています",
  "Open {page}: {tool}": "{page} を開く: {tool}",
  "Add anyway": "それでも追加",
  "Checking {machine}…": "{machine} を確認しています…",
  "Nothing is written until you save. A backup is kept, so you can undo.":
    "保存するまで何も書き込まれません。バックアップが残るので元に戻せます。",
  "Cannot be added on {machine}": "{machine} には追加できません",
  "Not added": "追加されませんでした",
  "Where it was added": "追加した場所",
  "One step left: sign in once in each tool":
    "あと 1 ステップ: 各ツールで一度サインインしてください",
  "If {server} asks for sign-in, do it once in each tool. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} がサインインを求めたら、各ツールで一度だけ行ってください。SpecWithCode はサインイン済みかどうかを確認できないため、推測しません。",
  "In a terminal on {machine}, run": "{machine} のターミナルで次を実行",
  "Tools pick the change up when they next start.": "ツールは次回の起動時に変更を読み込みます。",
  "This sign-in cannot change files on {machine}":
    "このサインインでは {machine} のファイルを変更できません",
  "Update SpecWithCode on {machine} to add servers from here.":
    "ここからサーバーを追加するには、{machine} の SpecWithCode を更新してください。",
  "None of the ticked AI tools is installed on {machine}.":
    "チェックした AI ツールはどれも {machine} にインストールされていません。",
  "A tool on {machine} already has a server named {name}. {machine} will be skipped. Rename this one or remove that one to include it.":
    "{machine} のツールに {name} という名前のサーバーがすでにあります。{machine} はスキップされます。含めるには、このサーバーの名前を変えるか、そちらを削除してください。",
  "Agents here already browse and click in your signed-in Chrome.":
    "ここのエージェントは、サインイン済みの Chrome ですでにページを閲覧してクリックできます。",
  "This server adds Chrome's developer tools, such as performance traces and network logs.":
    "このサーバーは、パフォーマンストレースやネットワークログなど、Chrome のデベロッパーツールを追加します。",
  "Agents here already open pages, click and take screenshots in the in-app browser.":
    "ここのエージェントは、アプリ内ブラウザですでにページを開き、クリックし、スクリーンショットを撮れます。",
  "This server adds a separate browser that it starts itself.":
    "このサーバーは、自分で起動する別のブラウザを追加します。",
  "Agents here already see the screen, click and type in Mac apps.":
    "ここのエージェントは、すでに画面を見て、Mac アプリでクリックや入力ができます。",
  "This server adds its own way of controlling the screen.":
    "このサーバーは、画面を操作する独自の方法を追加します。",
  "Agents here already open the iOS Simulator and the Android Emulator.":
    "ここのエージェントは、すでに iOS Simulator と Android Emulator を開けます。",
  "This server adds its own simulator commands.":
    "このサーバーは、独自のシミュレーターコマンドを追加します。",
  "On {machine} only.": "{machine} のみ。",
  "Save on {machines}": "{machines} に保存",
  "This is not a web address, a command or a settings block.":
    "これはウェブアドレスでも、コマンドでも、設定ブロックでもありません。",
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.":
    "これは SSE サーバーです。SpecWithCode が追加できるのは streamable HTTP を使うウェブアドレスです。そのアドレスを提供元に問い合わせてください。",
  "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.":
    "プログラムのパス {command} は相対パスのため、ツールによって同じファイルを指すとは限りません。フルパスを使ってください。",
  "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.":
    "SpecWithCode は {cli} のオプション {flag} を他のツールに引き継げません。削除するか、「詳細を手入力」を使ってください。",
  "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.":
    "このコマンドは {feature} を使っていますが、これは設定ファイルに保存できません。サーバーを起動する素のコマンドを貼り付けてください。",
  "SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.":
    "SpecWithCode が読めるのは「{cli} mcp add …」の行です。これは「{cli} mcp {verb}」です。",
  "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.":
    "設定「{key}」は、このブロックが書かれたツールでしか機能しないため、SpecWithCode は他のツールに追加できません。削除するか、「詳細を手入力」を使ってください。",
  "This block has {count} servers. Paste one at a time.":
    "このブロックには {count} 個のサーバーがあります。1 つずつ貼り付けてください。",
  "Images and video. Browser sign-in, uses your Higgsfield credits.":
    "画像と動画。ブラウザでサインインし、Higgsfield のクレジットを使います。",
  "In the browser, after you add it. No key to paste.":
    "追加後にブラウザで。貼り付けるキーはありません。",
  "Generations use your Higgsfield credits at the standard rates.":
    "生成には Higgsfield のクレジットが標準料金で使われます。",
  "Issues, pull requests, code search. Needs a personal access token.":
    "Issue、プルリクエスト、コード検索。個人用アクセストークンが必要です。",
  "With a GitHub personal access token, pasted below.":
    "下に貼り付けた GitHub の個人用アクセストークンで。",
  "GitHub's own guides for Claude Code and Codex use a personal access token.":
    "GitHub 公式の Claude Code と Codex 向けガイドは、個人用アクセストークンを使います。",
  "GitHub personal access token": "GitHub の個人用アクセストークン",
  "Issues and projects. Browser sign-in.": "課題とプロジェクト。ブラウザでサインイン。",
  "Pages and databases. Browser sign-in.": "ページとデータベース。ブラウザでサインイン。",
  "Only members of a workspace can connect; guests are refused.":
    "接続できるのはワークスペースのメンバーだけです。ゲストは拒否されます。",
  "Errors and traces. Browser sign-in.": "エラーとトレース。ブラウザでサインイン。",
  "Current library docs. No sign-in.": "最新のライブラリドキュメント。サインイン不要。",
  "None needed. An API key from Context7 raises the limits.":
    "不要です。Context7 の API キーがあると上限が上がります。",
  "Designs and components. Browser sign-in.": "デザインとコンポーネント。ブラウザでサインイン。",
  "How many calls you get depends on your Figma plan and seat.":
    "呼び出せる回数は、Figma のプランとシートによって決まります。",
  "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.":
    "Figma が受け入れるのは、Claude Code や Cursor など、Figma 独自のリストにある AI ツールだけです。",
  "{machine} runs a version that cannot show you a change before it is written. After the update, this page shows the add box.":
    "{machine} は、書き込む前に変更を表示できないバージョンを実行しています。更新すると、このページに追加ボックスが表示されます。",
  "Pick one below, or paste what the server's setup page gives you.":
    "下から 1 つ選ぶか、サーバーのセットアップページにあるものを貼り付けてください。",
  "{server} opens a browser window to sign in. SpecWithCode cannot see whether you are signed in, so it does not guess.":
    "{server} はサインイン用にブラウザウィンドウを開きます。SpecWithCode はサインイン済みかどうかを確認できないため、推測しません。",
  "{machine} did not answer": "{machine} から応答がありません",
  "{machine}: {message}": "{machine}: {message}",
  "Sign-in": "サインイン",
  "a server": "サーバー",
  "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.":
    "パス {path} は相対パスのため、ツールごとに別のフォルダーで探すことになります。フルパスを使ってください。",
  "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.":
    "引数 {argument} はシェル変数を使っていますが、設定ファイルには入れられません。実際の値に置き換えてください。",
  "This block turns the server off. Remove “{key}” to add it.":
    "このブロックはサーバーをオフにしています。追加するには「{key}」を削除してください。",
  "This command has a quote that is never closed. Paste the whole command.":
    "このコマンドには閉じられていない引用符があります。コマンド全体を貼り付けてください。",
  "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.":
    "このコマンドは内部で別のコマンドを実行しており、設定ファイルには保存できません。サーバーを起動する単純なコマンドを貼り付けてください。",
};
