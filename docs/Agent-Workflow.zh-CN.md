# RelayComb 多 Agent 开发手册

[英文规范](Agent-Workflow.md) · [交接模板](Agent-Handoff.md) · [开发入口](../AGENTS.md)

本手册用于开发 RelayComb。安装后的监控器仍然只读。打开源码仓库后，Codex 和 Claude Code 可以读取各自的项目角色配置。角色不会自动创建进程、注册全局工具或授予权限。

## 从一句话开始

负责人先确认目标、当前版本、改动边界、一个可观察的成功条件与一个失败条件。查询现状就给出证据和答案，讨论方案就交付分析。开发任务再进入实现。续做前核对用户最新要求、分支、已验证提交和未提交变更。用户无需填写内部模板。

| 工作流 | 适用场景 | 终点 |
| --- | --- | --- |
| [功能](../.agents/workflows/feature.md) | 增加筛选、回放或新入口 | 可评审的实现和验收证据 |
| [修复](../.agents/workflows/bugfix.md) | 复现错误归属或显示异常 | 原用例和对照用例复测 |
| [研究](../.agents/workflows/research.md) | 比较两种渲染方案 | 建议、反例、未知项和试验上限 |
| [架构评审](../.agents/workflows/architecture-review.md) | 任务身份、访问权限、数据格式、跨端契约变化 | 记录决策、兼容与回退方案，按原授权继续 |
| [集成及发布](../.agents/workflows/release.md) | 合并、打包、签名、上架 | 分别验证，只到用户要求的阶段 |

快速模式 Quick 用于范围清楚的小改动。标准模式 Standard 适合一般功能。协作模式 Swarm 先约定接口，再按模块拆分。研究模式 Research 先确定试验预算和停止条件。用户创建多个独立任务时，主控约定接口后启动多个 Agent 并行开发。每个文件只交给一位写入者，依赖项和发布步骤按顺序处理。尽可能把编码、调试与回归测试交给 Claude Code 和 Antigravity CLI 并行完成。两方分别负责独立文件和可验证的交付项。Codex 负责决策、审查、集成和验收，遇到阻塞时重新分配或补齐缺口。Claude Code 使用 `claude-fable-5-2` 模型和 high 强度，每次分配新的会话 ID。按[项目规则](../AGENTS.md#parallel-development)核对画布上的调用关系。若无法并行或指定模型不可用，说明原因并继续不受影响的工作。

每个命令各用一次顶层 `tools.exec_command`，命令写成单行字面量，启动后即可并行发起下一项。每个后台任务使用独立的 `tools.write_stdin` 查询。避免动态封装导致父节点漏掉调用和返回。

## 版本发布

[发布全程由 Codex 独立负责](../AGENTS.md#release-ownership)，包括版本与说明准备、验证、打包、签名、公证、GitHub 发布、自动更新、部署、TestFlight 上传与送审、发布后验收。只执行用户授权的阶段和渠道。发布过程中不调用 Antigravity 或 Claude Code。遇到阻塞时保留候选版本并报告。在 `plan release` 中，任务标签只用于列出 Codex 的待办事项，禁用外部分工和三方设计。

## 三方脑暴与设计

发布流程之外的每次脑暴或设计都由 Codex、Claude Code 和 Antigravity CLI 三方参与，单个图标或小型技术方案同样适用。Codex 统一目标和验收条件，三方各自提案。Claude Code 重点评估可行性与测试，Antigravity 重点探索视觉、交互或替代方案。按同一标准比较分歧，三方意见齐备后由 Codex 决定最终方案，在[交接记录](Agent-Handoff.md)中记下理由、取舍和验证方法。缺少任一方的有效回复时保留待决状态。只要求讨论时，给出结论后停止。

规划时使用 `--brainstorm` 或 `--design`。在获准开发的 feature 或 bugfix 中，用 `--task` 分配常规编程，用 `--agy-task` 指定由 Antigravity（`agy`）承担的配图、图标或独立研发任务，例如前端原型或回归测试。两项参数均可重复。一个任务只能分给一方，多个独立任务默认使用 swarm。三方讨论与写入文件分开安排。规划器只给出建议，调用、核对返回和最终决策由 Codex 负责。

## 十个核心角色与五个专岗

交付负责人统一对外沟通。产品经理写验收条件，体验设计师检查交互和无障碍，架构师定义契约，工程师实现，代码评审员定位问题，QA 复核用户结果，技术写作者核对中英文说明，集成工程师负责生成文件与 CI，发布经理验证授权渠道。人类负责人决定目标、优先级与重要承诺。

| 专岗 | 调用名 | 重点 |
| --- | --- | --- |
| 日志采集 | relaycomb-collector-specialist | Codex 和 Claude Code 的父子归属、增量写入和异步回传 |
| 可视化 | relaycomb-visualization-specialist | 瓷白和夜色视图、节点命中、固定尺寸、平移与回放一致性 |
| 协议集成 | relaycomb-protocol-specialist | MCP 工具、嵌入界面、SSH 与客户端兼容 |
| 隐私安全 | relaycomb-security-compliance | 日志最小化、访问边界、安装与发布风险 |
| 性能 | relaycomb-performance-engineer | 首次索引、增量延迟、内存、空闲重绘 |

[完整角色目录](Agent-Workflow.md#roles)列出 15 份角色职责。只选任务需要的角色。同一文件在同一阶段只有一个写入者。共享契约变化时暂停依赖工作，先调整任务版本，再决定哪些检查需要重做。

## 实例与验证

例如「后台任务结束后，回传显示到了下一轮」。先用虚构日志确定问题发生在解析、快照还是显示环节。采集专岗检查调用 ID，QA 验证启动时无回传、结束时只归入原任务、筛选到另一来源时不显示。集成工程师统一重建派生文件。

```sh
python3 -I scripts/agents.py plan bugfix --mode standard --risk collector --risk canvas
python3 -I scripts/agents.py plan research --brainstorm
python3 -I scripts/agents.py plan feature --design --task "节点交互" --agy-task "图标设计"
python3 -I scripts/agents.py plan feature --task "节点名称" --task "服务器诊断"
python3 -I scripts/agents.py plan feature --mode swarm --contract --risk protocol --risk privacy
python3 -I scripts/agents.py check
python3 -B -m unittest discover -s tests -v
```

plan 只输出分工建议。维护角色时先改 .agents/roles，再运行 `python3 -I scripts/agents.py sync` 同步两个客户端。不要直接修改派生配置。

交接记录包括任务版本、文件归属、依赖、验收编号、预算、停止点和下一位负责人。记录分歧、决策、测试提交、实际结果和缺口。P0 隐私泄露、数据损坏或越权操作，以及 P1 关键流程错误、错误归属或静默丢事件，都要修复并复测才能集成。自检、独立评审、模拟宿主和真实环境要分别说明。合并不自动代表允许发布。
