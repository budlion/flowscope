# How an event becomes a graph

```mermaid
flowchart LR
  A[Codex and Claude Code JSONL] --> B[Log per file]
  X[DSH sessions and Antigravity streams] --> B
  Y[Explicit CLI or SDK spans] --> C
  B --> C[Store by root thread and turn]
  C --> D[Loopback HTTP]
  C --> E[MCP tools]
  D --> F[Web and WebKit canvas]
  D --> G[SwiftUI inspector]
  E --> H[MCP Apps widget or text summary]
```

The [optional sync path](Sync.md) adds a per-device reporter, a private SQLite relay, an authenticated server-hosted Web viewer and a background reader for desktop, local Web and Codex. Local-only viewers do not open any sync connection. The reporter always reads the original local store. On the same machine, the presence of `reporter.json` forces the Mac, local Web and Codex viewers into server mode. They never fall back to raw logs during outages. The universal iPhone and iPad client uses SwiftUI for connection settings and WebKit for the hosted dashboard or bundled demo.

## Collection

The Python collector indexes the session tree once and resumes from byte offsets. It waits for a newline before consuming a record. File replacement and truncation reset the reader. Web mode polls the tree about once per second and uses a revision number to avoid retransmitting unchanged snapshots. MCP tools refresh on request. Initial indexing and memory use scale with the log history. The serialized response cache holds at most 12 entries and 8 MiB in total, with the oldest entry evicted first. Larger responses bypass the cache without truncation. This budget excludes the in-memory event index and active responses.

The Mac window owns the collector input pipe. Closing the window signals the collector to shut down. SwiftUI cancels the inspector polling task when its selection changes or the inspector disappears. Leaving the inspector releases its snapshot. Removing the WebKit view discards its document. Switching system appearance only changes the native background and the CSS header, keeping the canvas intact.

## Cross-tool evidence

See [harness inputs and limits](Harness.md). A tool call creates a child with a reserved role and a path scoped to its parent. The corresponding result creates the reverse edge. Only an explicit, unique, same-project session reference can expand the child in the caller’s graph. Expanded events retain their kinds and directions while the original task keeps its own text. Trace hooks carry parent spans directly. No viewer executes a command from an event.

The local quota endpoint runs separately from initial indexing. With explicit sharing, a validated array of remaining amounts can travel with each device snapshot. Readers keep device labels separate and discard quota data on revocation. The relay stores the array in the existing snapshot packet without a database migration.

## Identity and inference

The store walks parent thread IDs to the root and groups records by root thread and root turn. If the root turn ID is absent, it uses the turn ID or timestamp. Agent paths provide structural parent links. Delivered agent messages provide directional links. These two kinds of evidence are distinct. Sender and recipient labels do not establish that an encrypted message was understood or acted upon.

The reporter assigns a stable title before sending metadata using the runtime, start time and a short task identifier. Local display names are stored separately in `task-names.json`. An opt-in shared name uses a device ID and task ID as its SQLite key. The server overlays names on reads and updates the cache validator on edits. Retries still compare the original reporter digest and sequence. Both local and shared changes leave session logs intact.

## Claude Code

Root JSONL files in projects are split at user prompts. Tool results and task notifications do not create new prompts. Agent and legacy Task calls create child nodes. A subagent transcript is joined using its session and metadata toolUseId or the agentId in a tool result. The graph uses temporary child nodes when the transcript is unavailable. A background launch does not imply completion. The collector waits for an explicit result or notification before adding a return link. SendMessage is recorded as an attempted send, not proof of receipt.

The collector does not ingest hidden thinking blocks, raw tool results or the delegated prompt field. Visible assistant text, task descriptions and user titles can still be sensitive. Context percentages from Codex are not synthesized for Claude. Formats and available evidence vary by client version.

## Display

Each hexagon shows the latest tool call. The side panel lists earlier calls. Tool counts count calls, not successes. The last recorded context size divided by the model window is an estimate for the current context. A running node with no recorded activity for five minutes is shown as quiet in the canvas. Replay uses event order and fixed playback steps, not wall-clock speed.

## Code map

| Location | Role |
| --- | --- |
| src/monitor.py | Parser, snapshots, web endpoint, SSH transport and MCP tools |
| src/flowscope.py, src/fs_service.py | CLI and service management |
| src/fs_reporter.py, src/fs_server.py | Bounded outbox, authentication and latest snapshots |
| src/fs_pair.py | Management credential rotation, expiring invitations, individual grants and revocation |
| src/fs_hosted.py, src/fs_sync.py | Hosted sessions, sync client, source selection and local names |
| ui/overview.js, ui/workspace.js | Cluster layout, live activity, single-view startup |
| src/remote_mcp.py | Optional loopback HTTP transport |
| ui/page.html, ui/flow.js | Layout, interactions, selection, replay |
| ui/graph.js | Ownership tree, message aggregation, branch folding and event differences |
| ui/console.js | Canvas paths, hexagons, particle animation and focus |
| ui/vendor | Adapted upstream canvas primitives |
| src/FlowScope.swift | Mac lifecycle, WebKit host, native inspector |
| iPad/ | SwiftUI and WebKit viewer for iPhone and iPad |
| src/bridge.js | MCP Apps postMessage bridge |
| .agents/plugins and plugins/flowscope | Local Codex marketplace and plugin |

## Motion and history

The viewer compares snapshots as multisets of time, source, destination, kind and text. This preserves duplicate records and late arrivals. A paused timeline holds the original snapshot and saves only the latest incoming snapshot until live following resumes. The graph retains every recorded event. Animation displays at most 48 new events per update and 96 simultaneous effects. Very dense graphs may still have overlapping message paths. Collapse branches or jump to a full path to isolate an agent.
