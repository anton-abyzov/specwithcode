<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/persi-lockup-dark.png" />
    <img src="assets/readme/persi-lockup-light.png" width="264" alt="Persi" />
  </picture>
</p>

<p align="center"><a href="README.md">English</a> | 简体中文</p>

<h3 align="center">One SI for all your work.</h3>

<p align="center">SI 是 super intelligence（超级智能）的缩写。Persi 让你常用的模型在自己的电脑上协作。</p>

<p align="center">把目标交给项目协调者。它可以分配任务给 Claude Code、Codex 和 Copilot，再请另一个模型评审改动。个人助理可以汇总当天的日程和邮件，起草的回复由你确认后再发送。</p>

<p align="center"><a href="https://persi.dev/download/"><b>下载 Persi</b></a> · <a href="#安装">安装说明</a> · <a href="https://persi.dev/">官网</a> · 来自 <a href="https://github.com/anton-abyzov/specweave">SpecWeave</a> 开发团队</p>

<p align="center">MIT 开源。使用你自己的订阅或 API 密钥。单机使用无需注册 Persi 账号。</p>

---

<p align="center">
  <a href="https://persi.dev/jarvis/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/persi-jarvis-mark-dark.png" />
      <img src="assets/readme/persi-jarvis-mark-light.png" width="32" alt="" />
    </picture>
    <br/><b>在 Mac 上使用 Persi Jarvis</b>
  </a>
</p>

用英语说出每条指令，也可以打字。等上一步完成，再发出下一条指令。

1. “Open Persi releases on GitHub in a new tab.”
2. “Scroll down.”
3. “Point to the latest release.”

<p align="center">
  <a href="https://persi.dev/jarvis/#how-it-works">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/persi-jarvis-release-dark.png" />
      <img src="assets/readme/persi-jarvis-release-light.png" width="800" alt="GitHub 上的 Persi 发布页。指针标出带有 Latest 标签的版本。" />
    </picture>
  </a>
  <br/><a href="https://persi.dev/jarvis/#how-it-works">查看分步演示</a>
</p>

这是操作示意。浏览器设置决定页面在新标签页还是新窗口中打开。指定页面可能需要模型协助。滚动后，请先确认最新版本仍在屏幕上。

收件箱已显示时，试试 “Point to Maya’s message about the launch.” Jarvis 只标出可见的邮件，不打开邮件。发送示例从一封已写好的草稿开始，停在请求确认的画面。

Jarvis 需要 Apple 芯片和 macOS 14 或更高版本，默认关闭。语音指令支持英语。移动鼠标即可暂停。[设置、权限和限制](docs/user/computer-use.md#persi-jarvis-on-mac)

> 这是英文 README 的简要译本。内容如有出入，以 [英文版](README.md) 为准。

## 安装

1. 在 [下载页面](https://persi.dev/download/) 下载安装包。macOS 版需要 Apple 芯片和 macOS 13 或更高版本，已签名并公证；不支持 Intel Mac。Windows 10/11 安装包由 EasyChamp, Inc. 签名；Linux 安装包附带独立的 GPG 签名，校验方法见[安装说明](docs/user/install.md)。
2. 安装并登录至少一个编程智能体，例如 Claude Code 或 Codex。还需要 git。
3. 打开一个项目文件夹，选择服务和模型，先交给它一个便于检查的小改动。

在配备 Apple 芯片的 Mac 上，以下命令会打开已安装的 Persi，或下载并验证桌面应用。在 Linux 上，它会安装服务器并启动后台服务，需要 x64 或 arm64、glibc、systemd 和 GnuPG。

```sh
curl -fsSL https://persi.dev/install.sh | bash
```

在 `bash` 后加上 `-s -- --dry-run` 可以先预览步骤。在 Mac 上只安装服务器，请使用[命令行安装程序](docs/user/install.md#command-line)。

如果它对你有用，欢迎[在 GitHub 上点个 Star](https://github.com/anton-abyzov/persi)，方便以后找到它。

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

欢迎提交 [Issue](https://github.com/anton-abyzov/persi/issues) 和 [Discussion](https://github.com/anton-abyzov/persi/discussions)，中文或英文都可以。贡献前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)。第三方代码和素材的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
