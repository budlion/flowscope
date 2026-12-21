# Remote sessions

Use a machine you control with Python 3.10+, a POSIX shell and readable Codex or Claude Code logs. The default remote path is ~/.codex. Managed hosted sessions without SSH or local logs are outside this workflow.

If Codex Remote controls this Mac, FlowScope on this Mac can display the logs available to its user. A log does not necessarily identify the device controlling the session. To view that work on another computer, unpack the source archive on the viewing computer and select the execution host using the steps below. For the plugin, run Install-Plugin.command on the viewing computer and restart Codex. Signing into the same account does not select a FlowScope source. Direct SSH reads one execution host at a time. For multiple machines, see [sync and hosted Web](Sync.md).

## SSH

Use direct SSH from a viewer computer without `reporter.json`. With reporting configured, the Mac app, local Web and Codex plugin use the server even if `FLOWSCOPE_SSH` is set. A forwarding tunnel to the sync server is independent of this direct SSH mode. See [source selection](Sync.md).

1. Configure and verify your SSH host alias outside FlowScope. Confirm that non-interactive key authentication works with `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes myhost python3 -V`.
2. On the Mac, run `./Remote.command` from the source tree and enter the alias. It deploys the collector, UI and optional HTTP script into ~/FlowScope-v3.0.0-preview.1/src on that host. It declines to overwrite files with different contents. No local Codex logs are uploaded.
3. Restart the viewer or Codex. Web and native modes use a private process over SSH. The plugin runs its stdio MCP server remotely. The selected alias is shared in ~/.config/flowscope/ssh-host.
4. Run the command again and press Return with an empty alias to restore local mode. Restart clients. The remote scripts remain on disk.

For a single session after deployment, use `FLOWSCOPE_SSH=myhost python3 -I -B src/monitor.py`. Do not set a persistent alias if you only want one remote invocation. The remote shell must keep stdout clear of login banners during non-interactive commands.

## Optional HTTP MCP

Use this only for a client that needs HTTP instead of stdio. Set the same random secret of at least 32 characters in FLOWSCOPE_TOKEN on both endpoints using a secure environment or secret manager. Do not paste the secret into a repository or issue.

On the remote host run `python3 -I -B ~/FlowScope-v3.0.0-preview.1/src/remote_mcp.py`. It binds to 127.0.0.1 on port 8767 by default. In a local terminal establish a loopback tunnel.

```sh
ssh -N -L 127.0.0.1:8767:127.0.0.1:8767 myhost
```

In another local terminal with the secret available, register the endpoint.

```sh
codex mcp add flowscope-http --url http://127.0.0.1:8767/mcp --bearer-token-env-var FLOWSCOPE_TOKEN
```

Stop the service and tunnel when done. The endpoint has no per-project isolation, TLS termination or OAuth. Do not expose it directly to a public network.
