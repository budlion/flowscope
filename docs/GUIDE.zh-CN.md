# FlowScope 2.5.0

[本地安装与 Claude Code 接入](../INSTALL.zh-CN.md)

中文 Codex 与 Claude Code 多 Agent 协作监控。默认显示全部项目，可按工作目录筛选。协作画布直接采用 [multi-agent-flow](https://github.com/DFearing/multi-agent-flow/tree/a574a10/web) 的部分 Canvas 渲染代码。改动和 Apache 2.0 许可证见 ui/NOTICE.txt 与 ui/vendor/LICENSE。截图为模拟数据。

![Web 演示](../Preview.png)

## 单画布总览

在「总览」中，最多四个近期任务共用一张画布和一条时间轴。每一簇都有自己的标题、执行来源和最新事件。点击字母或簇标题平移定位，再选「对话」查看单个任务。底部动态栏可以定位到最近的事件。总览优先保留切入时选中的任务，再按活动状态和最近更新时间补足。每簇最多展示 128 个节点和最近 120 条事件，截断时标注「节选」。同一个会话的不同轮次按任务分别显示。跨机先后顺序取决于设备时间，事件相邻并不表示存在因果关系。

蜂窝保持固定尺寸，只能平移。角色标签优先使用会话提供的类型，缺少类型时标注层级。绿色指示灯表示运行中，蓝色对勾表示完成，红色叉号表示失败。状态、上下文占用与工具名有变化时，所在行淡出再淡入。拖动时间轴直接显示目标事件。开启系统的「减少动态效果」可关闭过渡。

Mac 版使用原生工具栏和「总览 / 对话 / 检查器」分段控件。按 ⌘K 选对话，按 ⌥⌘I 开关活动记录。标题栏跟随系统，画布可单独切换瓷白或夜色。Web 版和 Codex 内嵌视图用顶部「总览 / 对话」切换。

## 设备接入

未配置同步时，默认只读本机 Codex 和 Claude Code 日志。需要跨设备时，使用[同步与托管 Web 部署指南](Sync.zh-CN.md)和[用户级上报服务](Service.md)。执行机可用 `./flowscope service start` 立即启动已配置的上报器，使用 `./flowscope service enable --now` 同时启用登录自启。仅查看本机时不用配置服务器。服务器网页只显示已上报的任务。Mac 按 `⌘,` 或在本地 Web 点「服务器连接」，填写域名或 IP 和端口，导入 `reader.json`，点击「测试连接」和「连接并保存」。同一台电脑配置了 `reporter.json` 时，查看端只使用服务器快照，断网不会回退到本机日志。仅独立查看机可用混合模式合并本机日志。

## 任务名称

发送元数据前，上报端会自动生成如 `Claude · 05-21 09:30 · 3f8b61` 的任务名。打开对话选择器，点任务旁的铅笔，也可以点单个对话标题旁的铅笔。最多输入 64 个字符，点「恢复默认」撤销改名。本机别名只写入配置目录。共享改名需要服务器开启 `--allow-renaming`，此时所有查看者都可以改名，后续上报不会覆盖修改。

## 先看演示

双击 Demo.html 可离线体验两组共 12 个模拟 Agent 的协作过程，不连接日志。点击下方播放键回放，空格暂停，速度可选 1× 到 8×。实际会话请使用下面的入口。演示中的人物、消息、工具和占用率均为示例。

## 选择入口

- **Mac 原生**　双击 FlowScope.app。Apple Silicon、macOS 14 或更新版本，采用 SwiftUI 原生窗口、WebKit 协作画布、SwiftUI 原生检查器和本机 Python 3。工具栏可切换总览、对话和检查器。检查器有独立的任务选择。开发构建在本机临时签名，未经 Apple 公证。原生窗口右上角的指南针按钮打开同一采集器的 Web 视图，关闭窗口会结束该服务。
- **iPhone 和 iPad**　打开 [iOS 应用](../iPad/README.md)，可先试用离线演示。查看实时数据时，填写 HTTPS 域名和端口，点击「连接服务器」，用查看密钥登录。若通过 SSH 隧道访问，需要在手机或平板上单独建立本地转发。移动浏览器也能直接登录托管页面。
- **Web**　双击 Web.command，或在项目目录执行 `python3 -I -B src/monitor.py`。保留终端窗口，按 Control-C 退出。访问地址带随机路径，只在本机有效，不要分享。蜂窝节点保持默认大小。可拖拽、滚轮或触控板平移，按住 Shift 滚轮横移。
- **Codex 插件**　保留完整目录，双击 Install-Plugin.command。它会把当前文件夹添加到 Codex 本地插件市场并安装 flowscope@flowscope-local，需要已安装 Codex CLI 和 Python 3。重新打开 Codex，在新对话输入「使用 FlowScope 查看最新任务的协作图」。支持 MCP Apps 的宿主可显示交互图，其他宿主可读取任务摘要，完整交互界面可用 Web.command 打开。插件使用当前 Codex CLI 的本地市场缓存路径，不要修改市场名、插件名和版本号。卸载可运行 `codex plugin remove flowscope@flowscope-local`。
- **构建**　安装 Xcode 命令行工具后运行 build.command。采集器和 Web 无需 npm 和 pip。修改 ui/page.html、ui/flow.js、src/monitor.py 或 src/bridge.js 后在根目录运行以下命令重新打包界面、演示和原生版，再更新插件。开发时需要 Node 和 TypeScript，运行发行版不需要。

```sh
NODE_PATH="$(npm root -g)" node ui/build.cjs
python3 ui/demo.py
./build.command
```

如旧版市场仍指向 1.0 目录，先用 codex plugin remove flowscope@flowscope-local 和 codex plugin marketplace remove flowscope-local 移除旧注册，再安装新版本。

## 阅读协作图

手机和平板可单指拖动画布、点击蜂窝查看活动、拖动时间轴回放。窄屏时活动面板覆盖画布，点工具栏的「活动面板」可收起。部分工具会根据屏幕尺寸隐藏。

默认「瓷白」主题使用暖白六边形蜂窝节点和玻璃珠，宽屏时可从右上角切换「夜色」。按系统的「减少动态效果」偏好关闭动画。

- 实时收到新消息时，光点沿箭头移动。工具调用和本地进展会在节点周围产生波纹。只有演示会循环展示模拟消息。
- 点击「暂停实时」冻结画面，点击「跟随实时」接收最新快照。播放键从头回放，播放中再次点击即可暂停。拖动时间轴或用左右键逐条查看。回放按事件顺序推进，速度与原任务耗时无关。
- 点击六边形底部的减号折叠分支。折叠后跨分支通信汇总到可见祖先。左下角「定位 Agent」按完整路径展开和居中，Home 回到主 Agent。点击节点筛选记录，点击工具行查看最近一次调用。百分比是最近一次上下文占用估计。
- 紫色代表派工，蓝色代表消息，绿色代表回传，橙色代表工具。实线显示父子关系，虚线显示其他方向的通信。反向通信单独计数。

本地约每秒增量检查 JSONL，Web 和原生约每 1.1 秒取一次更新，插件约 2.5 秒。实际延迟还取决于日志落盘和宿主权限。运行中超过五分钟无活动显示静默。工具计数为调用次数，不代表成功次数。内容最多展示 1600 字符。加密消息只显示可见的元数据，不解密，也不猜测正文。只统计能从记录中识别的关系。不同 Codex 版本的日志结构可能不同，缺少 root_turn_id 或 agent_path 的旧会话可能无法完整关联。

## SSH 远程直读

**在这台 Mac 上看。** 另一台设备通过 Codex Remote 控制这台 Mac 时，只要任务在这台 Mac 上执行，且当前用户能读取相应会话日志，本机 FlowScope 就能像查看本地任务一样显示 Agent。日志不一定包含控制端的设备身份。

**在另一台电脑上看。** 在查看端解压源码包，运行 Remote.command 指向执行任务的 Mac。需要在查看端的 Codex 中看图时，再用 Install-Plugin.command 安装插件并重启 Codex。仅登录同一账号不会为 FlowScope 选择远程数据源。SSH 直读模式每次选择一台主机，切换前请确认查看端有权读取该来源的会话。

未配置上报的查看机可以使用 SSH 直读。Mac、本地 Web、Codex 插件三种入口共享 SSH 选择，如使用过旧版，请重新运行 Remote.command 部署新版。使用远端用户的 ~/.codex/sessions 和 session_index.jsonl。需要远端 Python 3、SSH 公钥登录和已经核实过的主机密钥。可先在终端验证 ssh 别名。远端机器须能直接读取对应 Codex 日志，不会自动获取托管云环境的会话。

1. 运行 Remote.command，输入已配置的 SSH 别名或 user@host。脚本将采集和界面文件复制到远端 ~/FlowScope-v2.5.0/src，不上传本地日志，不覆盖内容不同的文件。
2. 重启应用、Web 服务或 Codex。采集器经 SSH 标准输入输出传输数据，不开放公网端口。配置保存在 ~/.config/flowscope/ssh-host。Mac 应用若无法使用 SSH 密钥，请检查 SSH Agent 和 ~/.ssh/config。
3. 再运行 Remote.command 并直接回车，重启后恢复本地。远端脚本保留。只想临时连接已部署的主机，可运行 `FLOWSCOPE_SSH=myhost python3 -I -B src/monitor.py`。

### 可选的远程 MCP HTTP 接口

已有 SSH 模式时无需启动。若客户端要求 Streamable HTTP，可在远端设置一个独立的高强度随机环境变量 FLOWSCOPE_TOKEN（至少 32 个字符），在远端运行 `python3 -I -B ~/FlowScope-v2.5.0/src/remote_mcp.py`。服务只监听 127.0.0.1:8767，客户端通过 `ssh -N -L 127.0.0.1:8767:127.0.0.1:8767 myhost` 转发。在客户端设置同一环境变量后运行以下命令。不要将令牌写入共享代码或聊天记录。

```sh
codex mcp add flowscope-http --url http://127.0.0.1:8767/mcp --bearer-token-env-var FLOWSCOPE_TOKEN
```

只选一个 MCP 入口即可。HTTP 方案面向可建立隧道的客户端，不包含公网托管、OAuth 或 ChatGPT 目录发布。

## 数据范围

同时读取 CLAUDE_CONFIG_DIR（默认 ~/.claude）中的 projects 会话目录。只读扫描 CODEX_HOME（默认 ~/.codex）下的会话和索引。项目筛选只影响显示，不是访问控制。插件或远程 MCP 客户端拥有读取其他会话摘要和展示数据的能力，请仅连接自己信任的宿主。界面可能显示本地路径、任务文本、助手进展等敏感信息，基础遮盖不能保证清除全部秘密。不要共享实时地址、令牌或未经检查的截图。包内不含私人会话。
