# Local viewing and private device sync

[Cross-tool tracing, additional sources and quota sharing](Harness.md)

**Device pairing.** Use [device pairing](Pairing.md) to give each new viewer independent read-only access. It replaces the viewer file step for that device. Existing shared readers retain their previous permissions. A paired viewer cannot rename tasks even with `--allow-renaming`. For pairing behind a proxy, forward POST requests to `/v1/pair/*` and `/pair/*` in addition to the existing hosted routes. Preserve the original Host, Origin and X-RelayComb headers. Keep the same public HTTPS origin on the server and management device.

[中文](Sync.zh-CN.md) · [Reporter service](Service.md) · [Direct SSH](REMOTE.md)

**Local only.** Without a reporter configuration, run `./relaycomb client local` and `./relaycomb web` to read the current user's Codex and Claude Code logs. This needs no sync credentials or running service.

**One computer does both jobs.** With `reporter.json` in the configuration directory, the Mac, local Web and Codex viewers use **server mode**. The reporter reads the logs for these viewers. Configure the viewer separately with `reader.json`, even on the same computer. If the server is unavailable, the viewer never falls back to local sessions. Stopping the service leaves this rule in place.

**Browser, iPhone and iPad.** Open the hosted page or connect the [iOS app](../iPad/README.md) to the server. Both show only reported snapshots. A separate computer without a reporter can use `hybrid` to include its own local tasks.

For **another computer**, run the reporter where the task executes and writes its logs. A device controlling Codex may differ from the execution host. RelayComb identifies the reporting source independently of account sign-in.

```mermaid
flowchart LR
    A["Host A · session logs"] --> RA["User reporter A"]
    B["Host B · session logs"] --> RB["User reporter B"]
    RA -->|POST| S["Private server · SQLite"]
    RB -->|POST| S
    S -->|"Session cookie"| W["Hosted Web · iOS"]
    S -->|"Conditional GET"| C["Viewer process"]
    L["Viewer's local logs"] -->|"local or hybrid"| C
    C --> V["Web · Mac · Codex plugin"]
```

| Mode | Data | During an outage |
| --- | --- | --- |
| `local` | Local logs | Local updates continue |
| `server` | Multiple devices on one server | The running viewer labels its last remote snapshot stale |
| `hybrid` | Local logs on a non-reporting computer plus remote snapshots | Local updates continue alongside stale remote data |

## Connect a server, reporters and viewers

Use the same source tree and Python 3.10+ on the server, execution hosts and any local viewer. Browser-only viewers can skip installation. Run commands in the source directory. The default configuration directory is `~/.config/relaycomb`. Substitute your own project directory, hostname, and verified SSH alias for the examples below.

### 1. Create the server and credentials

```sh
export RELAYCOMB_CONFIG_DIR="$HOME/.config/relaycomb-hub"
./relaycomb server init --device laptop --label "Development"
./relaycomb server serve --port 8768
```

Run `init` once. It creates `server.sqlite3`, `reporter-laptop.json` and `reader.json`. The example uses a dedicated server directory to avoid a collision with a viewer's `reader.json` on the same computer. Use that directory for future administration shells too. Keep `serve` running in the foreground on `127.0.0.1:8768`. The `service` command manages the reporter only.

Use a protected channel to transfer `reporter-laptop.json` only to this execution host and `reader.json` only to trusted viewers. The commands below assume a private staging directory `$HOME/.config/relaycomb-import` and file mode `0600`. Keep the files out of repositories and chats. Each reporter has write access to its device only. A reader sees **all** submitted projects and devices on the server. Separate servers and credentials are needed for separate trust groups.

### 2. Connect both the execution host and the viewer

**SSH tunnel.** Run the following on each machine that needs to connect, and keep the tunnel open. Processes on the server itself can use loopback directly. A reporter and viewer on the same host can share one tunnel. [OpenSSH local forwarding](https://man.openbsd.org/ssh#L) transports the API. Skip `Remote.command` for this setup.

```sh
ssh -N -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -L 127.0.0.1:8768:127.0.0.1:8768 flowhub
```

**HTTPS reverse proxy.** Terminate TLS at a trusted proxy. Forward GET and POST on `/v1/snapshots` to the loopback listener. If shared names are enabled, also forward `POST /v1/task-name`. Preserve `Authorization`, `Content-Length`, `Content-Type`, `If-None-Match` and `ETag`. Allow 2 MiB request bodies, disable caching and keep credentials and bodies out of logs. The server has no built-in TLS or public account management. Keep the viewer's temporary Web URL private.

For HTTPS, append `--url https://sync.example.org` to `configure`. Use the matching host and port in step 4B. Supply the origin only, without a subpath, query or user information. The sync API client allows plain HTTP only on loopback IPs and does not follow redirects. The service does not manage SSH tunnels.

### 3. Start reporting on the execution host

```sh
./relaycomb configure "$HOME/.config/relaycomb-import/reporter-laptop.json" --project "$HOME/Projects/example"
./relaycomb report --once
./relaycomb service enable --now
./relaycomb service status
```

`report --once` actually uploads a snapshot. After a successful upload, use `service start` to run now or `service enable --now` to run now and automatically in future user sessions. `enable` on its own only changes automatic startup. See [service management](Service.md).

- Repeat `--project` to match exact working directories in the logs. Omitting this option includes all readable projects. Stop the service before reconfiguring and repeat all desired options.
- Before sending metadata, the reporter names each task from its runtime, start time and a short identifier. Names omit prompts and paths. Timing, status, graph relationships, counts and pseudonymous IDs may still correlate activity. Use `--include-content` only when original task titles and event text may be shared. Basic masking cannot remove every secret.
- For another device, run `./relaycomb server add-device --device studio --label "Workstation"` on the server, transfer `reporter-studio.json` and repeat this setup. Give each execution host a different identity.

#### Share short summaries

Stop the reporter before reconfiguring it. Run `./relaycomb configure "$HOME/.config/relaycomb-import/reporter-laptop.json" --summaries`, repeating any project and URL options, then `./relaycomb service start`. Omit `--summaries` when reconfiguring to return to metadata. A foreground `report --once --summaries` also supports this mode. It is mutually exclusive with `--include-content`.

The local rules map task titles, progress and communication to at most one action and two topics. These labels are approximate. They may reveal what people are working on and are visible to every reader. Unknown text is omitted. The wire format carries no quotes, tool arguments, command or tool output in this mode. Even in metadata mode, the reporter chooses a fixed function label from the declared role, agent name and, for Claude, the child's own assignment description. The original name stays on the collecting machine. Within each task, repeats receive numbers in start order. Unknown roles use 通用执行. The same agent in another task can have another name.

For Mac and iOS, use the iCloud Drive menu in the connection settings to save or link a profile. It carries a version, HTTPS host and port only. The app rechecks the linked file when opening settings and on foreground return. Review the address before connecting. Updating the linked file requires confirmation. This does not reconfigure the reporter. Never put reader or reporter credentials in that document.

### 4A. Use the hosted Web viewer, iPhone or iPad

On the server or through the tunnel above, open the [RelayComb login page](http://127.0.0.1:8768/) using the exact host and port shown. Choose the issued `reader.json` file or enter its `token` in the password field. Credentials are submitted using a same-origin form. Keep them out of URLs. Reporter credentials cannot sign in. The `/view/` page reads the server database only. It never scans logs on the server or browser device.

- Browser sessions last 30 minutes in memory by default. HTTPS users can opt into 30 days before pairing or reader login. SQLite stores only the session digest, credential digest, origin and fixed expiry. Each pool holds up to 32 sessions. Signing out, expiry or revocation stops further access. Upgrade the server first. Back up the database before migration and protect it like the original.
- To publish the viewer behind HTTPS, start the server using `./relaycomb server serve --web-origin https://sync.example.org`, substituting your browser origin without a trailing slash. This limits Web access to one HTTPS origin. The API continues listening on loopback.
- Also proxy `GET /apple-touch-icon.png`, `GET /`, `GET /view/` including its query string, `POST /login` and `POST /logout`. With shared names enabled, also proxy `POST /view/task-name` and preserve `X-RelayComb`. Keep the original `Host`, `Origin`, cookies and security response headers. Use a dedicated HTTPS host and exclude bodies, cookies and sensitive query strings from logs.
- On iPhone and iPad, enter the HTTPS host and port, tap **连接服务器** and sign in on the hosted page. For a private loopback server, first establish a separate SSH forward on the mobile device itself. Use `127.0.0.1` and port `8768` on that device. A Mac's loopback tunnel is accessible only on that Mac.
- The mobile app's **记住服务器地址和端口** saves the destination only. Sign out on the hosted page to end the server session before disconnecting. With **查看离线演示**, you can try the controls without a server.

### 4B. Connect Mac or local Web

Open **服务器连接** with `⌘,` on Mac or the server button in the local Web toolbar. Enter the host without a URL scheme or path and the port. Use the HTTPS domain and port `443`, or `127.0.0.1` and port `8768` for the tunnel above. Import `reader.json` or enter its token. Check the destination before testing. Choose **测试连接** to verify, then **连接并保存** to enable server mode. A new destination requires a reader key. If the test fails, check the exact host and port, TLS certificate or SSH tunnel, then import the correct reader file. Testing leaves the saved connection in place. Changing the viewer leaves the reporter destination unchanged.

You can also verify and save an HTTPS connection from the command line. For the SSH example, substitute `--host 127.0.0.1 --port 8768`.

```sh
./relaycomb client server --host sync.example.org --port 443 --reader "$HOME/.config/relaycomb-import/reader.json"
./relaycomb client status
./relaycomb web
```

For a managed local tunnel, the viewer can read `tunnel.json` in the configuration directory. A record such as `{"host":"sync.example.org","port":8768,"local_port":8768}` maps **only** that host and port to the specified local loopback port. Create and maintain the actual SSH tunnel separately.

Restart other open viewers and the Codex host after a settings change. The local plugin uses the saved source. On a computer without `reporter.json` use `./relaycomb client hybrid` after importing the reader to add local logs, or `./relaycomb client local` to show only local logs. Passing `--this-device laptop` to `client hybrid` selects server mode. Tasks with matching identifiers on distinct devices remain separate.

### 4C. Name a task

Open the task chooser (**⌘K** on Mac) and select the pencil next to the task, or use the pencil next to a single task title. Enter up to 64 characters. **恢复默认** restores the original display name. Local aliases stay in `task-names.json` in your configuration directory. Editing a name never changes the original logs.

Remote names are read-only by default. To enable changes, start the server with `./relaycomb server serve --allow-renaming`, retaining any existing `--web-origin` and port options. This lets **all readers** change or reset a shared name from Mac, Web, iPhone or iPad. The server stores the name separately from the snapshot, so the next report keeps the edit. Use names safe to share with everyone on that server. The MCP tools remain read-only.

If a task has no pencil, verify it is still in the latest snapshot, the server allows editing and the viewer has refreshed. The server keeps up to 512 names per device, prioritizing tasks in the latest snapshot. Disabling edits keeps saved names visible. Revoking a device removes its names and snapshot.

### 5. Check the result

In development builds, `relaycomb service status` includes `last_upload` after a successful acknowledgement. Compare full JSON bytes with the accepted request body bytes. These counts exclude headers and retries. A compatible server offers gzip and incremental uploads independently. A fresh reporter starts with a complete snapshot. After a matching acknowledgement, it can send ordered rows, changed details, reuse digests and explicit deletions. The server validates the reconstructed snapshot before committing it. A missing base (412) prompts a full retry with the same sequence. Older servers continue receiving full snapshots. Restarting discards the in-memory base. Collection scope and the 2 MiB full snapshot limit stay unchanged.

Run a test task with a child agent in the selected directory on the execution host. Check the reporter’s `service status` for `pending=no` and a recent `last_success`. In the viewer, open the task picker, filter by device when multiple sources are visible and compare the parent, child and execution states. Message text is hidden by default. Missing interactions cannot be reconstructed. If shared names are enabled, rename one test task to **Audio preview**, open it in a second viewer, wait for another report and confirm the name persists. Restore its default name and verify both viewers update.

## Operation and recovery

| Condition | What to expect |
| --- | --- |
| Normal updates | The reporter checks about once a second, uploads on change and refreshes roughly every 15 seconds when idle. The viewer polls about every 1.15 seconds, receiving 304 on a cache hit. UI refresh adds latency |
| Retention | Up to eight devices, one snapshot per device, at most 2 MiB. Metadata and summary modes prioritize active tasks, then the newest task per runtime and working directory. Recent tasks fill the remaining slots up to 128. Backfill beyond the 20 most recent tasks uses up to 24 events and an 8 KiB target per task. Active and per-project priority tasks keep their usual limits. Viewers may see more tasks within their existing scope. See [local coverage counters](Service.md). Content mode selects up to 20 recent tasks. Each task has up to 128 nodes, 300 events (with space reserved for calls, assignments and recent progress) and about 384 KiB. A marker identifies partial tasks. `omitted` counts tasks left out |
| Outage or sleep | The reporter keeps only the newest pending snapshot with retry intervals up to 30 seconds. History outside that window can be lost. Repeating identical data at the same sequence is safe. A stale or conflicting sequence returns 409 and the reporter advances past the stored sequence |
| No new data | Connection errors or more than about 48 seconds since the server last received a device snapshot mark remote data stale. Check clocks, tunnel and `service status`. Staleness does not establish task completion. A restarted viewer must sync again |
| Reader denied | On 401 or 403 the viewer drops cached remote data. Import the replacement credential and restart the viewer |

## Backup and revocation

- Stop the server and administrative writes before backing up `server.sqlite3`. Protect credential exports separately. The database stores key digests, unencrypted snapshots and any shared names. Old backups may restore revoked permissions. Isolate a restored server and reapply revocations or rotations before reconnecting clients.
- `./relaycomb service disable --now` stops reporting and automatic startup. The server retains the last snapshot. Run `./relaycomb server revoke-device --device laptop` on the server to invalidate that credential and remove its snapshot. Old export files remain invalid. Move the previous export aside before reusing the device ID.
- Run `./relaycomb server rotate-reader` to invalidate the old reader. Redistribute the newly printed file to authorized viewers and repeat `client server` or `client hybrid` with `--reader`. Revocation cannot recall offline caches, backups or external copies.
- To return a reporter to local viewing, disable reporting with `./relaycomb service disable --now`. Move `reporter.json` to secure storage outside the configuration directory. Run `./relaycomb client local` and restart the viewers. Keep the state files private if you plan to resume reporting.
- On a computer without a reporter, direct SSH is a separate mode. Use `Remote.command` to configure a host and `./relaycomb client ssh` to reselect it. A nonempty `RELAYCOMB_SSH` can override the saved mode on such a computer. The sync tunnel needs no such variable.
