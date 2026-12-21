# Architecture review

Use for changed data ownership, identity, shared schemas, permissions, migration or remote transport.

| Stage | Owner | Transfer |
| --- | --- | --- |
| Boundary | lead-agent | State the request and which original route to resume, if any. |
| Decide | software-architect | Compare alternatives with an event example and record compatibility, failure and rollback. |
| Challenge | security-compliance | Map data readers, inherited permissions, cross-project access and default denial cases. |
| Review | code-reviewer | Try stale, malformed, partial and out-of-order inputs against the decision. |
| Proof | qa-engineer | Identify checks at each affected consumer and unresolved host requirements. |
| Disposition | software-architect | Record decision, rejected option, dissent, risk owner and revisit trigger. |

## Stop

For review only, deliver a decision record. Otherwise resume the authorized originating route after the contract is accepted. Change the revision and invalidate dependent evidence when a field changes.
