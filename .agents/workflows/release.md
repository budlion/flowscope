# Integration and release

Use for an explicit merge, build, distribution or release request. Select only authorized stages.

Codex performs every stage below, including preparation and verification. The roles identify responsibilities within Codex. Do not invoke Antigravity or Claude Code for release work. If blocked, preserve the candidate for Codex to resume.

| Stage | Owner | Transfer |
| --- | --- | --- |
| Target | lead-agent | Codex records the exact candidate, endpoint, target branch, expected side effects and authority. |
| Inspect | code-reviewer | Confirm P0 and P1 findings are fixed and rechecked. Disclose the review type. |
| Verify | qa-engineer | Match each required acceptance result to the candidate. Mark blocked cases. |
| Integrate | devops-engineer | Verify clean checkout, generated outputs, CI SHA and automatic effects. Recheck any changed merge result. |
| Package | release-manager | For authorized builds, match versions across plist, plugin, cache, server, installer, links and remote path. |
| Document | technical-writer | Verify release notes, migration, checksums, both languages and signing limitations. |
| Deliver | release-manager | Publish only authorized assets. For macOS, run `scripts/verify-macos-release.sh` on the staging and downloaded release directories. Ship one notarized Mac DMG and its signed update feed. Confirm integrity and recovery steps. |

## Stop

Merge-only ends after verifying the target. Build-only ends with local artifacts. Missing authorization, a stale SHA, unresolved blocker or mismatched checksum stops the affected stage. Preserve the last working tag and assign the next corrective action.
