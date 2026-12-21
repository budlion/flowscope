# FlowScope

**看清一次 Codex 或 Claude Code 任务用了哪些 Agent，谁给谁派了工，结果何时返回。**

[English](README.md) · [下载最新版](https://github.com/budlion/flowscope/releases/latest) · [详细使用手册](docs/GUIDE.zh-CN.md) · [参与开发](CONTRIBUTING.md)

![使用模拟数据演示主 Agent 和三个子 Agent 的消息流](Preview.png)

## 快速体验

下载 [离线演示](https://github.com/budlion/flowscope/releases/latest/download/Demo.html)，用浏览器打开。演示包含虚构的搜索功能开发任务，不会读取本机日志。按空格回放，拖动画布平移，滚轮缩放。

## 本地安装

[下载 Mac 安装包](https://github.com/budlion/flowscope/releases/latest/download/FlowScope-2.2.0-macos-arm64.zip) · [安装和卸载说明](INSTALL.zh-CN.md)

解压后双击 **Install.command**。默认读取本机 Codex 与 Claude Code 两种来源。在左上角选择「全部来源」切换。查看本地日志无需 MCP。另附可选的 Install-Claude.command，供希望在 Claude Code 内调用 FlowScope 工具的用户安装。

## 连接真实任务

本机需要 Python 3.10 或更新版本，以及 Codex 或 Claude Code 保存的会话日志。Web 版只用 Python 标准库。

```sh
git clone https://github.com/budlion/flowscope.git
cd flowscope
python3 -I -B src/monitor.py
```

启动后自动打开浏览器，按 Control-C 停止服务。默认读取 `~/.codex` 和 `~/.claude/projects`，可通过 `CODEX_HOME`、`CLAUDE_CONFIG_DIR` 调整。默认显示全部项目，按本机工作目录动态生成筛选项。

| 入口 | 使用方式 |
| --- | --- |
| macOS | [下载 Apple Silicon 版](https://github.com/budlion/flowscope/releases/latest/download/FlowScope-2.2.0-macos-arm64.zip)。需要 macOS 14+ 和 Python 3.10+，提供 WebKit 画布及 SwiftUI 原生检查器 |
| Web | 执行上方命令，或在 Mac 双击 Web.command |
| Codex | 保留完整源码目录，执行 Install-Plugin.command。新开对话输入「使用 FlowScope 查看最新任务，项目选 all」。宿主需支持 MCP Apps 才能显示内嵌画布 |
| 远程 | 在已建立 SSH 信任的机器之间按[远程指南](docs/REMOTE.md)配置。默认不开公网端口 |

Mac 应用为本地临时签名，未经 Apple 公证。若系统拦截，可选择 Web 版或使用 Xcode 命令行工具在源码根目录执行 `./build.command`。

## 拟物与经典主题

默认显示拟物控制台。金属表盘显示上下文占用估计，指示灯反映节点状态。点击右上角「拟物」切换经典六边形视图。浏览器允许存储时会记住选择。动效遵循系统的「减少动态效果」设置。

点击画布空白处后，按 ← 或 → 逐事件回看，空格播放或暂停，Home 将图形缩放至窗口，Esc 取消选择。

## 看图与回放

1. 点左上角项目名，按会话、任务、目录搜索，或勾选「仅多 Agent」。
2. 沿箭头查看收发方向。紫色代表派工，绿色代表子节点发往上级，蓝色代表其他消息，金色表示工具调用。点击节点只看相关活动。
3. 在右侧展开消息，按「定位到此刻」跳到对应事件。时间轴按事件顺序排列，支持 1 至 8 倍速回放，点「跟随实时」恢复最新进度。

## 隐私与限制

采集器只读扫描会话。项目筛选不能限制访问权限。界面或 MCP 客户端可能看到其他项目的标题、路径与对话，请勿分享实时地址或真实日志。加密正文只标记状态。缺少日志、路径或任务 ID 时，图中可能缺少部分关系。[安全说明](SECURITY.md)

本项目基于 [DFearing/multi-agent-flow](https://github.com/DFearing/multi-agent-flow) 的部分画布代码独立开发，原始项目为 [Agent Flow](https://github.com/patoles/agent-flow)。按 [Apache 2.0](LICENSE) 开源，详见[上游改动清单](docs/UPSTREAM.md)。
