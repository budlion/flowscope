# Local installation

## Mac

1. Download the macOS arm64 ZIP from [Releases](https://github.com/budlion/flowscope/releases/latest). You need Apple Silicon, macOS 14+ and Python 3.10+ in /opt/homebrew/bin, /usr/local/bin or /usr/bin.
2. Unzip the archive. Double-click **Install.command** or run `./Install.command --no-open`. It verifies the ad hoc signature and installs into ~/Applications/FlowScope.app for your account. A previous FlowScope bundle is retained under a timestamped backup name. Quit a running older copy first. No administrator privileges are needed.
3. Open FlowScope. Click the project selector, choose **Claude Code**, **Codex** or **全部来源**, then select a task. The native inspector has its own source switch.
4. If macOS blocks the unnotarized download, use the source build with Xcode command-line tools or the Web viewer. From a clean source tree, `./Install.command` builds the app if no bundle is present. After source edits run `./build.command` before reinstalling.

The viewer reads existing logs. It does not install hooks or require an API key. To uninstall, quit the app and move the installed bundle and any unwanted backups to the Trash.

## Optional Claude Code integration

The app can monitor Claude Code without installing anything into Claude. To let Claude Code query FlowScope as a tool, install the Mac app first, then run **Install-Claude.command**. This separate action registers a user-scope stdio server named flowscope, available across Claude Code projects. It uses the installed app resources and limits collection to local Claude transcripts. Restart Claude Code and check `claude mcp get flowscope`. Remove it with `claude mcp remove flowscope -s user` before uninstalling the app.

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

The default is all. CODEX_HOME defaults to ~/.codex and CLAUDE_CONFIG_DIR defaults to ~/.claude. The source selector filters the display. Use the environment variable on the collector machine to prevent reading the other runtime. Remote mode requires redeploying the 2.3.4 scripts with Remote.command.
