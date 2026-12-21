# FlowScope for iPhone and iPad

[设备配对](../docs/Pairing.zh-CN.md) · [Pairing](../docs/Pairing.md)

[中文说明](#iphone-和-ipad-客户端) · [FlowScope](../README.md) · [Set up a hub](../docs/Sync.md)

The universal SwiftUI client runs on iOS and iPadOS 17 or newer. It presents the hub's Web viewer in a single, ephemeral WebKit session. Updates to the hosted canvas, task naming controls and replay come from the server. The bundled [offline demo](../Demo.html) uses synthetic data. The mobile app never runs a reporter.

1. Open [FlowScope.xcodeproj](FlowScope.xcodeproj) in Xcode 16 or newer. Keep the repository intact so Xcode can copy the demo into the app. Select the **FlowScope** scheme and an iPhone or iPad simulator. You can also install the arm64 simulator release on an Apple silicon Mac with an iOS simulator runtime.
2. For a physical device, select your own Team under **Signing & Capabilities**, change the default bundle ID `local.flowscope.studio.ios` to one you control, then build and run on that device. The simulator download cannot run on a phone or tablet.
3. Choose **查看离线演示** for the sample or enter the trusted hub's domain or IP without a scheme or path, enter the port and choose how to connect. The connection screen and hosted viewer use Chinese. Scan a pairing QR, enter a code or use Advanced to select the server's `reader.json` in Files. Keep reporter credentials off the viewer.
4. Tap the task selector, choose a task and use the pencil when using a legacy reader on a hub that allows renaming. Return to the overview to follow multiple tasks. The toolbar reloads with a GET request. Use the dashboard sign-out control to invalidate the server session. Closing the workspace discards this client's WebKit session. A successful native sign-in remembers the server locally. Choose **忘记此服务器** to remove the saved viewer. Revoke it from the management device to end its access.

Use HTTPS with a trusted certificate and configure the hub's public Web origin to match the exact address and port. Plain HTTP is restricted to numeric loopback addresses. For an SSH-only hub, establish a separate tunnel **on the phone or tablet** and connect to `127.0.0.1` on the forwarded port matching the hub's configured Web origin. A Mac's loopback tunnel is private to the Mac.

### Use an iPad as a live display

On iPad, open the offline demo or sign in to a compatible hosted dashboard. Tap the ellipsis and choose **常驻亮屏** to hide the controls and keep the screen awake while FlowScope is active. Tap **退出常驻** at the top right or press Escape to restore the toolbar and normal Auto-Lock setting. Switching away, reloading, losing the page or signing out ends this mode. Returning to the app never turns it on automatically.

The sign-in screen, older hubs without display support and the iPhone app do not show this native control. The setting is temporary and does not change the server session lifetime. Keep an unattended display out of view of other people.

### Use one settings file across devices

- On the connection screen, enter a trusted HTTPS hostname or IP and port. Open **iCloud 云盘配置** and choose **保存到 iCloud 云盘**. Select iCloud Drive in Files and save `FlowScope.json`. If the exported file cannot be reopened automatically, choose **关联云盘配置** to select it.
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

1. 使用 Xcode 16 或更新版本打开 [FlowScope.xcodeproj](FlowScope.xcodeproj)，保留上级目录中的 [Demo.html](../Demo.html)。选择 **FlowScope** 方案和 iPhone 或 iPad 模拟器。Apple 芯片 Mac 安装了 iOS 模拟器运行时后，也可以运行发布页提供的 arm64 模拟器包。
2. 真机安装时，在 **Signing & Capabilities** 中选择自己的 Team，将默认标识符 `local.flowscope.studio.ios` 改为自己可用的唯一标识符，然后选择设备并运行。模拟器包仅适用于模拟器。
3. 首屏点「查看离线演示」可直接浏览合成数据。连接服务器时填写受信任的域名或 IP 和端口，无需输入协议或路径。可扫描邀请二维码、输入配对码，或在高级设置中选择服务器签发的 `reader.json`。请勿将上报凭据带到查看端。
4. 打开任务选择器并进入单个任务。使用原共享查看凭据且服务器允许改名时，点铅笔修改名称。回到「总览」即可同时查看多条任务。点刷新会重新获取页面。要立即撤销服务器会话，请先在画布内退出登录。关闭画布会丢弃本次 WebKit 会话。登录成功后保存地址，配对或导入的密钥保存在本机钥匙串。

远程连接使用 HTTPS，证书应受设备信任，服务器配置的 Web 来源需与访问地址和端口一致。HTTP 仅允许本机数字回环地址。若服务器仅开放 SSH，请先**在手机或平板上**建立独立的本机端口转发，填写 `127.0.0.1` 和与托管 Web 来源匹配的转发端口。Mac 上的本机隧道无法直接供手机或平板使用。

### 在 iPad 上常驻显示

在 iPad 上打开离线演示，或登录支持常驻模式的服务器。轻点顶部「…」里的「常驻亮屏」可收起工具栏，应用在前台活跃时保持屏幕常亮。点右上角「退出常驻」或按 Esc 可恢复工具栏和原来的自动锁屏设置。切出应用、重新载入、页面失效或退出登录也会结束常驻。返回后需要手动开启。

登录页、不支持常驻的旧服务器和 iPhone 均不显示此原生按钮。常驻设置仅本次生效，服务器会话有效期保持不变。请留意屏幕上的任务信息，避免旁人看到。

### 多台设备共享一份配置

- 填好可信的 HTTPS 域名或 IP 和端口后，打开「iCloud 云盘配置」，点「保存到 iCloud 云盘」。在系统「文件」窗口里选择 iCloud 云盘并保存 `FlowScope.json`。若系统未自动关联，点「关联云盘配置」重新选择刚才的文件。
- 其他设备点「关联云盘配置」并选择云盘里的**同一个文件**。若保存到「我的 iPhone」或「我的 iPad」，文件仅在本机可用。
- 应用在本机保存文件书签，打开连接页或连接页回到前台时重新读取，只预填地址和端口。点「重新读取配置」可手动刷新，未保存的编辑将被替换。已连接会话不会自动切换。登录前请核实目标地址。
- 修改地址后点「同步到已关联文件」并确认。文件如有其他设备写入的新版本，请先重新读取再核对。点「解除关联」会保留原文件。
- 文件上限为 2 KiB，仅含版本号、地址和端口。回环地址、隧道映射、密钥、登录会话和任务数据均不共享。

## Verification / 验证

From the repository root on macOS with Xcode selected, run the following commands. The file check uses a disposable local folder to test bookmark resolution, updates and conflicts. The WebKit check uses a temporary loopback hub and synthetic data. It exercises macOS WebKit. For mobile interaction checks, run the app on both device families, tap **查看离线演示**, rotate the screen and test the task selector, canvas panning and playback. The launch argument `--demo` opens that fixture directly.

On an iPad with a finite Auto-Lock interval, verify that the display stays awake past that interval in **常驻亮屏**. Leave the app and return. Confirm the toolbar is visible and the display can lock again. Repeat using the exit button and check that sign-out returns to a login form without the native display control.

在仓库根目录运行以下命令。文件测试使用临时本地目录验证书签、更新与冲突处理。WebKit 检查通过 macOS 和临时回环服务器验证演示、登录、改名及退出流程。移动端手势需在设备或模拟器上另行验证。点「查看离线演示」或使用启动参数 `--demo`，在手机和平板上分别测试横竖屏、切换任务、平移和回放。

在启用了定时自动锁屏的 iPad 上打开「常驻亮屏」，等待超过自动锁屏时间，确认屏幕仍亮。切出应用再返回，确认工具栏恢复，系统可再次自动锁屏。再测试「退出常驻」按钮，确认退出登录后的登录页不显示常驻按钮。

```sh
./iPad/Tests/check.sh
python3 -B iPad/Tests/webkit.py
xcodebuild -project iPad/FlowScope.xcodeproj -scheme FlowScope \
  -configuration Release -destination 'generic/platform=iOS Simulator' build
xcodebuild -project iPad/FlowScope.xcodeproj -scheme FlowScope \
  -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

The Xcode project is included. To regenerate it after changing [project.yml](project.yml), run `(cd iPad && xcodegen generate)`.
