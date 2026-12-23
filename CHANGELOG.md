# Changelog

## 5.9.0

Build 38 · Android continuity and smoother large graphs

- Resume the last signed-in Android dashboard. Trust a private HTTPS device for up to 30 days or keep the 30-minute default. Android background status checks are optional.
- On touch devices, hold Locate and slide through a branch. Jump to offscreen returns and undo. Android restores the selected task and matching replay position in the same authenticated session.
- The Android canvas extends under the system bars. Controls respect insets. Dense timeline seeks defer older distant paths until release, reuse event rows and preserve the path cache under heavy load.
- Upgrade the hub before enabling trusted sessions or Android alerts. The database upgrade adds a browser session table. Keep a copy of the database before upgrading.

Android 支持透明全屏、自动重连、可选信任 30 天和后台状态提醒。长按「定位节点」上下滑动浏览分支，点击屏外回传可跳转并返回。优化大量节点的绘制、回放和进度条拖动。

## 5.7.0

Build 36 · Android automatic updates

- Install the signed 5.7.0 APK over 5.6.0 or earlier once. The app then checks GitHub for stable releases daily while the server view is in the foreground. Automatic downloads use unmetered connections.
- Tap **检查更新** on the connection screen for settings. Tap **更新** in the toolbar to review and install an available update. Verify the system prompt when ready.
- The updater checks size, SHA-256, package identity, version, increasing build number and matching signing certificate. Preview builds and the offline demo do not check for updates.

构建号 36 · Android 自动更新

- 5.6.0 及更早版本请先手动覆盖安装一次 5.7.0 签名 APK。之后在服务器画布处于前台时每天检查 GitHub 正式版，仅在非计费网络自动下载。
- 在连接页点「检查更新」调整设置，发现新版时点工具栏的「更新」，准备好后在系统窗口确认安装。
- 安装前核对大小、SHA-256、应用标识、版本、递增构建号和签名证书。预览版和离线演示不会检查更新。

## 5.6.0

Build 35 · Android QR sign-in and iOS foreground recovery

- Scan an invitation from **设备与授权 → 添加设备**. Confirm the HTTPS server and match the six digits before approving the viewer. The camera is optional. Manual pairing and the offline demo remain available.
- On iPhone and iPad, redraw a healthy canvas in place and rebuild a blank or stalled viewer with its existing temporary session. Repeated failures offer manual retry. Rebuilding can reset playback.
- No changes to server storage, existing authorizations or the scope of shared data.

构建号 35 · Android 扫码登录和 iOS 前台恢复

- 在管理端打开「设备与授权 → 添加设备」。用 Android 客户端扫码，确认服务器并核对两端的六位数字后批准。无需相机也能手动配对或使用离线演示。
- iPhone 和 iPad 回到前台后，正常画布原地重绘。页面空白或无响应时，应用复用临时会话重建视图。连续失败可手动重试，重建后回放位置可能重置。
- 服务器存储、已有授权和数据共享范围保持不变。

## 5.5.0

Build 34 · Android viewer and a continuous map across foldable screens.

- Connect the Android viewer to a trusted HTTPS relay, pair on its viewer page or try the bundled offline demo. Release and debug applications have distinct identifiers.
- Keep one canvas across iPhone Duo and Android window changes. Preserve playback and selection, keep cell sizes fixed and move controls away from a reported hinge.
- Open the activity panel in tabletop posture. Pan across the unfolded screen with fading controls. Try the offline posture switcher in `Foldable.html`.
- No changes to collection scope, pairing permissions or server storage.

构建号 34 · Android 客户端和折叠屏连续地图

- Android 客户端支持 HTTPS 服务器、配对登录和离线演示。正式版与调试版可独立安装。
- iPhone Duo 和 Android 折叠屏切换姿态时延续同一画布、当前任务和回放位置。节点保持原尺寸，操作控件避开系统报告的折痕。
- 横向半折时自动展开活动面板，平移时浮层淡出。打开离线文件 `Foldable.html` 可模拟四种姿态。
- 采集范围、配对权限和服务器存储方式不变。

## 5.4.0

Build 33 · Node navigation and incremental sync. Includes the 5.3 preview below.

- Search across visible and folded agents in the current playback instant. Filter by status or tool, then jump to a node and see its exchange. The directory renders up to 30 results per page only while open.
- Preserve keyboard focus through reordering, discard transient results on close and rebuild the canvas after context restoration.
- Generate a self-contained mobile performance probe with 512 synthetic nodes. It reports animation callback timings, counts slow frames and detects interrupted runs.

构建号 33 · 节点定位与增量同步，包含 5.3 预览版的改动。

- 按名称、工具或状态查找当前时刻的节点。折叠分支可直接定位，结果分页显示，支持键盘导航。
- 画布恢复时重建绘图资源。可生成 512 节点离线测速页。
- 新版服务器和上报端支持复用未变化的行与详情。历史指标可按需分批加载，实时窗口之外的任务可在上报机本地检查。保留原共享范围。

## 5.3.0

Build 32 · Development preview

- Transfer unchanged task rows as positions or contiguous runs in the last acknowledged snapshot. The relay validates the reconstructed data. Earlier relays can still use detail deltas or full JSON.
- Inspect tasks outside the selection window locally with `relaycomb report --index`. No automatic backfill or change to sharing defaults.
- Load retained measurements one page at a time or finish loading on demand. Stop, resume and open a task that is still live. Reuse current task links across requests for the same acknowledged snapshot.

## 5.2.0

Build 31 · Large graph interaction and faster reporting

- Reuse honeycomb positions for unchanged topology while computing agent state and returns at the current cursor. Folding a branch, reordering siblings or entering a new task refreshes the layout as needed.
- Reuse settled connector paths with bounded storage. Panning keeps the two node sizes fixed.
- Keep expanded history rows during short backward seeks. The hidden inspector skips rendering and rebuilds from the selected instant when opened.

构建号 31 · 大图交互与上报提速

- 拓扑相同时复用蜂窝坐标，节点状态和回传按当前回放时刻重算。折叠、同级顺序变化和切换任务时按需重排。
- 限量复用已稳定的连线路径，平移时保持主、子节点各自的固定尺寸。
- 倒拖时保留仍在可见范围内的展开记录。检查器隐藏期间暂停渲染，重新打开时显示当前时刻的内容。

This release also includes the reporter and server improvements from the 5.1.0 preview. Upgrade both to enable negotiated compression.

本版包含 5.1.0 预览版的上报和服务端优化。升级服务器和上报端后自动协商压缩。

## 5.1.0

Build 30 · Reporter performance · Source preview

- Prioritize active tasks and represent more projects within the existing 2 MiB ceiling. Check selection and omission counts locally with `relaycomb service status`.
- Reuse unchanged metadata and summary projections. Recalculate the available space on each scan so changed tasks can claim more of it.
- Negotiate compressed snapshot uploads after the first successful request. Existing clients, servers and queued snapshots still work.

构建号 30 · 上报性能 · 源码预览

- 在原有 2 MiB 限制内优先覆盖活跃任务和更多项目，可用 `relaycomb service status` 在本机查看入选和遗漏数量。
- 复用未变化的元数据和脱敏摘要。每轮重新分配空间，给变化的任务留出余量。
- 首次上报成功后协商压缩，兼容已有客户端、旧服务器和离线队列。

## 5.0.6

Build 29 · Follow a batch of assignments

- Select pending calls from one parent and follow the same set through completion. Jump to a reply from the batch, including on narrow screens. Optional foreground sounds are off by default.
- Review the two most urgent items first. A retry shows cost or usage only when the measurements belong to those calls.
- Turn selected replies into a local decision brief. Save a reusable assignment template after confirming acceptance. No automatic dispatch.
- Recognize parallel Claude Code and Antigravity calls in supported literal command groups. Missing or ambiguous returns stay unconfirmed. Update the reporter as well as the viewer.

构建号 29 · 批次跟进与决策记录

- 从同一主控勾选待回传分支，锁定本批进度，点按可定位回复。窄屏可直接定位，前台提示音默认关闭。
- 回顾优先展示两项待处理事项。连续失败时，仅在用量可归属到具体调用时展示消耗。
- 从选定的回传生成本地决策简报。确认验收后可保存分工模板，不自动派工。
- 支持识别并行命令中以字面量发起的 Claude Code 和 Antigravity 调用。缺少明确返回证据时保留待核对状态。请同步更新上报端和查看端。

## 5.0.5

Mac build 28 · GitHub and signed Mac updates

- Large groups now form honeycomb rings. Smaller worker cells leave more room for the main agent. Selecting a node or following a handoff keeps the cell sizes fixed.
- See the execution tool in each cell, with 16 icons available offline. Hover or tap to read exchanges and replies. Navigate pending requests and replies to the parent separately, even in collapsed branches and replay.
- Live updates and replay reuse tool icons and labels. Rapid events share a highlight. Reduce Motion turns off panning transitions and glows. Long messages scroll inside the popover on small screens.

Mac 构建号 28 · GitHub 与 Mac 签名更新

- 多个子 Agent 围绕主控排成蜂窝环，子节点比主控窄约 27%。定位、选中和回放时，节点尺寸保持不变。
- 蜂窝内显示实际执行工具的图标，内置 16 个离线图标。悬停或点按可查看交互和回复。「待确认」和「已回传」分别定位，支持折叠分支和回放。只有向上级发出的回传才计入「已回传」。
- 实时与回放复用图标和文字缓存，连续事件合并高亮。开启「减少动态效果」后取消平移动画与高光。窄屏上的长消息可在浮层内滚动。

## 5.0.4

Mac build 27. This release covers GitHub downloads and the signed Mac update feed. TestFlight remains on the previous submission.

- When summaries are enabled, a uniquely linked Claude Code node can show redacted task, progress and collaboration summaries. A return summary requires a final reply and a successful exit observed by the caller. Replay respects the event time.
- Update the reporter on the machine running Codex. Existing permissions and metadata-only settings stay in place. See the [handoff guide](docs/Harness.md).
- The development [playbook](docs/Agent-Workflow.md) now requires three-way design input and a final decision by Codex. The offline planner can propose Antigravity tasks. The viewer remains read-only with respect to worker execution.

Mac 构建号为 27。本轮发布 GitHub 下载和 Mac 签名更新，TestFlight 保持上一版送审状态。

- 启用摘要并唯一关联 Claude Code 后，调用图可展示脱敏的任务、进展与协作摘要。只有主调方收到成功退出状态且子会话确有最终答复时，才展示返回摘要。回放遵循事件发生时间。
- 更新运行 Codex 的设备上的上报端。现有权限和仅元数据设置保持不变。参见[跨工具接入](docs/Harness.zh-CN.md)。
- [开发手册](docs/Agent-Workflow.zh-CN.md)约定三方共同参与设计，由 Codex 最终决策。离线规划器支持为 Antigravity 分配候选任务，查看端不会启动开发工具。

## 5.0.3

Apple build 26. See [upgrade and rollback](docs/Migration.md).

- Live and replay views show one glass bubble beside the speaker. Assignments appear beside the recipient. The preview fades after 3.4 seconds, coalesces rapid updates and follows Reduce Motion.
- Hover or tap a cell to revisit messages with their sender or recipient at the current playback position. Automatic previews skip tool output, withheld content and wallboard mode.
- Hosted viewers receive the new UI when the hub is updated. Update the reporter to track asynchronous Codex → Claude Code calls across polling and suppress placeholder summaries. Sharing settings stay unchanged.

Apple 构建号为 26。参见[升级与回退说明](docs/Migration.zh-CN.md)。

- 实时和回放时，发言节点旁会出现毛玻璃气泡，派工显示在接收方旁边。气泡停留 3.4 秒后淡出，连续更新会合并，并遵循系统的「减少动态效果」设置。
- 悬停或轻点蜂窝，可回看当前播放位置的消息及其发送方或接收方。自动气泡跳过工具输出和未共享的正文，投屏看板不弹出气泡。
- 更新服务端即可启用新版托管界面。升级上报端可跟踪 Codex → Claude Code 的异步调用和返回，并过滤占位摘要。原有共享设置保持不变。

## 5.0.2

Apple build 25. Update the reporter on the computer running Claude Code and the viewer. Refresh the hub for hosted Web. See [upgrade instructions](docs/Migration.md).

- Local Claude sessions keep explicit subagent names. Shared snapshots identify each agent by function and respect existing content settings.
- The honeycomb shows recent work. Hover or tap to see the assignment and progress available at the current replay position. Long sessions reserve space for this context.
- Live tool totals include events outside the excerpt. Replay counts only observed calls up to the cursor.
- The source tree includes a sandboxed macOS viewer target for TestFlight alongside iOS. The standalone Mac installer uses its own signed update feed.

Apple 构建号为 25。请更新运行 Claude Code 的机器上的上报服务和查看端。托管 Web 也需更新服务端。详见[升级说明](docs/Migration.zh-CN.md)。

- 本地保留 Claude 子 Agent 的明确名称。共享快照按职责命名，沿用已有的内容共享设置。
- 蜂窝显示近期工作。悬停或轻点可查看当前播放位置的分工与进展，长对话节选会为这些信息预留空间。
- 实时工具次数包含节选外的记录，回放仅统计当前播放位置前可见的调用。
- 源码新增用于 TestFlight 的 macOS 沙盒查看端，和 iOS 共用应用记录。独立 Mac 安装包沿用自己的签名更新源。

## 5.0.1

RelayComb uses a new app identity on both platforms. Apple build 23. Upgrade the hub first, then reporters and viewers. Review [migration and rollback](docs/Migration.md) before switching origins. Keep your existing database and credentials. Run `Remote.command` again for direct SSH.

RelayComb 在两个平台启用全新的应用标识。Apple 构建号为 23。请按[迁移与回退说明](docs/Migration.zh-CN.md)先更新服务端，再更新上报端和查看端。保留数据库和凭据，SSH 直连用户重新运行 `Remote.command`。

## 5.0.0

Apple build 22. Use the signed Mac update or install the notarized DMG. Back up the hub before upgrading. Run `Remote.command` again for direct SSH.

- Trace verified calls across harnesses. Inspect missing evidence and return status from the call inspector.
- Separate numbered account quotas, attribute explicit span costs and compare monthly spending with a budget.
- Match an active task to a repository and revision before importing test, build and deployment checks.
- Route a notification to its node, hand a task to another viewer and optionally refresh a Live Activity in the background.
- Compare adjacent periods and inspect the longest verified handoff, overlapping waits and the first observed failure. History collection defaults to off.

本版提供跨工具追踪、分账户额度、月度预算、交付证据匹配、通知定位和历史复盘。Apple 构建号为 22。请先备份服务器，SSH 直连用户需重新运行 `Remote.command`。新增历史留存、工程证据共享、账户共享和远程推送均需主动启用。

## 4.0.2

Apple version 4.0.2, build 21. Direct SSH users should run `Remote.command` again from this version.

- Keep the live canvas visible beneath the Mac toolbar when entering native full screen. Use the same actions, shortcuts and view selector in both layouts. Restore the standard window toolbar on exit.
- Keep the solid background when Reduce Transparency or Increase Contrast is enabled.
- Index issues beyond the four visible tasks, track parallel confirmations independently, flag missing working tree evidence and align spending bars with the rolling total.

待处理覆盖所有已收到任务中的异常节点。并发请求逐一确认，工作树未知时提示核验，跨午夜的消费图与合计使用同一时间窗口。

修复 Mac 进入原生全屏后标题栏变成不透明底色的问题。画布可在工具栏下方连续移动，保留视图切换和快捷键。退出全屏后恢复原生窗口工具栏。启用降低透明度或增强对比度时继续使用实色背景。使用 SSH 直连时请从新版源码目录重新运行 `Remote.command`。

## 4.0.1

Apple version 4.0.1, build 20. Direct SSH users should run `Remote.command` again to install the matching scripts.

- Pan the live canvas beneath the translucent Mac title bar while keeping the native controls and their hit targets in place. Adjust the tint when the canvas and system appearances differ.
- Soften the top edge of the Web, iPhone and iPad toolbars. Keep titles and menus sharp and provide a solid background when transparency is reduced or contrast is increased.
- Distribute a single notarized Mac DMG with Sparkle updates. Sign the update feed and disk image. Verify its Developer ID signature, stapled ticket and both checksum files before distribution.

Mac、iPhone、iPad 和 Web 顶栏采用半透明背景。画布与系统配色不同时会加强文字衬底。开启降低透明度或增强对比度后使用实色背景。Mac 画布可滑入标题栏下方。安装包改用 Apple 公证 DMG，支持自动检查、下载和退出时安装更新。使用 SSH 直连时，请重新运行 `Remote.command` 部署本版脚本。

## 4.0.0

Apple version 4.0.0, build 17. [Read the upgrade notes](docs/Operations.md) before enabling shared features.

- Add the Operations sheet, attention signals, measured tool comparisons, cost breakdowns, read-only Git and optional GitHub observations, device diagnostics and explicit handoffs.
- Add fixed-size spotlight filters, event lighting, time-aligned branch tracks and a follow mode with manual override. Recognize bounded Codex command wrappers and session polling for nested CLI tools.
- Add Mac status and notifications, iPhone Live Activities with Dynamic Island, iPad focus, energy and Pencil controls. APNs requires a separately configured provider, signed app and opt-in.
- Add optional shared bookmarks, the credential-free health endpoint and action-specific pairing errors. Keep engineering reports and push delivery off by default.

## 3.1.0

Apple version 3.1.0, build 16. Upgrade the server before enabling new reporting options. Retain the existing database and grants. Direct SSH users should run Remote.command again.

- Follow a CLI request, nested calls, returns, failures and interruptions across runtimes. Jump back to a caller, scrub through the exchange and inspect delivery and review history.
- Read DSH sessions and Antigravity headless exports. Use [explicit tracing](docs/Harness.md) for additional CLIs, SDKs and hooks.
- Check balances and quota windows with configurable in-app alerts. Sharing additional tasks and sharing usage are separate reporter options. Upgrade the relay before enabling either option.
- Start the collector alongside the viewer, reduce idle redraws and cancel superseded task reads. Keep the original stable deployment separate from the updated SSH helper.
- Respect per-turn project boundaries and the server-only policy on computers that also run a reporter.

## 3.0.0

This stable release includes the features from 3.0 Preview 1. Existing preview deployments can reuse their database, paired devices and management key.

- Open recap from the waveform in the compact toolbar. The native mobile title follows the current task while the second line keeps the server visible.
- Menus, activity sheets and agent tips use frosted surfaces. Reduce Transparency switches to a solid background.
- Pair a read-only viewer using a short-lived QR invitation or eight digits. Compare the six confirmation digits on the trusted device, approve, and revoke individual grants at any time.
- Keep the existing shared reader, reporting service, aliases, recaps, handoff replay and iPad station. New viewers cannot rename, report or manage devices.
- Use a fading stroke on the existing route in live view and replay. Repeated events share one highlight. Local activity tints the fixed bevel. Status glyphs transition with the text.
- Download a separate Linux server archive with a restricted file list. Back up first and keep the original data directory. See [Pairing](docs/Pairing.md) before upgrading.
- Apple bundles report version 3.0.0, build 15. The simulator archive is for Apple Silicon. Physical devices require development signing.

## 2.6.0

- Open **回顾** to catch up on recent changes or review activity after a manual marker. Revisit up to eight recorded events around a handoff and return to live mode.
- Star visible tasks for in-app alerts about interruptions, failures, replies and completions. Reconnecting starts a fresh baseline.
- Check each branch's latest assignment and reply. Label a stage and acknowledge the specific reply locally. A new reply needs a new check.
- Switch to a simplified live view, pin a task and locate exceptions. On iPad, opt in to keeping the display awake while the app is active.
- Clear a replay when access is lost and return to the overview if a pinned task disappears. No collector, authentication or data migration changes are required.

## 2.5.0

- Use compact overview cells, larger runtime icons and six distinct status symbols. Only the running badge animates. The canvas pans at a fixed size.
- Hover or tap a node to inspect its activity, center it, or collapse and expand a branch.

- Link a host and port across Apple devices through a user-selected iCloud Drive file. Credentials stay separate.
- Show Codex and Claude icons, function-based agent names and in-app join alerts with live navigation.
- Add opt-in `--summaries` to share local action and topic labels without verbatim text, commands or tool output.
- Connect from iPhone and iPad using the SwiftUI app or a mobile browser. The app includes the offline demo and uses the hosted Web dashboard for live updates and replay.
- Verify and save a server host, port and reader key from Mac (`⌘,`), local Web or `./relaycomb client server --host … --port … --reader …`.
- View only reported snapshots on a computer with `reporter.json`. A server outage never switches that viewer to local logs. Hybrid mode remains available on a separate viewer.
- Give tasks stable names before upload without using prompts or paths in metadata mode. Select up to 128 tasks per metadata snapshot across projects and runtimes. Content sharing stays opt-in and capped at 20 recent tasks. The 2 MiB cap still applies.
- Edit or reset local names without touching the logs. Start the server with `--allow-renaming` to let all readers edit shared names that persist across subsequent reports.

**Upgrading from the last public release (2.2.0).** This release includes the 2.3 and 2.4 changes below. Reinstall the Mac app and any Codex plugin, and redeploy direct SSH with `Remote.command` if used. For an existing private sync installation, back up the stopped server database and private configuration, restart the updated server with the same configuration directory, then restart reporters and viewers. Import the reader on each reporting computer used for viewing. See [sync and migration](docs/Sync.md) and [installation and checksum verification](docs/INSTALL.md). Physical iPhone and iPad installs require Xcode signing.

## 2.4.0

- Put up to four tasks on one canvas with per-task activity, a shared timeline, fixed 142 × 164 CSS pixel hit areas and independently animated text lines.
- Add the native Mac toolbar, mode selector, keyboard shortcuts and inspector sidebar. Honor changes to Reduce Motion.
- Separate role labels from operating state. Show stale source information, including when a server is disconnected.
- Add optional per-user reporting, a private multi-device server with a hosted read-only Web view, and separate local, server and hybrid reader modes. Reporting is off until configured and started.
- Redeploy the SSH files or reinstall the Codex plugin to use this version.

## 2.3.5

- Keep honeycomb nodes at their default size during replay, live updates, resizing and branch folding. Pan by dragging, scrolling or using a trackpad. Home returns to the root agent.

## 2.3.4

- Match the native macOS title bar and canvas header across both system appearances and canvas themes.
- Scope native polling to the visible inspector, discard detached WebKit documents and close the collector pipe with the window.
- Avoid reassigning the canvas backing dimensions on theme changes. Clear completed plugin request timers.
- Limit serialized response caching to 8 MiB and 12 entries. Release stale title data after log rotation or truncation.
- Remote users should redeploy the matching scripts with Remote.command.

## 2.3.3 (macOS)

- The native title bar, toolbar and inspector now follow the system appearance. The canvas theme remains independent. The collector, plugin and remote deployment remain at 2.3.2.

## 2.3.2

- Coalesce timeline drags once per frame and query indexed event offsets for graph state, counts and history.
- Preserve expanded activity rows on append. Show 24 initial entries and load more on demand.
- Improve canvas density, pixel alignment and text contrast on honeycomb nodes.

## 2.3.1

- Restored hexagonal nodes with a compact honeycomb layout, matching event ripples and hexagonal hit areas. Larger or crowded trees retain a layered layout with hexagonal nodes.

## 2.3.0

- Added porcelain and night themes, moving messages, activity ripples, live freeze and event replay.
- Layered ownership trees support branch folding, full-path navigation and directed cross-branch messages.
- Added fallback parent paths for nested Codex threads and improved Claude delegation timestamps.
- Added project profiles for Codex and Claude Code, five development workflows and profile validation.

## 2.2.0

- Discover Claude Code and Codex sessions together. Filter by source in the canvas and native inspector.
- Link Claude Code Agent and Task calls to local subagent transcripts, including background task notifications.
- Install the macOS app into the current account with Install.command. Install-Claude.command optionally registers Claude-only MCP tools.
- Added tests for partial transcripts, asynchronous results, task boundaries and runtime isolation.

## 2.1.0

- Added a console theme with context gauges, illuminated keys, cable traces and a time slider. The original hexagonal graph remains available.
- Added previous and next event controls, keyboard stepping, Home to fit and reduced-motion support.
- Added an isolated remote script directory for this release. Run Remote.command again on upgrade.

## 2.0.0

First public release.

- Live Codex graph with parent links, message direction, tool groups and context estimates.
- Task search, per-agent filters, event replay and detachable browser windows.
- SwiftUI Mac inspector and WebKit canvas on Apple Silicon.
- Local Codex marketplace plugin, MCP Apps widget and fallback text tools.
- Optional SSH and loopback HTTP MCP transports.
- Offline synthetic demo, bilingual guides and collector regression tests.

The interface is currently in Simplified Chinese. Inline rendering depends on host capabilities. Remote deployment requires an existing SSH relationship.
