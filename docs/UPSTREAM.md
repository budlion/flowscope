# Upstream and changes

FlowScope is an independent derivative of [DFearing/multi-agent-flow](https://github.com/DFearing/multi-agent-flow/tree/a574a10f47d5b97820550a8da0f2c6c435ee446c/web), itself derived from [Simon Patole’s Agent Flow](https://github.com/patoles/agent-flow). The Apache 2.0 license is in [LICENSE](../LICENSE) and [ui/vendor/LICENSE](../ui/vendor/LICENSE). The original projects do not maintain FlowScope.

| Source under upstream web/ | Path here | Changes |
| --- | --- | --- |
| lib/agent-types.ts, colors.ts, utils.ts | ui/vendor/ | Relocated |
| lib/canvas-constants.ts | ui/vendor/ | Tool card size and type scale |
| components/agent-visualizer/canvas/draw-agents.ts | ui/vendor/ | External labels, per-agent colour, opacity and icon treatment |
| components/agent-visualizer/canvas/draw-edges.ts | ui/vendor/ | Curvature and colour for directional links |
| components/agent-visualizer/canvas/draw-tool-calls.ts | ui/vendor/ | Captions and placement |
| components/agent-visualizer/canvas/draw-misc.ts, draw-particles.ts, render-cache.ts, viewport.ts | ui/vendor/ | Relocated |

The source tree retains the original TypeScript modules for attribution and reference. The generated HTML uses just the cubic Bézier helper adapted in ui/flow.js from ui/vendor/draw-edges.ts. FlowScope does not bundle the upstream VS Code extension, Next.js server, Claude hooks, cost estimator or benchmark suite. Keep the upstream notices when redistributing builds. No trademark rights are granted by the code license.
