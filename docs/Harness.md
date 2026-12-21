# Cross-tool calls and balance alerts

[中文](Harness.zh-CN.md) · [Reporter and server](Sync.md) · [Direct SSH](REMOTE.md)

Use the source build that contains this feature. Start `./flowscope web`, select a task and open a CLI hexagon to see who called it. Replay the timeline to check the order of requests and returns.

## Coverage

| Source | Input | What the viewer can show |
| --- | --- | --- |
| Codex, Claude Code | Native session logs | Tasks, native subagents, logged CLI requests and responses. Expand a child session when there is enough evidence |
| DeepSeek Harness (DSH) | [Session records](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md) or JSONL imports | Turns, tool calls and outcomes. Compressed logs require Python 3.14+ |
| Antigravity CLI | [Headless event stream](https://antigravity.google/docs/cli/headless/) | Turns, commands and results. Events without timestamps use the file modification time observed at ingestion |
| Gemini CLI, OpenCode, Cursor, Copilot CLI, Kimi Code, Qwen Code, Pi, Aider, Cline, Goose, Amp, Droid, Hermes, OpenClaw, Windsurf | Recognized commands inside a collected session, a trace wrapper or a hook | Requests and returns. Use a wrapper or hook for standalone tasks and internal relationships |
| In-house tools and SDKs | `custom` | Explicitly reported spans |

Use `FLOWSCOPE_RUNTIME` to restrict collection to a root source. The default is `all`. Identifiers are `codex claude dsh antigravity gemini opencode cursor copilot kimi qwen pi aider cline goose amp droid hermes openclaw windsurf custom`. The viewer filters by the root of a task. Calls to other tools can appear inside it.

For example, Codex may launch `claude --session-id <UUID> -p ...` and Claude Code may then launch `agy -p ...`. Child expansion requires an explicit session reference, the same absolute working directory, a compatible time interval and one unambiguous match. Resumes require a closed interval. See the [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference). A time coincidence or a name in a prompt is insufficient. Dynamic commands, pipelines and aliases can be missed. The child remains independently accessible.

A solid request goes from the caller to the tool. A reply goes back. The graph distinguishes requests, returns, errors and interruptions. A completed child session alone does not confirm that its caller has received the result. Each invocation gets its own node, even when two tools call each other. Expansion stops at six levels, 64 tasks, 1024 nodes or 8192 events. [Reporter limits](Service.md) also apply.

## Logs and imports

The configuration directory defaults to `~/.config/flowscope`. Change it with `FLOWSCOPE_CONFIG_DIR`. Existing Codex and Claude Code paths are unchanged. DSH reads `$DSH_HOME/sessions/<project>/<session>/session[.vN].jsonl[.zstd]`. The default root is `~/.dsh`. Set `DSH_HOME` explicitly when overriding a Codex, Claude or FlowScope home. Uncompressed DSH exports are also accepted in `imports/dsh/*.jsonl` under the configuration directory.

This command runs a configured Antigravity CLI. The stream may contain private content, so keep the original files private. For a demonstration without model calls, use the offline fixture.

```sh
umask 077
dir="${FLOWSCOPE_CONFIG_DIR:-$HOME/.config/flowscope}/imports/antigravity"
mkdir -p "$dir"
agy -p "Summarize the current task" --output-format stream-json > "$dir/run-$(date +%s)-$$.jsonl"
```

## CLI wrapper and hooks

Wrap each command you want to observe. The wrapper runs only the command you provide, preserving stdin, stdout, stderr and exit codes. It records identifiers, parent references, the working directory, source, timestamps and outcome locally. Arguments, prompts and output stay out of trace files.

```sh
./flowscope trace opencode -- opencode run "Review the tests"
./flowscope trace custom -- ./my-agent
```

Wrap downstream calls too, or propagate `FLOWSCOPE_TRACE_ID` and `FLOWSCOPE_PARENT_ID` in hooks. Native logs and explicit traces are separate sources and may both produce tasks. This local check uses example provider labels and runs only Python.

```sh
./flowscope trace codex -- ./flowscope trace claude -- python3 -c 'print("ok")'
```

SDKs can append one UTF-8 JSON object per complete line in a `.jsonl` file under `harness/` in the configuration directory. Use one file per trace and one root with an empty parent. IDs can contain 1–96 ASCII letters, digits, periods, underscores or hyphens. Give each child a distinct span, the same trace and a parent span. Provide an offset or Z in timestamps. End events reuse the span and trace with an event of `end`, `error` or `cancel`.

```jsonl
{"trace":"demo","span":"a","parent":"","event":"start","runtime":"cursor","cwd":"/example","time":"2026-01-01T00:00:00Z"}
{"trace":"demo","span":"b","parent":"a","event":"start","runtime":"gemini","cwd":"/example","time":"2026-01-01T00:00:01Z"}
{"trace":"demo","span":"b","event":"end","time":"2026-01-01T00:00:02Z"}
{"trace":"demo","span":"a","event":"end","time":"2026-01-01T00:00:03Z"}
```

The reader checks the 256 most recently updated files. Each can be up to 2 MiB, with up to 512 spans, 8192 bytes per line and 32 levels of nesting. Oversize files, ambiguous roots, orphans and explicitly cross-directory children are ignored. File retention is managed locally.

## Balances and quotas

Open **… → 账户余额与额度** or **回顾 → 额度**. The original implementation takes inspiration from [Codenotch](https://github.com/vinzdg/codenotch). In-app notifications appear at or below 20%, US$5 or CNY 30 by default. Thresholds are local to the viewer origin when storage is available and may reset in ephemeral WebViews or when the port changes. Samples at least 15 minutes old, past their reset time or invalid cannot trigger alerts. Context usage is tracked separately.

- When Codex provides `token_count.rate_limits`, FlowScope reads it. Missing limits remain unavailable.
- Put a [CodexBar CLI](https://github.com/steipete/CodexBar/blob/main/docs/cli.md) `usage --format json` array or a document like the example below into `usage.json` in the configuration directory. Exports can contain private account fields. Restrict read access to your user and refresh exports regularly. FlowScope does not launch another quota utility.
- To request a [DeepSeek account balance](https://api-docs.deepseek.com/api/get-user-balance/), set `deepseekBalance` to `true` and supply `FLOWSCOPE_DEEPSEEK_API_KEY` privately to the local viewer or foreground reporting process. Successful lookups are cached for five minutes. The service installer does not persist keys. Keep credentials out of the JSON document, repository and reporter configuration.

```json
{"items":[{"provider":"claude","unit":"%","remaining":18,"label":"每周"},{"provider":"dsh","unit":"CNY","remaining":42.65}],"deepseekBalance":false}
```

Supply the remaining amount in `%`, `USD` or `CNY`. Optional `asOf` and `resetAt` accept Unix seconds or ISO timestamps. File modification time is the default sample time. Only the most recent group per provider and device is displayed. Accounts are never summed. Active local pages check for updates about once a minute.

## Remote use

Upgrade the server and viewers before the reporter. Older servers may reject new fields. A viewer on a machine with a configured reporter uses server data even during outages. Remote views expose only shared quota data.

- Existing reporter roots remain Codex and Claude Code. Calls already recorded in their logs can show tool labels, direction and status.
- `--harnesses` adds DSH, Antigravity and trace tasks. `--share-usage` separately shares quota data with all authorized viewers. Both default to off.
- With `--project`, only Codex samples from matching directories are eligible. Device-wide imports and API lookups are excluded. Otherwise the collector runtime filter applies. Quota packets omit API keys, account IDs and call arguments.

Configuration replaces earlier options. Stop the service and repeat all desired project, endpoint and summary options when changing it. This example enables both options for **all projects**. If an old service points at a different source tree, reinstall its definition from a persistent new location as described in the [service guide](Service.md).

```sh
./flowscope service stop
./flowscope configure /secure/reporter-device.json --summaries --harnesses --share-usage
./flowscope service start
```

To disable sharing, omit the corresponding flags when reconfiguring, restart and wait for the new snapshot. Keep reporter, viewer and operator secrets separate.
