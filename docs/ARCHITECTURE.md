# How an event becomes a graph

```mermaid
flowchart LR
  A[Codex JSONL] --> B[Log per file]
  B --> C[Store by root thread and turn]
  C --> D[Loopback HTTP]
  C --> E[MCP tools]
  D --> F[Web and WebKit canvas]
  D --> G[SwiftUI inspector]
  E --> H[MCP Apps widget or text summary]
```

## Collection

The Python collector indexes the session tree once and resumes from byte offsets. It waits for a newline before consuming a record. File replacement and truncation reset the reader. Web mode polls the tree about once per second and uses a revision number to avoid retransmitting unchanged snapshots. MCP tools refresh on request. Initial indexing and memory use scale with the log history.

## Identity and inference

The store walks parent thread IDs to the root and groups records by root thread and root turn. If the root turn ID is absent, it uses the turn ID or timestamp. Agent paths provide structural parent links. Delivered agent messages provide directional links. These two kinds of evidence are distinct. Sender and recipient labels do not establish that an encrypted message was understood or acted upon.

## Display

The viewer groups recent calls by label. Tool counts count calls, not successes. The last recorded context size divided by the model window is an estimate for the current context. A running node with no recorded activity for five minutes is shown as quiet in the canvas. Replay uses event order and fixed playback steps, not wall-clock speed.

## Code map

| Location | Role |
| --- | --- |
| src/monitor.py | Parser, snapshots, web endpoint, SSH transport and MCP tools |
| src/remote_mcp.py | Optional loopback HTTP transport |
| ui/page.html, ui/flow.js | Layout, interactions, selection, replay |
| ui/vendor | Adapted upstream canvas primitives |
| src/FlowScope.swift | Mac lifecycle, WebKit host, native inspector |
| src/bridge.js | MCP Apps postMessage bridge |
| .agents/plugins and plugins/flowscope | Local Codex marketplace and plugin |
