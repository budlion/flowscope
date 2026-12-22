# Apple 远程通知（可选）

[English](Push.md) · [iPhone 和 iPad 签名](../iPad/README.md)

远程通知默认关闭。服务端和移动端均需单独启用。本机通知、菜单栏和前台实时活动独立工作。

## 配置私有服务器

1. 使用支持 HTTPS 域名的新版 FlowScope 服务端。运行环境需包含支持 HTTP/2 的 `/usr/bin/curl` 和有效的 CA 证书。
2. 为主应用申请 [Apple 推送服务证书](https://developer.apple.com/documentation/usernotifications/establishing-a-certificate-based-connection-to-apns)。将 PEM 格式的证书及配套私钥放在 Git 仓库和网站目录之外，使用只读挂载。后台服务需要读取无口令的私钥。仅授予服务账号读取权限，文件权限设置为 0400 或 0600。配套容器内的服务账号 UID 为 10001。
3. 按示例设置服务进程的环境变量并重启。路径须为运行环境内可见的绝对路径。主题填写签名后的主应用 Bundle ID。

```sh
FLOWSCOPE_APNS_ENV=sandbox
FLOWSCOPE_APNS_TOPIC=org.example.FlowScope
FLOWSCOPE_APNS_CERT=/run/flowscope/apns/certificate.pem
FLOWSCOPE_APNS_KEY=/run/flowscope/apns/private-key.pem
```

4. 为主应用启用 Push Notifications 并使用匹配的描述文件签名，设置 `FLOW_REMOTE_PUSH=YES`。开发版应用使用 `FLOW_APS_ENVIRONMENT=development`，服务端使用 `sandbox`。生产环境两端都使用 `production`。将签名版本安装到测试设备上。
5. 通过 HTTPS 登录，在移动端的通知设置中订阅本次远程通知。原生客户端会将推送令牌直接发送给服务器。订阅时出现 503 表示推送服务不可用。订阅成功仅代表服务器已登记，实际投递请在真机上按 [Apple APNs 流程](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns) 验证。

## 验证与边界

服务端按上报设备比较相邻快照。先运行模拟任务并上报，再上报包含新失败、中断、等待确认、工作区冲突、累计五次重试或 CI 失败的快照。初始快照和已有异常不重复提醒。通知仅包含本次新出现异常的任务数，不含标题、路径、人名、事件原文和凭据。Apple 会收到推送令牌、应用主题和通知。

订阅仅保存在服务端内存中，随当前查看会话失效，最长 30 分钟。发送前会复核会话及查看权限。每个订阅每分钟最多尝试一次，过期排队请求直接丢弃。推送采用即时失效设置，避免在 APNs 长期排队，实际到达时间和投递结果由系统决定。推送失败不影响采集。退出登录、取消订阅、撤销授权或重启服务后将停止后续推送，已在传输中的通知仍可能到达。删除上述四个环境变量并重启可关闭推送服务。

使用自带 Dockerfile 时，只有需要推送的镜像才在构建时加入 --build-arg FLOW_PUSH=1。普通镜像不安装 curl。
