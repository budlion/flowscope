# RelayComb agent playbook

[中文手册](Agent-Workflow.zh-CN.md) · [Operating instructions](../AGENTS.md) · [Assignment and handoff](Agent-Handoff.md) · [Contributing](../CONTRIBUTING.md)

Start with a sentence. A user asking whether two agents exchanged a message needs an evidence-based answer. A user asking for a new link on the canvas needs a change with observable criteria. Do not require the user to supply internal paperwork.

## How a task moves

1. **Triage.** The lead checks the requested endpoint, release, working copy, branch, previous decisions and open work. Reuse a matching issue. Keep a local draft when external posting is outside scope.
2. **Scope.** Describe one user outcome, affected surfaces, exclusions and acceptance IDs. For example, AC-01 shows a delayed return on the originating task. AC-02 leaves a missing result pending.
3. **Decide.** Choose one procedure and one mode. Specify the owner and the evidence required to transfer the work. For shared contracts, record alternatives, disagreement, decision, compatibility, rollback and revisit trigger before splitting writes.
4. **Build.** Give each writer disjoint files or an isolated worktree. Parallelize independent checks only when authorized. The collector owner freezes the event shape before dependent canvas and protocol changes. Stop affected edits on a contract revision.
5. **Review.** Reviewers identify specific defects. QA tests the user outcome. Both return failures to the writer. Distinguish self-review, independent review and user acceptance.
6. **Integrate.** One integrator reconciles edits, regenerates bundles and checks the final revision. Record the real CI state. Retest affected checks after a conflict, rebase or change in scope.
7. **Deliver.** Report the endpoint reached and identify the next owner. Publish only when requested. Verify a downloaded build separately from the local one.

If interrupted, save the last verified step, branch, base, candidate, unfinished work, open risks and next executable check. Reconcile new instructions and existing edits before resuming. Keep one outcome per issue and link related work. Close only the part with matching proof.

## Procedures

| Request | Procedure | Endpoint |
| --- | --- | --- |
| Add a graph filter | [Feature](../.agents/workflows/feature.md) | Reviewable implementation |
| Fix a replay selecting a future event | [Bug fix](../.agents/workflows/bugfix.md) | Reproduced and rechecked correction |
| Compare two rendering strategies | [Research](../.agents/workflows/research.md) | Decision with a bounded test |
| Change a task ID, MCP payload or access boundary | [Architecture review](../.agents/workflows/architecture-review.md) | Decision or return to an authorized change |
| Integrate a branch or deliver a signed artifact | [Release](../.agents/workflows/release.md) | Only the requested stage |

Quick combines triage, scope and decision for a small known change. Standard separates design, implementation and proof. Swarm divides independent work after freezing the shared contract. Research fixes a trial budget and stopping rule. For multiple independent tasks the lead launches parallel agents after agreeing on interfaces. Give each file one writer. Delegate as much coding, debugging and testing as practical to Claude Code and Antigravity CLI in parallel. Assign distinct files and executable checks to each. Codex decides, reviews, integrates and verifies, covering any gaps. Launch Claude Code with a unique session ID, model `claude-fable-5-2` and high effort. Follow [the project rules](../AGENTS.md#parallel-development) and verify the actual call in RelayComb. If parallelism is unavailable, disclose the limitation and continue independent work. Always include the expertise required by the risk, even on Quick tasks.

Start each worker with its own top-level `tools.exec_command` and literal one-line command. Start the next worker before waiting. Poll each numeric session separately with `tools.write_stdin` so the graph can match requests to returns.

## Releases

[Codex alone](../AGENTS.md#release-ownership) handles preparation, notes, verification, packaging, signing, notarization, publication, deployment, TestFlight and post-release checks. Keep the requested channels and approval limits. Never invoke Antigravity or Claude Code for these steps. In `plan release`, task labels are a checklist for Codex. Worker assignments and three-way design are disabled.

## Three-way brainstorming and design

Outside releases, every brainstorm or design, even one icon or technical choice, needs real input from Codex, Claude Code and Antigravity CLI. Start from one brief and acceptance criteria. Each proposes an option. Claude Code examines feasibility and tests. Antigravity explores visual, interaction or engineering alternatives. Compare the trade-offs on the same criteria. Once all three contribute, Codex decides and records the rationale and verification in the [handoff](Agent-Handoff.md). Keep the decision pending if a response is missing. Stop at the decision for discussion-only requests.

Plan these steps with `--brainstorm` or `--design`. For authorized feature and bugfix work use `--task` for regular programming and `--agy-task` for illustrations, icons or bounded development such as a frontend prototype or regression test by Antigravity (`agy`). Repeat either flag as needed, with one writer per task. Multiple independent assignments default to swarm. Discussion and write ownership are separate. The plan is a proposal. Codex runs the actual calls, verifies the replies and makes the final decision.

## Roles

| Owner | Select for | Return |
| --- | --- | --- |
| [Lead](../.agents/roles/lead-agent.md) | All requests | Scope and resolved ownership |
| [Product](../.agents/roles/product-manager.md) | Changing outcomes | Success and failure cases |
| [Experience](../.agents/roles/experience-designer.md) | Controls and accessibility | State and interaction checks |
| [Architect](../.agents/roles/software-architect.md) | Cross-cutting changes | Contract and recovery decision |
| [Engineer](../.agents/roles/software-engineer.md) | Bounded implementation | Focused regression and change |
| [Reviewer](../.agents/roles/code-reviewer.md) | Candidate diff | Reproducible prioritized findings |
| [QA](../.agents/roles/qa-engineer.md) | Acceptance | Per-AC evidence and gaps |
| [Writer](../.agents/roles/technical-writer.md) | Instructions and examples | Checked bilingual paths |
| [Integration](../.agents/roles/devops-engineer.md) | Builds and CI | Final candidate and required checks |
| [Release](../.agents/roles/release-manager.md) | Authorized distribution | Verified channel and recovery |
| [Collector](../.agents/roles/collector-specialist.md) | Codex or Claude event identity | Evidence of correct parentage |
| [Visualization](../.agents/roles/visualization-specialist.md) | Rendering and hit tests | Reproducible graph cases |
| [Protocol](../.agents/roles/protocol-specialist.md) | MCP and transport | Tested client contract |
| [Security](../.agents/roles/security-compliance.md) | Sensitive content and trust | Denial and isolation checks |
| [Performance](../.agents/roles/performance-engineer.md) | Latency and resource limits | Comparable measurements |

## Project profiles

Open the source checkout as the project root. [Codex project agents](https://developers.openai.com/codex/subagents/) and [Claude Code project agents](https://code.claude.com/docs/en/sub-agents) share the names relaycomb-<role>. For instance, ask the host to use relaycomb-collector-specialist to inspect an async fixture and relaycomb-qa-engineer to reproduce the issue. Limit writable paths in the assignment. Runtime access depends on the host. Codex inherits parent permissions. Read-only duties are instructions, not a new sandbox. Selected Claude profiles additionally restrict their tools. No global registration or background execution is needed.

Role sources live in .agents/roles. Edit those Markdown files and regenerate both sets of project profiles. The planner prints a proposal without sending data, writing issues or invoking models.

```sh
python3 -I scripts/agents.py plan research --brainstorm
python3 -I scripts/agents.py plan feature --design --task "Node interaction" --agy-task "Icon design"
python3 -I scripts/agents.py plan feature --task "Graph labels" --task "Server diagnostics"
python3 -I scripts/agents.py plan feature --mode swarm --contract --risk collector --risk canvas --risk protocol
python3 -I scripts/agents.py plan research --risk performance
python3 -I scripts/agents.py check
python3 -I scripts/agents.py sync
```

## Verification matrix

| Surface | Owner and canonical inputs | Evidence |
| --- | --- | --- |
| Collection | Collector and engineer, src/monitor.py | Synthetic partial line, rotation, malformed input, concurrent task, missing return, source filtering |
| Graph | Visualization, ui/flow.js, ui/console.js, ui/console.css and ui/page.html | Both themes, keyboard replay, reduced motion, 1/4/10 nodes, narrow viewport, no future data |
| Mac | Engineer, src/RelayComb.swift, src/Info.plist and build.command | SwiftUI source filter, WebKit connection, correct closing behaviour and bundle verification |
| MCP and SSH | Protocol and security, src/bridge.js, src/remote_mcp.py, src/monitor.py and launchers | Isolated initialization, invalid token, blocked origin, loopback, SSH trust, real host versus simulation |
| Generated outputs | One integration owner | Rebuild via [CONTRIBUTING](../CONTRIBUTING.md) and check git diff for plugin copies, Demo.html and src/index.html |
| Workflow only | Lead, role sources, routes, templates and generator | Profile sync check, route tests, matching names, no permissions or runtime changes |
| Delivery | Release manager | Version consistency, clean revision, archive contents, signatures, hashes, downloaded package and previous working build |

Run the full local suite with `python3 -B -m unittest discover -s tests -v`. Use [the commit checks](../CONTRIBUTING.md#continuous-integration) to inspect collector, agent workflow, bundle and Mac results. A job does not create branch protection. Record unavailable checks separately.

P0 covers immediate privacy exposure, data loss or unauthorized external effects. P1 covers broken key flows, false attribution or silent loss of events. Both block integration until a fix and a matching recheck. P2 covers bounded degraded behaviour and P3 covers minor polish. Record an owner and disposition for any remaining issue.
