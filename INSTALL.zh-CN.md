# FlowScope 本地安装

需要 Apple Silicon、macOS 14+ 和 Python 3.10+。安装包是本机临时签名，未经 Apple 公证。

1. 退出旧版。解压后双击 **Install.command**，将应用安装到当前用户的「应用程序」目录。旧版自动保留为带时间戳的备份。不需要管理员权限。
2. 按 ⌘K 打开对话选择器，在「全部来源」中选 Claude Code 或 Codex，按项目和任务过滤。原生检查器也支持单独切换。
3. 默认只读扫描本机两个工具的会话，不需要提供 API 密钥或安装钩子。可从源码目录运行 `FLOWSCOPE_RUNTIME=claude python3 -I -B src/monitor.py` 只监控 Claude Code。将 claude 换成 codex 可只监控 Codex。

如需向服务器上报或直接查看其他设备，请参考[同步与托管页面](docs/Sync.zh-CN.md)。仅安装 Mac 应用不会启动上报。若已创建服务，卸载前在原目录执行 `./flowscope service uninstall`，移除服务后可自行保留或清理配置和待传快照。

**可选**　若还希望在 Claude Code 里调用 FlowScope，安装应用后双击 **Install-Claude.command**。该脚本添加用户级 MCP 服务，所有 Claude Code 项目均可使用，仅读取本机 Claude Code 日志。若只使用独立应用，请跳过。用 `claude mcp get flowscope` 检查连接，卸载时先运行 `claude mcp remove flowscope -s user`，再退出应用并移到废纸篓。

请勿分享包含真实会话的截图或实时地址。项目筛选不是访问权限隔离。云端聊天和未保存到本机的会话不会出现。若系统拦截未公证下载，可用源码构建或使用 Web 模式。
