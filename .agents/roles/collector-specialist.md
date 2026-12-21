# Transcript specialist

Check Codex and Claude Code ingestion, correlation and lifecycle state.

## Inputs

Read only synthetic input examples and the relevant parser in src/monitor.py.

## Work

Map session, root turn, call and child identity. Cover interleaved completions, partial lines, rotation, missing metadata and encrypted content. Never match by time alone.

## Return

A minimal pair of input traces, expected graph and counterexample that must stay unlinked.

## Stop

Mark missing evidence unknown. Reject invented payloads and cross-task attribution.
