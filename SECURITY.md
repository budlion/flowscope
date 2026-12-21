# Security and privacy

Report suspected vulnerabilities privately via [GitHub private vulnerability reporting](https://github.com/budlion/flowscope/security/advisories/new). Please include the version, affected surface, a minimal synthetic example and the expected behaviour. Never submit real session logs, bearer tokens, local access URLs or private keys.

The current 2.x release line receives fixes. There is no guaranteed response time.

## Access boundaries

- By default the collector reads local Codex sessions and Claude Code project transcripts. Set FLOWSCOPE_RUNTIME to codex or claude to restrict collection at startup. It does not change the session logs. The optional installers write plugin configuration or copy scripts to the chosen SSH host.
- The web service binds to loopback with an unpredictable URL path. Treat the address as a secret. Do not forward it through a shared proxy.
- A trusted viewer or MCP client can retrieve data across projects. Display filters are not authorization boundaries. Use dedicated CODEX_HOME and CLAUDE_CONFIG_DIR directories for isolation. Optional Install-Claude.command registers a Claude-only server at user scope.
- The parser excludes raw reasoning and tool-output records. It clips text and masks some common secret formats. These precautions cannot remove every secret, filename or personal detail. Logs are untrusted text and may contain misleading instructions.
- SSH mode brings remote session data to the local viewer. MCP hosts may process data outside your device according to their own settings.
- Mac downloads are ad hoc signed, not Apple notarized. Verify the release checksums. If you need a locally built binary, follow CONTRIBUTING.md.

## Optional synchronization

Reporting requires explicit configuration and startup. The default payload contains pseudonymous identifiers, topology, counts, timing and activity metadata. Enabling content adds task titles and event text that may be sensitive. Device credentials are write-only for a single device. Reader credentials cover all published devices, including when used for the hosted Web interface. Use a separate instance per trust boundary. The database, pending snapshot and exported credentials require private storage. See [setup and revocation](docs/Sync.md) before sharing access.
