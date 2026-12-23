# RelayComb 上报服务 / Reporter service

[额外来源与额度共享](Harness.zh-CN.md) · [Additional sources and quota sharing](Harness.md)

[中文](#使用方法) · [English](#usage)

## 上报性能

5.3 上报端仅在服务器同时确认快照并返回 `RelayComb-Rows: 1` 时复用相同行。基线与服务器、设备、序号和摘要绑定。任务可以重排、更新或删除。旧服务器仍使用完整行或完整快照。用 `service status` 区分 `row_delta`（行复用）、`delta`（仅复用详情）和 `full`（全量）。基线失效时按原序号重发完整快照。

在配置好的上报机运行 `./relaycomb report --index --limit 50`。将返回的 `nextCursor` 传给下一次的 `--cursor`，直到值为 null。此命令扫描当前环境的日志，遵守配置的来源与项目范围，可加 `--project` 进一步限定。结果只列出选择窗口外的任务标识摘要、项目标识摘要、工具、活动状态和最近时间。它不展开详情、不联网、不写上报队列。窗口依据本次扫描计算，翻页期间任务可能变动。因字节上限或无效数据被排除的窗口内任务见 `service status`。

从 5.1 起，运行中的上报端只在内存里复用相同输入的元数据和短摘要结果。缓存最多保留 128 项，编码后内容总量上限为 8 MiB，实际进程内存另含对象开销。全文模式跳过缓存。项目范围、事件窗口和截断位置每轮重新检查。

上报进程启动时先发送普通 JSON。服务器确认同一序号并返回 `Accept-Encoding: gzip` 后，后续至少 4096 字节且压缩有收益的快照才会使用 gzip。旧服务器无需配置。若回滚后服务器返回 400 或 415，上报端用原序号重试一次普通 JSON。服务器对传输和解压后的正文均限制为 2 MiB。心跳、脱敏和重试队列保持原有规则。

## 使用方法

尚未配置上报时，可以用 `./relaycomb client local` 和 `./relaycomb web` 只看本机。配置目录中有 `reporter.json` 时，Mac、本地 Web 和 Codex 插件只从服务器读取已上报的数据，还需配置 `reader.json`。暂停或卸载服务会保留配置。要恢复本机直读，请参考[同步指南](Sync.zh-CN.md)。

在这台设备的日志所属账户下操作。把源码包放在长期保留且后台进程有权读取的目录中。使用服务器为这台设备单独签发的 `reporter-laptop.json`，其中 `laptop` 为示例设备 ID。配置中的回环地址要求本机运行服务器或已建立隧道。跨设备直连时，在配置命令后加 `--url https://sync.example.org`，换成你的 HTTPS 服务地址。

```sh
./relaycomb configure reporter-laptop.json
./relaycomb service enable --now --dry-run
./relaycomb service enable --now
./relaycomb service status
```

`configure` 保存配置，默认上报全部可读取项目的元数据。上报前按运行时、开始时间和短标识为任务命名，不读取本地别名作为上报名称。元数据与短摘要快照按活跃任务、各运行时和工作目录的最新任务、其余最近任务依次选取，最多 128 个任务、2 MiB。启用正文时只选最近 20 个任务。需要限制范围时加 `--project` 和项目的绝对工作目录，可重复指定。需要传送任务标题及事件文本时才显式加 `--include-content`。重新配置时应重新列出所有需要的范围和选项。更换配置前先执行 `./relaycomb service stop`，确认后再执行 `./relaycomb service start`。每个账户仅管理一个上报服务。

| 命令后缀 | 行为 |
| --- | --- |
| `install` | 写入或更新服务定义，保留原来的自启选择 |
| `start` / `stop` | 立即启动或停止，保留自启选择。启动时会自动生成定义 |
| `restart` | 重新加载定义和配置，立即启动 |
| `enable` / `disable` | 打开或取消登录自启，保留当前运行状态。加 `--now` 同时启动或停止 |
| `status` | 显示用户服务状态和最近保存在本地的上报结果 |
| `uninstall` | 停止、取消自启并移除服务定义。保留凭据、待传快照和服务器数据 |

运行 `./relaycomb service status` 查看最近生成的快照。新版的 `coverage` 行仅保存在本机。若 `pending=yes`，服务器可能仍显示上次成功上传的内容。旧版状态文件可能只有第一行。

- `eligible` 是项目筛选后的任务数，等于 `selected` 加 `omitted`。`active` 是已选任务中的活跃数。
- 未纳入的任务按原因分为正文窗口外的 `window`、超出 128 个名额的 `limit`、字节不足的 `budget` 和无法生成有效记录的 `invalid`。同一任务只计一次。已纳入但仅显示节选的任务不计入遗漏。
- 例如，436 个小任务中选入 128 个，另有 308 个因名额限制未纳入。快照不会自动轮换，也不会补录历史。回退到旧版上报端可恢复旧选择规则，无需迁移服务器。

所有命令均支持 `--dry-run`。预览假定进程未加载，只打印计划，跳过文件写入、凭据验证和系统调用。请用实际 `status` 核对服务状态。上报状态字段包括最近一次成功时间 `last_success`（UTC）、当前序号 `seq`、待传快照 `pending` 和因容量限制未进入快照的任务数 `omitted`。这些字段是上次保存的结果，进程停止后也会保留。网络中断时以最新快照替换旧的待传快照，恢复后继续上报。需要前台诊断时，先停止服务，再运行 `./relaycomb report --once`，这会实际发送一次快照。

- macOS 使用当前图形登录会话的 LaunchAgent。启用自启后，定义保存在 `~/Library/LaunchAgents/local.relaycomb.reporter.plist`。若系统限制后台活动，请检查登录项和后台活动设置。退出登录会结束此用户会话。
- Linux 使用 `systemctl --user` 和 `relaycomb-reporter.service`，要求运行中的用户级 systemd 管理器。服务随用户管理器启动。RelayComb 不修改系统级开机策略。
- 系统服务记录 Python、入口文件、配置和两种日志目录的绝对路径及 `RELAYCOMB_RUNTIME`。使用自定义环境时，每次管理服务请保留相同设置。移动源码包或切换 Python 后，在新位置执行 `./relaycomb service restart`。请将配置和状态文件保存在当前账户的私有目录中。

## Reporter performance

In 5.3, a matching acknowledgement plus `RelayComb-Rows: 1` lets the reporter reference unchanged positions and runs. The base is specific to an origin, device, sequence and digest. Reordering, updates and deletes are supported. Old relays keep full rows or snapshots. Check `service status` for `row_delta` (row reuse), `delta` (details only), or `full`. A stale base causes a full retry at the same sequence.

Run `./relaycomb report --index --limit 50` on the configured reporter. Pass the returned `nextCursor` as `--cursor` until null. This local scan honors configured sources and projects in the current environment. Use `--project` to narrow it further. It lists only hashed task and project identifiers, runtime, active flag and timestamp outside the current selection window. It does not expand details, contact the server or write the queue. The window can move between scans. See `service status` for counts excluded inside the window by size or validation.

Starting in 5.1, a running reporter reuses metadata and short summary projections for identical inputs. It keeps up to 128 entries in memory with an 8 MiB encoded payload budget plus object overhead. Full content bypasses this cache. Each scan checks scope, event windows and available space again.

Each process starts with plain JSON. After the server acknowledges the same sequence with `Accept-Encoding: gzip`, subsequent snapshots of at least 4096 bytes use gzip when smaller. Older hubs need no changes. After a downgrade, HTTP 400 or 415 triggers one plain retry with the same sequence. The hub limits both transmitted and decoded bodies to 2 MiB. Heartbeats, redaction and the retry queue retain their existing behavior.

## Usage

Without a reporter configuration, view local logs with `./relaycomb client local` and `./relaycomb web`. When `reporter.json` exists, Mac, local Web and the Codex plugin use only server snapshots and need `reader.json`. Stopping or uninstalling the service leaves this setting intact. See [source selection and recovery](Sync.md).

For publishing, run the four commands above under the account that owns the logs. Keep the source tree in a stable location readable by the user service. Import the device-specific file issued by your server. A loopback URL needs a local server or tunnel. For direct access, append `--url https://sync.example.org` to the configure command, substituting your HTTPS origin.

The default is metadata from all readable projects. The reporter generates names before upload using the runtime, start time and a short identifier. Local aliases stay on the viewing computer. Metadata and summary snapshots prioritize active tasks, the newest task per runtime and directory, then other recent tasks, up to 128 tasks and 2 MiB. Content mode selects the latest 20 tasks. Repeat `--project` with exact working directories to restrict collection for upload. Only add `--include-content` when titles and event text may be shared. Stop before reconfiguring, specify all desired options again, then start. One reporter service is managed per user.

| Command after `./relaycomb service` | Effect |
| --- | --- |
| `install` | Write or update the definition and preserve the login preference |
| `start` / `stop` | Run or stop now and preserve the login preference. Start installs automatically |
| `restart` | Refresh the definition, reread configuration and run now |
| `enable` / `disable` | Change automatic startup. Add `--now` to start or stop as well |
| `status` | Inspect the service and the last saved upload result |
| `uninstall` | Stop, disable and remove service definitions. Keep credentials, pending data and server records |

Run `./relaycomb service status` for local counts from the latest generated snapshot. When `pending=yes`, the server may still show the previous upload. Older state files may have no `coverage` line.

- `eligible` counts tasks after project filtering and equals `selected` plus `omitted`. `active` counts selected active tasks.
- Exclusions are counted once each under `window` (outside the content window), `limit` (row cap), `budget` (byte cap), or `invalid` (unusable record). A truncated task still counts as selected.
- For example, 436 small eligible tasks can yield 128 selected and 308 excluded by the row cap. This does not rotate snapshots or backfill history. Restoring the previous reporter restores the previous selection rules without a server migration.

Add `--dry-run` to preview the plan assuming an unloaded service, without validating credentials, writing files or calling a service manager. Check actual status separately. The saved sequence, pending flag, omitted task count and UTC time of the last successful upload survive a stop. A network outage retains only the latest bounded snapshot. For troubleshooting, stop the service first and use `./relaycomb report --once` to send one real snapshot.

macOS uses a [per-user LaunchAgent](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) in the GUI login session. Check login items and background activity approval if necessary. Linux requires a running [systemd user manager](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) and uses `relaycomb-reporter.service`. RelayComb leaves system startup policies unchanged.

The definition captures the Python executable, script path, configuration and log directories, and `RELAYCOMB_RUNTIME`. Keep custom environment settings consistent across invocations. After moving the source or changing Python, run `./relaycomb service restart` from the new location. Keep credentials and saved state private to the account.
