# Security and privacy

Report suspected vulnerabilities privately via [GitHub private vulnerability reporting](https://github.com/budlion/relaycomb/security/advisories/new). Please include the version, affected surface, a minimal synthetic example and the expected behaviour. Never submit real session logs, bearer tokens, local access URLs or private keys.

The current 2.x release line receives fixes. There is no guaranteed response time.

## Access boundaries

- Android release builds with the updater check the public GitHub Releases API in the foreground after a server connection. GitHub receives normal network request metadata, including the IP address. The updater does not send relay addresses, pairing codes, viewer credentials or task data. Disable checks under **检查更新**. Automatic downloads use unmetered connections. The app verifies the release asset digest and the installed signing identity before offering an APK to the Android installer. Installation requires confirmation.

- By default the collector reads local Codex sessions and Claude Code project transcripts. Set RELAYCOMB_RUNTIME to codex or claude to restrict collection at startup. It does not change the session logs. The optional installers write plugin configuration or copy scripts to the chosen SSH host.
- The local Web viewer binds to loopback with an unpredictable URL path. Treat the address as a secret. Do not forward it through a shared proxy.
- A trusted viewer or MCP client can retrieve data across projects. Display filters are not authorization boundaries. Use dedicated CODEX_HOME and CLAUDE_CONFIG_DIR directories for isolation. Optional Install-Claude.command registers a Claude-only server at user scope.
- The parser excludes raw reasoning and tool-output records. It clips text and masks some common secret formats. These precautions cannot remove every secret, filename or personal detail. Logs are untrusted text and may contain misleading instructions.
- SSH mode brings remote session data to the local viewer. MCP hosts may process data outside your device according to their own settings.
- Choose the [notarized Mac download](docs/INSTALL.md#mac) and verify its matching `.dmg.sha256` file. The enclosed app uses Developer ID signing and includes an Apple notarization ticket. The Mac release checks GitHub for signed updates by default. Sparkle verifies the signed feed and the image before extraction. Disable checks under **RelayComb → 自动更新**. Updates do not include task data or server credentials. Local source builds use ad hoc signing by default.
- The iPhone and iPad app loads the hosted dashboard in a nonpersistent WebKit session. It can optionally remember the server address and port. Sign out on the hosted page to invalidate the session before you disconnect. Check the address before entering a reader key. Use HTTPS or a loopback tunnel on that same device. The simulator archive cannot run on physical devices.

## Local review preferences

The viewer can store opaque task and branch identifiers, timestamps, watch flags, stage labels and reply acknowledgements in the browser's local storage. These preferences omit task names, prompts, paths and credentials. They may outlive a browser sign-out on a shared device. Clear site data to remove them. The viewer sends no review preferences to the hub. In-app alerts are limited to the live canvas in the foreground.

## Optional synchronization

Reporting requires explicit configuration and startup. The default payload contains pseudonymous identifiers, generated names, topology, counts, timing and activity metadata. Enabling content adds task titles and event text that may be sensitive. Device credentials are write-only for a single device. Reader credentials cover all published devices, including when used for the hosted Web interface. Use a separate instance per trust boundary. With `reporter.json` present, the Mac, local Web and Codex viewers use reported data only, even when reporting is stopped. The separate Claude-only MCP registration explicitly reads local transcripts.

Local aliases in `task-names.json` stay on that computer. The server defaults to read-only access for readers. Enabling `--allow-renaming` lets the legacy shared reader change any current task's shared name, including on other devices. Names are visible across the server even after editing is disabled. Keep sensitive text out of names. Protect the database, pending snapshot, alias files, local tunnel mapping and exported credentials. See [setup and revocation](docs/Sync.md) before sharing access.

## Shared settings and summaries

The iCloud Drive profile contains a version, HTTPS host and port only. Anyone who can modify it can suggest another endpoint. Review the host before entering a reader credential. Profile changes do not silently reconnect an active viewer. In optional summary mode, local topic and action labels can disclose work categories. All authenticated readers can see those labels, task-scoped role names and any manually entered task names. Avoid sensitive names. Full content sharing is a separate opt-in.

## Device pairing

Only the owner credential can invite or revoke. Treat it as an administrative secret with authority over every project. Rotating the legacy reader does not affect independent grants. Match the device name, server origin and check digits before granting access. Reverse proxies must preserve the original Host and HTTPS scheme. Do not log request bodies or Authorization. Apply traffic limits. See [Pairing](docs/Pairing.md).
