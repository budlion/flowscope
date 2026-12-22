# Local installation

This release is **4.0.0**. See [harness setup and quota alerts](Harness.md) for the new opt-in reporting options. Pairing requires the new server. Start with the [upgrade and permissions guide](Pairing.md). Download the [Linux hub package](https://github.com/budlion/flowscope/releases/download/v4.0.0/FlowScope-4.0.0-server.tar.gz) for Docker Compose. From the full source tree, `python3 -B scripts/package-server.py hub.tar.gz` creates the same file layout. The server archive has its own UPGRADE.md and hub script. Keep an existing server's data directory and configuration intact.

Download the desired archive and [SHA256SUMS.txt](https://github.com/budlion/flowscope/releases/download/v4.0.0/SHA256SUMS.txt) from the same release. On macOS, run `shasum -a 256 FlowScope-4.0.0-macos-arm64.zip` in the download directory, substituting the actual filename. Check the entire digest against the corresponding entry before extracting.

## Mac

The Developer ID signed Mac build is awaiting Apple notarization. The original 4.0.0 ZIP remains ad hoc signed. Follow the [release page](https://github.com/budlion/flowscope/releases/tag/v4.0.0) for the verified download.

1. Download the macOS arm64 ZIP from [Releases](https://github.com/budlion/flowscope/releases/tag/v4.0.0). You need Apple Silicon, macOS 14+ and Python 3.10+ in /opt/homebrew/bin, /usr/local/bin or /usr/bin.
2. Unzip the archive. Double-click **Install.command** or run `./Install.command --no-open`. It verifies the ad hoc signature and installs into ~/Applications/FlowScope.app for your account. A previous FlowScope bundle is retained under a timestamped backup name. Quit a running older copy first. No administrator privileges are needed.
3. Open FlowScope. Click the project selector, choose a runtime or **全部来源**, then select a task. The native inspector has its own source switch.
4. If macOS blocks the unnotarized download, use the source build with Xcode command-line tools or the Web viewer. From a clean source tree, `./Install.command` builds the app if no bundle is present. After source edits run `./build.command` before reinstalling.

The local viewer reads existing logs. It does not install hooks or require an API key. To uninstall, quit the app and move the installed bundle and any unwanted backups to the Trash.

For server data, press `⌘,`, enter a host and port, import `reader.json` and test the connection. A configured reporter computer requires a reader and always uses the server as its viewing source. Installing the app alone does not start a reporter. See [sync setup](Sync.md) to manage data sources. Before removing a configured reporter, run `./flowscope service uninstall` from the source tree. Its private credentials, pending snapshot and settings remain on disk.

## iPhone and iPad

- **On a device** with iOS or iPadOS 17+, unpack the [source archive](https://github.com/budlion/flowscope/releases/download/v4.0.0/FlowScope-4.0.0-source.zip) and open `iPad/FlowScope.xcodeproj` in Xcode 16 or newer. Select the FlowScope target, choose your Team in Signing & Capabilities, set a unique bundle identifier, select your device and run.
- **In Simulator** on Apple Silicon, use the [iOS simulator ZIP](https://github.com/budlion/flowscope/releases/download/v4.0.0/FlowScope-4.0.0-ios-simulator-arm64.zip) with a compatible iOS runtime. This build runs only in Simulator. No TestFlight or signed device package is distributed.
- **In a mobile browser**, open the server's hosted page and sign in with the reader credential. The app offers the same dashboard plus a bundled offline demo. Use HTTPS or the mobile device's own loopback tunnel. See the [mobile guide](../iPad/README.md).

## Optional Claude Code integration

The app can monitor Claude Code without installing anything into Claude. To let Claude Code query FlowScope as a tool, install the Mac app first, then run **Install-Claude.command**. This separate action registers a user-scope stdio server named flowscope, available across Claude Code projects. It uses the installed app resources and shows Claude tasks only. On a reporting computer it reads the server snapshots, otherwise it reads local Claude transcripts. Restart Claude Code and check `claude mcp get flowscope`. Remove it with `claude mcp remove flowscope -s user` before uninstalling the app.

For a project-local registration from a source checkout, choose this alternative instead of the user installer. Run it in the target project with the absolute path to the checkout.

```sh
claude mcp add flowscope --scope local --transport stdio --env FLOWSCOPE_RUNTIME=claude -- python3 -I -B /absolute/path/to/flowscope/src/monitor.py --stdio-local
```

Try “Use FlowScope to list recent Claude tasks and show the graph for the latest one.” Text tools work without a widget. Inline graphs depend on the host. The desktop app and browser always provide the interactive view. See [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp).

## Web and runtime selection

From the source directory on macOS or Linux, launch the local server. Choose one of the following commands.

```sh
python3 -I -B src/monitor.py
FLOWSCOPE_RUNTIME=claude python3 -I -B src/monitor.py
FLOWSCOPE_RUNTIME=codex python3 -I -B src/monitor.py
```

The default is `all`. CODEX_HOME defaults to ~/.codex and CLAUDE_CONFIG_DIR defaults to ~/.claude. The source selector filters the display. Use the environment variable on the collector machine to limit collection to one root runtime. Direct SSH mode requires redeploying the 4.0.0 scripts with Remote.command.
