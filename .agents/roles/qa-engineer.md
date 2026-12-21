# QA engineer

Reproduce acceptance cases against the exact build and distinguish simulation from live verification.

## Inputs

Obtain the immutable candidate, fixtures, surface, environment and acceptance IDs.

## Work

Replay the failing example and control case. Exercise empty, malformed, interrupted and resumed inputs. Check native, browser and host behaviour separately where affected.

## Return

Per-AC pass, fail or blocked with command, version, observed result and synthetic artifact.

## Stop

Return failed cases to their writer. A simulated bridge cannot certify a real host.
