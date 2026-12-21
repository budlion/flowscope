# FlowScope 多设备同步与本机直读

[English](Sync.md) · [上报服务](Service.md) · [单机 SSH 直读](REMOTE.md)

**只看本机**时直接运行 `./flowscope client local` 和 `./flowscope web`。查看端读取当前用户可访问的 Codex 和 Claude Code 日志，不需要服务器、上报进程或同步凭据。切换查看模式不会停止已启动的上报服务。

**只用浏览器看远端**时，在执行机配置上报后，直接访问服务器的登录页。浏览器无需安装 FlowScope，服务器页面仅展示已上报的数据。要把本机 Agent 与跨设备任务合并，请在查看端使用 `hybrid`。

**从另一台电脑看**时，把上报服务装在实际执行任务、保存日志的机器上。控制 Codex 的设备与执行任务的设备可能不同。FlowScope 按日志来源显示，不根据登录账号猜测设备。

```mermaid
flowchart LR
    A["执行机 A · 会话日志"] --> RA["用户级上报服务 A"]
    B["执行机 B · 会话日志"] --> RB["用户级上报服务 B"]
    RA -->|POST| S["私有服务器 · SQLite"]
    RB -->|POST| S
    S -->|"会话鉴权"| W["服务器托管的只读 Web"]
    S -->|"GET 条件轮询"| C["查看端采集器"]
    L["查看端本机日志"] -->|"local 或 hybrid"| C
    C --> V["Web · Mac · Codex 插件"]
```

| 查看模式 | 显示范围 | 断网时 |
| --- | --- | --- |
| `local` | 本机日志 | 保持本机更新 |
| `server` | 一个私有服务器上的多台执行机 | 已运行的查看端保留上次远端快照并标记过期 |
| `hybrid` | 本机和服务器 · 同一设备的同一任务优先本机 | 本机继续更新，远端显示上次快照 |

## 三机部署

执行机、服务器与需要本机直读的查看端使用同一份源码和 Python 3.10+，在各自源码目录执行命令。仅用浏览器登录的查看端可以跳过安装。默认配置目录为 `~/.config/flowscope`。以下示例用 `laptop` 代表执行机，`flowhub` 代表已验证主机密钥的 SSH 别名。示例用的项目目录、别名和域名都需替换。

### 1. 在服务器创建权限并启动

```sh
export FLOWSCOPE_CONFIG_DIR="$HOME/.config/flowscope-hub"
./flowscope server init --device laptop --label "开发机"
./flowscope server serve --port 8768
```

`init` 只运行一次，创建 `server.sqlite3`、`reporter-laptop.json` 和 `reader.json`。单独设置服务器目录可避免与同机查看端的 `reader.json` 冲突。今后管理服务器的终端都要使用相同目录。`serve` 在前台监听 `127.0.0.1:8768`，保持进程运行。`service` 系列命令只管理上报进程。

通过受保护的渠道将 `reporter-laptop.json` 只交给该执行机，将 `reader.json` 只交给可信查看端。下文假定文件暂存在各自的 `$HOME/.config/flowscope-import` 目录，文件权限为 `0600`。不要放进源码库或发送到聊天。上报凭据仅可写入对应设备，查看凭据能读取全部已上报设备和项目。若需不同的查看范围，请分设服务器和凭据。

### 2. 让执行机和查看端都能访问服务器

**SSH 隧道**适合已有 SSH 的环境。分别在执行机和查看端运行下方命令，并保持连接。与服务器同机的进程可以直接使用回环地址。若上报和查看同机，两者可共用一条隧道。[OpenSSH 本地转发](https://man.openbsd.org/ssh#L)只负责传输，这里无需运行 `Remote.command`。

```sh
ssh -N -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -L 127.0.0.1:8768:127.0.0.1:8768 flowhub
```

**HTTPS 反向代理**适合需要持续上报的设备。由受信任的代理终止 TLS，将 `/v1/snapshots` 的同步请求转发到服务器回环地址，保留 `Authorization`、`Content-Length`、`Content-Type`、`If-None-Match` 与 `ETag`，支持 2 MiB 请求体。禁用缓存，避免记录凭据和请求正文。同步服务不提供内建 TLS 或公网账号管理。不要把查看端临时 Web 地址当成同步接口。

选择 HTTPS 时，在下面的 `configure` 和首次 `client` 导入命令末尾都加 `--url https://sync.example.org`。只填源地址，不带子路径、查询参数或账号。客户端明文 HTTP 仅支持回环 IP，不跟随重定向。上报服务不会自动开启隧道。

### 3. 在执行机配置上报

```sh
./flowscope configure "$HOME/.config/flowscope-import/reporter-laptop.json" --project "$HOME/Projects/example"
./flowscope report --once
./flowscope service enable --now
./flowscope service status
```

`report --once` 会实际发送一次快照。确认成功后可用 `service start` 仅启动本次，或用 `service enable --now` 立即启动并启用用户会话自启。`enable` 单独使用只改变自启设置。详见[上报服务说明](Service.md)。

- `--project` 精确匹配日志中的工作目录，可重复指定。省略时纳入所有可读取的项目。修改配置前先停服务，再次配置时要重新列出全部选项。
- 默认上传时间、状态、节点关系、运行时和计数等元数据。项目、任务和子节点使用代号，仍可能据此关联活动。只有明确接受正文外传时才使用 `--include-content`，它会额外同步任务标题及事件文本。基础遮盖不能清除所有秘密。
- 在每台新增执行机上重复配置前，先在服务器执行 `./flowscope server add-device --device studio --label "工作站"`，分发对应的 `reporter-studio.json`。不同执行机不能共用同一个上报身份。

### 4A. 使用服务器托管的 Web

在服务器本机或已完成上述转发的查看端打开 [FlowScope 登录页](http://127.0.0.1:8768/)。使用准确的主机与端口。点击「选择 reader.json」并选择服务器签发的查看文件，或在密码框中输入文件里的 `token`。凭据通过同源表单提交，不要拼在 URL 中。上报凭据不能登录。`/view/` 只读取服务器数据库，不扫描服务器或浏览器所在设备的会话目录。

- 登录会话在内存中保存 30 分钟，最多 32 个，超出时淘汰最早的会话。点击工具栏退出按钮注销。服务器重启或轮换查看密钥后需要重新登录。
- 若通过 HTTPS 访问网页，在服务器用 `./flowscope server serve --web-origin https://sync.example.org` 启动，用实际浏览器源替换示例域名，不加结尾斜线。该选项将网页限制为一个 HTTPS 源，API 仍在回环地址接收请求。
- 反代需额外转发 `GET /`、`GET /view/`（保留查询字符串）、`POST /login` 和 `POST /logout`，保留原始 `Host`、`Origin`、Cookie 和安全响应头。使用独立的 HTTPS 域名，不记录请求正文、Cookie、敏感查询参数。该模式依赖外部代理提供 TLS。默认回环模式只适合受信的本机环境或 SSH 隧道。

### 4B. 使用本地客户端合并数据

```sh
./flowscope client hybrid --reader "$HOME/.config/flowscope-import/reader.json"
./flowscope client status
./flowscope web
```

仅查看远端时将 `hybrid` 改成 `server`。已导入查看凭据后可以直接运行 `./flowscope client local`、`./flowscope client server` 或 `./flowscope client hybrid` 切换。重启已运行的 Web、Mac 应用或使用本地插件的 Codex。此模式下浏览器通过查看端进程访问数据，不直接持有同步凭据。插件显示方式取决于宿主。

若查看端也在上报，程序会在两份配置的服务器地址一致时识别本机。访问同一服务器但地址不同，可在 `client hybrid` 命令添加 `--this-device laptop` 明确指定本机上报 ID。不要把另一台机器指定成本机。相同任务标识在不同设备下仍各自保留。

### 5. 核对结果

在执行机的选定目录运行一个可产生子 Agent 的测试任务。查看上报端 `service status`，确认 `pending=no` 且 `last_success` 刚刚更新。打开查看端任务选择器，有多个来源时可按设备筛选。核对同一任务的父子节点和执行状态。默认隐藏正文，日志未记录的交互无法还原。切回本机后，该远端任务应从列表消失。

## 运行时行为与恢复

| 情况 | 行为或操作 |
| --- | --- |
| 同步频率 | 上报端约每秒检查，变化时发快照，空闲时约每 15 秒刷新。查看端约每 1.15 秒条件轮询，未变时返回 304。界面还有自己的刷新周期 |
| 可见窗口 | 最多 8 台设备。每台只保存最新快照，最多 2 MiB、20 个近期任务。每任务最多 128 个节点、最近 300 条事件和约 384 KiB。节选任务带标记，`status` 中 `omitted` 是未纳入的任务数 |
| 断网或睡眠 | 待传队列只保留最新快照，重试间隔逐步增加至 30 秒。恢复后重传当前范围，窗口外的历史可能缺失。同序同内容可重试，旧序号或同序冲突返回 409，发送端依据已存序号递增 |
| 数据停更 | 查看端检测到连接中断，或距服务器最后收包超过约 48 秒，标记上次快照。检查两端时钟、隧道和 `service status`。停更不能推断 Agent 已完成。查看端重启后需重新同步 |
| 查看权限失效 | 收到 401 或 403 时查看端丢弃远端缓存。轮换凭据后重新导入并重启查看端 |

## 备份、撤销与退出

- 备份前停止服务器，确保没有管理命令在写入，再将 `server.sqlite3` 和需要保留的凭据分开安全备份。数据库保存凭据摘要及快照，不提供内容加密。旧备份可能含已撤销的授权，恢复时先隔离访问，复核权限并重新撤销或轮换，再开放连接。
- 在执行机运行 `./flowscope service disable --now` 可停止上报并取消自启。服务器仍保留最后一份快照。要同时撤销设备权限并移除该快照，在服务器运行 `./flowscope server revoke-device --device laptop`。导出的旧文件会保留但已失效。重新使用同一 ID 前需移走旧导出文件。
- 在服务器运行 `./flowscope server rotate-reader` 使旧查看密钥失效。把命令输出路径中的新文件分发给所有获准查看端，重新运行 `client server` 或 `client hybrid` 并指定 `--reader`。撤销不回收外部副本、离线缓存或备份。
- 单台 SSH 直读独立于服务器同步。用 `Remote.command` 配置远端后可用 `./flowscope client ssh` 重新选中已保存的主机。脚本配置成功会选中 SSH，输入空值则恢复本机。非空的 `FLOWSCOPE_SSH` 优先于保存的查看模式。服务器同步所用的 SSH 端口转发不需要设置 `FLOWSCOPE_SSH`。
