# 部署 RelayComb 5.0.3

[English](Migration.md)

从 5.0.2 升级时，更新独立 Mac 应用或托管页面的服务端即可。气泡沿用原有共享设置，无需重新配对或迁移数据库。要识别异步 Claude Code 调用和过滤占位摘要，请同时更新上报端。SSH 直连请重新运行 `Remote.command`。如需回退，换回原应用或原服务镜像并保留当前数据目录。

已使用 RelayComb 5.0.1 的用户可保留现有配置、配对和数据。先更新服务端，再从新源码目录沿用原环境重启上报服务，最后更新查看端。首次切换到 RelayComb 时按下列步骤迁移。

1. **服务端。** 如已有部署，在原目录执行 `sudo sh hub backup`，记录镜像、代理和启动参数。按服务端压缩包内的 UPGRADE.md 操作。保留数据目录、授权记录和可选功能的开关。只运行一个服务，无需重发管理或查看凭据。用 `--web-origin https://sync.example.org` 设置唯一的 HTTPS 域名。让可信代理转发原始 Host 和 HTTPS 协议信息。先检查证书以及 `/v1/health` 返回的 RelayComb 产品名，再连接设备。
2. **上报端。** 先关闭原上报服务和自动启动。备份完整配置，将其放入仅本用户可访问的 `~/.config/relaycomb`，或设置 `RELAYCOMB_CONFIG_DIR`。保留设备 ID、本地上报地址和隧道。核对 HTTPS 查看地址，产品环境变量统一使用 `RELAYCOMB_*`。执行 `./relaycomb service enable --now` 和 `./relaycomb service status`，确认同一设备只有一份持续更新的快照。按需重装命令行入口、SSH 脚本和 MCP 插件。
3. **查看端。** 使用新地址登录。退出原应用，首次手动安装 Mac 公证版 DMG。Mac 应用使用独立标识 `app.relaycomb.macos` 和更新签名，后续可在 RelayComb 内自动更新。iPhone 和 iPad 使用 `app.relaycomb`。请重新配对或导入已获授权的文件。管理凭据只保存在本机，确认管理权限可用后再停用原应用。模拟器压缩包仅供模拟器使用。

保留原应用、配置、镜像和数据库备份。回退时先停用新服务，再恢复原配置和代理。保留最新撤权记录，重新核对设备权限。
