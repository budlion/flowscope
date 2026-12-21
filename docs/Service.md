# FlowScope 上报服务 / Reporter service

[中文](#使用方法) · [English](#usage)

## 使用方法

只查看本地 Agent 时，直接使用 `./flowscope client local` 和 `./flowscope web`。本地查看独立于上报进程。以下操作适用于需要向服务器发送快照的执行设备。

在这台设备的日志所属账户下操作。把源码包放在长期保留且后台进程有权读取的目录中。使用服务器为这台设备单独签发的 `reporter-laptop.json`，其中 `laptop` 为示例设备 ID。配置中的回环地址要求本机运行服务器或已建立隧道。跨设备直连时，在配置命令后加 `--url https://sync.example.org`，换成你的 HTTPS 服务地址。

```sh
./flowscope configure reporter-laptop.json
./flowscope service enable --now --dry-run
./flowscope service enable --now
./flowscope service status
```

`configure` 保存配置，默认只上报元数据。需要限制范围时加 `--project` 和项目的绝对工作目录，可重复指定。需要传送任务标题及事件文本时才显式加 `--include-content`。重新配置时应重新列出所有需要的范围和选项。更换配置前先执行 `./flowscope service stop`，确认后再执行 `./flowscope service start`。每个账户仅管理一个上报服务。

| 命令后缀 | 行为 |
| --- | --- |
| `install` | 写入或更新服务定义，保留原来的自启选择 |
| `start` / `stop` | 立即启动或停止，保留自启选择。启动时会自动生成定义 |
| `restart` | 重新加载定义和配置，立即启动 |
| `enable` / `disable` | 打开或取消登录自启，保留当前运行状态。加 `--now` 同时启动或停止 |
| `status` | 显示用户服务状态和最近保存在本地的上报结果 |
| `uninstall` | 停止、取消自启并移除服务定义。保留凭据、待传快照和服务器数据 |

所有命令均支持 `--dry-run`。预览假定进程未加载，只打印计划，跳过文件写入、凭据验证和系统调用。请用实际 `status` 核对服务状态。上报状态字段包括最近一次成功时间 `last_success`（UTC）、当前序号 `seq`、待传快照 `pending` 和因容量限制未进入快照的任务数 `omitted`。这些字段是上次保存的结果，进程停止后也会保留。网络中断时以最新快照替换旧的待传快照，恢复后继续上报。需要前台诊断时，先停止服务，再运行 `./flowscope report --once`，这会实际发送一次快照。

- macOS 使用当前图形登录会话的 LaunchAgent。启用自启后，定义保存在 `~/Library/LaunchAgents/local.flowscope.reporter.plist`。若系统限制后台活动，请检查登录项和后台活动设置。退出登录会结束此用户会话。
- Linux 使用 `systemctl --user` 和 `flowscope-reporter.service`，要求运行中的用户级 systemd 管理器。服务随用户管理器启动。FlowScope 不修改系统级开机策略。
- 系统服务记录 Python、入口文件、配置和两种日志目录的绝对路径及 `FLOWSCOPE_RUNTIME`。使用自定义环境时，每次管理服务请保留相同设置。移动源码包或切换 Python 后，在新位置执行 `./flowscope service restart`。请将配置和状态文件保存在当前账户的私有目录中。

## Usage

Local viewing works independently with `./flowscope client local` and `./flowscope web`. For publishing, run the four commands above under the account that owns the logs. Keep the source tree in a stable location readable by the user service. Import the device-specific file issued by your server. A loopback URL needs a local server or tunnel. For direct access, append `--url https://sync.example.org` to the configure command, substituting your HTTPS origin.

The default is metadata only. Repeat `--project` with exact working directories to restrict collection for upload. Only add `--include-content` when titles and event text may be shared. Stop before reconfiguring, specify all desired options again, then start. One reporter service is managed per user.

| Command after `./flowscope service` | Effect |
| --- | --- |
| `install` | Write or update the definition and preserve the login preference |
| `start` / `stop` | Run or stop now and preserve the login preference. Start installs automatically |
| `restart` | Refresh the definition, reread configuration and run now |
| `enable` / `disable` | Change automatic startup. Add `--now` to start or stop as well |
| `status` | Inspect the service and the last saved upload result |
| `uninstall` | Stop, disable and remove service definitions. Keep credentials, pending data and server records |

Add `--dry-run` to preview the plan assuming an unloaded service, without validating credentials, writing files or calling a service manager. Check actual status separately. The saved sequence, pending flag, omitted task count and UTC time of the last successful upload survive a stop. A network outage retains only the latest bounded snapshot. For troubleshooting, stop the service first and use `./flowscope report --once` to send one real snapshot.

macOS uses a [per-user LaunchAgent](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) in the GUI login session. Check login items and background activity approval if necessary. Linux requires a running [systemd user manager](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) and uses `flowscope-reporter.service`. FlowScope leaves system startup policies unchanged.

The definition captures the Python executable, script path, configuration and log directories, and `FLOWSCOPE_RUNTIME`. Keep custom environment settings consistent across invocations. After moving the source or changing Python, run `./flowscope service restart` from the new location. Keep credentials and saved state private to the account.
