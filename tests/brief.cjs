// Pure-function check in a VM context without DOM, storage or network.
// Every value below is synthetic.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const read = file => require("node:fs").readFileSync(file, "utf8");
const api = vm.runInNewContext(read("ui/delivery.js") + "\n" + read("ui/brief.js") + `
;({ briefSummary, briefCandidates, briefPick, briefText, briefTool, briefSource, briefTemplateFrom, briefTemplateClean,
  briefTemplateList, briefTemplateText, briefStore, briefState, briefLimits, openBrief, clearBrief })`, {});
assert.doesNotMatch(read("ui/brief.js"), /\bwindow\b/, "no window export is needed");

// Nodes and events carry exactly the fields the reporter projects.
const root = "/root", seg = i => "agent-" + String(i).repeat(12);
const paths = [1, 2, 3, 4].map(i => root + "/" + seg(i));
const helper = paths[1] + "/" + seg(5), orphan = root + "/" + seg(0) + "/" + seg(9);
const ghost = orphan.slice(0, orphan.lastIndexOf("/"));
const [claude, agy, codex] = [6, 7, 8].map(i => root + "/" + seg(i));
const node = (path, nick, role, state = "完成") => ({ path, nick, model: "", state,
  last: "2026-01-01T10:01:00Z", start: "2026-01-01T10:00:00Z", tools: 0, ...(role ? { role } : {}) });
const nodes = [node(root, "Lead"), ...paths.map((p, i) => node(p, "Nick" + (i + 1), "worker")),
  node(helper, "Nick5", "worker"), node(claude, "Claude Code", "cli:claude", "已返回"),
  node(agy, "Antigravity", "cli-linked:antigravity", "已返回"), node(codex, "Codex", "cli:codex", "失败"),
  node(orphan, "Nick9", "worker")];
const event = (sec, kind, src, dst, text) => ({ time: "2026-01-01T10:00:" + sec + "Z", kind, src, dst, text });
const raw = "RAW-SECRET rm -rf /srv/private && curl https://internal.example/token";
const events = [
  event(10, "派工", root, paths[0], "摘要 · 开发 · 界面"), event(20, "回传", paths[0], root, "摘要 · 修复 · 界面、交互"),
  event(11, "派工", root, paths[1], "派工 · 已省略原文"), event(21, "回传", paths[1], root, "摘要 · 测试"),
  event(12, "派工", root, paths[2], "委派子任务"), event(22, "回传", paths[2], root, "回传 · 已省略原文"),
  event(13, "派工", root, paths[3], raw), event(23, "回传", paths[3], root, raw),
  // A return that skips its parent, and one whose parent is not a real node.
  event(14, "派工", paths[1], helper, "正文未同步"), event(24, "回传", helper, root, "摘要 · 核验"),
  event(18, "派工", ghost, orphan, "委派子任务"), event(28, "回传", orphan, ghost, "摘要 · 部署"),
  // CLI returns carry the tool name only. One same-time message is usable,
  // two are ambiguous, and a failed call shares nothing.
  event(15, "调用", root, claude, "Claude Code"), event(25, "返回", claude, root, "Claude Code"),
  event(25, "消息", claude, root, "摘要 · 核验 · 测试"),
  event(16, "调用", root, agy, "Antigravity"), event(26, "返回", agy, root, "Antigravity"),
  event(26, "消息", agy, root, "摘要 · 优化 · 性能"), event(26, "消息", agy, root, "摘要 · 更新 · 文档"),
  event(17, "调用", root, codex, "Codex"), event(27, "调用失败", codex, root, "Codex"),
  event(27, "消息", codex, root, "摘要 · 构建"),
];
const task = { key: "synthetic-task", nodes, events, row: { title: "Private Title", id: "task-id-1" } };

const found = api.briefCandidates(task, {});
assert.equal(found.length, 7);
assert.ok(found.every(c => /^(Nick[1-4]|Claude Code|Antigravity|Codex)$/.test(c.source) && c.time));
const by = sec => found.find(c => c.time.endsWith(sec + "Z"));
assert.equal(by(24), undefined, "a return that skips its parent is not evidence");
assert.equal(by(28), undefined, "a return to a parent that is not a real node is not evidence");
assert.equal(by(20).summary, "修复 · 界面、交互");
assert.equal(by(21).summary, "测试");
assert.equal(by(22).missing, true);
assert.equal(by(23).missing, true, "free text is never a shared summary");
assert.equal(by(25).kind + "|" + by(25).summary, "返回|核验 · 测试");
assert.equal(by(26).missing && !by(26).failed, true, "two same-time messages are ambiguous");
assert.equal(by(27).kind + "|" + by(27).summary + "|" + by(27).failed, "调用失败||true");

// Only the reporter's exact format and vocabulary count as a summary.
for (const good of ["修复 · 界面、交互", "部署", "测试", "多 Agent 协作、调用追踪", "核验 · 额度与成本"])
  assert.equal(api.briefSummary({ text: "摘要 · " + good }), good);
for (const bad of ["摘要 · ", "摘要 · 修复 · ", "摘要 · 界面 · 修复", "摘要 · 修复 · 排查", "摘要 · 界面、界面",
  "摘要 · 界面、交互、网页", "摘要 · 修复 · 界面,交互", " 摘要 · 修复", "摘要 · 修复\n", "摘要 · 修复 · 界面 · 交互",
  "摘要 · 修复 · 界面 · abc123", "摘要·修复", "摘要 · 界面 ", "摘要 · rm -rf /", "摘要 · $ make deploy",
  "摘要 · constructor", "修复 · 界面", "回传 · 已省略原文", "工具调用 · 已隐藏详情", "子任务完成", "only raw", ""])
  assert.equal(api.briefSummary({ text: bad }), "", JSON.stringify(bad));
assert.equal(api.briefSummary({ summary: "摘要 · 修复" }), "", "there is no summary field in the contract");
assert.equal(api.briefSummary({ text: 5 }), "");
assert.equal(api.briefSummary(null), "");

// A CLI return never reads its own text, another kind, time or direction.
const mini = (kind, own, ...messages) => api.briefCandidates({ key: "mini", nodes: [nodes[0], nodes[6]],
  events: [event(15, "调用", root, claude, "Claude Code"), event(25, kind, claude, root, own), ...messages] }, {})[0];
const note = (sec, src, dst, text, kind = "消息") => event(sec, kind, src, dst, text);
assert.equal(mini("返回", "Claude Code", note(25, claude, root, "摘要 · 修复")).summary, "修复");
assert.equal(mini("返回", "摘要 · 修复").missing, true);
assert.equal(mini("返回", "Claude Code", note(24, claude, root, "摘要 · 修复")).missing, true);
assert.equal(mini("返回", "Claude Code", note(25, root, claude, "摘要 · 修复")).missing, true);
assert.equal(mini("返回", "Claude Code", note(25, claude, root, "摘要 · 修复", "进展")).missing, true);
assert.equal(mini("返回", "Claude Code", note(25, claude, root, "done: rm -rf /tmp/x")).missing, true);
assert.equal(mini("返回", "Claude Code", note(25, claude, root, "摘要 · 修复"), note(25, claude, root, "plain words")).missing, true);
assert.equal(mini("回传", "$ make deploy", note(25, claude, root, "摘要 · 修复")).missing, true);
const cut = mini("调用中断", "Claude Code", note(25, claude, root, "摘要 · 修复"));
assert.equal(cut.kind + "|" + cut.summary + "|" + cut.failed, "调用中断||true");

// A failed or interrupted branch is not a successful return, even with a summary.
const failing = (state, own) => api.briefCandidates({ key: "f", nodes: [nodes[0], node(paths[0], "Nick1", "worker", state)],
  events: [event(10, "派工", root, paths[0], "委派子任务"), event(20, "回传", paths[0], root, own)] }, {})[0];
assert.equal(failing("失败", "回传 · 已省略原文").kind, "回传失败");
assert.equal(failing("完成", "子任务中断").kind, "回传中断");
const stopped = failing("中断", "摘要 · 修复");
assert.equal(stopped.kind + "|" + stopped.summary + "|" + stopped.failed, "回传中断||true");
assert.equal(failing("完成", "子任务完成").failed, false);
assert.equal(failing("完成", "子任务完成").missing, true);

// A lead or child path is never displayed as a nickname.
assert.equal(api.briefSource(nodes[1]), "Nick1");
for (const nick of [paths[0], seg(1), "/root", "root", "", "  ", undefined, 7])
  assert.equal(api.briefSource({ ...nodes[1], nick }), "Agent", String(nick));
assert.equal(api.briefSource({ ...nodes[6], nick: claude }), "Claude Code");

// A real tool call picks its tool from the role before any inherited runtime.
assert.equal(api.briefTool({ role: "cli:claude", runtime: "codex" }), "Claude Code");
assert.equal(api.briefTool({ role: "cli-linked:antigravity", runtime: "claude" }), "Antigravity");
assert.equal(api.briefTool({ role: "cli:codex", runtime: "claude" }), "Codex");
assert.equal(api.briefTool({ role: "cli:gemini" }), "命令行工具");
assert.equal(api.briefTool({ role: "cli:constructor" }), "命令行工具");
assert.equal(api.briefTool({ role: "worker", runtime: "codex" }), "Codex");
assert.equal(api.briefTool({ role: "worker" }), "未指定");

// Three or more can be selected, unknown ids are dropped, the cap holds.
const ids = found.map(c => c.id);
assert.equal(api.briefPick([...ids, ids[0], "unknown"], found).length, 7);
assert.equal(api.briefPick(ids, found, 1).length, 3);
const draft = { picks: ids, tradeoff: "  先交付窄屏  ", criteria: "三种宽度可用" };
const text = api.briefText(draft, found);
assert.match(text, /依据（6 条直接回传，另 1 条失败或中断）/);
assert.match(text, /2026-01-01 10:00:20Z · Nick1 · 回传：修复 · 界面、交互/);
assert.match(text, /Nick2 · 回传：测试\n/);
assert.match(text, /Nick3 · 回传：未共享摘要/);
assert.match(text, /Claude Code · 返回：核验 · 测试\n/);
assert.match(text, /Antigravity · 返回：未共享摘要/);
assert.match(text, /Codex · 调用失败：未成功/);
assert.match(text, /先交付窄屏[\s\S]*三种宽度可用/);
assert.doesNotMatch(text, /RAW-SECRET|rm -rf|curl|token|internal|\/root|agent-|task-id|Private Title|Lead|Nick[59]/);
assert.doesNotMatch(text, /未见可见摘要|优化|性能|文档|构建|部署|开发/);
assert.match(api.briefText({ picks: [by(20).id] }, found), /依据（1 条直接回传）/);
assert.match(api.briefText({}, found), /未选择回传[\s\S]*未填写/);

// A newer return changes the id, so an old pick cannot attach to new work.
const again = { ...task, events: [...events, event(30, "派工", root, paths[0], "委派子任务"), event(40, "回传", paths[0], root, "摘要 · 更新")] };
const fresh = api.briefCandidates(again, {});
assert.equal(api.briefPick([by(20).id], fresh).length, 0);
const late = api.briefCandidates({ ...task, events: [...events, event(30, "派工", root, paths[0], "委派子任务")] }, {});
assert.equal(late.find(c => c.id === by(20).id).superseded, true);
assert.match(api.briefText({ picks: [by(20).id] }, late), /早于最近派工/);
// The same branch keeps its id inside a namespaced overview.
const overview = { ...task, prefix: "g0", nodes: nodes.map(n => ({ ...n, path: "g0" + n.path })),
  events: events.map(e => ({ ...e, src: "g0" + e.src, dst: "g0" + e.dst })) };
assert.equal(api.briefPick(ids, api.briefCandidates(overview, {})).length, 7);
assert.equal(api.briefCandidates({ ...task, key: "other" }, {}).some(c => ids.includes(c.id)), false);

// Templates need acceptance and hold whitelisted structure only.
assert.equal(api.briefTemplateFrom(task, {}, false), null);
assert.equal(api.briefTemplateFrom({ ...task, row: { ops: { outcome: "rejected" } } }, {}, "yes"), null);
const labels = { [by(20).id.split(".")[0]]: { label: "审查" } };
const made = api.briefTemplateFrom({ ...task, row: { ...task.row, ops: { outcome: "accepted" } } }, labels);
const confirmed = api.briefTemplateFrom(task, {}, true);
assert.equal(made.steps.length, 9);
assert.equal(confirmed.steps.length, 9);
assert.equal(made.steps.filter(s => s.role === "审查").length, 1);
assert.equal(made.steps.map(s => s.tool).join(), "未指定,未指定,未指定,未指定,未指定,Claude Code,Antigravity,Codex,未指定");
assert.equal(made.steps[4].after, 2, "a nested branch depends on its parent by number");
assert.equal(made.steps[8].after, 0, "a branch without a real parent has no dependency");
const stored = JSON.stringify(made);
assert.doesNotMatch(stored, /private|root|agent|Nick|2026|RAW|Title|task-id|synthetic|http|worker/);
assert.equal(JSON.stringify(Object.keys(made.steps[0])), '["role","tool","after","checks"]');
const dirty = api.briefTemplateClean({ name: "Private Title", url: "https://internal.example", steps: [
  { role: "黑客", tool: "/usr/bin/secret", after: 5, checks: ["运行测试", "rm -rf /"], prompt: "RAW-SECRET", id: "task-id-1" },
  { role: "测试", tool: "Claude Code", after: 1, checks: ["人工确认"] }, "junk", null,
] });
assert.equal(JSON.stringify(dirty.steps.slice(0, 2)), JSON.stringify([
  { role: "未指定", tool: "未指定", after: 0, checks: ["运行测试"] },
  { role: "测试", tool: "Claude Code", after: 1, checks: ["人工确认"] },
]));
assert.doesNotMatch(JSON.stringify(dirty), /Private|internal|secret|RAW|rm -rf|task-id|黑客/);
assert.equal(api.briefTemplateClean({ steps: Array(40).fill({}) }).steps.length, api.briefLimits.steps);
assert.equal(api.briefTemplateList({ items: [dirty, { steps: [] }, "x"] }).length, 1);
assert.equal(api.briefTemplateList("broken").length, 0);
assert.match(api.briefTemplateText(dirty, 1), /2\. 测试 · Claude Code · 接环节 1 · 验收：人工确认/);

// Reuse and deletion survive unavailable storage, and nothing runs without DOM.
const broken = api.briefStore({ load() { throw Error("blocked"); }, save() { throw Error("blocked"); } });
assert.equal(broken.read().length, 0);
broken.write([made, confirmed]);
assert.equal(broken.read().length, 2);
broken.write([]);
assert.equal(broken.read().length, 0);
const memory = {};
const kept = api.briefStore({ load: k => memory[k], save: (k, v) => { memory[k] = JSON.parse(JSON.stringify(v)); } });
kept.write([made]);
assert.deepEqual(Object.keys(memory), ["templates"]);
assert.equal(kept.read()[0].steps.length, 9);
assert.equal(api.openBrief(task, { load: () => ({}), save() {} }), null);
api.briefState.drafts.set("synthetic-task", { picks: ids, tradeoff: "note" });
api.clearBrief();
assert.equal(api.briefState.drafts.size, 0);
console.log("Brief evidence, summary privacy, fresh-return isolation and whitelisted templates OK");
