# RelayComb for Android

[中文说明](#中文) · [Interaction checks](../docs/Foldables.md)

[Install the signed 5.9.0 APK](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-android.apk) from the GitHub release. The application ID is `app.relaycomb`. Keep the same signed app for updates. Pair again if you previously used a debug build.

### Scan to sign in

1. On the management device open **设备与授权 → 添加设备**. Keep the invitation private.
2. Tap **扫码登录** on Android and point the camera at the QR. The preview runs on the device and stops when the scanner closes or the app leaves the foreground.
3. Confirm the exact HTTPS host and port. Tap **申请配对**, compare the six digits on both devices, then approve on the management device. The canvas opens automatically.

The invitation expires after two minutes. This opens the same temporary viewer session as the web sign-in. No camera access is needed for **手动连接**. Enter the host and port, then type the eight-digit code on the login page. For a new scan from the canvas, tap **… → 切换服务器**.

### Automatic updates

The APK updater is included from 5.7.0. **5.6.0 and earlier need one manual upgrade** to a newer signed release that contains it. Install over the existing app without uninstalling.

In the release app, tap **检查更新** at the bottom of the server picker. You can turn off automatic checks or automatic downloads separately. While a server view is open in the foreground, RelayComb checks GitHub for stable releases once a day and waits an hour after a failed check. Automatic downloads use unmetered connections only. Preview builds and the offline demo never check for updates.

When an update is available, open **… → 查看应用更新** to review the version and size. On older dashboards use the native **更新** button. A manual download uses your current connection. If prompted, allow installs from RelayComb in Android settings, return and tap **安装更新**. Confirm in the system installer when ready. Installation interrupts viewing and may require signing in again. Choosing **稍后** keeps the viewer open.

Only the official repository's APK is accepted. The app checks the size, SHA-256, package ID, version, increasing build number and matching signing certificate before handing it to Android. Downloads stay in private cache. Recheck after a failed download or verification. Never uninstall to work around a signature mismatch.

### Local builds

Open the **android** directory in Android Studio with JDK 17 or 21, SDK 36 and Build Tools 35.0.0. Use an up-to-date Android System WebView on Android 8.0 or later. From the repository root:

```sh
node ui/build.cjs
python3 -B ui/demo.py
android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Install `android/app/build/outputs/apk/debug/app-debug.apk` on a test device. The launcher calls this build **RelayComb 预览**. It uses `app.relaycomb.preview` and a debug signature. Another signing key requires removing the debug build first, which removes its local data. There is no store release.

Choose **查看离线演示** for synthetic playback without network traffic, or enter your trusted HTTPS relay hostname and optional port. Pair using the existing viewer page or sign in with a viewer credential. The phone displays only what the server already receives. It does not collect local logs, approve devices or change sharing settings.

### Returning to the map

In the preview, the map extends behind the system bars. One toolbar holds the title and menu. Controls avoid the status icons and gesture area. Short screens and folding postures keep playback accessible. The sign-in page and older dashboards without compatible controls keep the separate Android bar.

After a successful sign-in, reopening the app goes directly to the last dashboard. The server validates its WebView cookie. Sign-in lasts 30 minutes by default. On a private device select 信任此设备 30 天 when connecting to a 5.9+ HTTPS hub. A trusted login survives a hub restart. If it has expired or access has been revoked, sign in again. The app remembers the HTTPS origin and form fields for host and port. It never saves an invitation, pairing code or viewer key in preferences.

**切换服务器** clears automatic return. Use the viewer's logout action before leaving a shared device. Changing servers does not revoke existing sessions. Clear app storage to remove local site data. The viewer blocks cleartext transport and uses no inbound JavaScript bridge. Use a trusted hub with a valid certificate. A failed connection can be retried or replaced from the picker.

## 中文

### 扫码登录

1. 管理设备打开「设备与授权 → 添加设备」，不要把二维码分享给他人。
2. Android 点「扫码登录」，允许相机后对准二维码。取景仅在设备上进行，关闭扫码或离开前台即停止。
3. 确认 HTTPS 域名和端口，点「申请配对」。核对两端的六位数字后，在管理设备批准，画布自动打开。

邀请有效期为两分钟。扫码后使用与网页登录相同的临时查看会话。无相机或不授权时，点「手动连接」，填写服务器地址与端口，再在登录页输入八位配对码。已进入画布时点「… → 切换服务器」可以重新扫码。

### 自动更新

5.7.0 起支持应用内更新。**5.6.0 及更早版本需要先手动覆盖安装一次**包含更新器的新版签名 APK。请保留旧应用，直接覆盖安装。

正式版连接服务器并停留在前台时，每天向 GitHub 检查一次稳定版，检查失败一小时后重试。默认只在非计费网络自动下载安装包。在连接页底部点「检查更新」，可以手动检查，也可分别关闭自动检查或自动下载。调试版和离线演示不会自动检查。

有新版本时，点「… → 查看应用更新」核对版本和大小。旧版画布仍可使用原生栏的「更新」。手动下载会使用当前网络。首次安装时，按提示在系统设置允许 RelayComb 安装应用，返回后点「安装更新」并在系统窗口确认。安装会中断查看，可能需要重新登录。点「稍后」可继续查看。

应用只接受官方仓库的 APK，核对大小、SHA-256、应用标识、版本、递增构建号和签名证书后才交给系统安装。安装包保存在应用私有缓存。下载或验证失败时请重新检查更新，遇到签名不匹配请勿卸载旧版绕过检查。

### 安装

[下载 5.9.0 签名 APK](https://github.com/budlion/relaycomb/releases/download/v5.9.0/RelayComb-5.9.0-android.apk)。正式版标识为 `app.relaycomb`，与调试版可同时安装，首次使用需单独配对。

支持 Android 8.0 及以上，需使用较新的 Android System WebView。用 Android Studio 打开本目录，安装 SDK 36、Build Tools 35.0.0，选择 JDK 17 或 21。也可在仓库根目录运行上面的构建命令。安装生成的调试 APK 后打开「RelayComb 预览」即可体验，签名不同的调试包需要先卸载旧调试包，会清空应用内本地数据。

首次使用可选择离线演示，或填写可信服务器的 HTTPS 域名和端口，默认 443。在服务器登录页用配对码申请查看，也可用查看凭据登录。只展示已上报的内容。

### 返回画布

预览版的画布会延伸到系统栏下方，顶部只留一排工具。按钮避开状态图标和底部手势区，窄屏下进度条独占一行。登录页和缺少兼容控件的旧画布保留原生栏。

成功登录后，重新打开应用会直达上次的画布。服务器会校验 WebView 中的 Cookie。默认登录 30 分钟，连接 5.9 及以上 HTTPS 服务器可勾选「信任此设备 30 天」，到期或授权被撤销后需要重新登录。应用偏好设置只记录上次成功登录的 HTTPS 地址及表单里的域名和端口，不保存邀请、配对码或查看密钥。

「切换服务器」会取消自动返回，不会撤销原会话。共用设备用完后需在查看页面退出登录，必要时清除应用存储。

[查看折叠屏操作与验证方法](../docs/Foldables.md)。

## 5.9 · 续看与后台提醒 / Continuity and alerts

在连接页开启后台提醒并允许系统通知。系统约每 15 分钟检查一次，省电、断网时可能推迟。首次读取建立基线。通知仅含任务状态和数量。切换服务器后可重新选择，注销或授权失效后停止获取。旧服务器不提供这项能力。可信设备的登录到期日固定，退出后需重新授权。

长按「定位节点」再上下滑动选择父节点或首个子节点。轻点仍打开搜索。屏幕外有新回传时，点箭头跳转，7 秒内可回到原位。重新打开同一登录会话会尝试恢复上个任务、节点与回放位置。位置记录只包含会话范围、匹配用摘要和保存时间。任务或事件已消失时回到可用的实时视图。

Enable notifications at connection time and allow the system prompt. Android schedules checks roughly every 15 minutes, subject to connectivity and power policy. The first check sets a baseline. Notifications contain only status counts. Switching servers clears the choice. Expired or revoked access cannot fetch updates. Use a 5.9+ hub.

Hold Locate and slide vertically to move through ancestors and the first child. Tap to search. Tap the offscreen return arrow to jump and undo within seven seconds. A bookmark uses session-specific fingerprints and a timestamp to match the task, node and replay event on reopen. Missing records fall back to live data.
