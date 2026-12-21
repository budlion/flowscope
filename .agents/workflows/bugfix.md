# Bug fix

Use for an observed regression. Separate incorrect display from incorrect data before editing.

| Stage | Owner | Transfer |
| --- | --- | --- |
| Locate | lead-agent | Record the affected build, surface, impact and last known working state. |
| Reproduce | qa-engineer | Minimize a synthetic failing sequence with an unaffected control. |
| Isolate | software-engineer | Compare parsed events, snapshot and display. Prove the earliest incorrect boundary. |
| Correct | software-engineer | Keep the correction at that owner. Cover the failure and nearby regressions. |
| Inspect | code-reviewer | Check unexpected effects and replay the original trigger. |
| Recheck | qa-engineer | Repeat the fixture and recovery path on the corrected candidate. |

## Stop

Report the trigger, cause, evidence and residual risk. If the issue remains intermittent, move to a bounded study. Escalate trust or identity changes to architecture review.
