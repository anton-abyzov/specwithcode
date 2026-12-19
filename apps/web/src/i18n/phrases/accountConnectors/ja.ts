import type { PhraseCatalog } from "../../phrases";

/** The claude.ai connectors group of Settings > Integrations (1559). */
export const accountConnectorsJa: PhraseCatalog = {
  "From your claude.ai account ({machine})": "claude.ai アカウントから ({machine})",
  "Claude Code on {machine} gets these from the claude.ai account it is signed in to. Add or remove them in Claude's Settings > Connectors on claude.ai. Only Claude Code threads on {machine} use them; another machine can be signed in to another account.":
    "{machine} の Claude Code は、サインインしている claude.ai アカウントからこれらを取得します。追加や削除は claude.ai > 設定 > コネクタで行います。これらを使うのは {machine} の Claude Code スレッドだけです。別のマシンは別のアカウントにサインインしていることがあります。",
  "Not responding": "応答なし",
  "Checking {machine}…": "{machine} を確認中…",
  "Claude Code on {machine} did not answer.": "{machine} の Claude Code が応答しませんでした。",
  "Claude Code on {machine} is not signed in to claude.ai.":
    "{machine} の Claude Code は claude.ai にサインインしていません。",
  "Update Persi on {machine} to see its claude.ai connectors.":
    "claude.ai コネクタを表示するには、{machine} の Persi を更新してください。",
  "This claude.ai account has no connectors.":
    "この claude.ai アカウントにはコネクタがありません。",
  "As reported by Claude Code on {machine}, {time}": "{machine} の Claude Code による報告、{time}",
  "Sign in once": "一度サインイン",
  "Run it in a terminal on {machine}": "{machine} のターミナルで実行してください",
  "Sign in from Claude Code on {machine}: /mcp": "{machine} の Claude Code からサインイン: /mcp",
  "Copy command: {name}": "コマンドをコピー: {name}",
  "Your sign-in cannot read the tools on {machine}.":
    "このサインインでは {machine} のツールを読み取れません。",
  "Connectors: {count}. Need sign-in: {waiting}.":
    "コネクタ: {count}。サインインが必要: {waiting}。",
  "Check connectors": "コネクタを確認",
  "Checking asks Claude Code on {machine}, which contacts each of its servers.":
    "確認すると {machine} の Claude Code に問い合わせ、Claude Code が各サーバーに接続します。",
  "Claude Code on {machine} also has this from your claude.ai account.":
    "{machine} の Claude Code では、claude.ai アカウントからもこのサーバーを利用できます。",
  "In Gemini CLI on {machine}, type": "{machine} の Gemini CLI で次のコマンドを入力してください",
  "Copilot asks you to sign in the first time a thread uses it.":
    "スレッドでこのサーバーを初めて使うときに、Copilot がサインインを求めます。",
};
