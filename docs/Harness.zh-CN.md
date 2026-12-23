# 跨工具协作图与额度提醒

从 Codex 调用 Claude Code 时，在相同工作目录直接运行 `claude --session-id <新UUID> --model claude-fable-5-2 --effort high -p "任务"`。保留会话记录，轮询原进程直到退出。用变量拼接的脚本可能没有可核对的调用证据。除查看端外，还要更新运行 Codex 的机器上的上报端。

[English](Harness.md) · [同步与上报](Sync.zh-CN.md) · [SSH](REMOTE.md)

## 查看多 Agent 往来

打开一个对话。子节点较多时，蜂窝向外扩展，节点尺寸保持不变。拖动画布平移，或用「定位节点」跳到外围节点。远处的连线沿蜂窝间隙绕行。选中具体的消息或节点，可以突出相关路径。

实时或回放时，派工气泡出现在接收方，消息和回传出现在发送方。悬停或轻点节点可回看最近三条往来，当前收到的派工另列。时间和方向以当前播放位置为准。CLI 调用只显示方向和状态，若同时收到可共享的消息摘要，会单独标明摘要。未共享的正文、命令和工具输出不会作为气泡正文展示。

在源码目录运行 `python3 -B ui/demo.py --hive /tmp/Hive.html`，打开生成的离线演示，点「前端开发」查看派工、双向消息和回传。示例包含一个主控和 18 个模拟子节点。

## 在调用方查看 Claude Code 的工作

在运行 Codex 的机器上更新上报端并启用 `--summaries`。在 Mac 独立版的「总览 → 定位节点」选中 Claude Code，点蜂窝节点查看摘要与「追踪 ›」。总览只显示部分任务和事件，查看较早的内容请打开对应对话。

唯一匹配到 Claude Code 原生会话后，上报端在该节点显示任务主题、已记录的进展和内部协作摘要。只有 Claude 正常给出最终答复且调用方确实收到了成功退出结果，才会在返回时增加一条指向调用方的摘要消息。这条消息不增加交接次数。词表未匹配时会省略内容。仅元数据模式以及全文模式都不会把子会话正文带入父图。

开发版采集器也识别完整的字面量 `text(await Promise.all([tools.exec_command({...}), ...]))`，支持 2 至 8 个已知 CLI 调用。只有数量对应、顺序确定的结构化结果才能关联退出状态或后台任务。可识别 Antigravity 的 `--conversation` 参数。动态拼接、结果缺失或仅时间接近时不猜测会话关系。该能力不会开启额外日志采集。

多进程并行时请逐个读取原进程的退出结果。动态脚本合并多次轮询可能让采集器无法确认哪一个调用已返回。子会话有进展而调用仍为「已请求」时，请先核对终端调用记录。

在源码目录运行 `./relaycomb web`，选中任务，打开「… → 跨工具追踪」。每行对应一次调用，显示调用方、工具、时间、返回状态和关联证据。可筛选未关联子会话、未见返回、失败或中断。点一行可展开分支并定位该节点。点画布里的 CLI 节点，可以跳到调用方或查看证据。回放时只显示到当前进度为止的事件。

| 画面提示 | 如何判断 |
| --- | --- |
| 已见调用 | 有调用记录，还没看到返回。 |
| 已关联子会话 | 已根据明确标识匹配到唯一子会话。调用是否返回需另看状态。 |
| 仅返回结果 | 已看到命令返回、失败或中断，未能关联子会话。 |
| 仅见返回 | 当前节选中只保留了返回事件。 |
| 已记录父子调用 | 包装器或 Hook 提供了父子标识，不据此推断原生会话。 |

## 接入覆盖

| 来源 | 方法 | 可看到的内容 |
| --- | --- | --- |
| Codex、Claude Code | 本地会话日志 | 任务、原生子 Agent、已记录的 CLI 调用和返回。满足关联条件时可展开子会话 |
| DeepSeek Harness（DSH） | [会话日志](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/session.md) 或 JSONL 导入 | 轮次、工具调用与结果。压缩日志需要 Python 3.14+ |
| Antigravity CLI | [无界面事件流](https://antigravity.google/docs/cli/headless/) 导入 | 轮次、命令调用、返回及结束状态。事件没有时间戳时使用采集到的文件修改时间 |
| Gemini CLI、OpenCode、Cursor、Copilot CLI、Kimi Code、Qwen Code、Pi、Aider、Cline、Goose、Amp、Droid、Hermes、OpenClaw、Windsurf | 已记录的受支持 CLI 命令，或下方的 trace 和 Hook | 调用和返回。要作为独立任务或呈现内部层级，请接入 trace 或 Hook |
| 团队工具及 SDK | `custom` | 显式报告的调用链 |

来源标识为 `codex claude dsh antigravity gemini opencode cursor copilot kimi qwen pi aider cline goose amp droid hermes openclaw windsurf custom`。默认来源为 `all`，可设置 `RELAYCOMB_RUNTIME` 限定采集。任务列表按根来源筛选。其他工具仍可作为该任务的被调用方出现。

**关联依据**　例如，Codex 发起 `claude --session-id <UUID> -p ...`，Claude Code 再发起 `agy -p ...`。展开需要明确的会话 ID、相同的绝对工作目录、可验证的时间范围，且调用方与子会话都必须唯一。恢复会话或从返回值提取标识时还需已结束的调用区间。参考 [Claude Code 参数](https://code.claude.com/docs/en/cli-reference)。复杂管道、动态命令和别名可能无法识别。不会根据时间相近或提示词里的工具名猜测关系。子会话可独立查看，费用仍归原任务。

适配器识别日志中的明确参数，包括 Codex 的 `resume`、Claude 的 `--session-id` 或 `--resume`、DSH 的 `--session-id` 或 `--resume`、Antigravity 的 `--conversation-id` 或 `--resume`。这些是可识别的日志形式，实际参数以安装的启动器为准。命令明确要求 JSON 或流式 JSON 时，还可从第一条结构化记录提取标识。Codex 取 `thread.started` 的 `thread_id`，Claude 取 `system/init` 或 `result` 的 `session_id`，DSH 取 `session` 的 `id`，Antigravity 取 `init` 的 `conversation_id`。普通文本、终端进程编号和互相冲突的标识均不能证明关联。

**排查缺口**　先看追踪面板里的原因，核对采集来源、同目录的子会话日志和调用起止时间。导入 Antigravity 时，采集 Hook 可以给每条事件附加带时区的 ISO `timestamp`。只有文件修改时间时仍可在独立任务里看调用和返回，但无法用它证明跨会话时段。[离线测试](../tests/test_call_trace.py) 提供 Codex → Claude Code → Antigravity → DSH → Codex 的合成调用链，以及末端调用中断的示例。

**如何看图**　实线指向被调用方，返回沿反方向。已请求表示看到了调用记录，已返回表示看到了调用结果。失败和中断单独显示。子会话完成时，如果调用方还没收到结果，调用仍显示已请求。循环调用按每次实际调用展开，避免把相同工具的多次运行合并。跨会话展开最多六层、64 个任务，每张展开图最多 1024 个节点和 8192 条事件。上报仍受[快照容量](Service.md)限制。

## 日志与导入

配置目录默认是 `~/.config/relaycomb`，可用 `RELAYCOMB_CONFIG_DIR` 指定。Codex 与 Claude Code 原有路径不变。DSH 使用 `$DSH_HOME/sessions/<project>/<session>/session[.vN].jsonl[.zstd]`，默认根目录为 `~/.dsh`。如果设置了独立的 Codex、Claude 或 RelayComb 目录，还要显式设置 `DSH_HOME` 才会读取本机 DSH。也可把未压缩的 DSH 导出放在配置目录的 `imports/dsh/*.jsonl`。

以下命令会实际运行一次已配置的 Antigravity CLI。它的原始输出可能包含正文，请将文件留在本机私有目录。仅为演示时直接打开离线示例即可。

```sh
umask 077
dir="${RELAYCOMB_CONFIG_DIR:-$HOME/.config/relaycomb}/imports/antigravity"
mkdir -p "$dir"
agy -p "Summarize the current task" --output-format stream-json > "$dir/run-$(date +%s)-$$.jsonl"
```

## 命令包装与 Hook

`./relaycomb trace` 只运行你明确传入的命令，保留标准输入、输出、错误流和退出码。它会把随机追踪标识、父子关系、工作目录、来源、开始和结束时间及结果写入本机。命令行参数、提示词和工具输出均不写入追踪文件。以下例子需要相应工具已安装。

```sh
./relaycomb trace opencode -- opencode run "Review the tests"
./relaycomb trace custom -- ./my-agent
```

如需完整嵌套，请在每层都使用包装命令，或让 Hook 传递 `RELAYCOMB_TRACE_ID` 和 `RELAYCOMB_PARENT_ID`。默认会话和追踪是两种独立来源，可能同时出现在列表里。未接入的下游进程不会自动出现。

无需模型账户也能测试。下面用两个 Python 进程模拟嵌套，工具名只是示例标签。

```sh
./relaycomb trace codex -- ./relaycomb trace claude -- python3 -c 'print("ok")'
```

SDK 可在配置目录 `harness/` 下按每条链一个 `.jsonl` 文件追加。每行一个 UTF-8 JSON 对象，换行后才生效。标识只用字母、数字、下划线、点和短横线，最多 96 个字符。根节点的 `parent` 为空。子节点使用同一个 `trace`、不同的 `span`，并指向父节点。结束事件复用标识，结果可为 `end`、`error` 或 `cancel`。时间必须带时区。下例是合成数据。

```jsonl
{"trace":"demo","span":"a","parent":"","event":"start","runtime":"cursor","cwd":"/example","time":"2026-01-01T00:00:00Z"}
{"trace":"demo","span":"b","parent":"a","event":"start","runtime":"gemini","cwd":"/example","time":"2026-01-01T00:00:01Z"}
{"trace":"demo","span":"b","event":"end","time":"2026-01-01T00:00:02Z"}
{"trace":"demo","span":"a","event":"end","time":"2026-01-01T00:00:03Z"}
```

每个文件最多 2 MiB、512 个节点，单行最多 8192 字节。读取最近更新的 256 个文件，最多展开 32 层。超限文件、缺少唯一根、孤立节点和明确跨目录的子节点会被忽略。包装器不会自动清理追踪文件，请按本机保留策略管理。

## 账户余额与额度

在「…」里打开「账户余额与额度」，或在「回顾」选择「额度」。借鉴 [Codenotch](https://github.com/vinzdg/codenotch) 的多账户提醒思路，独立实现。默认在剩余不高于 20%、5 美元或 30 人民币时提醒。提醒发生在应用内，阈值保存在当前页面来源的浏览器存储中，临时 WebView 或端口变化时可能重置。超过 15 分钟、到达重置时间或无效的数据不触发提醒。上下文占用和账户剩余额度分开显示。

- Codex 会话记录包含 `token_count.rate_limits` 时自动读取。没有额度数据就显示缺失。
- 配置目录中的 `usage.json` 可存放 [CodexBar CLI](https://github.com/steipete/CodexBar/blob/main/docs/cli.md) 的 `usage --format json` 导出数组，或下方格式。导出文件可能含账户信息，应限制为本人可读。RelayComb 不会自行启动其他额度工具。导入文件需要定期更新。
- 需要 [DeepSeek API 余额](https://api-docs.deepseek.com/api/get-user-balance/) 时，将 `deepseekBalance` 设为 `true`，并通过安全的环境变量注入方式只给运行中的本地查看进程或前台上报进程提供 `RELAYCOMB_DEEPSEEK_API_KEY`。成功查询后缓存 5 分钟。服务安装脚本不会保存这个密钥。不要将密钥写入 JSON、仓库或上报配置。

```json
{"items":[{"provider":"claude","unit":"%","remaining":18,"label":"每周"},{"provider":"dsh","unit":"CNY","remaining":42.65}],"deepseekBalance":false}
```

数值表示剩余量，单位支持 `%`、`USD`、`CNY`。可添加 Unix 秒或 ISO 时间 `asOf` 和 `resetAt`，缺省采样时间取文件修改时间。同一设备每个来源只显示最新一组，不跨账户相加。活动页面约每分钟检查一次本地数据。

## 同步与隐私

先更新服务器和查看端，再更新上报端。CLI 节点的可选字段 `trace` 只传固定类别，不含原始标识、命令、目录或输出。收到 HTTP 400 时上报端可去掉该字段重试，之后定期检查服务端是否已支持。旧快照仍可查看方向和状态。已配置上报的机器始终查看服务端快照，断线时也不会回退到原始日志。远程视图仅显示明确上报的额度。

- 不带新开关时，上报仍以 Codex 和 Claude Code 为根来源。它们日志里已经有的工具调用会显示通用名称、状态和方向。
- 开发版可单独加 `--antigravity`，只额外读取本机 `imports/antigravity/*.jsonl`。默认关闭，不能与 `--harnesses` 或 `--include-content` 同用。若只需短摘要，使用 `--summaries --antigravity` 并重新指定要保留的其他选项。开关不会运行 CLI 或生成日志。
- 精简轮询中仍有后台会话的任务会保持运行状态，收到匹配的结束结果才记录返回。Antigravity 结构化结果能标识会话，展示内部步骤仍需启用该来源并导入时间匹配的事件。节点气泡会区分已返回和已关联，并说明过滤或证据不足的原因。
- `--harnesses` 允许额外上报 DSH、Antigravity 和自定义追踪任务。`--share-usage` 独立开启额度共享，所有有查看权限的设备都能看到。两项默认关闭。
- 指定 `--project` 时，额度仅来自匹配目录的 Codex 会话，排除整机余额、导入文件与 API 查询。未限定项目时，额度按采集来源筛选。密钥、账户标识和调用参数不包含在额度数据中。

重新配置会替换原有选项。先停服务，保留原本所需的 `--project`、`--url` 和摘要选项。下例仅在确实准备为全部项目启用两项共享时使用。已有服务如果指向旧源码路径，需要从稳定的新版路径重新安装服务定义，参见[服务管理](Service.md)。

```sh
./relaycomb service stop
./relaycomb configure /secure/reporter-device.json --summaries --harnesses --share-usage
./relaycomb service start
```

关闭时重新配置并省略对应开关，重启并等待新快照生效。请保管上报、查看和管理凭据。
