# 团队工作台 · 6.0.0 Beta 3

[English](#english)

在主机上协调多个 Git 项目和多条需求，也可从另一台 Mac 接入已托管的项目。超级节点负责派工和转达，图上的连线表示工作之间的交付关系。工作台可用独立 Mac 测试版或从源码启动。5.9.0 客户端、上报服务、远程网页和 MCP 插件没有执行入口。

## 预览分支的新交互

以下功能位于 Beta 3 之后的源码分支。已发布的 Beta 3 安装盘仍使用原界面。

- 首页优先显示已打开的项目、队列和等待状态。项目多时可按名称搜索。返回首页再切换项目会保留原项目的进程和草稿。
- 退出 Mac 预览版会记住仍打开的本机 Git 项目、上次选择的需求、页签和成员。下次启动只恢复原目录中的项目。关闭单个项目可将它移出恢复列表。恢复记录位于应用支持目录的 `workspace-v1.json`，只存目录、文件系统标识和视图标识。草稿、远程连接、托管和调用授权不会随应用重启恢复。
- 选中成员只定位该行。点姓名旁的箭头或按回车展开图标，铅笔改名，清单编辑职责。悬停可查工具和按钮说明。按 Esc 收起。执行中的停止和对话按钮仍在主行。
- 继续执行时，点顶部「开启调用」并确认。开启后不限次数，随时可暂停自动领取或停止当前任务。已排队的工作可手动继续，或在原先开启自动领取的需求里选「恢复自动领取」。如果出现「核实」，先确认旧进程确实已结束。失败任务需明确重试。
- 展开「交付记录」可阅读 Markdown 或切到原文。标题、列表、表格和代码块在本机排版，链接和图片只显示文字，HTML 按普通文本处理。产品、设计、技术方案和设计修订每次支持最多 64 KiB 的 UTF-8 文本。解析使用随包附带的 [Marked 18.4.4](../ui/team/Marked-LICENSE.txt)。
- 协作图逐人显示成员。点成员查看状态与职责。超级节点到各角色的细虚线表示可以直接沟通，点名时高亮相关路径。执行顺序仍由交付依赖决定。
- 在常驻对话框按回车发送，Shift + 回车换行。中文输入法选词或 @ 候选展开时，回车只确认候选。创建需求与配置修改会先显示预览，确认后才生效。
- 点右上角星光图标或按 `⌘⇧J` 打开「随手问」。可查项目队列、当前角色或成员的分工、质量验收与设计复核的证据。结果取自提问时已加载的项目数据，不调用模型，不执行任务。点时钟行展开历史，点「+」再次选择快捷问题。
- 「…」里可查看来源、存草稿。本机可写窗口还能核对摘要后填入主对话，已有输入或待确认指令会保留。发送需在主对话中完成。按需求和修订分别保留最近 24 轮，记录和草稿仅在当前页面有效。

| 想做的事 | 在对话框输入 |
| --- | --- |
| 请超级节点代问 | 帮我问问设计师首页的层级是否清楚 |
| 打开成员配置 | 配置设计师节点 |
| 预览多个工具并行 | @产品经理 改用 Claude 和 Antigravity 并行 |
| 修改成员职责 | 把 @IvyQA 的职责设为 检查全键盘操作与焦点顺序 |
| 起草需求 | 创建需求，优化搜索结果 |

将 IvyQA 换成图上的成员名。也可在主机的成员详情里编辑职责。职责按项目和成员保存，清空会恢复角色默认分工。新职责从下一次调用入队时生效，已排队和正在执行的调用保留原分工。职责会发送给对应工具，请勿填写密钥。远程端不能查看或编辑自定义职责。

## 从 Mac 测试版开始

适用于 Apple 芯片 Mac、macOS 14 及以上。需已安装 Git、Python 3（建议 3.10 及以上）。打开 [Beta 3 安装盘](https://github.com/budlion/relaycomb/releases/tag/v6.0.0-beta.3)，将 **RelayComb Team Preview** 拖入「应用程序」。可与 RelayComb 5.9.0 共存，手动更新。

1. 在「项目总览」选择离线示例，或用 ⌘O 打开多个可信的 Git 根目录。离线示例使用合成数据，关闭示例或退出应用后重置。
2. 用 ⌘K 看各项目的运行、排队和待处理数量。⌘0 回到项目总览，⌘2 打开监控，⌘1 返回。每个项目独立持有本机服务、页面与调用开关。切换时工作继续。关闭项目会停止其进程并丢弃未提交的输入，退出应用会停止全部服务。
3. 左侧列出需求、版本和当前步骤，窄窗口用标题旁菜单。切换后返回会恢复所选节点。点击节点查看成员、配置、调用和结果。点击连线或用键盘聚焦查看交接摘要，Esc 收起。记忆中可回看最近 60 条流转。
4. 在「超级节点」选择「添加角色」。例如输入「在发布前加一位安全审查员，负责检查依赖」。可在本机提取或授权一次模型调用。核对插入点、职责和成员后保存。最多新增 8 个顾问角色，下游需等建议就绪，其他工作继续。可一并添加到手动模式下尚未启动对应步骤的需求。
5. 节点的成员和模板均可针对单条需求或项目默认配置。已交付或运行中的节点仅可更改默认值。每位成员的英文名可改。通过成员列表查状态，在底部常驻对话框用 @名字 或 @角色 指定对象。群组按序讨论。选择两个工具时可并行征询独立意见。审批和集成决策仍由你确认。
6. 调用默认关闭。先确认材料允许对外分享，保存输入，再点「开启调用」并确认。更改调用开关会重启这个项目。真实项目与源码模式共用本机记录。初次升级保存原数据库，旧需求沿用原工具分配。
7. [查看本次迭代的分工和进度](https://github.com/budlion/relaycomb/issues/11)。

## Beta 3 使用与恢复

- 协作图、记忆、编排共用底部对话框。点击节点或成员旁的对话图标可插入对象，也可以直接输入 @ 或 ＠，用上下键选择、回车补全。切换需求时草稿按项目、需求和修订版隔离，关闭项目会清空未发送的草稿。
- 输入「@设计师 @产品经理 请列出搜索的三个空状态」，核对成员和内容后点箭头或按 ⌘ Enter 发送讨论。单人消息和讨论由超级节点转交，回复出现在输入框上方，可点进「记忆」看全文。这一步只收集答复。
- 输入「@产品经理 请列出验收要求」，节点就绪后点「派发任务」并确认。点名个人只交给这一人，点名双成员节点会同时启动两人，默认配置不变。执行需要主机授权。跨节点讨论、尚未就绪的节点及人工审批不会显示派发按钮。

- 选择已有节点，再从角色库「套用到当前节点」。切换「仅此需求」和「后续新需求」会各自保留弹窗内的草稿。移除默认角色时只影响未来需求。
- 使用 @ 提及可以包含空格的角色名，点名角色会选中该角色的所有成员。发送前核对成员。移除提及可恢复手动勾选。
- 本机执行关闭时可输入「@设计师 记住优先使用系统控件」，核对经验草稿后保存，再确认采用。没有打开模型也可以整理规则。
- 若显示已受理而刷新失败，请等待恢复读取。切换工作区不等于关闭项目。
- 质量、设计的人工证据需不同署名。工作台只校验输入，不认证身份。最后核对候选、需求快照中的发布目标、顾问和复核意见，保存并导出交接单。取消保存文件后可在发布节点重新导出。

## 用中文操作

打开项目后先检查本机工具、提交、角色和工作流。进入「项目检查」查看清单。GitHub 联网检查与本地检查独立，需要主机已登录 gh。使用默认 Git 发布模板时，确认页面显示目标仓库和影响。只有主机用户确认才会启用 Actions，并重新检查。不会替你触发发布。

在超级节点输入中文，或用 macOS 系统听写。若系统菜单不可用，请使用已设置的听写快捷键。先核对识别文字，再确认计划。

- 「创建需求，支持深色模式」生成草案。项目模板优先，未自定义时可依据平台建议角色。
- 「给界面开发配置 iOS 开发者，用 Claude 和 Antigravity 并行」展示配置预览。工具调用由主机的开关控制。
- 「查看测试进度」打开节点检查器，优先显示交付。点「角色库」查看 Apple、Google、微软设计师和各平台开发者的职责、建议工具、交付物和参考来源。内置模板为项目编写，不下载或执行第三方技能脚本。工具清单不会额外授予系统权限。
- 「@设计师 以后优先用系统控件」可在代问时产生待复核的经验。主机从对单个角色的纠正和返工中提取，角色经验页支持编辑、采纳和删除。使用模型提炼可能产生费用。每个项目独立，只有已采纳的最近五条会用于该角色的后续工作。旧记录不重写，不训练模型。

## 两台 Mac 协作

1. 在项目所在的 Mac mini 打开项目。需要执行时请先开启调用，再从工具栏选择「远程托管」。另一台 Mac 在项目总览选择「连接远程开发」。两端选择同一方式，用安全渠道传递邀请。两端本地需能使用同一端口。
2. 选择 **SSH** 时，双方各用已有 SSH 别名连接同一可信中转机，预先验证主机指纹并配置非交互登录。只允许回环转发，服务端需限制 GatewayPorts 为 no，并允许双向 TCP 转发。
3. 选择 **TLS 中继** 时，准备可信服务器与两端都信任的证书。使用源码中的独立服务，示例命令为 `python3 -ISB src/fs_team_tunnel.py serve --listen 0.0.0.0:8443 --cert fullchain.pem --key privkey.pem`。两端填写相同的主机名和端口。使用独立 TCP 端口，不复用监控 Web 入口。
4. 两种中转都需要信任服务器及管理员。连接在中转机解密，管理员可能读取材料和邀请令牌。受邀端默认可以查看本项目内容、登记不含已有文件的需求。执行需主机托管时另行授权，之后才可发起调用、调整当前需求成员和模板。远程调用同样不限次数，可能产生费用。邀请最长有效 8 小时，修改默认流程仍需在主机进行。仅托管可分享项目，勿在聊天或问题单粘贴邀请。文件选择、审核和发布决策由主机完成。
5. 切换页面和控制端离开不结束主机任务。完成后在主机停止托管以撤销邀请。重新托管请发新邀请。

## 先试工作法

需要 macOS 或 Linux、Python 3.10 及以上、Git 和现代浏览器。macOS 可以双击 [Team.command](../Team.command)，输入项目绝对路径，回车保持调用关闭，或输入 y 确认开启。也可在 RelayComb 源码根目录运行以下命令。`.` 表示当前项目，可以换成另一个有提交记录的 Git 仓库根目录。

```sh
./relaycomb team --project .
```

1. 在「编排」输入「设计和质量并行复核」，点「核对并试跑」。这一步只在本机计算依赖关系。确认设为默认后，新需求才能使用该版本。在途需求保留登记时的工作法。
2. 点「新建需求」，输入目标，可选填验收条件。默认按目录和语言分配新文件，不读取已有源码正文。要改旧文件时，在「选择已有文件」中点选。
3. 在图上点角色查看进度，点连线查看交接材料。窄窗口可平移查看其余部分。点顶部「记忆」核对消息、启动记录和决定。默认关闭工具，能登记、检查和试跑。关闭浏览器不会停机，按终端的 Control-C 退出。

## 明确开启执行

先在本机配置并登录 `claude` 或 `agy`。仅在允许将指定项目材料交给所选工具时执行。开启后，工作台不限制调用次数。工具服务商仍可能按实际用量收费或限流。旧脚本中的 `--max-calls` 参数已停用，带此参数的命令会报错退出。如果接受不限次调用，请只保留 `--execute`。

```sh
./relaycomb team --project /absolute/path/to/project --execute
```

| 使用时机 | 可观察的结果 |
| --- | --- |
| 手动领取，或为单条需求开启自动领取 | 产品经理形成场景，设计师提交交互方案。超级节点汇集两份材料，等待你批准或退回。 |
| 批准后 | 技术负责人确定接口。核心开发与界面交接可以并行。界面须先回传匹配的要求、设计及接口签收记录。签收表示材料匹配，无法证明模型已经理解。 |
| 要调整方向 | 通过超级节点代问单个角色或召集讨论。前者带上该角色同需求同版最近六条代问回复，后者按成员顺序共享本场已有回复。每位成员分别调用模型。讨论不会改写执行范围。 |
| 接口确认后、集成前临时改需求 | 可将答复转为提案，或点「提出变更」。原工作继续，集成暂缓。核对接口影响和新交互稿后可以搁置，或结束受影响的旧工作再批准。只有兼容且明确选择沿用时才保留核心，界面始终重新签收。 |
| 两路都返回 | 点「组装候选补丁」。在临时目录对所选原文件运行 `git apply --check`。下载后先检查差异，再在隔离工作树上应用和测试。原仓库保持不变。 |
| 质量验收与设计复核 | 两项绑定相同候选。工具意见仅供参考。需由操作者记录不同复核人的真实姓名或标识及证据，身份未经过独立认证。退回时单列要转给开发工具的指令，返工以该路上次结果为起点，旧补丁可从近期记录下载。新候选重新验收。 |
| 记录发布决定 | 默认 Git CI/CD，可选择当前提交中的工作流，也可以切到本地打包或自定义交接。记录决定后导出含候选标识、证据和模板的 JSON。发起 CI、应用补丁、打包和部署需另外进行。 |

## 运行与数据范围

- 每个项目一次运行一个主机。角色的收件记录和工作状态保存在本机。主机存活时等待任务，空闲不调用模型。两个研发席位分别使用 Claude Code（`claude-fable-5-2`、high）和 Antigravity CLI。另有各一个讨论和变更核对席位，每项目最多四个调度席位，角色解析可单独调用模型。一个节点选两人时会分别调用模型，等两份都结束才可选择结果。失败成员可单独重试。同一工具可能同时参与不同类型的工作。
- 仅支持两种复核顺序。默认「质量通过后设计复核」，可选「设计和质量并行复核」。不支持任意脚本或任意工作流。自动领取停在方案批准、集成和人工验收等节点。工具调用最长约五分钟。停止后可手动重试。重启后自动领取关闭，排队工作暂停。中断时未核实的进程保留席位，先在主机确认已结束，再从「记忆」核实释放。
- 每路自动分配新文件或点选 1–10 个互不重叠的源码文件。读取登记时的 Git 提交，全部已选 UTF-8 文本合计最多 48,000 字节。忽略未提交修改，拒绝覆盖未跟踪文件。若 HEAD 已变，恢复原基线或另建需求。两项需求的补丁可能冲突，应用前应逐份检查。
- 目标、验收要求、相关成员名、模板要求和已交付的方案会进入相关工具的上下文。开发阶段传递该路文件，复核工具可看到两路集成差异。只选已确认可分享的文件，避免把凭据、私有内容写进问题或交接材料。工具从临时目录运行，沿用本机登录和服务商的数据处理设置。临时目录和提示词无法提供操作系统级隔离，只在可信环境使用。
- SQLite 在 `~/.config/relaycomb/teams/<项目路径摘要>/team.sqlite3`，支持 `RELAYCOMB_CONFIG_DIR`。本地明文记录包含选定文件、交接材料、模型输入输出及审核记录，工作台不会将这些记录推送到同步服务器。「记忆」显示最近 100 条本需求事件、活动调用及全项目最近 150 条调用。服务仅监听 `127.0.0.1`。`--no-open` 打印本次私有操作链接，`--viewer-url` 额外打印只读链接，后者也能阅读项目内容和补丁。请勿转发、截图或公开代理两种链接。重启会换发链接。

## English

### Source preview after Beta 3

The published Beta 3 disk image uses the previous interface. In the source preview, return to an open project from the home queue or search by project name. Switching projects keeps each host and draft alive. Choose a person in the graph to inspect their status. Mentioning them highlights their contact path to the coordinator. These dashed paths leave delivery dependencies unchanged.

The Mac preview remembers open local Git projects and your last task, tab, node and member. It stores only paths, directory identities and view identifiers in `workspace-v1.json` in the app's Application Support folder. Closing a project removes it from the list. Relaunch skips moved or replaced folders. Remote sessions, hosting, unsent drafts and call permissions expire on exit. Confirm **开启调用** once per session to enable model calls without a call-count cap. After confirming, continue a paused call or choose **恢复自动领取** for a previously automatic task. Verify uncertain processes have stopped before reconciling them. Failed work requires an explicit retry.

Selecting a member keeps the row compact. Click the name or press Return to reveal the rename and responsibility icons. Hover for tooltips or press Escape to close. Active calls retain their stop and chat controls.

Expand **交付记录** for local Markdown rendering with bundled [Marked 18.4.4](../ui/team/Marked-LICENSE.txt). Choose **原文** for the original text. HTML stays literal and links and images show only their labels. Product, design, technical plan and design revision replies allow up to 64 KiB of UTF-8 text each.

Press Return to send and Shift + Return for a new line. An active input method or mention menu takes priority over sending. Try `帮我问问设计师首页的层级是否清楚` to ask the designer about the home screen, or `@产品经理 改用 Claude 和 Antigravity 并行` to preview a parallel assignment. Review and confirm before creating a requirement or applying settings.

Open **随手问** with the sparkle button or `⌘⇧J` to check the queue, role or member assignments, and QA and design review evidence. Answers use the current snapshot without calling a model or executing a task. Expand the clock row for history or use **+** for shortcuts. The **…** menu shows the source and saves drafts. A local owner can confirm a summary and stage it in an empty main composer. Sending is a separate step. The last 24 turns per requirement revision and saved drafts are held in page memory only.

Edit a member’s responsibilities on the host, or use `把 @IvyQA 的职责设为 检查全键盘操作与焦点顺序` with a real team member's name. Clearing the field restores the role default. Responsibilities are private to the project and member and are included in new calls to the assigned tool. Keep secrets out. Queued and running calls retain their original instructions. Remote clients cannot read or change these overrides.

### Host setup

The project check inspects local prerequisites first. GitHub Actions changes require a separate host confirmation for the displayed repository. Use the coordinator with typed Chinese or macOS Dictation. Review changes before confirming. Browse role templates and review suggested practices on the host. Only the latest five accepted practices for that role and project inform future requests.

To share a project, enable calls first if needed, then use the Mac hosting menu. On a second Mac, connect from project home. Both ends need the same free local port and a trusted SSH jump host with loopback-only forwarding or the standalone TLS service described above. The relay terminates connections and may read project data and authorization headers. Share invitations privately. Invitations allow viewing and registration by default and expire after eight hours. Enabling remote execution also allows changes to current task assignments and permits unlimited model calls through the host, which may incur charges. Stop hosting to revoke access. The regular viewer and reporting service remain separate.

The [standalone Mac beta](https://github.com/budlion/relaycomb/releases/tag/v6.0.0-beta.3) runs on Apple silicon with macOS 14+, Git and Python 3 (3.10+ recommended). Drag **RelayComb Team Preview** to Applications alongside RelayComb 5.9.0. It has no automatic update feed. Choose the offline sample for two simulated requests. It resets on close or exit. Use ⌘O for trusted Git roots, ⌘K for the queue, ⌘0 for Home and ⌘2 / ⌘1 for monitoring and returning. Each project has an independent host, execution switch and document. Navigation preserves work and drafts. Closing a project stops its host. Calls are off until you explicitly opt in with **开启调用**. This restarts the session. The app shares local project records with the source workbench. Quit to stop the host. Removing the app leaves those records intact.

To run from source, use macOS or Linux, Python 3.10+, Git and a modern browser. From a checkout run `./relaycomb team --project .` or pass another trusted Git root with an initial commit. On macOS, open [Team.command](../Team.command) and press Return to keep calls disabled, or type y to enable them. The interface is in Chinese. Use **编排** to try “design and QA review in parallel” or “QA then design review”. Confirming a policy affects new requests only. **新建需求** takes one goal and optional acceptance items. The default allocates new files from tree metadata. Use the picker to opt in to existing files. Untracked files cannot be overwritten. The selected committed UTF-8 files must fit within 48,000 bytes in total, with 1–10 files per lane. New paths are supported.

With one or both CLIs configured and signed in, `./relaycomb team --project . --execute` enables unlimited calls for this session. Provider charges and rate limits may apply. Old scripts using `--max-calls` fail before launch. Remove that flag and its value only if you accept unlimited calls. Dispatch manually or enable automatic work per request. The coordinator presents the product brief and design for approval, then schedules the interface contract. Claude Code works on core changes while Antigravity acknowledges the exact handoff before UI implementation. Two additional queues allow discussion and impact checks during development. Up to four worker calls can run concurrently per host. An optional role draft uses a separate model call. Roles retain their inbox while idle. Each actual call starts a fresh process.

Use **记忆** to inspect messages and decisions. Private follow-ups include the last six replies for the same request, revision and role. Meetings share earlier replies within the meeting. A change proposal blocks integration while existing work continues. Keep a compatible core only with explicit approval. The UI must acknowledge the new revision. **组装候选补丁** checks the combined patch against the original selected blobs in a temporary directory. Inspect and test it separately. QA and design signoffs require distinct reviewer labels and evidence tied to this candidate. The host records attestations without authenticating reviewer identities. Rework forwards a separate correction request to the selected lane and invalidates old approvals. A release decision records intent only.

Select any node to inspect work and choose one tool or two parallel contributors. Review both results and choose one, or retry the failed tool. Project defaults are snapshotted at creation. Use the persistent composer across the graph, memory and workflow tabs. Type @name, @role or @node and check the recipients and cost. Send asks the coordinator for replies. Choose 派发任务 and confirm to start an eligible step with the addressed members and the current instruction. A named member can work alone without changing the defaults. Drafts stay in this window per task revision. Group discussions share only their own turn history. Independent consultations run separately. Hover or focus a connection for its latest message. From the coordinator, add up to eight advisory nodes by describing a responsibility and confirming its position before a built-in stage. Choose local parsing or explicitly use a configured CLI. The final node exports a release handoff with a Git workflow, local packaging or custom instructions. It cannot trigger CI or authorize distribution.

Stop with Control-C. Restart pauses queued calls and disables automatic dispatch. Reconcile interrupted processes only after verifying they have stopped. The operator and optional `--viewer-url` links are private, loopback-only and rotate on restart. Both can reveal project materials and patches. Plaintext SQLite state under `~/.config/relaycomb/teams` includes selected inputs, outputs and evidence. The existing viewer, MCP and reporting service do not dispatch work. The workbench does not publish or apply patches. Enabling calls shares relevant requirements, plans, selected lane files and optionally combined review diffs with configured providers. Use trusted projects and tools. A temporary working directory alone does not isolate the host.

## Verification

```sh
python3 -B -m unittest discover -s tests -p 'test_team*.py'
node --check ui/team/brief.js
node --check ui/team/client.js
node --check ui/team/graph.js
node tests/team-directory.mjs
node --test tests/team-ask-data.mjs
# With Playwright available to Node and a local Chrome executable
node tests/team-composer.cjs /path/to/chrome
```

The offline suite uses temporary Git repositories, simulated responses and a loopback HTTP service. [The separate live smoke test](../tests/team-live.py) requires explicit consent for six real CLI calls on a synthetic fixture. CI does not run it.
