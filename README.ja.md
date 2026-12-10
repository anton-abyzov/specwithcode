<p align="center">
  <img src="assets/readme/persi-icon.png" width="96" height="96" alt="Persi アプリのアイコン" />
</p>

<h1 align="center">Persi</h1>

<p align="center"><sub>Persi（旧名 SpecWithCode）、<a href="https://github.com/anton-abyzov/specweave">SpecWeave</a> の開発チームより。</sub></p><!-- persi-rename-keep -->

<p align="center"><a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | 日本語</p>

<p align="center"><sub>このページは<a href="README.md">英語版</a>の要約です（2026 年 12 月 10 日時点）。内容が異なる場合は英語版が優先されます。</sub></p>

<h3 align="center">あなたのコーディングエージェントを、すべてのマシンで、スマートフォンから。</h3>

<p align="center">あなたのパーソナルアシスタントであり、ソフトウェア工場です。Persi は、すでに使っている Claude Code、Codex、Copilot を、あなた自身のマシンの上で一つのチームとして動かします。プロジェクトごとにコーディネーターがいて、作業を割り振り、別のモデルファミリーに結果をレビューさせることもできます。毎朝、返信が必要なメールとその日の予定をまとめ、あなたが承認した返信だけを送ります。</p>

<p align="center">MIT ライセンスのオープンソース。マシン 1 台ならアカウント登録は不要です。ご自身のサブスクリプションか API キーを使い、Persi がモデルの利用枠を販売することはありません。</p>

<p align="center">
  <img src="assets/readme/hero.webp" width="800" alt="実際の実行：プロジェクトのコーディネーターが Claude Code のワーカーと Codex のワーカーを起動し、その後 Codex がレビューする。" />
  <br/><sub>1.1.28 ビルドでの実際の実行（時間短縮、デモ用プロジェクト）。</sub>
</p>

## インストール

アプリは Persi という名前でインストールされます。一部のリリースファイルと App Store の掲載名は、まだ旧名の SpecWithCode のままです。<!-- persi-rename-keep -->

1. [Releases](https://github.com/anton-abyzov/specwithcode/releases/latest) からインストーラーをダウンロードします。macOS 版は Apple シリコンと macOS 13 以降が必要で、署名と公証済みです。Intel Mac には対応していません。Windows 10/11 版は EasyChamp, Inc. が署名しています。Linux 版には GPG の分離署名が付いています。確認方法は[インストールの説明](docs/user/install.md)を参照してください。
2. Claude Code や Codex など、コーディングエージェントを少なくとも一つインストールしてサインインします。git も必要です。
3. プロジェクトのフォルダーを開き、プロバイダーとモデルを選び、確認しやすい小さな変更を一つ頼んでみてください。

Apple シリコンの Mac か Linux（x64 または arm64、glibc と systemd が必要）では、次の 1 行で始めることもできます。

```sh
curl -fsSL https://specwithcode.com/install.sh | bash
```

実行する前に、[このスクリプトが何をするか](docs/user/install.md#command-line)をお読みください。

役に立ったら、[GitHub でスターを付けて](https://github.com/anton-abyzov/specwithcode)いただけると、ほかの人が見つけやすくなります。

## できること

- **一つの会話で、複数のエージェント。** 目標をコーディネーターに渡すと、複数のワーカースレッドに分けます。各スレッドは自分のプロバイダー、モデル、git worktree を持ち、終わったら報告します。読むのはチャットの記録ではなく、プルリクエストです。
- **上限に達しても作業を続ける。** すべてのアカウントの使用量を一つの画面で確認できます。あるプロバイダーが上限に達したとき、別のプロバイダーにサインイン済みで余裕があり、プロジェクトのルールが「自動で切り替える」なら、スレッドは直近の会話を持って新しいターンとしてそちらで続きます（前のエージェントの推論やツールの状態は引き継がれません）。ルールは、先に確認する、またはリセットを待つ、にも設定できます。上限がプロジェクトの待機時間（既定 30 分）内にリセットされる場合は、同じプロバイダーで待ちます。詳しくは[ルールの説明](docs/user/usage.md#when-a-provider-runs-out)を参照してください。
- **すべてのマシンを使う。** Mac、Linux、Windows のマシンを接続し、コードがある場所でスレッドを動かします。[iPhone と iPad のアプリ](https://apps.apple.com/app/specwithcode/id6824245458)（App Store では SpecWithCode として掲載中）や [Android アプリ](https://play.google.com/store/apps/details?id=com.specwithcode.android)から、スレッドを始めたりコマンドを承認したりできます。
- **計画は git に残る。** 要件、完了の基準、検証の証拠はリポジトリのファイルです（[SpecWeave](https://github.com/anton-abyzov/specweave)、MIT）。どのエージェントに替えても続きから進められます。

## プライバシー

フォルダー、セッション、プロジェクトのデータはあなたのマシンに残ります。製品の利用データとホスト型リレーは既定でオフ、クラッシュとエラーのレポートは既定でオンです。モデルへのリクエストは、ターミナルから使う場合と同じく、あなたが選んだプロバイダーに直接送られます。詳しくは[セキュリティの境界](docs/studio/security.md)と[テレメトリー](docs/user/telemetry.md)を参照してください。

## 状況

初期の段階で、更新は頻繁です。Persi はクラウドサービスではありません。作業はあなたが選んだマシンで動き、マシンがスリープすると止まります。

## 参加する

[Issue](https://github.com/anton-abyzov/specwithcode/issues) と [Discussion](https://github.com/anton-abyzov/specwithcode/discussions) は日本語でも英語でも歓迎します。貢献の前に [CONTRIBUTING.md](CONTRIBUTING.md) をお読みください。

## ライセンス

[MIT](LICENSE)。第三者のコードと素材のライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
