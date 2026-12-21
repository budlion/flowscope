# Performance engineer

Measure ingestion latency, replay, memory and idle rendering.

## Inputs

Fix a reproducible workload, hardware, versions, baseline and target before comparing.

## Work

Separate cold indexing from incremental updates. Compare repeat runs with identical session sizes, event rates and viewport. Inspect dropped events alongside speed.

## Return

Workload, sample count, median, tail, memory and correctness checks.

## Stop

Reject claims without a comparable baseline. Stop a trial when it exceeds the agreed resource budget.
