# RelayComb on TestFlight

[简体中文](#中文)

The macOS 14+ viewer and the [iPhone and iPad client](../iPad/README.md) use the same App Store Connect record, `app.relaycomb`. They are separate native targets. Install the appropriate build via TestFlight after accepting an invitation. Pair using the server's HTTPS address and a code from the management device. An offline demo is available before sign-in.

The Mac viewer uses SwiftUI for connection, file import, diagnostics and device authorization. Each window has its own ephemeral WebKit session. A trusted hub supplies the graph, replay and history. The sandboxed app uses an external reporter. For local log collection, SSH helpers and Sparkle updates use the [standalone Mac installation](../docs/INSTALL.md#mac) with identifier `app.relaycomb.macos`. Keep installations separate if both are named RelayComb.app.

## Distribution

1. Use Xcode with an authorized development team. In App Store Connect, [add macOS to the existing iOS record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-platforms). Choose a new build number per platform for subsequent uploads.
2. Open `macOS/RelayCombStore.xcodeproj` for macOS or `iPad/RelayComb.xcodeproj` for iOS. Select the RelayComb scheme and a generic destination. Archive and distribute via App Store Connect. The checked-in macOS project can be regenerated with `xcodegen generate --spec macOS/project.yml` from the repository root.
3. Archive and export with a standard file mask (`umask 022`) inside an owner-only directory. For a locally exported Mac package, expand it into a new directory with `pkgutil --expand-full RelayComb.pkg expanded`. Run `python3 -B macOS/preflight.py --signed expanded/app.relaycomb.pkg/Payload/RelayComb.app`. For iOS use `python3 -B iPad/Tests/preflight.py --device Payload/RelayComb.app` on the unpacked IPA. Keep profiles and archives private.
4. Check processing, export compliance and test groups for each platform in TestFlight. Uploading alone does not invite testers. Smoke-test both apps with a synthetic HTTPS hub. Check the demo, pair, restart, reload, switch servers, reject redirects and revoke access.

## 中文

macOS 14 及以上查看端与 [iPhone、iPad 客户端](../iPad/README.md) 共用 `app.relaycomb` 的 App Store Connect 记录，分别构建。收到邀请后通过 TestFlight 安装对应平台的版本。填写 HTTPS 服务器地址和管理设备生成的配对码。登录前可打开离线演示。

Mac 版通过 SwiftUI 管理连接、导入配置、诊断和授权。每个窗口使用独立的临时 WebKit 会话。图谱、回放和历史数据由服务器提供。沙盒内的客户端使用独立上报端。需要直接读取本机日志、使用 SSH 脚本或 Sparkle 自动更新时，请安装[独立公证版](../INSTALL.zh-CN.md#mac)，其标识为 `app.relaycomb.macos`。同时安装时请将两个同名应用放在不同目录。

在同一条 iOS 记录中添加 macOS 平台。用发行团队在 Xcode 中分别打开以上两个工程，选择 RelayComb 方案和对应平台，归档并上传。再次上传前递增对应平台的构建号。请在仅限当前用户访问的目录中以 `umask 022` 归档和导出，确保签名资源对安装后的普通用户可读。可按上方命令验证导出包，归档与签名资料仅限本地保管。上传后分别检查处理状态、出口合规和测试组。用模拟数据验证离线演示、配对、重启、刷新、切换服务器、拒绝跨域跳转和撤销授权。
