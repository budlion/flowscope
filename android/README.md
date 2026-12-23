# RelayComb for Android

[中文说明](#中文) · [Interaction checks](../docs/Foldables.md)

[Install the signed 5.5.0 APK](https://github.com/budlion/relaycomb/releases/download/v5.5.0/RelayComb-5.5.0-android.apk) from the GitHub release. The application ID is `app.relaycomb`. Keep the same signed app for updates. Pair again if you previously used a debug build.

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

[下载 5.5.0 签名 APK](https://github.com/budlion/relaycomb/releases/download/v5.5.0/RelayComb-5.5.0-android.apk)。正式版标识为 `app.relaycomb`，与调试版可同时安装，首次使用需单独配对。

支持 Android 8.0 及以上，需使用较新的 Android System WebView。用 Android Studio 打开本目录，安装 SDK 36、Build Tools 35.0.0，选择 JDK 17 或 21。也可在仓库根目录运行上面的构建命令。安装生成的调试 APK 即可体验，签名不同的调试包需要先卸载旧调试包，会清空应用内本地数据。

首次使用可选择离线演示，或填写可信服务器的 HTTPS 域名和端口，默认 443。在服务器登录页用配对码申请查看，也可用查看凭据登录。只展示已上报的内容。切换服务器不会撤销原会话，共用设备用完后需在查看页面退出登录，必要时清除应用存储。设备会保留上次填写的域名和端口。

[查看折叠屏操作与验证方法](../docs/Foldables.md)。
