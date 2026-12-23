# RelayComb 多设备同步与本机直读

[跨工具追踪、额外来源和额度共享](Harness.zh-CN.md)

**5.9.0**可以[独立配对](Pairing.zh-CN.md)每个新查看设备，省去传递共享查看文件的步骤。旧查看文件保留原权限，配对设备只能读取全部已上报项目，即使启用 `--allow-renaming` 也不能改名。使用反向代理时，在现有托管页面路由外转发 `/v1/pair/*` 和 `/pair/*` 的 POST 请求，保留原始 Host、Origin 和 X-RelayComb 请求头。管理端和服务器需使用同一 HTTPS 地址。

[English](Sync.md) · [上报服务](Service.md) · [单机 SSH 直读](REMOTE.md)

**只看本机**时，在未配置上报的电脑运行 `./relaycomb client local` 和 `./relaycomb web`，直接读取当前用户可访问的 Codex 和 Claude Code 日志。无需同步凭据或后台服务。

**上报和查看在同一台电脑**时，只要配置目录里有 `reporter.json`，Mac、本地 Web 和 Codex 插件就强制使用**服务器模式**。这些入口只显示通过上报端获取的数据。查看端仍需单独配置 `reader.json`。服务器不可用时不会切回本机日志。仅停止上报服务不会改变该行为。

**浏览器、iPhone 和 iPad** 可以直接登录托管页面或通过 [iOS 应用](../iPad/README.md)连接服务器，都只显示已上报的快照。另一台未配置上报的电脑可以通过 `hybrid` 合并自己的本机任务。

**从另一台电脑看**时，把上报服务装在实际执行任务、保存日志的机器上。控制 Codex 的设备与执行任务的设备可能不同。RelayComb 按日志来源显示，不根据登录账号猜测设备。

```mermaid
flowchart LR
    A["执行机 A · 会话日志"] --> RA["用户级上报服务 A"]
    B["执行机 B · 会话日志"] --> RB["用户级上报服务 B"]
    RA -->|POST| S["私有服务器 · SQLite"]
    RB -->|POST| S
    S -->|"会话鉴权"| W["托管 Web · iOS"]
    S -->|"GET 条件轮询"| C["查看端采集器"]
    L["查看端本机日志"] -->|"local 或 hybrid"| C
    C --> V["Web · Mac · Codex 插件"]
```

| 查看模式 | 显示范围 | 断网时 |
| --- | --- | --- |
| `local` | 本机日志 | 保持本机更新 |
| `server` | 一个私有服务器上的多台执行机 | 已运行的查看端保留上次远端快照并标记过期 |
| `hybrid` | 未配置上报的查看机本地日志与服务器快照 | 本机继续更新，远端显示上次快照 |

## 连接服务器、上报端和查看端

执行机、服务器与需要本机直读的查看端使用同一份源码和 Python 3.10+，在各自源码目录执行命令。仅用浏览器登录的查看端可以跳过安装。默认配置目录为 `~/.config/relaycomb`。以下示例用 `laptop` 代表执行机，`flowhub` 代表已验证主机密钥的 SSH 别名。示例用的项目目录、别名和域名都需替换。

### 1. 在服务器创建权限并启动

```sh
export RELAYCOMB_CONFIG_DIR="$HOME/.config/relaycomb-hub"
./relaycomb server init --device laptop --label "开发机"
./relaycomb server serve --port 8768
```

`init` 只运行一次，创建 `server.sqlite3`、`reporter-laptop.json` 和 `reader.json`。单独设置服务器目录可避免与同机查看端的 `reader.json` 冲突。今后管理服务器的终端都要使用相同目录。`serve` 在前台监听 `127.0.0.1:8768`，保持进程运行。`service` 系列命令只管理上报进程。

通过受保护的渠道将 `reporter-laptop.json` 只交给该执行机，将 `reader.json` 只交给可信查看端。下文假定文件暂存在各自的 `$HOME/.config/relaycomb-import` 目录，文件权限为 `0600`。不要放进源码库或发送到聊天。上报凭据仅可写入对应设备，查看凭据能读取全部已上报设备和项目。若需不同的查看范围，请分设服务器和凭据。

### 2. 让执行机和查看端都能访问服务器

**SSH 隧道**适合已有 SSH 的环境。分别在执行机和查看端运行下方命令，并保持连接。与服务器同机的进程可以直接使用回环地址。若上报和查看同机，两者可共用一条隧道。[OpenSSH 本地转发](https://man.openbsd.org/ssh#L)只负责传输，这里无需运行 `Remote.command`。

```sh
ssh -N -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -L 127.0.0.1:8768:127.0.0.1:8768 flowhub
```

**HTTPS 反向代理**适合需要持续上报的设备。由受信任的代理终止 TLS，将 `/v1/snapshots` 的同步请求转发到服务器回环地址。开启共享改名时，还需转发 `POST /v1/task-name`。保留 `Authorization`、`Content-Length`、`Content-Type`、`If-None-Match` 与 `ETag`，支持 2 MiB 请求体。禁用缓存，避免记录凭据和请求正文。同步服务不提供内建 TLS 或公网账号管理。不要把查看端临时 Web 地址当成同步接口。

选择 HTTPS 时，在下面的 `configure` 命令末尾加 `--url https://sync.example.org`，第 4B 步使用对应的域名和端口。只填源地址，不带子路径、查询参数或账号。同步 API 客户端明文 HTTP 仅支持回环 IP，不跟随重定向。上报服务不会自动开启隧道。

### 3. 在执行机配置上报

```sh
./relaycomb configure "$HOME/.config/relaycomb-import/reporter-laptop.json" --project "$HOME/Projects/example"
./relaycomb report --once
./relaycomb service enable --now
./relaycomb service status
```

`report --once` 会实际发送一次快照。确认成功后可用 `service start` 仅启动本次，或用 `service enable --now` 立即启动并启用用户会话自启。`enable` 单独使用只改变自启设置。详见[上报服务说明](Service.md)。

- `--project` 精确匹配日志中的工作目录，可重复指定。省略时纳入所有可读取的项目。修改配置前先停服务，再次配置时要重新列出全部选项。
- 默认只上报元数据。上报端在发送前按运行时、开始时间和短标识生成任务名，名称不含提示词或路径。时间、状态、节点关系、计数和代号仍可能用于关联活动。只有明确接受共享原任务标题和事件正文时才使用 `--include-content`。基础遮盖不能清除所有秘密。
- 在每台新增执行机上重复配置前，先在服务器执行 `./relaycomb server add-device --device studio --label "工作站"`，分发对应的 `reporter-studio.json`。不同执行机不能共用同一个上报身份。

#### 共享短摘要

先停止上报服务。执行 `./relaycomb configure "$HOME/.config/relaycomb-import/reporter-laptop.json" --summaries`，保留原来的项目和地址参数，再执行 `./relaycomb service start`。重新配置时省略 `--summaries` 可恢复默认元数据模式。也支持前台 `report --once --summaries`。摘要与 `--include-content` 互斥。

上报端从任务标题、进展与通信中匹配固定词表，最多提取一个动作和两个主题。摘要可能不完全准确，所有查看者都能看到这些工作主题。未匹配的正文会省略，摘要不会包含原文片段、命令、工具参数和输出。即使在元数据模式下，上报端也会依次从角色、名称和 Claude 子任务自身的派工说明中识别职能。原名留在采集端，只发送预设职能名称，同名成员按启动顺序编号。无法确定职责时显示「通用执行」。

在 Mac 或 iOS 的连接设置里使用「iCloud 云盘配置」保存或关联同一文件。文件只有版本、HTTPS 地址和端口。打开设置或返回前台时会重新读取，确认地址后再连接。改写已关联文件需要确认，不会修改上报目的地。请单独保管查看和上报凭据。

### 4A. 使用托管 Web、iPhone 或 iPad

在服务器本机或已完成上述转发的查看端打开 [RelayComb 登录页](http://127.0.0.1:8768/)。使用准确的主机与端口。点击「选择 reader.json」并选择服务器签发的查看文件，或在密码框中输入文件里的 `token`。凭据通过同源表单提交，不要拼在 URL 中。上报凭据不能登录。`/view/` 只读取服务器数据库，不扫描服务器或浏览器所在设备的会话目录。

- 默认登录保存在内存中 30 分钟。HTTPS 配对或查看密钥登录前可选信任 30 天。SQLite 仅存会话与凭据的摘要、站点和固定到期时间。两类会话各保留 32 个。退出、到期或撤销后需重新登录。先备份数据库，再升级服务端。
- 若通过 HTTPS 访问网页，在服务器用 `./relaycomb server serve --web-origin https://sync.example.org` 启动，用实际浏览器源替换示例域名，不加结尾斜线。该选项将网页限制为一个 HTTPS 源，API 仍在回环地址接收请求。
- 反代需额外转发 `GET /apple-touch-icon.png`、`GET /`、`GET /view/`（保留查询字符串）、`POST /login` 和 `POST /logout`。若开启共享改名，还需转发 `POST /view/task-name` 并保留 `X-RelayComb`。保留原始 `Host`、`Origin`、Cookie 和安全响应头。使用独立的 HTTPS 域名，不记录请求正文、Cookie、敏感查询参数。
- 在 iPhone 和 iPad 上填写 HTTPS 域名和端口，轻点「连接服务器」后在托管页面登录。如果使用私有回环服务，先在手机或平板上单独建立 SSH 本地转发，再填写 `127.0.0.1` 和端口 `8768`。Mac 上的回环隧道只能在那台 Mac 上使用。
- 移动端「记住服务器地址和端口」只保存连接地址与端口。断开连接前请在托管页面先退出登录，结束服务端会话。还没有服务器时，可以点「查看离线演示」体验操作。

### 4B. 连接 Mac 或本地 Web

在 Mac 按 `⌘,`，或在本地 Web 工具栏点「服务器连接」。填写域名或 IP 和端口，省略协议和路径。HTTPS 通常用 `443`，上文的 SSH 隧道使用 `127.0.0.1` 和端口 `8768`。导入 `reader.json` 或输入其中的查看密钥，核对目的地址后点「测试连接」，再点「连接并保存」切换到服务器模式。更换地址需要提供对应的查看密钥。测试失败时，检查地址、端口、证书或隧道，重新导入匹配的查看文件。仅测试不会改变当前配置。更改查看地址不会修改上报目的地。

使用 HTTPS 时，也可在命令行完成相同配置。若使用上文的 SSH 隧道，将地址和端口换成 `--host 127.0.0.1 --port 8768`。

```sh
./relaycomb client server --host sync.example.org --port 443 --reader "$HOME/.config/relaycomb-import/reader.json"
./relaycomb client status
./relaycomb web
```

如果已有独立维护的本机隧道，可在配置目录放置 `tunnel.json`。例如 `{"host":"sync.example.org","port":8768,"local_port":8768}` 只会把**完全匹配**的域名与端口映射到本机回环端口。需要另行建立并维护 SSH 隧道。

设置变更后，重启其他已打开的查看端和使用本地插件的 Codex。未配置 `reporter.json` 的电脑导入查看密钥后，可以用 `./relaycomb client hybrid` 合并本机日志，或用 `./relaycomb client local` 只看本机。给 `client hybrid` 增加 `--this-device laptop` 会切换到服务器模式。不同设备即便任务标识相同也各自保留。

### 4C. 修改任务名

打开对话选择器（Mac 按 **⌘K**），点任务旁的铅笔，或在单个对话中点标题旁的铅笔，输入不超过 64 个字符的名称。点「恢复默认」可撤销命名。本机任务的别名保存在配置目录中的 `task-names.json`，不会改写原始日志。

远端名称默认只读。管理员可用 `./relaycomb server serve --allow-renaming` 启动服务，并保留原有的 `--web-origin` 和端口选项。开启后，**持有原共享查看密钥的人**都可以用 Mac、Web、iPhone 或 iPad 修改或恢复共享名称。服务器将别名与快照分开保存，后续上报不会覆盖手动名称。请使用适合所有查看者看到的名称。MCP 工具保持只读。

若看不到铅笔，请确认该任务仍在最近一次快照中、服务端已开启改名，并刷新页面。服务器为每台设备最多保留 512 个名称，优先保留最新快照中的任务名。关闭改名权限后，已保存的名称仍会显示。撤销设备时会一并删除该设备的名称和快照。

### 5. 核对结果

成功收到回执后，可从 `relaycomb service status` 的 `last_upload` 查看完整 JSON 字节数与获确认的请求体字节数，不计请求头和重试。gzip 与增量传输独立协商。首次发送完整快照，确认基线后可发送有序列表、变更详情、复用摘要与显式删除项。服务器另行确认行复用能力后，未变化的任务行可用基线位置或连续区间代替。服务端重建并校验后才提交。基线失效时返回 412，上报端以相同序号重试全量。旧服务器仍接收完整快照。重启后丢弃内存中的基线。采集范围和完整快照的 2 MiB 上限保持不变。

在执行机的选定目录运行一个可产生子 Agent 的测试任务。查看上报端 `service status`，确认 `pending=no` 且 `last_success` 刚刚更新。打开查看端任务选择器，有多个来源时可按设备筛选。核对同一任务的父子节点和执行状态。默认隐藏正文，日志未记录的交互无法还原。开启共享改名时，可将测试任务改名为「音频预览」，用另一台设备打开，确认新一轮上报后名字仍保留。恢复默认后核对两端均已更新。

## 运行时行为与恢复

| 情况 | 行为或操作 |
| --- | --- |
| 同步频率 | 上报端约每秒检查，变化时发快照，空闲时约每 15 秒刷新。查看端约每 1.15 秒条件轮询，未变时返回 304。界面还有自己的刷新周期 |
| 可见窗口 | 最多 8 台设备。每台只保存最新快照，最多 2 MiB。元数据与短摘要模式先选活跃任务，再选每种运行时在每个工作目录的最新任务，剩余名额按时间从新到旧补齐，合计最多 128 个。最近 20 个任务之外的补位任务每项最多保留 24 条事件，按 8 KiB 分配。活跃任务和项目优先任务仍使用原额度。查看者可能因此看到已授权范围内更多旧任务。覆盖计数见[上报服务](Service.md)。正文模式只选最近 20 个。每任务最多 128 个节点、300 条事件（为跨工具调用、分工和近期进展预留部分名额）和约 384 KiB。节选任务带标记，`omitted` 是未纳入的任务数 |
| 断网或睡眠 | 待传队列只保留最新快照，重试间隔逐步增加至 30 秒。恢复后重传当前范围，窗口外的历史可能缺失。同序同内容可重试，旧序号或同序冲突返回 409，发送端依据已存序号递增 |
| 数据停更 | 查看端检测到连接中断，或距服务器最后收包超过约 48 秒，标记上次快照。检查两端时钟、隧道和 `service status`。停更不能推断 Agent 已完成。查看端重启后需重新同步 |
| 查看权限失效 | 收到 401 或 403 时查看端丢弃远端缓存。轮换凭据后重新导入并重启查看端 |

## 备份、撤销与退出

- 备份前停止服务器，确保没有管理命令在写入，再将 `server.sqlite3` 和需要保留的凭据分开安全备份。数据库保存凭据摘要、快照和共享名称，不提供内容加密。旧备份可能含已撤销的授权，恢复时先隔离访问，复核权限并重新撤销或轮换，再开放连接。
- 在执行机运行 `./relaycomb service disable --now` 可停止上报并取消自启。服务器仍保留最后一份快照。要同时撤销设备权限并移除该快照，在服务器运行 `./relaycomb server revoke-device --device laptop`。导出的旧文件会保留但已失效。重新使用同一 ID 前需移走旧导出文件。
- 在服务器运行 `./relaycomb server rotate-reader` 使旧查看密钥失效。把命令输出路径中的新文件分发给所有获准查看端，重新运行 `client server` 或 `client hybrid` 并指定 `--reader`。撤销不回收外部副本、离线缓存或备份。
- 要在上报机恢复本地查看，先执行 `./relaycomb service disable --now`，再把 `reporter.json` 移到配置目录以外的安全位置。运行 `./relaycomb client local` 并重启查看端。若计划恢复上报，妥善保留状态文件。
- 未配置上报的电脑可用 `Remote.command` 设置单台 SSH 直读主机，用 `./relaycomb client ssh` 重新选中已保存的主机。在这类电脑上，非空的 `RELAYCOMB_SSH` 可覆盖已保存的查看模式。同步用的 SSH 端口转发不需要这个变量。
