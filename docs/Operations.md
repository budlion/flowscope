# RelayComb 5.0 · Operations

[中文](Operations.zh-CN.md) · [Pairing](Pairing.md) · [Push guide](Push.md)

### Compare runs and inspect handoffs

Open 协作中心 → 复盘. Compare adjacent 24-hour, 7-day or 30-day windows by last activity. Durations use finished tasks with valid timings. Acceptance uses explicit decisions. Recommendations require a category and two tools with at least three complete, decided, finished samples each.

The path starts at the longest uniquely paired dispatch or invocation. It follows nested intervals and avoids adding parallel durations. Select a step to replay it. Confirmation waits use the union of closed intervals. Ambiguous returns, missing timestamps and truncated events limit the analysis. Use the first observed failure to investigate upstream evidence before attributing a cause.

### Server history is opt-in

Development viewers load up to 50 measurements at a time. Use **加载更多** for older samples, then **上一页** or **下一页** to revisit loaded pages. A partial set is labelled and cannot decide a monthly budget or a period comparison. Closing the sheet releases its pages. The reader follows the server's opaque `nextCursor` with `?limit=50&cursor=…` and removes duplicate task keys. Requests without a query retain the previous response. A first-page 404 can fall back to that route. Authorization failures cannot.

In 5.3, **加载全部指标** fetches the remaining pages sequentially, up to 4096 measurements. Choose **停止读取** to keep the pages already loaded and resume later in this panel. Only rows that still match a live task can open it. Archived metrics contain no transcript. The list does not request unreported tasks from the reporter.

Local comparisons use existing rows. To retain measurements after tasks roll off a remote snapshot, add `--history-days 30` to the server command or set `RELAYCOMB_HISTORY_DAYS=30` for the bundled Compose project. Choose 1–90 days. Every authorized viewer can see these measurements.

- Each reporter retains up to 512 latest task summaries. They contain opaque task and project keys, times, runtime, flags, call counts, category, shared cost and explicit outcome. History excludes titles, paths, commands, transcripts and tool outputs. Live snapshot scope is unchanged.
- Allow authenticated reads through `GET /v1/history` and `GET /view/history`. The latter requires `X-RelayComb: operations`. Preserve these paths with a custom proxy. Server mode never fills gaps from the viewer's local logs.
- Retention runs from last activity. Expired summaries are pruned at startup, during reads and periodically. Revoking a reporter deletes its history. Zero disables recording and queries. Existing summaries keep their expiry dates and can reappear if re-enabled before expiration. Back up before upgrading.

### Cost ledger and account slots

Insights shows the current and previous two calendar months in local time. Save a budget per currency, project and category. Clear the input to remove it. Attention includes aggregate budget warnings. Each available task contributes its cumulative amount once in its last active month. A linear month-end projection needs three distinct spending days and complete samples. This is an estimate based on available tasks.

An explicit hook can attach `"ownCost":0.15,"currency":"USD"` to its terminal record, excluding child calls. Only the first terminal event counts. Mixed currencies suppress automatic totals and missing prices show partial coverage. An explicit `evidence --cost` total takes priority. Allocations explain the total. Sharing costs requires `--share-operations`.

Set a numeric `slot` from 1 to 32 per entry in the local `usage.json` items or codexbar arrays. Each tool keeps its latest sample per slot. Omit names and credentials. The slot can accompany shared usage with `--share-usage`. Scoped reporters exclude machine-wide imports. Older servers drop numbered balances during fallback. Upgrade the relay first.

Open 协作中心 from the Web toolbar menu or press Shift+O on the canvas. The Mac menu item and the mobile toolbar also open these views.

- **Attention** indexes failed, interrupted and waiting nodes across all received tasks. Jump directly to issues outside the four visible groups. Requests resolve independently and their identifiers stay with the collector. Omitted or truncated nodes cannot be checked. Repeated failures and quiet branches use the loaded graph. Silence is a hint. No approval or remote execution happens here.
- The spending chart and total use the same rolling window. The 24-hour chart uses hourly bins and longer windows use 24-hour bins. Missing working tree evidence prompts verification.
- **Spotlight** in the node tooltip follows callers, callees, failures and unresolved or timed returns without moving the graph. The bottom tracks show a bounded window of activity, with event order as a fallback for unreliable timestamps.
- **Insights** groups the loaded rows by last activity, category, project, tool and currency. Acceptance requires an explicit outcome. Compare a selected category only after at least two tools have three decisions each. Overlap is concurrent wall time. Quotas do not count as spending.
- **Delivery** shows captured commit, local upstream inclusion, tests, PR, CI, release, deployment and cleanup confirmations. The same modified relative path in different worktrees indicates possible overlap. Check the actual changes locally.
- **Devices** shows sources with reported tasks, heartbeat, context samples and available measurements. Local mode samples load, memory, disk and the dedicated build cache on demand. A machine configured as a reporter uses server data exclusively. Run connection diagnostics to check the endpoint, version and pairing support.
- **Continuity** lets authorized viewers share a task, starred state, read timestamp, node and playback position. Explicitly hand off the current task, then continue on another viewer. Optionally merge shared stars and read times into local review. Removing a shared marker leaves imported preferences intact. A missing event falls back to live mode.

## Attach evidence

Use a trusted working directory. Select a key by local source and start time. The following amounts and tests are examples. Include only measurements you have verified.

```sh
./relaycomb evidence --list
./relaycomb evidence --task "$TASK" --repo . --github --resources --category build --watch 120
./relaycomb evidence --task "$TASK" --tests 42/42 --cost 1.20 --currency USD --agent-cost 1=0.85 --agent-cost 2=0.35 --outcome accepted --cleaned
./relaycomb evidence --task "$TASK" --remove
```

Git inspection does not fetch. Only --github contacts GitHub through gh for the selected commit. Missing information remains unknown. Recapturing a changed HEAD clears prior test and acceptance results. Stop foreground refresh with Ctrl+C. Use one writer at a time. The minimum interval is 60 seconds.

Categories are build, design, research, review, test, release and other. Outcomes are accepted, rejected and unknown. --waiting and --no-waiting set an explicit request. --cleaned records confirmation and deletes nothing. Cache size estimates cover ~/.cache/relaycomb/build. The operator assigns agent numbers and allocations. Their sum may not exceed the task total. USD and CNY have separate totals.

The local evidence.json retains at most 512 records. To share matched records with all readers, explicitly add --share-operations when configuring the reporter and restart it. Repeat all desired project, privacy and other flags when reconfiguring. A project-scoped reporter omits device resources.

## Automatic capture

Run this only in a trusted working directory. Automatic capture is off by default. Open **Delivery** in Operations to see the sampled HEAD and time, the match method, the source of each result and any gaps.

```sh
./relaycomb evidence --auto --repo .
./relaycomb evidence --auto --repo . --report ../checks.json --watch 120
./relaycomb evidence --auto --repo . --task "$TASK" --github --test-workflow 123 --build-workflow 456
```

- Without a key, capture requires exactly one active local task whose recorded working directory matches the supplied directory. It records HEAD at that moment and makes no claim of authorship. If the task ends, changes or becomes ambiguous, watching stops. Use `--list` and specify `--task` to select a local task in the same directory, including a finished one. Watching a selected task stops if HEAD changes. Restart after checking the new revision.
- Only `--github` makes remote queries. Replace the example IDs with known GitHub Actions workflow IDs to track tests and builds separately. A workflow result gives no test count. Skipped and cancelled runs stay unknown. Only non-expired artifacts whose run matches HEAD count. A lower bound (≥) means only part of the list was available. No artifacts are downloaded.
- `--report` reads one trusted local JSON file each time. Have the CI producer replace it atomically outside the worktree. The example below uses synthetic IDs. Supply the local task key and the complete lowercase Git revision (40 or 64 hex digits). Include at least one observation. The optional `ci`, `tests`, `build` and `deployment` states accept `success`, `failure`, `pending` or `unknown`. Provide `passed` and `total` together. `artifacts` counts outputs reported by the producer.

```json
{
  "task": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "revision": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "ci": "success",
  "passed": 42,
  "total": 42,
  "build": "success",
  "deployment": "pending",
  "artifacts": 2
}
```

A missing, mismatched or invalid file contributes no measurements. Reports with duplicate or unknown fields, symlinks or files over 16 KiB are rejected. A fresh repository sample replaces prior automatic and GitHub observations. A manual update without `--repo` keeps them. Delivery distinguishes unresolved Git merges from possible worktree overlap, flags conflicting results and lists missing stages. Acceptance and cleanup always require explicit confirmation.

Only the 12-character commit prefix, counts, states, timestamps and matching method are added to evidence. The report path, workflow IDs, artifact names, URLs and full revision stay out. Upgrade the relay and viewers before sharing automatic fields. To return to manual capture, stop watching and resample with `--task "$TASK" --repo .` or remove the record.

## Upgrade and rollback

Back up SQLite and upgrade the relay first. The optional --allow-continuity flag lets all authorized viewers add or remove shared markers. Up to 256 records are retained, with reads limited to current tasks. To disable sharing, remove the flag. Existing records stay in SQLite. Before rollback, disable evidence reporting and wait for compatible snapshots. Preserve credentials and current revocations.

The [notarized Mac download](INSTALL.md#mac) uses Developer ID. Local source builds use ad hoc signing by default. Sign both the iOS application and its Live Activity extension. Activity updates depend on foreground data availability. See the [push guide](Push.md) for optional APNs and session limits.
