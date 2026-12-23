# RelayComb for Android

[中文说明](#中文) · [Interaction checks](../docs/Foldables.md)

[Install the signed 5.6.0 APK](https://github.com/budlion/relaycomb/releases/download/v5.6.0/RelayComb-5.6.0-android.apk) from the GitHub release. The application ID is `app.relaycomb`. Keep the same signed app for updates. Pair again if you previously used a debug build.

### Scan to sign in

1. On the management device open **设备与授权 → 添加设备**. Keep the invitation private.
2. Tap **扫码登录** on Android and point the camera at the QR. The preview runs on the device and stops when the scanner closes or the app leaves the foreground.
3. Confirm the exact HTTPS host and port. Tap **申请配对**, compare the six digits on both devices, then approve on the management device. The canvas opens automatically.

The invitation expires after two minutes. This opens the same temporary viewer session as the web sign-in. No camera access is needed for **手动连接**. Enter the host and port, then type the eight-digit code on the login page. For a new scan from the canvas, tap **切换服务器**.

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

### 安装

[下载 5.6.0 签名 APK](https://github.com/budlion/relaycomb/releases/download/v5.6.0/RelayComb-5.6.0-android.apk)。正式版标识为 `app.relaycomb`，与调试版可同时安装，首次使用需单独配对。

支持 Android 8.0 及以上，需使用较新的 Android System WebView。用 Android Studio 打开本目录，安装 SDK 36、Build Tools 35.0.0，选择 JDK 17 或 21。也可在仓库根目录运行上面的构建命令。安装生成的调试 APK 即可体验，签名不同的调试包需要先卸载旧调试包，会清空应用内本地数据。

首次使用可选择离线演示，或填写可信服务器的 HTTPS 域名和端口，默认 443。在服务器登录页用配对码申请查看，也可用查看凭据登录。只展示已上报的内容。切换服务器不会撤销原会话，共用设备用完后需在查看页面退出登录，必要时清除应用存储。设备会保留上次填写的域名和端口。

[查看折叠屏操作与验证方法](../docs/Foldables.md)。
