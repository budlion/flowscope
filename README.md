# RelayComb

**[Team Preview · Mac Beta 3](https://github.com/budlion/relaycomb/releases/tag/v6.0.0-beta.3)** · [Try the offline sample](docs/Team.md#english) or use `./relaycomb team --project .` from source. In the source workbench, model calls require explicit opt-in. Once enabled, they have no call-count limit and may incur charges. Switch between the original monitor and active projects inside the Mac preview. Address a node, role or individual in the persistent composer. Review Chinese commands, project checks and role practices on the Mac. Connect two Macs through a trusted SSH host or a standalone TLS relay.

**[Download Android](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-android.apk)** · [Automatic updates](android/README.md#automatic-updates) · [Scan to sign in](android/README.md#scan-to-sign-in) · [Try the offline foldable map](https://github.com/budlion/relaycomb/releases/download/v5.9.0/Foldable.html). Open the screen during replay to see more nodes without losing the selected task or playback position.

**On Android 5.6.0 or earlier, install 5.9.0 over the existing app once to enable updates.**

**5.9.0** · [What changed](CHANGELOG.md#590). Choose **定位节点**, search by name or runtime and filter by state. Arrow keys move through results. Enter reveals the node and Escape closes the list. Results follow the playback cursor, including folded branches. [Measure interaction on a phone or tablet](CONTRIBUTING.md#offline-device-probe).

Use [the reporter index](docs/Service.md) to inspect tasks outside the live window on the reporting machine. In **协作中心 → 复盘**, load older measurements on demand.

Large replays reuse honeycomb positions and connector geometry. Status and replies follow the current cursor while scrubbing.

The reporter prioritizes active tasks, then projects and recent tasks. See [reporter compatibility](docs/Service.md) or run `relaycomb service status`.

**Distribution** · [TestFlight channel for macOS, iPhone and iPad](macOS/README.md) · [History and critical paths](docs/Operations.md) · [Trace evidence](docs/Harness.md) · [Mobile delivery](docs/Push.md)

Open `Demo.html` to watch messages move between agents. Hover over a cell to revisit the latest exchange. For a longer review, choose **协作中心 → 复盘** and select **开发** to compare synthetic runs. Select a handoff on the critical path to replay it.

[What's new in Operations](docs/Operations.md) · [Notifications and APNs](docs/Push.md)

Switching to RelayComb requires a one-time [manual Mac install](docs/INSTALL.md#mac). Read the [migration guide](docs/Migration.md) before moving your hub or pairing new devices.

Open the Operations sheet from the toolbar menu or press Shift+O. Trace a branch with Spotlight, scrub across tracks, review attention signals, compare measured outcomes and resume tasks on another viewer. The Mac menu bar, iPhone Live Activities and iPad follow controls keep a task in view. Sharing engineering evidence and sending notifications require explicit opt-in.

**[5.9.0 source](CHANGELOG.md#590)** · [Pair a viewer](docs/Pairing.md) · [Download 5.9.0](https://github.com/budlion/relaycomb/releases/tag/v5.9.0) · [Previous release 5.6.0](https://github.com/budlion/relaycomb/releases/tag/v5.6.0)

[![CI](https://github.com/budlion/relaycomb/actions/workflows/ci.yml/badge.svg)](https://github.com/budlion/relaycomb/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/budlion/relaycomb)](https://github.com/budlion/relaycomb/releases/tag/v5.9.0)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**Follow a task across agents and tools. See who called whom, what returned and what is still waiting.**

[RelayComb 3.1](docs/Harness.md) adds a cross-tool graph, explicit tracing for 19 named runtimes and custom agents, and opt-in balance alerts. The guide distinguishes native logs, imported streams and instrumented calls. [Download a cross-tool replay](https://github.com/budlion/relaycomb/releases/download/v5.9.0/Harness.html) and open it offline.

[中文说明](README.zh-CN.md) · [Download](https://github.com/budlion/relaycomb/releases/tag/v5.9.0) · [How it works](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

RelayComb turns Codex and Claude Code sessions into a live graph. Read local logs or connect to your private server from Mac, iPhone, iPad or a browser. Select a node to see its activity, follow an arrow to inspect a message, or scrub through the task to revisit a handoff. The current interface is in Simplified Chinese.

![RelayComb showing a three-level team of eight agents exchanging messages during a simulated search feature rollout](Motion.gif)

*The preview and offline demo use synthetic data. Local project filters use working directories. The default server view uses aliases.*

## Try it in a minute

**No logs needed.** Download [Demo.html](https://github.com/budlion/relaycomb/releases/download/v5.9.0/Demo.html) and open it in a modern browser. Press Space for replay, drag to pan or scroll vertically and horizontally. Hold Shift while scrolling to pan sideways. The canvas only pans. Each view uses a fixed cell size.

**For your own sessions**, use a machine running Codex or Claude Code with Python 3.10 or newer. The web viewer uses the Python standard library and ships with a prebuilt UI.

```sh
git clone --branch v5.9.0 https://github.com/budlion/relaycomb.git
cd relaycomb
python3 -I -B src/monitor.py
```

The browser opens a random loopback URL. Keep the terminal open and use Control-C to stop. Set `CODEX_HOME` for a nonstandard Codex installation. On first use, a large log directory can take a while to index.

## Catch up and check returns

Open **回顾** with the waveform button. The title opens the task picker. View controls are under the ellipsis on small screens. Choose a time window or use **标记看到这里** before stepping away. **近期变化** groups activity by task and prioritizes failures and interruptions. Tap a change to replay recorded handoffs. **返回实时** takes you back to the live canvas.

Star a task in **我的关注** for in-app alerts while it is visible in the foreground. In **交付核对**, pick a task, inspect the latest assignment and reply for each branch, and mark a reply as seen. A new reply clears that check. These controls use the records already on the canvas. The browser keeps review preferences locally when storage is available. Plan on session-only marks in the native apps and embedded views.

For a quieter display, use **常驻**. On [iPad](iPad/README.md), **常驻亮屏** also keeps the screen awake until you exit or switch away.

### Follow a batch of assignments

Open the lead node and choose **等这批回传**. Pending direct children are preselected. Lock the selection to exclude later arrivals. Only replies to the immediate parent count. Reassignments, clipped records and stale snapshots need review. Open the counter to locate a branch or replay a reply. The batch clears on a task switch or reload. Optional foreground tones for approval requests and batch completion start muted.

**回顾** shows up to two priority items first, with approvals ahead of failures and interruptions. Expand to see the rest. Retry clues require at least three sequential failures under the same caller and tool within 15 minutes, at most five minutes apart. Without per-call usage the panel reports only failures. In **交付核对 → 决策与模板**, select replies, preview shared vocabulary summaries and add your decision. Confirm acceptance before extracting an editable local template. Templates retain preset roles, tools, dependency numbers and checks only. They never dispatch work.

## One canvas, multiple tasks

The Mac app, hosted viewer and offline demo open in **总览**. The task view is **对话**. Select a letter to pan to a cluster. Its heading shows the execution source, agent count and latest event. The activity strip jumps to the latest sender. Each cluster has isolated node identities. The overview keeps the selected turn and prioritizes recent active turns, up to four tasks with 128 nodes and 120 events each. Longer tasks reserve part of that window for calls, assignments and the latest progress per agent. Timelines use device timestamps. Check clock differences before comparing hosts.

Coordinators and workers use two fixed sizes, about 142 × 164 and 104 × 120 CSS pixels in task view, 87 × 100 and 66 × 76 in overview. Drag to pan. Selection, replay and new arrivals leave the sizes unchanged. Each cell shows the execution tool. Nested agents inherit their tool unless a different runtime is recorded. Unavailable icons use short labels. Hover or tap a cell to see the full name, role, state, assignment and progress as of the playback position. Use the popover to locate the agent, collapse or expand its branch, or open **查看详情**. Press Escape or tap the background to dismiss it. With the canvas focused, Enter opens the selected agent or group root.

In live view and replay, a brief bubble shows new dialogue beside the speaker when space permits. Narrow screens and dense hives prefer a caption above the playback controls. Assignments appear beside the recipient. The bubble fades after about three seconds. Hover or tap the cell to revisit the latest exchange. Fast replay combines rapid updates. Shared summaries are labeled **摘要**. Tool output and withheld content never appear in automatic previews. These previews stay off in wallboard mode.

Select **待确认** to cycle through requests for confirmation and **已回传** to visit agents that returned a result to their parent, newest first. Both counts include collapsed branches and follow the replay position. Finishing a task alone does not count as returning a result. A return does not imply acceptance. Select the tool icon at the upper left of a task for the full status breakdown.

An amber palm marks a request, a teal check marks a return. A short highlight follows each exchange. Rapid bursts share a highlight while retaining individual events. Scrubbing and Reduce Motion use immediate updates. The Mac app has a native toolbar, a SwiftUI inspector, ⌘K for task selection and ⌥⌘I for activity.

## Connect other devices

[Set up private sync and hosted Web](docs/Sync.md) · [Manage the reporter](docs/Service.md) · [iPhone and iPad setup](iPad/README.md)

1. On the computer running Codex or Claude Code, configure the reporter and run `./relaycomb service enable --now`. This starts reporting and enables startup at login. The default snapshot omits prompts and working directory paths.
2. On Mac, press `⌘,` or choose **… → 设备配对与同步** in the local Web toolbar. Check the address and connect. Enter a pairing code or import an existing reader in Advanced. A computer with `reporter.json` shows only server snapshots, even during an outage. A separate viewer can combine local and remote tasks with `./relaycomb client hybrid`.
3. On iPhone and iPad, try the built-in offline demo or connect to the hosted Web dashboard for live updates and replay. Use HTTPS or an SSH tunnel running on the phone or tablet. The app reads no local session logs. For touch access without the app, open the hosted page in a mobile browser.

### Name a task

**Share a connection.** In server settings on Mac, iPhone or iPad, save `RelayComb.json` to iCloud Drive and link the same file from each device. It carries the HTTPS host and port only. Import the reader credential separately. Confirm updates to the linked file when the address changes.

**Follow new agents.** Runtime icons distinguish Codex and Claude. A local reader keeps explicit Claude subagent names. Reporters share only function labels such as code review or mobile development, inferred from the role, name and Claude assignment. Metadata-only viewers see tool counts when available. Tap a join notification to locate that agent in the live graph. Historical replay never triggers a join.

**Optional summaries.** Configure the reporter with `--summaries` to share short action and topic labels inferred locally. Unrecognized content is omitted. No prose excerpts, commands or tool output enter summaries. See [reporting modes](docs/Sync.md).

The reporter names each task before uploading metadata. For example, `Codex · 05-21 09:30 · 3f8b61` uses the runtime, start time and a short ID. Open the task chooser and tap the pencil to rename a task. Choose **恢复默认** to reset it. Local names stay on your computer. For shared names the server administrator must enable `--allow-renaming`. Legacy readers can then edit the same names and subsequent reports preserve them. [Details and permissions](docs/Sync.md#4c-name-a-task)

## Local install

[Mac, iPhone, iPad and Claude Code setup](docs/INSTALL.md) · [Download source](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-source.zip) · [中文安装指南](INSTALL.zh-CN.md)

Quit the previous version, open the [notarized Mac disk image](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-macos-arm64-notarized.dmg) and drag **RelayComb.app** to Applications or replace your copy in `~/Applications`. Open the app. Select Claude Code or Codex in the task chooser. Both sources are detected by default. No hooks, API keys or MCP registration are needed to view local logs. Use `RELAYCOMB_RUNTIME=claude` or `RELAYCOMB_RUNTIME=codex` for a single-source collector.

## Pick a way to run

| Surface | Start here | What to expect |
| --- | --- | --- |
| Web | Run the command above or double-click `Web.command` on macOS | Canvas, per-agent activity, tool groups, event replay, detachable windows |
| Mac | [Download the notarized arm64 build](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-macos-arm64-notarized.dmg) | Apple Silicon, macOS 14+, Python 3.10+. SwiftUI window, WebKit canvas and a native SwiftUI inspector |
| Android 8.0+ | [Signed APK](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-android.apk) · [HTTPS and offline setup](android/README.md) |
| iPhone and iPad | [Build for your device](iPad/README.md) or download the [arm64 simulator build](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-ios-simulator-arm64.zip) | iOS or iPadOS 17+, SwiftUI connection screen, hosted WebKit dashboard and offline demo. Physical devices require signing in Xcode |
| Claude Code | Optional Install-Claude.command after Mac installation | Local stdio MCP, user scope, Claude logs only |
| Codex | Run `./Install-Plugin.command` with Codex CLI on macOS | Local marketplace and MCP tools. Inline rendering needs a host with MCP Apps support |
| Remote | [SSH and optional HTTP MCP](docs/REMOTE.md) | Read sessions on a machine you control, through an existing trusted SSH connection |

The Mac download contains a Developer ID signed app with a stapled Apple notarization ticket. [Download its SHA-256 checksum](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-macos-arm64-notarized.dmg.sha256). [Source builds](CONTRIBUTING.md) use an ad hoc signature by default.

## Canvas and playback

On a phone or tablet, drag the background with one finger to pan, tap a hexagon and choose **查看详情** to open its activity, or drag the timeline to scrub. Nodes stay at their original size. On narrow screens the activity panel overlays the canvas. Use **… → 收起活动面板** to close it.

On macOS the native toolbar follows system appearance. The canvas theme is independent. The native inspector only polls while open.

On wider screens, choose **瓷白** for porcelain hexagons or **夜色** for dark mode. The viewer respects reduced motion. A fine stroke follows each handoff and fades into the destination. The inner edge of a cell gently changes tint during local activity. Repeated events on a link share the same highlight. Only the offline demo loops sample events.

Use **暂停实时** to freeze and **跟随实时** to catch up. Play starts an event-ordered replay. In the task view, the minus sign on a parent also collapses its branch. Its external traffic rolls up to the visible ancestor. **定位 Agent** expands and centers a node by full path. Solid lines show ownership, dashed lines show other directions of communication.

See the [developer workflow](docs/Agent-Workflow.md) for 15 roles, five workflows and four modes in Codex and Claude Code. Profiles do not launch agents automatically.

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left / right | Previous / next event |
| Home | Center the root agent |
| Esc | Clear the current selection |

Keyboard shortcuts work when the canvas page has focus. Click an empty part of the canvas after using a form control.

## Read the graph

- Select the project name in the upper left to switch tasks. Search by title, project or working directory. The current task stays selected as new ones appear.
- Arrows point to recipients. Purple marks delegation, green marks child-to-parent traffic, and blue marks other messages. A count combines messages in one direction. Gold labels group recent tool calls.
- Select a node and choose **查看详情**, then open a record in the activity panel. Use **定位到此刻** to jump to that event. **跟随实时** resumes the latest view.
- The bottom strip follows event order. Replay speed ranges from 1× to 8×. Context percentages use the latest available token count and window size. They are estimates, not cost figures.

## Before connecting real sessions

In local mode the collector reads `sessions/**/rollout-*.jsonl` and `session_index.jsonl` under the Codex home directory, plus transcripts and subagent metadata in the Claude Code projects directory under `CLAUDE_CONFIG_DIR` (default `~/.claude`). It does not change those logs. Project filters affect display only. Anyone with access to the viewer or its MCP tools may see session titles, paths, progress text and messages. Do not share the live URL. See [security and privacy](SECURITY.md).

Log formats vary. Encrypted messages can show a sender, recipient and timestamp without a readable body. Missing records can leave gaps. RelayComb cannot automatically access hosted Codex tasks.

## Credits and license

RelayComb is an independent derivative of the canvas in [DFearing/multi-agent-flow](https://github.com/DFearing/multi-agent-flow), based on [Simon Patole’s Agent Flow](https://github.com/patoles/agent-flow). See the [source map and modifications](docs/UPSTREAM.md), [NOTICE](NOTICE) and [Apache 2.0 license](LICENSE). RelayComb is not an official OpenAI product.
