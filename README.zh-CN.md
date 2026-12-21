# FlowScope

**看清一次 Codex 或 Claude Code 任务用了哪些 Agent，谁给谁派了工，结果何时返回。**

[English](README.md) · [下载最新版](https://github.com/budlion/flowscope/releases/latest) · [详细使用手册](docs/GUIDE.zh-CN.md) · [参与开发](CONTRIBUTING.md)

![使用模拟数据演示三层八个 Agent 的消息流](Motion.gif)

## 快速体验

下载 [离线演示](https://github.com/budlion/flowscope/releases/latest/download/Demo.html)，用浏览器打开。演示包含虚构的搜索与音频预览开发任务，不会读取本机日志。按空格回放，拖动或滚动画布平移，按住 Shift 滚轮横移。蜂窝节点始终保持默认尺寸。

## 单画布总览

在「总览」中，最多四个近期任务共用一张画布和一条时间轴。每一簇都有自己的标题、执行来源和最新事件。点击字母或簇标题平移定位，再选「对话」查看单个任务。底部动态栏可以定位到最近的事件。总览优先保留切入时选中的任务，再按活动状态和最近更新时间补足。每簇最多展示 128 个节点和最近 120 条事件，截断时标注「节选」。同一个会话的不同轮次按任务分别显示。跨机先后顺序取决于设备时间，事件相邻并不表示存在因果关系。

蜂窝保持固定尺寸，只能平移。角色标签优先使用会话提供的类型，缺少类型时标注层级。绿色指示灯表示运行中，蓝色对勾表示完成，红色叉号表示失败。状态、上下文占用与工具名有变化时，所在行淡出再淡入。拖动时间轴直接显示目标事件。开启系统的「减少动态效果」可关闭过渡。

Mac 版使用原生工具栏和「总览 / 对话 / 检查器」分段控件。按 ⌘K 选对话，按 ⌥⌘I 开关活动记录。标题栏跟随系统，画布可单独切换瓷白或夜色。Web 版和 Codex 内嵌视图用顶部「总览 / 对话」切换。

## 设备接入

默认只读本机 Codex 和 Claude Code 日志。需要跨设备时，使用[同步与托管 Web 部署指南](docs/Sync.zh-CN.md)和[用户级上报服务](docs/Service.md)。执行机可用 `./flowscope service start` 立即启动已配置的上报器，使用 `./flowscope service enable --now` 同时启用登录自启。仅查看本机时不用配置服务器。服务器网页只显示已上报的任务，查看端的混合模式另可直接读取本地日志。

## 本地安装

[下载 Mac 安装包](https://github.com/budlion/flowscope/releases/latest/download/FlowScope-2.4.0-macos-arm64.zip) · [安装和卸载说明](INSTALL.zh-CN.md)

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
| macOS | [下载 Apple Silicon 版](https://github.com/budlion/flowscope/releases/latest/download/FlowScope-2.4.0-macos-arm64.zip)。需要 macOS 14+ 和 Python 3.10+，提供 WebKit 画布及 SwiftUI 原生检查器 |
| Web | 执行上方命令，或在 Mac 双击 Web.command |
| Codex | 保留完整源码目录，执行 Install-Plugin.command。新开对话输入「使用 FlowScope 查看最新任务，项目选 all」。宿主需支持 MCP Apps 才能显示内嵌画布 |
| 远程 | 在已建立 SSH 信任的机器之间按[远程指南](docs/REMOTE.md)配置。默认不开公网端口 |

Mac 应用为本地临时签名，未经 Apple 公证。若系统拦截，可选择 Web 版或使用 Xcode 命令行工具在源码根目录执行 `./build.command`。

## 画布与回放

Mac 使用系统统一工具栏。原生检查器仅在打开时轮询数据。

默认「瓷白」主题使用暖白六边形蜂窝节点和玻璃珠，点击右上角可切换「夜色」。按系统的「减少动态效果」偏好关闭动画。

- 实时收到新消息时，光点沿箭头移动。工具调用和本地进展会在节点周围产生波纹。只有演示会循环展示模拟消息。
- 点击「暂停实时」冻结画面，点击「跟随实时」接收最新快照。播放键从头回放，播放中再次点击即可暂停。拖动时间轴或用左右键逐条查看。回放按事件顺序推进，速度与原任务耗时无关。
- 点击六边形底部的减号折叠分支。折叠后跨分支通信汇总到可见祖先。左下角「定位 Agent」按完整路径展开和居中，Home 回到主 Agent。点击节点筛选记录，点击工具行查看最近一次调用。百分比是最近一次上下文占用估计。
- 紫色代表派工，蓝色代表消息，绿色代表回传，橙色代表工具。实线显示父子关系，虚线显示其他方向的通信。反向通信单独计数。

开发者可查看[多 Agent 协作指南](docs/Agent-Workflow.zh-CN.md)。仓库为 Codex 和 Claude Code 提供 15 个角色、5 条工作流程和 4 种工作模式。角色配置不会自动启动 Agent。

点击画布空白处后，按 ← 或 → 逐事件回看，空格播放或暂停，Home 将主 Agent 移至画布中央，Esc 取消选择。

## 看图与回放

1. 点左上角项目名，按会话、任务、目录搜索，或勾选「仅多 Agent」。
2. 沿箭头查看收发方向。紫色代表派工，绿色代表子节点发往上级，蓝色代表其他消息，金色表示工具调用。点击节点只看相关活动。
3. 在右侧展开消息，按「定位到此刻」跳到对应事件。时间轴按事件顺序排列，支持 1 至 8 倍速回放，点「跟随实时」恢复最新进度。

## 隐私与限制

采集器只读扫描会话。项目筛选不能限制访问权限。界面或 MCP 客户端可能看到其他项目的标题、路径与对话，请勿分享实时地址或真实日志。加密正文只标记状态。缺少日志、路径或任务 ID 时，图中可能缺少部分关系。[安全说明](SECURITY.md)

本项目基于 [DFearing/multi-agent-flow](https://github.com/DFearing/multi-agent-flow) 的部分画布代码独立开发，原始项目为 [Agent Flow](https://github.com/patoles/agent-flow)。按 [Apache 2.0](LICENSE) 开源，详见[上游改动清单](docs/UPSTREAM.md)。
