# RelayComb for Android

[中文说明](#中文) · [Interaction checks](../docs/Foldables.md)

[Install the signed 5.7.0 APK](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-android.apk) from the GitHub release. The application ID is `app.relaycomb`. Keep the same signed app for updates. Pair again if you previously used a debug build.

### Scan to sign in

1. On the management device open **设备与授权 → 添加设备**. Keep the invitation private.
2. Tap **扫码登录** on Android and point the camera at the QR. The preview runs on the device and stops when the scanner closes or the app leaves the foreground.
3. Confirm the exact HTTPS host and port. Tap **申请配对**, compare the six digits on both devices, then approve on the management device. The canvas opens automatically.

The invitation expires after two minutes. This opens the same temporary viewer session as the web sign-in. No camera access is needed for **手动连接**. Enter the host and port, then type the eight-digit code on the login page. For a new scan from the canvas, tap **切换服务器**.

### Automatic updates

The APK updater is included from 5.7.0. **5.6.0 and earlier need one manual upgrade** to a newer signed release that contains it. Install over the existing app without uninstalling.

In the release app, tap **检查更新** at the bottom of the server picker. You can turn off automatic checks or automatic downloads separately. While a server view is open in the foreground, RelayComb checks GitHub for stable releases once a day and waits an hour after a failed check. Automatic downloads use unmetered connections only. Preview builds and the offline demo never check for updates.

When the toolbar shows **更新**, tap it to review the version and size. A manual download uses your current connection. If prompted, allow installs from RelayComb in Android settings, return and tap **安装更新**. Confirm in the system installer when ready. Installation interrupts viewing and may require signing in again. Choosing **稍后** keeps the viewer open.

Only the official repository's APK is accepted. The app checks the size, SHA-256, package ID, version, increasing build number and matching signing certificate before handing it to Android. Downloads stay in private cache. Recheck after a failed download or verification. Never uninstall to work around a signature mismatch.

### Local builds

Open the **android** directory in Android Studio with JDK 17 or 21, SDK 36 and Build Tools 35.0.0. Use an up-to-date Android System WebView on Android 8.0 or later. From the repository root:

```sh
node ui/build.cjs
python3 -B ui/demo.py
android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Install `android/app/build/outputs/apk/debug/app-debug.apk` on a test device. The debug build uses `app.relaycomb.preview` and a debug signature. Another signing key requires removing the debug build first, which removes its local data. There is no store release.

Choose **查看离线演示** for synthetic playback without network traffic, or enter your trusted HTTPS relay hostname and optional port. Pair using the existing viewer page or sign in with a viewer credential. The phone displays only what the server already receives. It does not collect local logs, approve devices or change sharing settings.

The app stores the last host and port. Server sessions use WebView cookies. Use the viewer's logout action before leaving a shared device. Changing servers does not revoke existing sessions. Clear app storage to remove local site data. The viewer blocks cleartext transport and uses no inbound JavaScript bridge. Use a trusted hub with a valid certificate. A failed connection can be retried or replaced from the picker.

## 中文

### 扫码登录

1. 管理设备打开「设备与授权 → 添加设备」，不要把二维码分享给他人。
2. Android 点「扫码登录」，允许相机后对准二维码。取景仅在设备上进行，关闭扫码或离开前台即停止。
3. 确认 HTTPS 域名和端口，点「申请配对」。核对两端的六位数字后，在管理设备批准，画布自动打开。

邀请有效期为两分钟。扫码后使用与网页登录相同的临时查看会话。无相机或不授权时，点「手动连接」，填写服务器地址与端口，再在登录页输入八位配对码。已进入画布时点「切换服务器」可以重新扫码。

### 自动更新

5.7.0 起支持应用内更新。**5.6.0 及更早版本需要先手动覆盖安装一次**包含更新器的新版签名 APK。请保留旧应用，直接覆盖安装。

正式版连接服务器并停留在前台时，每天向 GitHub 检查一次稳定版，检查失败一小时后重试。默认只在非计费网络自动下载安装包。在连接页底部点「检查更新」，可以手动检查，也可分别关闭自动检查或自动下载。调试版和离线演示不会自动检查。

工具栏出现「更新」后，点开核对版本和大小。手动下载会使用当前网络。首次安装时，按提示在系统设置允许 RelayComb 安装应用，返回后点「安装更新」并在系统窗口确认。安装会中断查看，可能需要重新登录。点「稍后」可继续查看。

应用只接受官方仓库的 APK，核对大小、SHA-256、应用标识、版本、递增构建号和签名证书后才交给系统安装。安装包保存在应用私有缓存。下载或验证失败时请重新检查更新，遇到签名不匹配请勿卸载旧版绕过检查。

### 安装

[下载 5.7.0 签名 APK](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-android.apk)。正式版标识为 `app.relaycomb`，与调试版可同时安装，首次使用需单独配对。

支持 Android 8.0 及以上，需使用较新的 Android System WebView。用 Android Studio 打开本目录，安装 SDK 36、Build Tools 35.0.0，选择 JDK 17 或 21。也可在仓库根目录运行上面的构建命令。安装生成的调试 APK 即可体验，签名不同的调试包需要先卸载旧调试包，会清空应用内本地数据。

首次使用可选择离线演示，或填写可信服务器的 HTTPS 域名和端口，默认 443。在服务器登录页用配对码申请查看，也可用查看凭据登录。只展示已上报的内容。切换服务器不会撤销原会话，共用设备用完后需在查看页面退出登录，必要时清除应用存储。设备会保留上次填写的域名和端口。

[查看折叠屏操作与验证方法](../docs/Foldables.md)。
