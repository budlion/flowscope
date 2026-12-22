# FlowScope 本地安装

本次为 **4.0.0 正式版**。[跨工具接入和额度提醒](https://github.com/budlion/flowscope/blob/v4.0.0/docs/Harness.zh-CN.md)支持独立选择扩展上报与额度共享，两者默认关闭。升级服务器前先备份。新设备可用二维码或配对码连接，新授权只能查看。详见[配对与升级](https://github.com/budlion/flowscope/blob/v4.0.0/docs/Pairing.zh-CN.md)。[Linux 服务端包](https://github.com/budlion/flowscope/releases/download/v4.0.0/FlowScope-4.0.0-server.tar.gz)内含 Docker Compose 配置与 UPGRADE.md。

从 [4.0.0 发布页](https://github.com/budlion/flowscope/releases/tag/v4.0.0) 下载所需压缩包和 `SHA256SUMS.txt`。在 Mac 下载目录执行 `shasum -a 256 FlowScope-4.0.0-macos-arm64.zip`，将文件名换成实际下载的文件。与清单中该文件的完整校验值核对一致后再解压。

## Mac

需要 Apple Silicon、macOS 14+ 和 Python 3.10+。

Mac 版已完成 Developer ID 签名，正在等待 Apple 公证。当前可下载的 4.0.0 原版 ZIP 使用临时签名。公证及验证通过后，将在[发布页](https://github.com/budlion/flowscope/releases/tag/v4.0.0)提供新包。

1. 退出旧版。解压后双击 **Install.command**，将应用安装到当前用户的「应用程序」目录。旧版自动保留为带时间戳的备份。不需要管理员权限。
2. 按 ⌘K 打开对话选择器，在「全部来源」中选择工具，按项目和任务过滤。原生检查器也支持单独切换。
3. 默认只读扫描本机支持的会话与追踪记录，不需要提供 API 密钥或安装钩子。可从源码目录运行 `FLOWSCOPE_RUNTIME=claude python3 -I -B src/monitor.py` 只监控 Claude Code。将 claude 换成 codex 可只监控 Codex。

在 Mac 按 `⌘,` 填写服务器地址和端口，导入 `reader.json` 后测试并保存。本机已配置上报时，查看端必须另配查看密钥，仅显示服务器快照。详见[同步与托管页面](https://github.com/budlion/flowscope/blob/v4.0.0/docs/Sync.zh-CN.md)。仅安装 Mac 应用不会启动上报。若已创建服务，卸载前在原目录执行 `./flowscope service uninstall`，移除服务后可自行保留或清理配置和待传快照。

**可选**　若还希望在 Claude Code 里调用 FlowScope，安装应用后双击 **Install-Claude.command**。该脚本添加用户级 MCP 服务，所有 Claude Code 项目均可使用，仅展示 Claude 任务。已配置上报的电脑读取服务器快照，其他电脑读取本机日志。若只使用独立应用，请跳过。用 `claude mcp get flowscope` 检查连接，卸载时先运行 `claude mcp remove flowscope -s user`，再退出应用并移到废纸篓。

## iPhone 和 iPad

- **真机**需 iOS 或 iPadOS 17+。解压源码包，用 Xcode 16 或更高版本打开 `iPad/FlowScope.xcodeproj`。选择 FlowScope 目标，在 Signing & Capabilities 选自己的 Team，填写可用的唯一 Bundle Identifier，选择设备运行。
- **模拟器**可用 `FlowScope-4.0.0-ios-simulator-arm64.zip`。仅适用于 Apple Silicon Mac 上兼容的 iOS 模拟器。本次没有分发 TestFlight 或已签名的真机安装包。
- **手机浏览器**可直接打开托管页面，用查看密钥登录。应用另带离线演示。使用 HTTPS 或在手机、平板本机建立 SSH 隧道。详见[移动端说明](https://github.com/budlion/flowscope/blob/v4.0.0/iPad/README.md)。

## 隐私

请勿分享包含真实会话的截图或实时地址。项目筛选不是访问权限隔离。云端聊天和未保存到本机的会话不会出现。若系统拦截未公证下载，可用源码构建或使用 Web 模式。
