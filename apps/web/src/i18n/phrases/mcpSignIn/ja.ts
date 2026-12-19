import type { PhraseCatalog } from "../../phrases";

/** Each AI tool's own sign-in to a web-address MCP server (1557). */
export const mcpSignInJa: PhraseCatalog = {
  "Preparing link…": "リンクを準備中…",
  "Approval link ready": "承認用リンクの準備ができました",
  "Back to server list": "サーバー一覧に戻る",
  "The sign-in stopped on {machine}. Start again.":
    "{machine} でのサインインが止まりました。もう一度始めてください。",
  "{machine} stopped answering. Check sign-in again when it is back.":
    "{machine} が応答しなくなりました。復帰したらもう一度サインインを確認してください。",
  "Address the browser showed after approving": "承認後にブラウザーに表示されたアドレス",
  "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.":
    "承認すると、ページは {machine} に戻ります。読み込めない場合は、アドレスバーからアドレスをコピーしてここに貼り付けてください。",
  "Checked at {time}": "{time} に確認",
  "Checking sign-in needs permission to change settings on {machine}.":
    "サインインを確認するには、{machine} の設定を変更する権限が必要です。",
  "Checking sign-in…": "サインインを確認中…",
  "Checking the sign-in on {machine}…": "{machine} のサインインを確認中…",
  "Could not check": "確認できません",
  "Could not open the link. Copy it into your browser.":
    "リンクを開けませんでした。ブラウザーにコピーしてください。",
  "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.":
    "各 AI ツールは Web アドレスのサーバーにそれぞれサインインします。確認では {machine} の Claude Code と Codex に問い合わせます。各サインインはそのツールに保存されます。",
  "No sign-in needed": "サインイン不要",
  "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.":
    "{machine} の端末で copilot を起動し、/mcp auth {name} を実行してください。ブラウザーにサインイン完了と表示されるまで端末を開いたままにしてください。",
  "Sign-in did not finish": "サインインが完了しませんでした",
  "Try again": "再試行",
  "Not checked. Sign in from the tool: {command}":
    "未確認。ツールからサインインしてください: {command}",
  "Open link": "リンクを開く",
  "Open this page and approve. The sign-in is saved in {tool} on {machine} only.":
    "このページを開いて承認してください。サインインは {machine} の {tool} にのみ保存されます。",
  "Starting {tool}'s sign-in on {machine}…": "{machine} で {tool} のサインインを開始中…",
  "The server does not ask this tool to sign in.":
    "サーバーはこのツールにサインインを求めていません。",
  "The tool could not be asked. See the reason.":
    "ツールに問い合わせできませんでした。理由を確認してください。",
  "The tool did not report a sign-in for this server.":
    "ツールはこのサーバーのサインインを報告しませんでした。",
  "The tool has no sign-in for this server yet.":
    "ツールはまだこのサーバーにサインインしていません。",
  "The tool holds a sign-in for this server. If the server refuses it, sign in again.":
    "ツールはこのサーバーのサインインを保持しています。サーバーに拒否されたら、もう一度サインインしてください。",
  "The tool sends a key from its config instead of signing in.":
    "ツールはサインインの代わりに設定のキーを送信します。",
  "This address may imitate another site. Check {host} before you sign in.":
    "このアドレスは別のサイトを装っている可能性があります。サインインする前に {host} を確認してください。",
  "Update Persi on {machine} to check sign-in from here.":
    "ここからサインインを確認するには、{machine} の Persi を更新してください。",
  "Uses a key": "キーを使用",
  "{tool} on {machine} is signed in to {name}.":
    "{machine} の {tool} は {name} にサインインしました。",
  "{tool} sign-in to {name}": "{tool} の {name} へのサインイン",
};
