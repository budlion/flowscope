# 团队工作台 · 6.0.0 Beta 1

[English](#english)

适合在一台机器上协调同一个 Git 项目的多条需求。超级节点负责派工和转达，图上的连线表示工作之间的交付关系。工作台可用独立 Mac 测试版或从源码启动。5.9.0 客户端、上报服务、远程网页和 MCP 插件没有执行入口。

## 从 Mac 测试版开始

适用于 Apple 芯片 Mac、macOS 14 及以上。需已安装 Git、Python 3（建议 3.10 及以上）。打开 [Beta 1 安装盘](https://github.com/budlion/relaycomb/releases/tag/v6.0.0-beta.1)，将 **RelayComb Team Preview** 拖入「应用程序」。可与 RelayComb 5.9.0 共存，手动更新。

1. 启动后进入「离线示例 · 书架」。两条需求会分别收到模拟的产品与设计回复。先批准其中一项，观察它的技术交接和两个开发节点，再切回另一项。可尝试代问、讨论及组装示例补丁。回复和补丁均为预设示例，退出或切换项目后重置。
2. 点击「打开项目」选择有提交的可信 Git 根目录。工具执行默认关闭。在「编排」试跑复核顺序，或用加号登记需求。工作台与源码模式共用本机项目记录，同一项目同时只能打开一次。
3. 需要真实调用时，先确认所选材料允许对外分享，保存未提交的输入，再点「开启调用」。设置本次上限并确认，重新打开会话后手动领取。请先阅读下方数据范围。关闭窗口会停止本机服务，重新打开默认回到示例。移除测试应用后，本地项目记录仍会保留。

## 先试工作法

需要 macOS 或 Linux、Python 3.10 及以上、Git 和现代浏览器。macOS 可以双击 [Team.command](../Team.command)，输入项目绝对路径，在调用次数处回车。也可在 RelayComb 源码根目录运行以下命令。`.` 表示当前项目，可以换成另一个有提交记录的 Git 仓库根目录。

```sh
./relaycomb team --project .
```

1. 在「编排」输入「设计和质量并行复核」，点「核对并试跑」。这一步只在本机计算依赖关系。确认设为默认后，新需求才能使用该版本。在途需求保留登记时的工作法。
2. 点「新建需求」，填写目标和分行验收要求。比如给任务数加上单位，要求「零条时显示 0 项」「数字和单位保持在同一行」。核心和界面可分别填 `count.py`、`index.html`。可以选择计划新建的文件。
3. 在图上点角色查看进度，点连线查看交接材料。窄窗口可平移查看其余部分。点顶部「记忆」核对消息、启动记录和决定。默认关闭工具，能登记、检查和试跑。关闭浏览器不会停机，按终端的 Control-C 退出。

## 明确开启执行

先在本机配置并登录 `claude` 和 `agy`。仅在允许将指定项目材料交给这两个工具时执行。每次启动独立计数，下面的 12 表示最多领取 12 次调用，包含失败与中途取消的尝试。它不限制 token 或金额。

```sh
./relaycomb team --project /absolute/path/to/project --execute --max-calls 12
```

| 使用时机 | 可观察的结果 |
| --- | --- |
| 手动领取，或为单条需求开启自动领取 | 产品经理形成场景，设计师提交交互方案。超级节点汇集两份材料，等待你批准或退回。 |
| 批准后 | 技术负责人确定接口。核心开发与界面交接可以并行。界面须先回传匹配的要求、设计及接口签收记录。签收表示材料匹配，无法证明模型已经理解。 |
| 要调整方向 | 通过超级节点代问单个角色或召集讨论。前者带上该角色同需求同版最近六条代问回复，后者按成员顺序共享本场已有回复。每人占一次调用。讨论不会改写执行范围。 |
| 接口确认后、集成前临时改需求 | 可将答复转为提案，或点「提出变更」。原工作继续，集成暂缓。核对接口影响和新交互稿后可以搁置，或结束受影响的旧工作再批准。只有兼容且明确选择沿用时才保留核心，界面始终重新签收。 |
| 两路都返回 | 点「组装候选补丁」。在临时目录对所选原文件运行 `git apply --check`。下载后先检查差异，再在隔离工作树上应用和测试。原仓库保持不变。 |
| 质量验收与设计复核 | 两项绑定相同候选。工具意见仅供参考。需由操作者记录不同复核人的真实姓名或标识及证据，身份未经过独立认证。退回时单列要转给开发工具的指令，返工以该路上次结果为起点，旧补丁可从近期记录下载。新候选重新验收。 |
| 记录发布决定 | 只保留决定。没有执行仓库代码、自动合并、发布或部署操作。 |

## 运行与数据范围

- 每个项目一次运行一个主机。角色的收件记录和工作状态保存在本机。主机存活时等待任务，空闲不调用模型。两个研发席位分别使用 Claude Code（`claude-fable-5-2`、high）和 Antigravity CLI。另有各一个讨论和变更核对席位，最多并发四次调用。同一工具可能同时参与不同类型的工作。
- 仅支持两种复核顺序。默认「质量通过后设计复核」，可选「设计和质量并行复核」。不支持任意脚本或任意工作流。自动领取停在方案批准、集成和人工验收等节点。工具调用最长约五分钟。停止后可手动重试。重启后自动领取关闭，排队工作暂停。中断时未核实的进程保留席位，先在主机确认已结束，再从「记忆」核实释放。
- 每路选择 1–10 个互不重叠的相对路径。读取登记时的 Git 提交，全部已选 UTF-8 文本合计最多 48,000 字节。忽略未提交修改，拒绝覆盖未跟踪文件。若 HEAD 已变，恢复原基线或另建需求。两项需求的补丁可能冲突，应用前应逐份检查。
- 目标、验收要求和已交付的方案会进入相关工具的上下文。开发阶段传递该路文件，复核工具可看到两路集成差异。只选已确认可分享的文件，避免把凭据、私有内容写进问题或交接材料。工具从临时目录运行，沿用本机登录和服务商的数据处理设置。临时目录和提示词无法提供操作系统级隔离，只在可信环境使用。
- SQLite 在 `~/.config/relaycomb/teams/<项目路径摘要>/team.sqlite3`，支持 `RELAYCOMB_CONFIG_DIR`。本地明文记录包含选定文件、交接材料、模型输入输出及审核记录，工作台不会将这些记录推送到同步服务器。「记忆」显示最近 100 条本需求事件、活动调用及全项目最近 150 条调用。服务仅监听 `127.0.0.1`。`--no-open` 打印本次私有操作链接，`--viewer-url` 额外打印只读链接，后者也能阅读项目内容和补丁。请勿转发、截图或公开代理两种链接。重启会换发链接。

## English

The [standalone Mac beta](https://github.com/budlion/relaycomb/releases/tag/v6.0.0-beta.1) runs on Apple silicon with macOS 14+, Git and Python 3 (3.10+ recommended). Drag **RelayComb Team Preview** to Applications alongside RelayComb 5.9.0. It has no automatic update feed. On launch, approve one of the two simulated requests and watch the handoffs. This offline sample resets on exit or project switch. Use **打开项目** to select a trusted Git root. Calls are off until you explicitly opt in with **开启调用** and set a limit. This restarts the session. The app shares local project records with the source workbench. Quit to stop the host. Removing the app leaves those records intact.

To run from source, use macOS or Linux, Python 3.10+, Git and a modern browser. From a checkout run `./relaycomb team --project .` or pass another trusted Git root with an initial commit. On macOS, open [Team.command](../Team.command) and leave the call limit blank. The interface is in Chinese. Use **编排** to try “design and QA review in parallel” or “QA then design review”. Confirming a policy affects new requests only. **新建需求** registers a title, acceptance items and two disjoint lists of repository-relative paths. Untracked files cannot be overwritten. The selected committed UTF-8 files must fit within 48,000 bytes in total, with 1–10 files per lane. New paths are supported.

With both CLIs configured and signed in, `./relaycomb team --project . --execute --max-calls 12` enables up to 12 attempts for that host session. Failed attempts count. This is a call limit, not a spending limit. Dispatch manually or enable automatic work per request. The coordinator presents the product brief and design for approval, then schedules the interface contract. Claude Code works on core changes while Antigravity acknowledges the exact handoff before UI implementation. Two additional queues allow discussion and impact checks during development. Up to four calls may run concurrently. Roles retain their inbox while idle. Each actual call starts a fresh process.

Use **记忆** to inspect messages and decisions. Private follow-ups include the last six replies for the same request, revision and role. Meetings share earlier replies within the meeting. A change proposal blocks integration while existing work continues. Keep a compatible core only with explicit approval. The UI must acknowledge the new revision. **组装候选补丁** checks the combined patch against the original selected blobs in a temporary directory. Inspect and test it separately. QA and design signoffs require distinct reviewer labels and evidence tied to this candidate. The host records attestations without authenticating reviewer identities. Rework forwards a separate correction request to the selected lane and invalidates old approvals. A release decision records intent only.

Stop with Control-C. Restart pauses queued calls and disables automatic dispatch. Reconcile interrupted processes only after verifying they have stopped. The operator and optional `--viewer-url` links are private, loopback-only and rotate on restart. Both can reveal project materials and patches. Plaintext SQLite state under `~/.config/relaycomb/teams` includes selected inputs, outputs and evidence. The existing viewer, MCP and reporting service do not dispatch work. The workbench does not publish or apply patches. Enabling calls shares relevant requirements, plans, selected lane files and optionally combined review diffs with configured providers. Use trusted projects and tools. A temporary working directory alone does not isolate the host.

## Verification

```sh
python3 -B -m unittest discover -s tests -p 'test_team*.py'
node --check ui/team/client.js
node --check ui/team/graph.js
```

The offline suite uses temporary Git repositories, simulated responses and a loopback HTTP service. [The separate live smoke test](../tests/team-live.py) requires explicit consent for six real CLI calls on a synthetic fixture. CI does not run it.
