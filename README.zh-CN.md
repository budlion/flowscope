# RelayComb

**[团队工作台 · Mac Beta 3](https://github.com/budlion/relaycomb/releases/tag/v6.0.0-beta.3)** · [体验离线示例](docs/Team.md)，或在源码目录执行 `./relaycomb team --project .`。调用 Claude Code 和 Antigravity 要单独开启并指定次数上限。Mac 预览中可随时切换至原监控。在常驻对话框直接 @节点、角色或成员。支持中文与系统听写、项目检查、角色库和经验复核。两台 Mac 可通过可信 SSH 主机或独立 TLS 中继协作。

**[下载 Android 正式版](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-android.apk)** · [自动更新](android/README.md#自动更新) · [扫码登录](android/README.md#扫码登录) · [离线体验折叠屏](https://github.com/budlion/relaycomb/releases/download/v5.9.0/Foldable.html)。展开后原画布延伸到内屏，保留当前任务和回放位置。

**Android 5.6.0 及更早版本请先手动覆盖安装一次 5.9.0，无需卸载。**

**5.9.0** · [改动记录](CHANGELOG.md#590)。点「定位节点」，用名称或工具搜索，按状态筛选。方向键浏览，回车定位并查看交互，Esc 退出。折叠分支也能查到，回放时只查当前时刻已出现的节点。[在手机或平板上测量交互](CONTRIBUTING.md#offline-device-probe)。

在上报机运行[本机索引](docs/Service.md)可查看实时窗口之外的任务。在「协作中心 → 复盘」中可按需加载历史指标。

大图回放复用蜂窝位置和连线路径。拖动时间轴时，节点状态和回传记录跟随当前时刻。

上报端优先选择活跃任务，再补充各项目与近期任务。查看 [上报性能与兼容性](docs/Service.md) 或运行 `relaycomb service status`。

**分发** · [macOS、iPhone 与 iPad 的 TestFlight 渠道](macOS/README.md#中文) · [历史与关键路径](docs/Operations.zh-CN.md) · [跨工具追踪](docs/Harness.zh-CN.md) · [移动端通知](docs/Push.zh-CN.md)

打开 `Demo.html` 即可看到发言节点旁的会话气泡。悬停或轻点蜂窝可回看最近的消息。进入「协作中心 → 复盘」，选择「开发」对比模拟任务。点击关键路径上的节点可回放交接时刻。

**[5.9.0 源码](CHANGELOG.md#590)** · [配对与升级](docs/Pairing.zh-CN.md) · [下载 5.9.0](https://github.com/budlion/relaycomb/releases/tag/v5.9.0) · [旧版 5.6.0](https://github.com/budlion/relaycomb/releases/tag/v5.6.0)

[协作中心](docs/Operations.zh-CN.md) · [移动端推送](docs/Push.zh-CN.md)

首次安装 RelayComb 时，请先[手动安装 Mac 公证版](INSTALL.zh-CN.md#mac)。升级服务器或重新配对前请阅读[迁移指南](docs/Migration.zh-CN.md)。

进入「… → 协作中心」查看待处理事项、效能、工程交付、设备和跨设备接力。轻点蜂窝进入聚光，底部可展开多轨回放。Mac 菜单栏可以跟踪任务，iPhone 可手动开启实时活动，iPad 支持跟随、节能和 Pencil 定位。工程证据共享、系统通知和服务器推送需要单独开启。

**追踪一个任务里 Agent 和工具之间的调用，查看谁发起、谁已返回、谁还在等待。**

[跨工具接入指南](docs/Harness.zh-CN.md)介绍了跨工具调用图、19 个具名来源、自定义接入和可选额度提醒。可按来源选择原生日志、导入事件流或主动追踪。[下载跨工具离线演示](https://github.com/budlion/relaycomb/releases/download/v5.9.0/Harness.html)，打开后可直接回放。

[English](README.md) · [下载最新版](https://github.com/budlion/relaycomb/releases/tag/v5.9.0) · [详细使用手册](docs/GUIDE.zh-CN.md) · [参与开发](CONTRIBUTING.md)

在电脑上直接读取本地会话，或连接私有服务器，从 Mac、iPhone、iPad 和浏览器查看多台设备的实时协作图。下面的预览使用模拟数据。

![使用模拟数据演示三层八个 Agent 的消息流](Motion.gif)

## 快速体验

下载 [离线演示](https://github.com/budlion/relaycomb/releases/download/v5.9.0/Demo.html)，用浏览器打开。演示包含虚构的搜索与音频预览开发任务，不会读取本机日志。按空格回放，拖动或滚动画布平移，按住 Shift 滚轮横移。蜂窝节点始终保持默认尺寸。

## 我离开之后

点顶部波形图标打开「回顾」。点标题选择任务，点「…」可切换视图、显示活动面板或更换画布外观。离开前可以点「标记看到这里」，回来后选「上次标记之后」。也可以直接看最近 15 分钟、30 分钟、1 小时或 4 小时。

- **近期变化**按任务汇总，优先显示失败和中断。点一条变化，沿派工和回传逐条回放，点「返回实时」继续跟踪。
- **我的关注**里点星标。实时画布在前台时，当前可见任务的失败、中断、回传和完成会在应用内提醒。
- **交付核对**里选择任务，查看各分支最近一次派工和回传。可关联设计、开发、测试等环节，勾选「我已查看」。有新回传时需要重新核对。

回顾仅使用画布已加载的记录。标记和关注保存在当前浏览器，原生应用和嵌入视图按当前会话使用。选择「常驻」可收起工具栏，锁定一个任务，点底部异常提示逐个定位。[iPad 客户端](iPad/README.md)的「常驻亮屏」还能在前台保持亮屏。

### 跟进一批派工

打开主控节点，点「等这批回传」。默认勾选尚未回传的直接分支，锁定后新加入的分支不计入。回传必须指向直接上级。重复派工、节选记录和过期快照需要核对。点进度可定位分支或回放事件。批次只在当前窗口有效。切换任务或刷新后清除。前台的等待确认和全部回传提示音可分别开启，默认关闭。

「回顾」优先列出最多两项待确认、失败或中断，可展开其余项。连续失败线索要求同一上级下的同一工具在 15 分钟内先后失败至少三次，相邻间隔不超过 5 分钟。缺少逐次用量时只显示失败事实。「交付核对 → 决策与模板」支持选择回传、预览固定词表摘要并手填取舍。只有明确验收后才能提取分工。模板仅保存预设角色、工具、依赖序号和检查项，不保存正文，也不会发起任务。

## 单画布总览

在「总览」中，最多四个近期任务共用一张画布和一条时间轴。每一簇都有自己的标题、执行来源和最新事件。点击字母或簇标题平移定位，再选「对话」查看单个任务。底部动态栏可以定位到最近的事件。总览优先保留切入时选中的任务，再按活动状态和最近更新时间补足。每簇最多展示 128 个节点和 120 条事件，截断时标注「节选」，并预留部分名额给跨工具调用、分工和各节点的近期进展。同一个会话的不同轮次按任务分别显示。跨机先后顺序取决于设备时间，事件相邻并不表示存在因果关系。

主控比子节点大一档。对话视图中两者分别约为 142 × 164 和 104 × 120 像素，总览中约为 87 × 100 和 66 × 76 像素。新增成员、选中与回放都不会缩放蜂窝，拖动画布即可平移。节点中央显示执行工具图标。子会话沿用所属工具，跨工具调用使用被调用方的图标，缺少图标时显示缩写。悬停或轻点节点即可查看完整名称、状态、分工和当前播放位置的进展，还能定位、折叠或展开分支，或点「查看详情」。按 Esc 或点空白处收起提示框。画布获得焦点后按回车，可打开选中节点或当前任务主节点的提示框。

实时和回放中，空间足够时，新消息会短暂显示在发言节点旁。派工显示在接收节点旁。气泡约 3 秒后淡出，悬停或轻点蜂窝可回看最近的收发内容。快速回放会合并连续更新。上报端只分享摘要时，气泡会标注「摘要」。工具输出、未共享正文和投屏看板不会触发自动预览。

点「待确认」逐个检查需要回应的节点，点「已回传」按时间从近到远定位已向上级返回的节点。计数包含折叠分支，随回放位置变化。子任务自行完成不会计入回传，收到回传也不代表已验收。点对话左上方的工具图标可展开状态与统计。

待确认使用琥珀色和手掌，已回传使用青绿对勾。消息沿连线短暂高亮一次，密集事件合并高亮，记录仍逐条保留。窄屏或密集蜂窝的摘要优先停在底部。拖动时间轴或开启「减少动态效果」时直接更新。

Mac 版使用原生工具栏和「总览 / 对话 / 检查器」分段控件。按 ⌘K 选对话，按 ⌥⌘I 开关活动记录。标题栏跟随系统，画布可单独切换瓷白或夜色。Web 版和 Codex 内嵌视图用顶部「总览 / 对话」切换，窄屏下到「…」里切换。

## 设备接入

[同步与托管 Web 部署指南](docs/Sync.zh-CN.md) · [用户级上报服务](docs/Service.md) · [iPhone 和 iPad 使用指南](iPad/README.md)

1. 在运行 Codex 或 Claude Code 的电脑配置上报端，执行 `./relaycomb service enable --now`，立即启动并启用登录自启。默认上报元数据，不含提示词和工作目录路径。
2. 在 Mac 按 `⌘,` 或在本地 Web 工具栏点「… → 设备配对与同步」，核对地址后连接。新设备输入管理端提供的配对码，旧凭据在高级设置内导入。配置了 `reporter.json` 的电脑只显示服务器快照，断网也不会回退到本机日志。独立查看机可用 `./relaycomb client hybrid` 合并本机与远端任务。
3. 在 iPhone 和 iPad 上可以体验内置离线演示，也可以连接托管网页查看实时状态和回放。可直连 HTTPS，也可在手机或平板本机建立 SSH 隧道。应用不扫描设备上的会话。也可以直接在手机浏览器打开托管网页，使用触控操作。

### 任务命名

**设备间共享设置**　在 Mac 服务器设置或 iPhone、iPad 连接页选择「保存到 iCloud 云盘」，再在其他设备选择「关联云盘配置」打开同一份 `RelayComb.json`。只共享 HTTPS 地址和端口，各设备单独配对。更改地址后，选择「同步到已关联文件」并确认。

**实时动态**　Codex 和 Claude 分别显示来源图标。本地查看会保留 Claude 子 Agent 的明确名称。上报端只共享从角色、名称和 Claude 派工说明中识别的预设职责名，如「服务端开发」「测试验证」。仅同步元数据时，节点可显示工具调用次数。同类成员从第二位起追加序号，角色和状态单独显示。在持续查看的任务中有新成员加入时，点击通知可定位。回放期间只接收实时加入提醒，历史节点不会触发提醒。

**可选短摘要**　在上报端配置 `--summaries` 后，本机只提取动作和主题，例如「修复 · 移动端、界面」。没有匹配的内容会省略。原文、命令和工具输出都不进摘要。[配置步骤](docs/Sync.zh-CN.md)

上报端在发送元数据前按运行时、开始时间和短标识给任务命名，例如 `Codex · 05-21 09:30 · 3f8b61`。打开对话选择器，点任务旁的铅笔即可改名，也可以点「恢复默认」。本机别名只保存在本机。管理员在服务器开启 `--allow-renaming` 后，所有查看者都能修改共享名称，下次上报会保留改名结果。[命名与权限](docs/Sync.zh-CN.md#4c-修改任务名)

## 本地安装

[下载已公证的 Mac 版](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-macos-arm64-notarized.dmg) · [下载源码](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-source.zip) · [安装和卸载说明](INSTALL.zh-CN.md)

退出旧版，解压后将 **RelayComb.app** 拖入 `~/Applications`，再打开应用。未配置同步时，默认读取本机 Codex 与 Claude Code 两种来源。在左上角选择「全部来源」切换。查看本地日志无需 MCP。如需在 Claude Code 中调用 RelayComb 工具，可运行源码包中的 `Install-Claude.command`。

## 连接真实任务

本机需要 Python 3.10 或更新版本，以及支持的会话日志、导入文件或追踪记录。DSH 压缩会话需要 Python 3.14 或更新版本。Web 版只用 Python 标准库。

```sh
git clone https://github.com/budlion/relaycomb.git
cd relaycomb
python3 -I -B src/monitor.py
```

启动后自动打开浏览器，按 Control-C 停止服务。默认读取 `~/.codex` 和 `~/.claude/projects`，可通过 `CODEX_HOME`、`CLAUDE_CONFIG_DIR` 调整。默认显示全部项目，按本机工作目录动态生成筛选项。

| 入口 | 使用方式 |
| --- | --- |
| macOS | [下载 Apple Silicon 版](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-macos-arm64-notarized.dmg)。需要 macOS 14+ 和 Python 3.10+，提供 WebKit 画布及 SwiftUI 原生检查器 |
| Android 8.0 及以上 | [签名 APK](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-android.apk) · [连接与离线使用](android/README.md#中文) |
| iPhone 和 iPad | [真机构建步骤](iPad/README.md) · [Apple Silicon 模拟器包](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-ios-simulator-arm64.zip)。需 iOS 或 iPadOS 17+，SwiftUI 连接页和 WebKit 画布，真机需用 Xcode 签名 |
| Web | 执行上方命令，或在 Mac 双击 Web.command |
| Codex | 保留完整源码目录，执行 Install-Plugin.command。新开对话输入「使用 RelayComb 查看最新任务，项目选 all」。宿主需支持 MCP Apps 才能显示内嵌画布 |
| 远程 | 在已建立 SSH 信任的机器之间按[远程指南](docs/REMOTE.md)配置。默认不开公网端口 |

上方 Mac 下载提供 Developer ID 签名的应用，已通过 Apple 公证并装订票据。[下载 SHA-256 校验文件](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-macos-arm64-notarized.dmg.sha256)。从源码运行 `./build.command` 仍使用本机临时签名。

## 画布与回放

在手机或平板上，单指拖动画布平移，轻点蜂窝后选「查看详情」打开记录，拖动时间轴回放。蜂窝大小保持不变。窄屏时活动面板会覆盖画布，点「… → 收起活动面板」即可关闭。

Mac 使用系统统一工具栏。原生检查器仅在打开时轮询数据。

默认「瓷白」主题使用暖白六边形蜂窝节点和玻璃珠，宽屏时可从右上角切换「夜色」。按系统的「减少动态效果」偏好关闭动画。

- 实时和回放中，交接沿箭头渐亮、渐隐。同一路径的密集消息合并高亮，工具调用只轻微点亮蜂窝内沿。只有演示会循环展示模拟消息。
- 点击「暂停实时」冻结画面，点击「跟随实时」接收最新快照。播放键从头回放，播放中再次点击即可暂停。拖动时间轴或用左右键逐条查看。回放按事件顺序推进，速度与原任务耗时无关。
- 在对话视图中，也可点击蜂窝底部的减号折叠分支。折叠后跨分支通信汇总到可见祖先。左下角「定位 Agent」按完整路径展开和居中，Home 回到主 Agent。选中节点后点「查看详情」筛选记录，点击工具行查看最近一次调用。百分比是最近一次上下文占用估计。
- 紫色代表派工，蓝色代表消息，绿色代表回传，橙色代表工具。实线显示父子关系，虚线显示其他方向的通信。反向通信单独计数。

开发者可查看[多 Agent 协作指南](docs/Agent-Workflow.zh-CN.md)。仓库为 Codex 和 Claude Code 提供 15 个角色、5 条工作流程和 4 种工作模式。角色配置不会自动启动 Agent。

点击画布空白处后，按 ← 或 → 逐事件回看，空格播放或暂停，Home 将主 Agent 移至画布中央，Esc 取消选择。

## 查看记录

1. 点左上角项目名，按会话、任务、目录搜索，或勾选「仅多 Agent」。
2. 沿箭头查看收发方向。紫色代表派工，绿色代表子节点发往上级，蓝色代表其他消息，金色表示工具调用。选中节点后点「查看详情」只看相关活动。
3. 在右侧展开消息，按「定位到此刻」跳到对应事件。时间轴按事件顺序排列，支持 1 至 8 倍速回放，点「跟随实时」恢复最新进度。

## 隐私与限制

采集器只读扫描会话。项目筛选不能限制访问权限。界面或 MCP 客户端可能看到其他项目的标题、路径与对话，请勿分享实时地址或真实日志。加密正文只标记状态。缺少日志、路径或任务 ID 时，图中可能缺少部分关系。[安全说明](SECURITY.md)

本项目基于 [DFearing/multi-agent-flow](https://github.com/DFearing/multi-agent-flow) 的部分画布代码独立开发，原始项目为 [Agent Flow](https://github.com/patoles/agent-flow)。按 [Apache 2.0](LICENSE) 开源，详见[上游改动清单](docs/UPSTREAM.md)。
