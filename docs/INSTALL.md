# Local installation

Switching from a previous app identity requires a [one-time manual install](Migration.md) of **RelayComb 5.7.0**. For direct SSH, run `Remote.command` again from the matching sources.

See [harness setup and quota alerts](Harness.md) for the new opt-in reporting options. Pairing requires the new server. Start with the [upgrade and permissions guide](Pairing.md). Download the [Linux hub package](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-server.tar.gz) for Docker Compose. From the full source tree, `python3 -B scripts/package-server.py hub.tar.gz` creates the same file layout. The server archive has its own UPGRADE.md and hub script. Keep an existing server's data directory and configuration intact.

The [checksum list](https://github.com/budlion/relaycomb/releases/download/v5.7.0/SHA256SUMS.txt) covers all eight downloads and the signed update feed, including the single notarized Mac app. For the Mac DMG alone, use the individual checksum below.

## Mac

You need Apple Silicon, macOS 14+ and Python 3.10+ in `/opt/homebrew/bin`, `/usr/local/bin` or `/usr/bin`.

1. Download the [notarized Mac DMG](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-macos-arm64-notarized.dmg) and [its checksum](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-macos-arm64-notarized.dmg.sha256) to the same directory. Run the following command there and check for `OK` before opening the disk image.

   ```sh
   shasum -a 256 -c RelayComb-5.7.0-macos-arm64-notarized.dmg.sha256
   ```

2. Quit any running copy. Back up the previous version if you want to keep it. Open the DMG and drag **RelayComb.app** to Applications. If you installed in `~/Applications`, replace it there. Eject the disk image. The app is signed with Developer ID and includes a stapled Apple notarization ticket.
3. Open RelayComb. Click the project selector, choose a runtime or **全部来源**, then select a task. The native inspector has its own source switch.

The distributed Mac app checks GitHub for stable updates daily. By default it downloads verified updates in the background and installs them on quit when permitted. Use **RelayComb → 检查更新…** for a manual check or **RelayComb → 自动更新** to turn off checks or automatic installation. Only the Mac app is updated. Servers, reporters, mobile apps and local source builds have separate upgrade paths.

For an ad hoc build from a clean source tree with Xcode command-line tools, `./Install.command` builds the app if no bundle is present. After source edits run `./build.command` before reinstalling.

The local viewer reads existing logs. It does not install hooks or require an API key. To uninstall, quit the app and move the installed bundle and any unwanted backups to the Trash.

For server data, press `⌘,`, enter a host and port, import `reader.json` and test the connection. A configured reporter computer requires a reader and always uses the server as its viewing source. Installing the app alone does not start a reporter. See [sync setup](Sync.md) to manage data sources. Before removing a configured reporter, run `./relaycomb service uninstall` from the source tree. Its private credentials, pending snapshot and settings remain on disk.

## Android

Versions through 5.6.0 require one manual upgrade to a signed APK that includes [automatic updates](../android/README.md#automatic-updates). Then use **检查更新** on the picker or **更新** above the canvas. Android asks for confirmation before installation.

Tap **扫码登录** and scan the invitation from **设备与授权 → 添加设备**. Confirm the HTTPS address and match both six-digit numbers before approval. Camera access is optional.

[Download the signed APK](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-android.apk) on an Android 8.0+ device. Compare its SHA-256 with the linked checksum list before installing. Open the file and authorize this installer if prompted. Keep the release app `app.relaycomb` for future updates. The debug app `app.relaycomb.preview` uses a separate profile. Pair the release app with a trusted HTTPS relay or try offline playback. [Android guide](../android/README.md) · [Simulate posture changes](https://github.com/budlion/relaycomb/releases/download/v5.7.0/Foldable.html)

## iPhone and iPad

- **On a device** with iOS or iPadOS 17+, unpack the [source archive](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-source.zip) and open `iPad/RelayComb.xcodeproj` in Xcode 16 or newer. Select the RelayComb target, choose your Team in Signing & Capabilities, set a unique bundle identifier, select your device and run.
- **In Simulator** on Apple Silicon, use the [iOS simulator ZIP](https://github.com/budlion/relaycomb/releases/download/v5.7.0/RelayComb-5.7.0-ios-simulator-arm64.zip) with a compatible iOS runtime. This build runs only in Simulator. TestFlight uses a separate Apple distribution channel. The ZIP cannot be installed on a physical device.
- **In a mobile browser**, open the server's hosted page and sign in with the reader credential. The app offers the same dashboard plus a bundled offline demo. Use HTTPS or the mobile device's own loopback tunnel. See the [mobile guide](../iPad/README.md).

## Optional Claude Code integration

The app can monitor Claude Code without installing anything into Claude. To let Claude Code query RelayComb as a tool, install the Mac app first, then run **Install-Claude.command** from the source tree. This separate action registers a user-scope stdio server named relaycomb, available across Claude Code projects. It uses the installed app resources and shows Claude tasks only. On a reporting computer it reads the server snapshots, otherwise it reads local Claude transcripts. Restart Claude Code and check `claude mcp get relaycomb`. Remove it with `claude mcp remove relaycomb -s user` before uninstalling the app.

For a project-local registration from a source checkout, choose this alternative instead of the user installer. Run it in the target project with the absolute path to the checkout.

```sh
claude mcp add relaycomb --scope local --transport stdio --env RELAYCOMB_RUNTIME=claude -- python3 -I -B /absolute/path/to/relaycomb/src/monitor.py --stdio-local
```

Try “Use RelayComb to list recent Claude tasks and show the graph for the latest one.” Text tools work without a widget. Inline graphs depend on the host. The desktop app and browser always provide the interactive view. See [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp).

## Web and runtime selection

From the source directory on macOS or Linux, launch the local server. Choose one of the following commands.

```sh
python3 -I -B src/monitor.py
RELAYCOMB_RUNTIME=claude python3 -I -B src/monitor.py
RELAYCOMB_RUNTIME=codex python3 -I -B src/monitor.py
```

The default is `all`. CODEX_HOME defaults to ~/.codex and CLAUDE_CONFIG_DIR defaults to ~/.claude. The source selector filters the display. Use the environment variable on the collector machine to limit collection to one root runtime. For direct SSH, run `Remote.command` from the same source version as your client.
