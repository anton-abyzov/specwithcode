import type { PhraseCatalog } from "../../phrases";

/** Settings > Integrations > Slack (1769). */
export const slackJa: PhraseCatalog = {
  "A Client ID is two numbers joined by a dot.":
    "Client ID は、2 つの数字をドットでつないだものです。",
  "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).":
    "メッセージは、正確な本文を示すカードであなたが「送信」を押した後にだけ、あなたとして投稿されます (chat.postMessage)。",
  "Address Slack sent you to": "Slack から戻ったアドレス",
  "Agents find a private channel you are in by its #name (conversations.list).":
    "エージェントは、あなたが参加しているプライベートチャンネルを #名前 で見つけます (conversations.list)。",
  "Agents find a public channel by its #name (conversations.list).":
    "エージェントは、パブリックチャンネルを #名前 で見つけます (conversations.list)。",
  "Agents read private channels you are in, and their threads (conversations.history).":
    "エージェントは、あなたが参加しているプライベートチャンネルとそのスレッドを読みます (conversations.history)。",
  "Agents read public channels and their threads (conversations.history).":
    "エージェントは、パブリックチャンネルとそのスレッドを読みます (conversations.history)。",
  "Agents search the messages you can see (search.messages).":
    "エージェントは、あなたが見られるメッセージを検索します (search.messages)。",
  "Connect Slack": "Slack に接続",
  "Could not change project access": "プロジェクトのアクセスを変更できませんでした",
  "Could not disconnect Slack": "Slack を切断できませんでした",
  "Could not finish Slack sign-in": "Slack のサインインを完了できませんでした",
  "Could not remove Slack": "Slack を削除できませんでした",
  "Could not save the Client ID": "Client ID を保存できませんでした",
  "Could not start Slack sign-in": "Slack のサインインを開始できませんでした",
  "Create your Slack app": "自分の Slack アプリを作成",
  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.":
    "切断するとサインインは消去されますが、Client ID と各プロジェクトのアクセスは残ります。",
  "Each permission your Slack app grants, and why Persi asks for it.":
    "Slack アプリが許可する各権限と、Persi がそれを求める理由。",
  "Find private channels": "プライベートチャンネルを探す",
  "Find public channels": "パブリックチャンネルを探す",
  "Finish in the {a}. This page updates when Slack sends you back.":
    "{a}で完了してください。Slack から戻るとこのページが更新されます。",
  Granted: "許可済み",
  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.":
    "新しいアプリで Basic Information を開き、Client ID をコピーしてください。秘密情報ではなく、client secret も不要です。",
  "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.":
    "あなたが見られる Slack チャンネルをエージェントが検索して読めるようにします。正確なメッセージを示すカードであなたが「送信」を押した後にだけ、あなたとして投稿します。",
  "Messages show who wrote them by name (users.info).":
    "メッセージに送信者の名前を表示します (users.info)。",
  "No access": "アクセスなし",
  "No projects yet. Add one to let its agents use Slack.":
    "まだプロジェクトがありません。追加すると、そのエージェントが Slack を使えます。",
  "Not granted": "未許可",
  "Paste the Client ID": "Client ID を貼り付け",
  Personal: "個人",
  "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.":
    "個人プロジェクトは最初から検索と読み取りができます。ほかのプロジェクトはアクセスなしで始まります。エージェントに必要なものだけをオンにしてください。",
  "Projects on this machine": "このマシン上のプロジェクト",
  "Read private channels": "プライベートチャンネルを読む",
  "Read public channels": "パブリックチャンネルを読む",
  "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.":
    "削除すると、このマシン上のサインイン、Client ID、すべてのプロジェクトの Slack アクセスが消去されます。",
  "Search and read": "検索と読み取り",
  "Search messages": "メッセージを検索",
  "Search, read and send with approval": "検索、読み取り、承認付きの送信",
  "Send as you, after you approve": "承認後にあなたとして送信",
  "Send with approval": "承認付きで送信",
  "Send with approval only": "承認付きの送信のみ",
  "Set up Slack": "Slack を設定",
  "Show names": "名前を表示",
  "Signed in as {name}": "{name} としてサインイン中",
  "Signing in": "サインイン中",
  Slack: "Slack",
  "Slack app Client ID": "Slack アプリの Client ID",
  "Slack asks you to allow the permissions, then sends you back here.":
    "Slack で権限を許可すると、ここに戻ります。",
  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.":
    "Slack がすべての権限を許可しませんでした。アプリの User Token Scopes を確認してから、もう一度サインインしてください。",
  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.":
    "Slack はこのサインインを受け付けなくなりました。もう一度サインインしてください。各プロジェクトのアクセスは残ります。",
  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.":
    "アプリ名、戻り先のアドレス、下の 7 つの権限が入力された状態で Slack が開きます。ワークスペースを選んでアプリを作成してください。",
  "Slack permissions": "Slack の権限",
  "Slack project access": "Slack のプロジェクトアクセス",
  "Slack returns to {redirectUrl}.": "Slack は {redirectUrl} に戻ります。",
  "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.":
    "Slack は {redirectUrl} に戻ります。Persi が別のマシンで動いている場合、そのページは読み込めません。ブラウザーのアドレスをコピーしてここに貼り付けてください。",
  "Slack search and read for {title}": "{title} の Slack 検索と読み取り",
  "Slack send with approval for {title}": "{title} の Slack 承認付き送信",
  "Slack sign-in tab": "Slack のサインインタブ",
  "Slack workspace": "Slack ワークスペース",
  "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.":
    "このアプリが接続している Persi サービス (バージョン {serverVersion}) は Slack 対応より古いバージョンです。使うにはそのサービスを更新してください。",
  "What Persi may do in Slack": "Persi が Slack でできること",
  "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.":
    "自分の Slack アプリでサインインするため、Persi と共有されるものはありません。サインインはこのマシンに保存されます。",
};
