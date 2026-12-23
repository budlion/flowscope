# RelayComb 本地安装

切换到 **RelayComb 5.6.0** 时，请先[手动安装一次](docs/Migration.zh-CN.md)。通过 SSH 直连时，请从与客户端版本相同的源码目录重新运行 `Remote.command`。

[跨工具接入和额度提醒](https://github.com/budlion/relaycomb/blob/v5.6.0/docs/Harness.zh-CN.md)支持独立选择扩展上报与额度共享，两者默认关闭。升级服务器前先备份。新设备可用二维码或配对码连接，新授权只能查看。详见[配对与升级](https://github.com/budlion/relaycomb/blob/v5.6.0/docs/Pairing.zh-CN.md)。[Linux 服务端包](https://github.com/budlion/relaycomb/releases/download/v5.6.0/RelayComb-5.6.0-server.tar.gz)内含 Docker Compose 配置与 UPGRADE.md。

[5.6.0 发布页](https://github.com/budlion/relaycomb/releases/tag/v5.6.0)仅提供一个 Mac 安装包，已通过 Apple 公证。[总校验清单](https://github.com/budlion/relaycomb/releases/download/v5.6.0/SHA256SUMS.txt)覆盖 8 个下载文件和签名更新清单。只下载 Mac 版时，可使用下方的单独校验文件。

## Mac

需要 Apple Silicon、macOS 14+ 和 Python 3.10+。应用会在 `/opt/homebrew/bin`、`/usr/local/bin` 和 `/usr/bin` 中查找 `python3`。

下载 [Mac 公证版](https://github.com/budlion/relaycomb/releases/download/v5.6.0/RelayComb-5.6.0-macos-arm64-notarized.dmg) 和[配套校验文件](https://github.com/budlion/relaycomb/releases/download/v5.6.0/RelayComb-5.6.0-macos-arm64-notarized.dmg.sha256)到同一目录。打开磁盘映像前，在该目录执行以下命令并确认结果为 `OK`。

```sh
shasum -a 256 -c RelayComb-5.6.0-macos-arm64-notarized.dmg.sha256
```

1. 退出旧版，打开 DMG，将 **RelayComb.app** 拖入「应用程序」。如果原来安装在 `~/Applications`，请在原位置替换。推出磁盘映像后打开应用。若需保留旧版，请先另行备份。应用使用 Developer ID 签名，已装订 Apple 公证票据。
2. 按 ⌘K 打开对话选择器，在「全部来源」中选择工具，按项目和任务过滤。原生检查器也支持单独切换。
3. 默认只读扫描本机支持的会话与追踪记录，不需要提供 API 密钥或安装钩子。可从源码目录运行 `RELAYCOMB_RUNTIME=claude python3 -I -B src/monitor.py` 只监控 Claude Code。将 claude 换成 codex 可只监控 Codex。

Mac 发行版默认每天从 GitHub 检查稳定版，自动下载并验签，在权限允许时于退出应用后安装。可在「RelayComb → 检查更新…」手动检查，在「RelayComb → 自动更新」分别关闭自动检查或自动安装。更新只针对 Mac 客户端，服务端、上报端、移动端和本地源码构建需要单独升级。

在 Mac 按 `⌘,` 填写服务器地址和端口，导入 `reader.json` 后测试并保存。本机已配置上报时，查看端必须另配查看密钥，仅显示服务器快照。详见[同步与托管页面](https://github.com/budlion/relaycomb/blob/v5.6.0/docs/Sync.zh-CN.md)。仅安装 Mac 应用不会启动上报。若已创建服务，卸载前在原目录执行 `./relaycomb service uninstall`，移除服务后可自行保留或清理配置和待传快照。

**可选**　若还希望在 Claude Code 里调用 RelayComb，安装应用后双击源码目录中的 **Install-Claude.command**。该脚本添加用户级 MCP 服务，所有 Claude Code 项目均可使用，仅展示 Claude 任务。已配置上报的电脑读取服务器快照，其他电脑读取本机日志。若只使用独立应用，请跳过。用 `claude mcp get relaycomb` 检查连接，卸载时先运行 `claude mcp remove relaycomb -s user`，再退出应用并移到废纸篓。

## Android

5.6.0 及更早版本需要先手动覆盖安装包含[自动更新](android/README.md#自动更新)的新版签名 APK。之后可在连接页点「检查更新」，或在画布上方点「更新」。安装需要系统确认。

点「扫码登录」扫描管理端「设备与授权 → 添加设备」中的二维码。确认 HTTPS 地址并核对两端的六位数字后批准。未授权相机也可手动配对。

在 Android 8.0 及以上设备[下载签名 APK](https://github.com/budlion/relaycomb/releases/download/v5.6.0/RelayComb-5.6.0-android.apk)，与上面的总校验清单核对 SHA-256。打开文件，按系统提示为当前安装来源授权。正式包 `app.relaycomb` 与调试包 `app.relaycomb.preview` 独立安装，需要重新配对。也可先使用离线演示。[Android 指南](android/README.md#中文) · [模拟折叠与展开](https://github.com/budlion/relaycomb/releases/download/v5.6.0/Foldable.html)

## iPhone 和 iPad

- **真机**需 iOS 或 iPadOS 17+。解压源码包，用 Xcode 16 或更高版本打开 `iPad/RelayComb.xcodeproj`。选择 RelayComb 目标，在 Signing & Capabilities 选自己的 Team，填写可用的唯一 Bundle Identifier，选择设备运行。
- **模拟器**可用 `RelayComb-5.6.0-ios-simulator-arm64.zip`。仅适用于 Apple Silicon Mac 上兼容的 iOS 模拟器。TestFlight 构建通过 Apple 单独分发，GitHub 的 ZIP 无法安装到真机。
- **手机浏览器**可直接打开托管页面，用查看密钥登录。应用另带离线演示。使用 HTTPS 或在手机、平板本机建立 SSH 隧道。详见[移动端说明](https://github.com/budlion/relaycomb/blob/v5.6.0/iPad/README.md)。

## 隐私

请勿分享包含真实会话的截图或实时地址。项目筛选不是访问权限隔离。云端聊天和未保存到本机的会话不会出现。
