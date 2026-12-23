# Cross-tool calls and balance alerts

For a Codex to Claude Code handoff, launch `claude --session-id <fresh-UUID> --model claude-fable-5-2 --effort high -p "task"` in the same directory. Use a literal command, keep Claude session logging enabled and poll the original process until it exits. Dynamic JavaScript and shell expressions can hide invocation evidence. Upgrade the reporter on the machine running Codex as well as the viewer.

[中文](Harness.zh-CN.md) · [Reporter and server](Sync.md) · [Direct SSH](REMOTE.md)

## Inspect agent exchanges

Open a task. Large groups expand into rings of fixed-size hexagons. Pan or use the node locator to reach an outer cell. Long links follow the gaps between cells. Focus a node or select a message to highlight the route.

In live view and replay, assignments appear beside the recipient. Messages and replies appear beside the sender. Hover or tap either endpoint to see up to three recent exchanges with timestamps and direction. A current assignment has its own line. Replay stops at the cursor. CLI events show status and direction. A separately shared reply summary can accompany a return. Captions exclude withheld bodies, commands and tool output.

Run `python3 -B ui/demo.py --hive /tmp/Hive.html` in the source tree to create a standalone example with one coordinator and 18 simulated agents. Select 前端开发 to inspect a handoff, two-way messages and a reply.

## See Claude Code activity in the calling task

Update the reporter on the machine running Codex and enable `--summaries`. In the standalone Mac app, choose Claude Code under **总览 → 定位节点**, then click the hexagon to see details and **追踪 ›**. Open the individual conversation for older events outside the overview window.

For a uniquely linked native Claude Code session, the reporter projects fixed-vocabulary summaries of the task, progress and internal collaboration. A final message back to the caller requires both a completed answer and evidence of a successful CLI return. It appears at return time and does not count as another handoff. Unmatched text stays hidden. Metadata and full-content modes both keep the child's text out of the parent graph.

The development collector also recognizes a complete literal `text(await Promise.all([tools.exec_command({...}), ...]))` with two to eight known CLI invocations. Only a matching array of ordered runner results can associate their exits or shell jobs. Antigravity's `--conversation` is recognized when the corresponding session is available. Dynamic command builders, missing results and unrelated sessions never justify guessing a link. This does not enable extra log collection.

Poll each asynchronous shell job separately. A dynamic script combining multiple polls can obscure which call returned. If you see progress and a pending call, check the caller's exit record.

Start `./relaycomb web`, select a task and open **… → 跨工具追踪**. Each row shows the caller, tool, time, result and evidence for a child session. Filter for unlinked calls, missing replies, failures or interruptions. Select a row to unfold its branch and locate the invocation. Open a CLI hexagon to jump to the caller or inspect the evidence. During replay only events up to the playhead are shown.

| Observation | How to interpret it |
| --- | --- |
| 已见调用 | A request is recorded. A reply has yet to appear. |
| 已关联子会话 | An explicit ID matches a single child. Check the return status separately. |
| 仅返回结果 | The command returned, failed or was interrupted. The child session could not be linked. |
| 仅见返回 | Only the reply event survived in the current excerpt. |
| 已记录父子调用 | A wrapper or hook supplied the parent span. No native session is inferred. |

## Coverage

| Source | Input | What the viewer can show |
| --- | --- | --- |
| Codex, Claude Code | Native session logs | Tasks, native subagents, logged CLI requests and responses. Expand a child session when there is enough evidence |
| DeepSeek Harness (DSH) | [Session records](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md) or JSONL imports | Turns, tool calls and outcomes. Compressed logs require Python 3.14+ |
| Antigravity CLI | [Headless event stream](https://antigravity.google/docs/cli/headless/) | Turns, commands and results. Events without timestamps use the file modification time observed at ingestion |
| Gemini CLI, OpenCode, Cursor, Copilot CLI, Kimi Code, Qwen Code, Pi, Aider, Cline, Goose, Amp, Droid, Hermes, OpenClaw, Windsurf | Recognized commands inside a collected session, a trace wrapper or a hook | Requests and returns. Use a wrapper or hook for standalone tasks and internal relationships |
| In-house tools and SDKs | `custom` | Explicitly reported spans |

Use `RELAYCOMB_RUNTIME` to restrict collection to a root source. The default is `all`. Identifiers are `codex claude dsh antigravity gemini opencode cursor copilot kimi qwen pi aider cline goose amp droid hermes openclaw windsurf custom`. The viewer filters by the root of a task. Calls to other tools can appear inside it.

For example, Codex may launch `claude --session-id <UUID> -p ...` and Claude Code may then launch `agy -p ...`. Expansion requires an explicit reference, the same absolute working directory, a compatible time interval and exactly one caller and child. Resumes and references derived from output require a closed interval. See the [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference). A time coincidence or a name in a prompt is insufficient. Dynamic commands, pipelines and aliases can be missed. The child remains independently accessible and owns its own accounting.

The adapter recognizes literal session references in logged arguments, including Codex `resume`, Claude `--session-id` or `--resume`, DSH `--session-id` or `--resume`, and Antigravity `--conversation-id` or `--resume` when present. These are accepted log patterns. Check which flags the installed launcher supports. For commands requesting JSON or stream JSON, the leading structured record can supply a Codex `thread.started.thread_id`, Claude `system/init` or `result` with `session_id`, DSH `session` with `id`, or Antigravity `init` with `conversation_id`. Plain text, shell process numbers and conflicting identifiers cannot establish links.

If a link is missing, check the reason in the inspector. Confirm the child source is enabled, the log is available in the same project and the timestamps cover the call. For Antigravity imports, a recording hook may supply a timezone-aware ISO `timestamp` on each event. A stream with only file modification times still shows calls and replies in its own task. It cannot establish a cross-session interval. A synthetic Codex → Claude Code → Antigravity → DSH → Codex example, including a final interrupted call, is in [the offline tests](../tests/test_call_trace.py).

A solid request goes from the caller to the tool. A reply goes back. The graph distinguishes requests, returns, errors and interruptions. A completed child session alone does not confirm that its caller has received the result. Each invocation gets its own node, even when two tools call each other. Expansion stops at six levels, 64 tasks, 1024 nodes or 8192 events. [Reporter limits](Service.md) also apply.

## Logs and imports

The configuration directory defaults to `~/.config/relaycomb`. Change it with `RELAYCOMB_CONFIG_DIR`. Existing Codex and Claude Code paths are unchanged. DSH reads `$DSH_HOME/sessions/<project>/<session>/session[.vN].jsonl[.zstd]`. The default root is `~/.dsh`. Set `DSH_HOME` explicitly when overriding a Codex, Claude or RelayComb home. Uncompressed DSH exports are also accepted in `imports/dsh/*.jsonl` under the configuration directory.

This command runs a configured Antigravity CLI. The stream may contain private content, so keep the original files private. For a demonstration without model calls, use the offline fixture.

```sh
umask 077
dir="${RELAYCOMB_CONFIG_DIR:-$HOME/.config/relaycomb}/imports/antigravity"
mkdir -p "$dir"
agy -p "Summarize the current task" --output-format stream-json > "$dir/run-$(date +%s)-$$.jsonl"
```

## CLI wrapper and hooks

Wrap each command you want to observe. The wrapper runs only the command you provide, preserving stdin, stdout, stderr and exit codes. It records identifiers, parent references, the working directory, source, timestamps and outcome locally. Arguments, prompts and output stay out of trace files.

```sh
./relaycomb trace opencode -- opencode run "Review the tests"
./relaycomb trace custom -- ./my-agent
```

Wrap downstream calls too, or propagate `RELAYCOMB_TRACE_ID` and `RELAYCOMB_PARENT_ID` in hooks. Native logs and explicit traces are separate sources and may both produce tasks. This local check uses example provider labels and runs only Python.

```sh
./relaycomb trace codex -- ./relaycomb trace claude -- python3 -c 'print("ok")'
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

- When Codex provides `token_count.rate_limits`, RelayComb reads it. Missing limits remain unavailable.
- Put a [CodexBar CLI](https://github.com/steipete/CodexBar/blob/main/docs/cli.md) `usage --format json` array or a document like the example below into `usage.json` in the configuration directory. Exports can contain private account fields. Restrict read access to your user and refresh exports regularly. RelayComb does not launch another quota utility.
- To request a [DeepSeek account balance](https://api-docs.deepseek.com/api/get-user-balance/), set `deepseekBalance` to `true` and supply `RELAYCOMB_DEEPSEEK_API_KEY` privately to the local viewer or foreground reporting process. Successful lookups are cached for five minutes. The service installer does not persist keys. Keep credentials out of the JSON document, repository and reporter configuration.

```json
{"items":[{"provider":"claude","unit":"%","remaining":18,"label":"每周"},{"provider":"dsh","unit":"CNY","remaining":42.65}],"deepseekBalance":false}
```

Supply the remaining amount in `%`, `USD` or `CNY`. Optional `asOf` and `resetAt` accept Unix seconds or ISO timestamps. File modification time is the default sample time. Only the most recent group per provider and device is displayed. Accounts are never summed. Active local pages check for updates about once a minute.

## Remote use

Upgrade the server and viewers before the reporter. The optional `trace` field on a CLI node is an allowlisted reason code. It carries no raw identifiers, command, directory or output. On an HTTP 400 rejection the reporter can retry without those codes, then periodically check for support. Older snapshots still show call direction and state. A viewer on a machine with a configured reporter uses server data even during outages. Remote views expose only shared quota data.

- Existing reporter roots remain Codex and Claude Code. Calls already recorded in their logs can show tool labels, direction and status.
- In development builds, `--antigravity` adds only the local `imports/antigravity/*.jsonl` source to those roots. It is off by default and incompatible with `--harnesses` and `--include-content`. For short summaries use `--summaries --antigravity`. Reapply the other intended options when configuring. This flag neither runs a CLI nor creates a log.
- A compact shell poll with a pending session is still running. A matching final result can confirm a return. A structured Antigravity result can identify a conversation, but interior events still require imported evidence, matching timestamps and an enabled source. The tooltip distinguishes a return from a linked session and explains filtered or incomplete evidence.
- `--harnesses` adds DSH, Antigravity and trace tasks. `--share-usage` separately shares quota data with all authorized viewers. Both default to off.
- With `--project`, only Codex samples from matching directories are eligible. Device-wide imports and API lookups are excluded. Otherwise the collector runtime filter applies. Quota packets omit API keys, account IDs and call arguments.

Configuration replaces earlier options. Stop the service and repeat all desired project, endpoint and summary options when changing it. This example enables both options for **all projects**. If an old service points at a different source tree, reinstall its definition from a persistent new location as described in the [service guide](Service.md).

```sh
./relaycomb service stop
./relaycomb configure /secure/reporter-device.json --summaries --harnesses --share-usage
./relaycomb service start
```

To disable sharing, omit the corresponding flags when reconfiguring, restart and wait for the new snapshot. Keep reporter, viewer and operator secrets separate.
