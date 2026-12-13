import type { PhraseCatalog } from "../../phrases";

/** The provider sign-in step: installed, verified, unknown and skipped (1362). */
export const providerSignInJa: PhraseCatalog = {
  "Other GitHub sign-ins on {environmentLabel}":
    "{environmentLabel} にあるほかの GitHub サインイン",
  "These are not Copilot CLI's own sign-in.":
    "これらは Copilot CLI 自身のサインインではありません。",
  "Installed on {environmentLabel}. Not signed in yet.":
    "{environmentLabel} にインストール済みです。まだサインインしていません。",
  "Installed on {environmentLabel}. Sign-in not verified yet.":
    "{environmentLabel} にインストール済みです。サインインはまだ確認されていません。",
  "Not installed on {environmentLabel} yet.":
    "{environmentLabel} にはまだインストールされていません。",
  "Could not read the sign-in state on {environmentLabel}.":
    "{environmentLabel} のサインイン状態を読み取れませんでした。",
  "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.":
    "{environmentLabel} がこのプロバイダーを報告するのを待っています。サインイン状態はまだわかりません。",
  "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.":
    "スキップすると、このプロバイダーはサインインなしで {environmentLabel} に残ります。設定 > プロバイダー でサインインするまで、そこでスレッドを実行できません。",
  "Installed on {environmentLabel}. Google refused this account for Gemini CLI.":
    "{environmentLabel} にインストール済み。Google がこのアカウントでの Gemini CLI の利用を拒否しました。",
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.":
    "Google へのログインは成功しましたが、個人の Google アカウント（無料、Google AI Pro、Ultra）では Gemini CLI を利用できなくなりました。Gemini API キー、Vertex AI、または Gemini Code Assist Standard か Enterprise のライセンスでログインしてください。",
  "Use an API key": "API キーを使う",
  "The check did not finish. Try again in a moment.":
    "確認が完了しませんでした。しばらくしてからもう一度お試しください。",
  "Check status": "状態を確認",
  "Could not check the sign-in. Try again.":
    "サインインを確認できませんでした。もう一度お試しください。",
  "Checked: signed in.": "確認済み: サインインしています。",
  "Checked: sign-in failed.": "確認済み: サインインに失敗しました。",
  "Checked: sign-in could not be verified.": "確認済み: サインインを検証できませんでした。",
  "Checked: not signed in yet.": "確認済み: まだサインインしていません。",
  "Check {account} sign-in": "{account} のサインインを確認",
  "Check sign-in": "サインインを確認",
  "Checking your {account} sign-in on {environmentLabel}…":
    "{environmentLabel} で {account} のサインインを確認しています…",
  "Checking the sign-in on {environmentLabel}…": "{environmentLabel} でサインインを確認しています…",
};
