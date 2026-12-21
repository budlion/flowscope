# Local viewing and private device sync

[中文](Sync.zh-CN.md) · [Reporter service](Service.md) · [Direct SSH](REMOTE.md)

For a **local viewer**, run `./flowscope client local` and `./flowscope web`. The current user can view readable Codex and Claude Code sessions without sync credentials, a server or a background reporter. Changing the viewer mode leaves any separately configured reporter running.

For **browser-only access**, set up reporting on the execution hosts and sign in to the server. No viewer installation is needed. The hosted page shows reported data only. Use the local `hybrid` mode to include tasks from the viewing computer.

For **another computer**, run the reporter where the task executes and writes its logs. A device controlling Codex may differ from the execution host. FlowScope identifies the reporting source independently of account sign-in.

```mermaid
flowchart LR
    A["Host A · session logs"] --> RA["User reporter A"]
    B["Host B · session logs"] --> RB["User reporter B"]
    RA -->|POST| S["Private server · SQLite"]
    RB -->|POST| S
    S -->|"Session cookie"| W["Hosted Web · read only"]
    S -->|"Conditional GET"| C["Viewer process"]
    L["Viewer's local logs"] -->|"local or hybrid"| C
    C --> V["Web · Mac · Codex plugin"]
```

| Mode | Data | During an outage |
| --- | --- | --- |
| `local` | Local logs | Local updates continue |
| `server` | Multiple devices on one server | The running viewer labels its last remote snapshot stale |
| `hybrid` | Both, preferring a matching task on the same local device | Local updates continue alongside stale remote data |

## Deploy on three machines

Use the same source tree and Python 3.10+ on the server, execution hosts and any local viewer. Browser-only viewers can skip installation. Run commands in the source directory. The default configuration directory is `~/.config/flowscope`. Substitute your own project directory, hostname, and verified SSH alias for the examples below.

### 1. Create the server and credentials

```sh
export FLOWSCOPE_CONFIG_DIR="$HOME/.config/flowscope-hub"
./flowscope server init --device laptop --label "Development"
./flowscope server serve --port 8768
```

Run `init` once. It creates `server.sqlite3`, `reporter-laptop.json` and `reader.json`. The example uses a dedicated server directory to avoid a collision with a viewer's `reader.json` on the same computer. Use that directory for future administration shells too. Keep `serve` running in the foreground on `127.0.0.1:8768`. The `service` command manages the reporter only.

Use a protected channel to transfer `reporter-laptop.json` only to this execution host and `reader.json` only to trusted viewers. The commands below assume a private staging directory `$HOME/.config/flowscope-import` and file mode `0600`. Keep the files out of repositories and chats. Each reporter has write access to its device only. A reader sees **all** submitted projects and devices on the server. Separate servers and credentials are needed for separate trust groups.

### 2. Connect both the execution host and the viewer

**SSH tunnel.** Run the following on each machine that needs to connect, and keep the tunnel open. Processes on the server itself can use loopback directly. A reporter and viewer on the same host can share one tunnel. [OpenSSH local forwarding](https://man.openbsd.org/ssh#L) transports the API. Skip `Remote.command` for this setup.

```sh
ssh -N -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -L 127.0.0.1:8768:127.0.0.1:8768 flowhub
```

**HTTPS reverse proxy.** For persistent connections, terminate TLS at a trusted proxy. Forward GET and POST on `/v1/snapshots` to the loopback listener. Preserve `Authorization`, `Content-Length`, `Content-Type`, `If-None-Match` and `ETag`. Allow 2 MiB request bodies, disable caching and keep credentials and bodies out of logs. The server has no built-in TLS or public account management. Keep the viewer's temporary Web URL private.

For HTTPS, append `--url https://sync.example.org` to both the `configure` and first `client` import commands below. Supply the origin only, without a subpath, query or user information. Plain HTTP is limited to loopback IPs. Clients do not follow redirects. The service does not manage SSH tunnels.

### 3. Start reporting on the execution host

```sh
./flowscope configure "$HOME/.config/flowscope-import/reporter-laptop.json" --project "$HOME/Projects/example"
./flowscope report --once
./flowscope service enable --now
./flowscope service status
```

`report --once` actually uploads a snapshot. After a successful upload, use `service start` to run now or `service enable --now` to run now and automatically in future user sessions. `enable` on its own only changes automatic startup. See [service management](Service.md).

- Repeat `--project` to match exact working directories in the logs. Omitting this option includes all readable projects. Stop the service before reconfiguring and repeat all desired options.
- Metadata includes timing, status, graph relationships, runtime and counts. Project, task and child aliases may still correlate activity. Use `--include-content` only when task titles and event text may be shared. Basic masking cannot remove every secret.
- For another device, run `./flowscope server add-device --device studio --label "Workstation"` on the server, transfer `reporter-studio.json` and repeat this setup. Give each execution host a different identity.

### 4A. Use the hosted Web viewer

On the server or through the tunnel above, open the [FlowScope login page](http://127.0.0.1:8768/) using the exact host and port shown. Choose the issued `reader.json` file or enter its `token` in the password field. Credentials are submitted using a same-origin form. Keep them out of URLs. Reporter credentials cannot sign in. The `/view/` page reads the server database only. It never scans logs on the server or browser device.

- Server sessions live in memory for 30 minutes. The server keeps up to 32 sessions, evicting the oldest first. Use the sign-out button in the toolbar. Restarting the server or rotating the reader key requires a fresh sign-in.
- To publish the viewer behind HTTPS, start the server using `./flowscope server serve --web-origin https://sync.example.org`, substituting your browser origin without a trailing slash. This limits Web access to one HTTPS origin. The API continues listening on loopback.
- Also proxy `GET /`, `GET /view/` including its query string, `POST /login` and `POST /logout`. Preserve the original `Host`, `Origin`, cookies and security response headers. Use a dedicated HTTPS host and exclude bodies, cookies and sensitive query strings from logs. The proxy supplies TLS. Use default loopback mode only in a trusted local environment or SSH tunnel.

### 4B. Combine sources in an installed viewer

```sh
./flowscope client hybrid --reader "$HOME/.config/flowscope-import/reader.json"
./flowscope client status
./flowscope web
```

For remote data only, replace `hybrid` with `server`. Once the reader credential is imported, switch with `./flowscope client local`, `./flowscope client server` or `./flowscope client hybrid`. Restart any open Web viewer, Mac app or Codex host using the local plugin. In this mode the browser reads through the viewer process, which keeps the sync credentials. Plugin rendering depends on the host.

If the viewer also reports, matching server URLs let it recognize its own device. When different URLs point to the same server, append `--this-device laptop` to `client hybrid` using the viewer's actual reporter ID. Never specify another host's ID. Matching task IDs on distinct devices remain separate.

### 5. Check the result

Run a test task with a child agent in the selected directory on the execution host. Check the reporter’s `service status` for `pending=no` and a recent `last_success`. In the viewer, open the task picker, filter by device when multiple sources are visible and compare the parent, child and execution states. Message text is hidden by default. Missing interactions cannot be reconstructed. Switch back to local mode and verify the remote task disappears.

## Operation and recovery

| Condition | What to expect |
| --- | --- |
| Normal updates | The reporter checks about once a second, uploads on change and refreshes roughly every 15 seconds when idle. The viewer polls about every 1.15 seconds, receiving 304 on a cache hit. UI refresh adds latency |
| Retention | Up to eight devices, one snapshot per device, at most 2 MiB and 20 recent tasks. Each task has up to 128 nodes, the latest 300 events and about 384 KiB. A marker identifies partial tasks. `omitted` in service status counts tasks left out |
| Outage or sleep | The reporter keeps only the newest pending snapshot with retry intervals up to 30 seconds. History outside that window can be lost. Repeating identical data at the same sequence is safe. A stale or conflicting sequence returns 409 and the reporter advances past the stored sequence |
| No new data | Connection errors or more than about 48 seconds since the server last received a device snapshot mark remote data stale. Check clocks, tunnel and `service status`. Staleness does not establish task completion. A restarted viewer must sync again |
| Reader denied | On 401 or 403 the viewer drops cached remote data. Import the replacement credential and restart the viewer |

## Backup and revocation

- Stop the server and administrative writes before backing up `server.sqlite3`. Protect credential exports separately. The database stores key digests and unencrypted snapshots. Old backups may restore revoked permissions. Isolate a restored server and reapply revocations or rotations before reconnecting clients.
- `./flowscope service disable --now` stops reporting and automatic startup. The server retains the last snapshot. Run `./flowscope server revoke-device --device laptop` on the server to invalidate that credential and remove its snapshot. Old export files remain invalid. Move the previous export aside before reusing the device ID.
- Run `./flowscope server rotate-reader` to invalidate the old reader. Redistribute the newly printed file to authorized viewers and repeat `client server` or `client hybrid` with `--reader`. Revocation cannot recall offline caches, backups or external copies.
- Direct SSH access is a separate mode. After configuring a host with `Remote.command`, use `./flowscope client ssh` to reselect it. The script selects SSH on successful setup and local when given an empty alias. A nonempty `FLOWSCOPE_SSH` overrides saved client settings. SSH port forwarding for the sync API does not require this variable.
