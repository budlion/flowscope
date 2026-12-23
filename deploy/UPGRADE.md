# 单机 Docker 升级

部署 RelayComb 前，请阅读 Migration.zh-CN.md。保留当前 Compose 项目名，或停用旧项目后再启动新项目。

Before switching to RelayComb, read Migration.md. Keep the existing Compose project name or stop the old project before starting the new one.

RelayComb 5.0 会在首次启动时新增空的 `task_history` 表。历史保留默认关闭。仅在允许全部授权查看者读取历史指标时启用 `--history-days 1` 至 `--history-days 90`。保留自定义启动参数时也需要在命令中显式传入该选项。参见 Operations.zh-CN.md。

RelayComb 5.0 creates an empty `task_history` table. History is off by default. Use `--history-days` with a value from 1 to 90 only when all authorized viewers should see retained metrics. Custom service commands must pass the flag explicitly. See Operations.md.

先在测试机使用一份隔离的合成数据验证。此包使用专用 Linux 主机、Docker Compose v2、UID 10001 和主机网络。保留原配置、数据卷和反向代理，不能把已运行的目录整体打包或覆盖。

1. 从旧版升级时，先在原目录运行 sudo sh hub backup。将备份另存到可信位置。记下之前的镜像标签和启动参数，并保留旧镜像可回退。
2. 将本包解压到单独目录执行 sudo docker build -t relaycomb-hub:5.1.0 . 。在原目录只修改 hub 的镜像标签，不更改 state、.env、代理配置与启动参数。确认容器没有绑定旧源码覆盖镜像内容。使用外部编排的实例请在原编排中更新镜像。
3. 对原单机包，仍在原目录执行 sudo sh hub start。确认服务正常并核对已有设备。不要再次执行 init。已有管理端的用户保留配对和管理凭据，跳过签发。仅首次启用配对时执行 sudo docker compose exec -T hub python3 -I -B /app/fs_server.py pairing-owner --web-origin https://sync.example.org 。使用真实的公开 HTTPS 地址。将生成的管理文件交给可信管理员，详见 Pairing.zh-CN.md。
4. 服务器先升级，再升级客户端和上报端。新来源和额度共享默认关闭。回退时先恢复旧上报端并确认已收到不含扩展字段的快照，再改回原镜像并按原配置重新启动。不要把旧备份无条件覆盖到已有数据库。

全新部署可在此目录运行 sudo sh hub init laptop 和 sudo sh hub start。先通过 SSH 隧道验证服务。使用 HTTPS 时先配置域名到本机，在 .env 中写入 RELAYCOMB_HOST=sync.example.org（请替换）再运行 sudo sh hub start。仅向公网开放代理的 80、443，限制 SSH 来源，勿开放 8768。用 sudo sh hub pairing-owner --web-origin https://sync.example.org 创建管理凭据。

## Linux Docker Compose

For a fresh Linux installation, unpack the archive, change to RelayComb-Server, run `sudo sh hub init laptop` once and start with `sudo sh hub start`. Use the included proxy only when the server has its own public hostname. Set `RELAYCOMB_HOST=sync.example.org` in .env with your real domain before starting. When using an existing reverse proxy, preserve its public origin and routing. See Pairing.md.

For an existing service, back up the live database first with the previous hub helper. Keep the existing volume, proxy and options, including the public origin. Build the new image from the unpacked directory, update only the hub image reference in your existing Compose project and recreate that service. Never run init again. Keep existing management keys and paired devices when upgrading from Preview 1 or 3.0.0. For first-time enrollment only, in the original directory use `sudo docker compose exec -T hub python3 -I -B /app/fs_server.py pairing-owner --web-origin https://sync.example.org` with your exact domain to issue a management file. Transfer this private file to the management device. Upgrade the server before the clients and reporters. To roll back, restore the previous reporter builds first. Confirm their snapshots omit the new fields, then switch the server image back and retain the latest data and revocations.

## 4.0

After upgrading readers, add --allow-continuity to the serve command only if all authorized viewers may share checkpoints. This release adds a checkpoints table. See Operations.md and Push.md. Default containers omit the optional APNs dependency. Build with --build-arg RELAYCOMB_PUSH=1 for APNs support.

升级后可按需为 serve 追加 --allow-continuity，允许全部授权查看者共享接力标记。数据库会追加 checkpoints 表。详见 Operations.zh-CN.md 和 Push.zh-CN.md。默认镜像不含可选推送依赖。
