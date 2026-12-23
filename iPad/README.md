# RelayComb for iPhone and iPad

[设备配对](../docs/Pairing.zh-CN.md) · [Pairing](../docs/Pairing.md)

[中文说明](#iphone-和-ipad-客户端) · [RelayComb](../README.md) · [Set up a hub](../docs/Sync.md)

The universal SwiftUI client runs on iOS and iPadOS 17 or newer. It presents the hub's Web viewer in a single, ephemeral WebKit session. Updates to the hosted canvas, task naming controls and replay come from the server. The bundled [offline demo](../Demo.html) uses synthetic data. The mobile app never runs a reporter.

On return from the background, a healthy canvas redraws in place. If WebKit exits, the page is empty or the renderer stops responding, the app can rebuild the view using the same temporary session. This may reset local playback. Automatic recovery is limited to once every 30 seconds. If it fails again, tap **重试**. An expired session still requires sign-in.

1. Open [RelayComb.xcodeproj](RelayComb.xcodeproj) in Xcode 16 or newer. Keep the repository intact so Xcode can copy the demo into the app. Select the **RelayComb** scheme and an iPhone or iPad simulator. You can also install the arm64 simulator release on an Apple silicon Mac with an iOS simulator runtime.
2. For a physical device, select your Team for both targets and set the project's `RELAYCOMB_BUNDLE_ID` to an ID you control. The Live Activity extension uses that ID plus `.activity`. Keep the existing app ID when upgrading. Build and run on the device. The simulator download cannot run on a phone or tablet.
3. Choose **查看离线演示** for the sample or enter the trusted hub's domain or IP without a scheme or path, enter the port and choose how to connect. The connection screen and hosted viewer use Chinese. Scan a pairing QR, enter a code or use Advanced to select the server's `reader.json` in Files. Keep reporter credentials off the viewer.
4. Tap the task selector, choose a task and use the pencil when using a legacy reader on a hub that allows renaming. Return to the overview to follow multiple tasks. The toolbar reloads with a GET request. Use the dashboard sign-out control to invalidate the server session. Closing the workspace discards this client's WebKit session. A successful native sign-in remembers the server locally. Choose **忘记此服务器** to remove the saved viewer. Revoke it from the management device to end its access.

Use HTTPS with a trusted certificate and configure the hub's public Web origin to match the exact address and port. Plain HTTP is restricted to numeric loopback addresses. For an SSH-only hub, establish a separate tunnel **on the phone or tablet** and connect to `127.0.0.1` on the forwarded port matching the hub's configured Web origin. A Mac's loopback tunnel is private to the Mac.

### Alerts and Live Activities

After signing in to a 4.0 hub, open **… → 注意力中心** to review issues or **协作与交付** for analysis, delivery, devices and continuity. These native controls require the upgraded dashboard. **实时活动与通知** offers separate opt-ins for this session.

- **在锁屏上显示实时活动** shows counters for the current task or overview on the Lock Screen and supported Dynamic Island devices. Neither the title nor the server address appears there. Foreground dashboard events update the counters. After 90 seconds without a change the activity indicates an older snapshot. Switching tasks, entering replay and leaving the session end the activity. No background polling is performed.
- **开启本机通知** sends a local banner when the number of items needing attention increases on the same live view. The first sample and a return from replay establish a baseline. The app limits local banners to one per minute. Tap a banner to focus the new issue in that session. With a 4.4 hub, one new issue can open a specific node even from overview. Multiple destinations open the attention center.
- Optional **订阅本次会话的远程推送** requires an HTTPS hub with a configured push provider. Approving this sends the APNs device token directly to the selected host using the active session. Local banners pause while subscribed. Unsubscribe from this panel or sign out. On disconnect the app attempts to unsubscribe and the subscription expires with the server session. Remote alerts and Live Activity updates have separate consent. On a compatible 4.4 hub, open one live task and select **显示实时活动并允许后台更新** to share an activity token with that hub. [Transport, limits and recovery](../docs/Push.md).

Remote delivery is off in default builds. For a push build enable Push Notifications on the main App ID, use a compatible provisioning profile, set `RELAYCOMB_REMOTE_PUSH=YES` and match `RELAYCOMB_APS_ENVIRONMENT` to your APNs environment. This selects [Push.entitlements](Push.entitlements) for the host app only. If also using iCloud discovery, combine the two entitlements in the app target. Keep provider credentials off the devices. Test remote delivery with your signed device and provider.

### Continue on a Mac

Connect both devices to the same hub with `--allow-continuity` enabled. Pick a task or node, open **… → 协作与交付 → 接力到 Mac 或其他设备**, check the task name, then tap the handoff button. All authorized viewers on this hub can see the shared marker. On the Mac choose **跨设备接力 → 继续**. An overview node is saved with its task-relative path. For a replay position, hand off from inside a task. Remove the shared marker when done. This uses the hub's existing checkpoint feature and needs no iCloud account.

### Use an iPad as a live display

On a 4.0 canvas, tap the location icon during display mode to follow recent activity. Manual panning returns control to you. Tap a node with Apple Pencil to spotlight its branch or double-tap a compatible Pencil to toggle the selected branch. When enabled, **常驻闲置 90 秒后节能** darkens the canvas and pauses decorative motion until a tap or an increase in attention items. It leaves device brightness unchanged.

On iPad, open the offline demo or sign in to a compatible hosted dashboard. Tap the ellipsis and choose **常驻亮屏** to hide the controls and keep the screen awake while RelayComb is active. Tap the collapse icon labelled **退出常驻** at the top right or press Escape to restore the toolbar and normal Auto-Lock setting. Switching away, reloading, losing the page or signing out ends this mode. Returning to the app never turns it on automatically.

The sign-in screen, older hubs without display support and the iPhone app do not show this native control. The setting is temporary and does not change the server session lifetime. Keep an unattended display out of view of other people.

### Use one settings file across devices

- On the connection screen, enter a trusted HTTPS hostname or IP and port. Open **iCloud 云盘配置** and choose **保存到 iCloud 云盘**. Select iCloud Drive in Files and save `RelayComb.json`. If the exported file cannot be reopened automatically, choose **关联云盘配置** to select it.
- On each additional device, use **关联云盘配置** to link the same file in iCloud Drive. A file saved under On My iPhone or On My iPad stays local. No app-specific iCloud entitlement is needed.
- The app remembers the selected file using a local bookmark. It checks again when the connection screen opens or comes to the foreground. **重新读取配置** reloads manually and replaces any unsaved edits. Check the address before connecting. A changed file never switches a running session or sends a reader token.
- After editing the address or port, choose **同步到已关联文件** and confirm to update the file. If another device changed it, reload and reconcile the values first. Choose **解除关联** to forget this file on this device and leave the document intact.

The shared document contains only the following three fields. The maximum file size is 2 KiB. Loopback addresses, local SSH port mappings, keys, cookies and task data are excluded.

```json
{"version":1,"host":"sync.example.org","port":443}
```

## iPhone 和 iPad 客户端

[项目首页](../README.zh-CN.md) · [配置服务器](../docs/Sync.zh-CN.md)

支持 iOS 和 iPadOS 17 及以上版本。SwiftUI 管理连接和导航，WebKit 显示服务器托管的画布、回放和任务改名功能。手机和平板只查看已上报的数据，无需在设备上运行上报服务。

从后台返回时，正常画布会原地重绘。若网页进程退出、页面为空或渲染无响应，应用会复用当前窗口的临时登录会话重建视图，回放位置可能重置。每 30 秒最多自动恢复一次，连续失败时可点「重试」。登录会话过期后仍需重新登录。

1. 使用 Xcode 16 或更新版本打开 [RelayComb.xcodeproj](RelayComb.xcodeproj)，保留上级目录中的 [Demo.html](../Demo.html)。选择 **RelayComb** 方案和 iPhone 或 iPad 模拟器。Apple 芯片 Mac 安装了 iOS 模拟器运行时后，也可以运行发布页提供的 arm64 模拟器包。
2. 真机安装时，为两个目标选择自己的 Team，设置项目级 `RELAYCOMB_BUNDLE_ID` 为自己的应用标识。实时活动扩展会自动追加 `.activity`。升级时保留原主应用标识，然后选择设备并运行。模拟器包仅适用于模拟器。
3. 首屏点「查看离线演示」可直接浏览合成数据。连接服务器时填写受信任的域名或 IP 和端口，无需输入协议或路径。可扫描邀请二维码、输入配对码，或在高级设置中选择服务器签发的 `reader.json`。请勿将上报凭据带到查看端。
4. 打开任务选择器并进入单个任务。使用原共享查看凭据且服务器允许改名时，点铅笔修改名称。回到「总览」即可同时查看多条任务。点刷新会重新获取页面。要立即撤销服务器会话，请先在画布内退出登录。关闭画布会丢弃本次 WebKit 会话。登录成功后保存地址，配对或导入的密钥保存在本机钥匙串。

远程连接使用 HTTPS，证书应受设备信任，服务器配置的 Web 来源需与访问地址和端口一致。HTTP 仅允许本机数字回环地址。若服务器仅开放 SSH，请先**在手机或平板上**建立独立的本机端口转发，填写 `127.0.0.1` 和与托管 Web 来源匹配的转发端口。Mac 上的本机隧道无法直接供手机或平板使用。

### 实时活动与通知

登录 4.0 服务器后，点「… → 注意力中心」查看异常，「协作与交付」可进入效能、交付、设备和接力页面。在「实时活动与通知」里可按本次连接单独开启以下功能。

- 「在锁屏上显示实时活动」在锁屏及支持灵动岛的设备上显示当前任务或总览的计数，隐藏任务名和服务器地址。前台画布事件负责更新。超过 90 秒无变化会标为上次记录，切换任务、进入回放或断开连接时结束。应用不在后台轮询。
- 「开启本机通知」在同一实时视图新增需关注事项时发送横幅，每分钟至多一次。初次载入、从回放返回只建立基线。连接 4.4 服务器时，点通知可从总览直接定位到本次连接中新增异常的节点。多个目标时打开注意力中心。
- 「订阅本次会话的远程推送」需要已配置推送服务的 HTTPS 服务器。确认授权后，原生应用会将 APNs 设备推送令牌直接发送给当前服务器。本机通知在订阅期间暂停。可在面板里取消订阅，也可退出登录。断开时应用尝试取消订阅，订阅最迟随服务器会话失效。实时活动后台更新需另行同意。连接兼容的 4.4 服务器后，进入单个实时任务，选择「显示实时活动并允许后台更新」可向当前服务器登记活动令牌。详见[传输范围和恢复方式](../docs/Push.zh-CN.md)。

默认构建关闭远程推送。要制作推送版本，请为主应用标识启用推送权限，使用匹配的签名描述文件，设置 `RELAYCOMB_REMOTE_PUSH=YES` 和与 APNs 环境一致的 `RELAYCOMB_APS_ENVIRONMENT`。只有主应用使用 [Push.entitlements](Push.entitlements)。同时启用 iCloud 自动发现时，将两组权限合并至主应用的授权文件。推送服务凭据留在服务端，使用已签名设备和实际推送服务验证投递。

### 在 Mac 上继续

两端连接同一台已启用 `--allow-continuity` 的服务器。选中任务或节点，点「… → 协作与交付 → 接力到 Mac 或其他设备」，核对任务名称后点交接。该服务器所有已授权查看者均可见共享标记。在 Mac 上点「跨设备接力 → 继续」。从总览交接节点时会保留任务内的路径。需要保留回放位置时，请进入单个任务再交接。用完可移除共享标记。此功能使用服务器接力记录，无需 iCloud 账户。

### 在 iPad 上常驻显示

4.0 画布支持在常驻模式下点右上角定位图标跟随最新活动，手动平移后退出跟随。Apple Pencil 点按节点可聚焦分支，支持轻点两下的 Pencil 可切换当前分支聚光。开启「常驻闲置 90 秒后节能」后，闲置时自动压暗画布并暂停装饰动效，点按或新增需关注事项时恢复。系统亮度设置保持不变。

在 iPad 上打开离线演示，或登录支持常驻模式的服务器。轻点顶部「…」里的「常驻亮屏」可收起工具栏，应用在前台活跃时保持屏幕常亮。点右上角的「退出常驻」收起图标或按 Esc 可恢复工具栏和原来的自动锁屏设置。切出应用、重新载入、页面失效或退出登录也会结束常驻。返回后需要手动开启。

登录页、不支持常驻的旧服务器和 iPhone 均不显示此原生按钮。常驻设置仅本次生效，服务器会话有效期保持不变。请留意屏幕上的任务信息，避免旁人看到。

### 多台设备共享一份配置

- 填好可信的 HTTPS 域名或 IP 和端口后，打开「iCloud 云盘配置」，点「保存到 iCloud 云盘」。在系统「文件」窗口里选择 iCloud 云盘并保存 `RelayComb.json`。若系统未自动关联，点「关联云盘配置」重新选择刚才的文件。
- 其他设备点「关联云盘配置」并选择云盘里的**同一个文件**。若保存到「我的 iPhone」或「我的 iPad」，文件仅在本机可用。
- 应用在本机保存文件书签，打开连接页或连接页回到前台时重新读取，只预填地址和端口。点「重新读取配置」可手动刷新，未保存的编辑将被替换。已连接会话不会自动切换。登录前请核实目标地址。
- 修改地址后点「同步到已关联文件」并确认。文件如有其他设备写入的新版本，请先重新读取再核对。点「解除关联」会保留原文件。
- 文件上限为 2 KiB，仅含版本号、地址和端口。回环地址、隧道映射、密钥、登录会话和任务数据均不共享。

## TestFlight preparation / TestFlight 准备

Use the local preflight on the built app. The default check expects a simulator build with remote push off. Add `--device` for a separately authorized device build using your own bundle ID, or `--push` only when checking an explicitly push-enabled build. The script inspects package structure and privacy manifest entries offline. It cannot establish signing eligibility or upload a build.

对已构建的应用执行本地预检。默认检查关闭远程推送的模拟器包。获准另行制作并使用自有应用标识的真机包需加 `--device`，仅在检查已明确启用推送的构建时加 `--push`。脚本离线核对包结构和隐私清单，无法确认签名资格，也不会上传。

```sh
python3 -B iPad/Tests/preflight.py /path/to/RelayComb.app
node tests/mobile-alerts.cjs
```

Before a TestFlight upload, the release owner should verify both targets' identifiers, signing, provisioning and matching build numbers in the archive. Review the actual operator's data handling, privacy disclosures and export questions. Test the offline demo, consent refusal, session expiry, node targeting, Mac continuation and lock screen on iPhone and iPad with synthetic data. Use an approved distribution push configuration only for a separately authorized delivery trial. A simulator pass does not verify device behavior, APNs delivery or App Store Connect acceptance.

准备 TestFlight 上传前，发布负责人需在归档内核对两个目标的标识、签名、描述文件和一致的构建号，并依据实际服务的数据处理情况核对隐私披露及出口合规问题。在 iPhone、iPad 上以合成数据验证离线演示、拒绝授权、会话过期、节点定位、Mac 接力和锁屏。只有另获授权的投递试验才使用获批的分发推送配置。模拟器通过无法验证真机表现、APNs 投递或 App Store Connect 接收结果。

## Verification / 验证

From the repository root on macOS with Xcode selected, run the following commands. The file check uses a disposable local folder to test bookmark resolution, updates and conflicts. The WebKit check uses a temporary loopback hub and synthetic data. It exercises macOS WebKit. For mobile interaction checks, run the app on both device families, tap **查看离线演示**, rotate the screen and test the task selector, canvas panning and playback. The launch argument `--demo` opens that fixture directly.

On an iPad with a finite Auto-Lock interval, verify that the display stays awake past that interval in **常驻亮屏**. Leave the app and return. Confirm the toolbar is visible and the display can lock again. Repeat using the exit button and check that sign-out returns to a login form without the native display control.

在仓库根目录运行以下命令。文件测试使用临时本地目录验证书签、更新与冲突处理。WebKit 检查通过 macOS 和临时回环服务器验证演示、登录、改名及退出流程。移动端手势需在设备或模拟器上另行验证。点「查看离线演示」或使用启动参数 `--demo`，在手机和平板上分别测试横竖屏、切换任务、平移和回放。

在启用了定时自动锁屏的 iPad 上打开「常驻亮屏」，等待超过自动锁屏时间，确认屏幕仍亮。切出应用再返回，确认工具栏恢复，系统可再次自动锁屏。再测试「退出常驻」按钮，确认退出登录后的登录页不显示常驻按钮。

```sh
./iPad/Tests/check.sh
python3 -B iPad/Tests/webkit.py
xcodebuild -project iPad/RelayComb.xcodeproj -scheme RelayComb \
  -configuration Release -destination 'generic/platform=iOS Simulator' build
xcodebuild -project iPad/RelayComb.xcodeproj -scheme RelayComb \
  -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

The Xcode project is included. To regenerate it after changing [project.yml](project.yml), run `(cd iPad && xcodegen generate)`.
