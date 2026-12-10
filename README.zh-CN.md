<p align="center">
  <img src="assets/readme/persi-icon.png" width="96" height="96" alt="Persi 应用图标" />
</p>

<h1 align="center">Persi</h1>

<p align="center"><sub>Persi（原名 SpecWithCode），来自 <a href="https://github.com/anton-abyzov/specweave">SpecWeave</a> 的开发团队。</sub></p><!-- persi-rename-keep -->

<p align="center"><a href="README.md">English</a> | 简体中文 | <a href="README.ja.md">日本語</a></p>

<p align="center"><sub>本页内容落后于<a href="README.md">英文版</a>（2026 年 12 月 10 日更新），以英文版为准。</sub></p>

<h3 align="center">你的编程智能体，在你所有的电脑上，用手机就能指挥。</h3>

<p align="center">你的个人助理和软件工厂。Persi 让你已经在用的 Claude Code、Codex 和 Copilot 在你自己的电脑上组成一个团队并行工作。每天早上，它还会汇总需要回复的邮件和当天日程，并且只发送你批准的回复。协调者把一个目标拆成多个并行任务；某个订阅到达上限时，线程可以按项目规则切换到另一个符合条件、已登录且仍有额度的服务继续（<a href="docs/user/usage.md#when-a-provider-runs-out">条件</a>）。</p>

<p align="center">MIT 开源，无需注册账号。使用你自己的订阅或 API Key，Persi 不出售任何模型额度。</p>

<p align="center">
  <img src="assets/readme/hero.webp" width="800" alt="真实运行：项目协调者启动一个 Claude Code 工作线程和一个 Codex 工作线程，随后由 Codex 进行评审。" />
  <br/><sub>1.1.28 版本的真实运行（已压缩时间，演示项目）。</sub>
</p>

> 这是英文 README 的简要译本。内容如有出入，以 [英文版](README.md) 为准。

## 安装

应用安装后名为 Persi。部分发布文件和 App Store 条目仍使用旧名称 SpecWithCode。<!-- persi-rename-keep -->

1. 在 [Releases](https://github.com/anton-abyzov/specwithcode/releases/latest) 下载安装包。macOS 版需要 Apple 芯片和 macOS 13 或更高版本，已签名并公证；不支持 Intel Mac。Windows 10/11 安装包由 EasyChamp, Inc. 签名；Linux 安装包附带独立的 GPG 签名，校验方法见[安装说明](docs/user/install.md)。
2. 安装并登录至少一个编程智能体，例如 Claude Code 或 Codex。还需要 git。
3. 打开一个项目文件夹，选择服务和模型，先交给它一个便于检查的小改动。

在 Apple 芯片 Mac 或 Linux（x64 或 arm64，需要 glibc 和 systemd）上，也可以只安装本地服务（不含桌面应用）：

```sh
curl -fsSL https://github.com/anton-abyzov/specwithcode/releases/latest/download/install.sh | bash
```

运行前请先阅读[安装脚本做了什么](docs/user/install.md#command-line)。

如果它对你有用，欢迎[在 GitHub 上点个 Star](https://github.com/anton-abyzov/specwithcode)，方便以后找到它。

## 主要功能

- **一个对话，多个智能体。** 把目标交给协调者，它会拆成多个工作线程，每个线程有自己的服务、模型和 git worktree，完成后汇报。你审阅的是 PR，而不是聊天记录。
- **到达上限后继续工作。** 所有账号的用量显示在同一个页面。某个服务用完时，按项目规则带着近期对话切换到另一个符合条件、已登录且仍有额度的服务、等待重置，或者先询问你；如果上限会在项目设定的等待时间内（默认 30 分钟）重置，线程会等待重置。详见[规则说明](docs/user/usage.md#when-a-provider-runs-out)。
- **使用你的所有电脑。** 通过局域网、SSH 或 Tailscale 连接 Linux 或 Windows 电脑，任务在代码和登录信息所在的机器上运行。
- **计划保存在 git 里。** 需求、完成标准和验证证据都是仓库中的文件（[SpecWeave](https://github.com/anton-abyzov/specweave)，MIT），换任何智能体都能接着做。

## 隐私

文件夹、会话和项目数据留在你的电脑上。产品使用数据和托管中继默认关闭；崩溃和错误报告默认开启。模型请求直接发送给你选择的服务，与在终端中使用相同。详见[安全边界](docs/studio/security.md)和[遥测说明](docs/user/telemetry.md)。

## 状态

早期版本，更新频繁。Persi 不是云服务：任务在你选择的机器上运行，机器休眠时任务会停止。

## 参与

欢迎提交 [Issue](https://github.com/anton-abyzov/specwithcode/issues) 和 [Discussion](https://github.com/anton-abyzov/specwithcode/discussions)，中文或英文都可以。贡献前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)。第三方代码和素材的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
