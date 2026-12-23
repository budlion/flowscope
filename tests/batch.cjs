// Synthetic data only. Run with: node tests/batch.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

// A minimal stand-in for the few DOM calls the sheet makes.
let doc = null;
class El {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {};
    this.hidden = false; this.open = false; this.textContent = ""; this.className = "";
    this.classList = { toggle() {}, remove() {}, add() {} };
  }
  append(...kids) { this.children.push(...kids); }
  replaceChildren(...kids) { this.children = kids; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(k, f) { this.listeners[k] = f; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll() { return this.all().filter(n => n.tag === "button" || n.tag === "input"); }
  contains(n) { return n === this || this.all().includes(n); }
  focus() { doc.activeElement = this; }
  showModal() { this.open = true; }
  close() { if (!this.open) return; this.open = false; this.listeners.close?.(); }
  remove() {}
  getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0 }; }
}
doc = { hidden: false, activeElement: null, body: new El("body"), createElement: tag => new El(tag) };

let taskCalls = 0;
const button = new El("button");
button.hidden = true;
const context = vm.createContext({
  window: {}, console, setTimeout: () => 1, clearTimeout() {},
  $: () => button,
  scope: doc,
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "ui", "batch.js"), "utf8"), context);
const { batchCandidates, batchPick, batchCreate, batchOffer, batchProgress, batchCovers, batchNotices, installBatch } =
  vm.runInContext("({batchCandidates,batchPick,batchCreate,batchOffer,batchProgress,batchCovers,batchNotices,installBatch})", context);

const root = "/root", a = "/root/a", b = "/root/b", c = "/root/c", sub = "/root/a/x", late = "/root/d";
const start = "2026-01-01T10:00:00Z";
const node = (p, extra) => ({ path: p, start, state: "运行中", ...extra });
const ev = (sec, kind, src, dst = "") => ({
  time: "2026-01-01T10:00:" + String(sec).padStart(2, "0") + "Z", kind, src, dst, text: "",
});
const base = [
  ev(5, "回传", a, root),            // older return, before the anchored assignment
  ev(10, "派工", root, a), ev(10, "调用", root, b),
  ev(12, "派工", a, sub),
];
const make = (events, extra) => ({
  key: "task-1", prefix: "", nodes: [root, a, b, c, sub].map(p => node(p)), events, ...extra,
});
const states = p => p.items.map(i => i.state).join(",");
// The exact path/start/assignment a user would have ticked in this record.
const picks = (t, parent, paths) =>
  batchCandidates(t, parent).filter(x => paths.includes(x.path)).map(batchPick);

// Candidates: explicit direct assignments only.
const task = make(base);
assert.equal(batchCandidates(task, root).map(x => x.path).join(), a + "," + b);
assert.equal(batchCandidates(task, a).map(x => x.path).join(), sub);
assert.equal(batchCreate(task, root, [{ path: c }], 0), null);
assert.equal(batchCreate(task, root, [], 0), null);

const batch = batchCreate(task, root, picks(task, root, [a, b]), 1);
assert.equal(batch.members.length, 2);
assert.equal(batch.members[0].rel, a);
assert.equal(batch.members[0].anchor, Date.parse(base[1].time));
assert.equal(batch.taskKey, "task-1");

// Locking is exact and all-or-nothing: no partial batch, no remapping.
const chosen = picks(task, root, [a, b]);
assert.equal(batchCreate(task, root, [...chosen, { path: c, start, anchor: 0 }], 1), null);
assert.equal(batchCreate(task, root, [...chosen, chosen[0]], 1), null);
assert.equal(batchCreate(make([...base, ev(30, "派工", root, a)]), root, chosen, 1), null);
assert.equal(batchCreate({ ...make(base), nodes: [node(root), node(a, { start: "2026-01-01T11:00:00Z" }), node(b)] },
  root, chosen, 1), null);
assert.equal(batchCreate({ ...make(base), nodes: [node(root), node(a)] }, root, chosen, 1), null);
assert.equal(batchCreate(make(base, { stale: true }), root, chosen, 1), null);
assert.equal(batchCreate(make(base, { partial: true }), root, chosen, 1).members.length, 2);

// An earlier return never counts.
let p = batchProgress(batch, task);
assert.equal(p.returned, 0);
assert.equal(p.total, 2);
assert.equal(states(p), "未回,未回");
assert.equal(p.complete, false);

// Only a directed return to the direct parent counts. No summary is needed.
const noise = [ev(14, "回传", sub, a), ev(15, "回传", b, a), ev(16, "完成", b), ev(17, "消息", b, root)];
p = batchProgress(batch, make([...base, ...noise]));
assert.equal(p.returned, 0);
const replyA = ev(20, "回传", a, root), replyB = ev(25, "返回", b, root);
p = batchProgress(batch, make([...base, ...noise, replyA]));
assert.equal(states(p), "已回,未回");
assert.equal(p.items[0].event, replyA);
assert.equal(p.items[0].reason, "");
p = batchProgress(batch, make([...base, replyA, replyB]));
assert.equal(p.returned, 2);
assert.equal(p.complete, true);

// With the viewer's briefShared, a counted return says whether it had a summary.
const told = { ...replyB, text: "已整理结果" };
context.briefShared = (event, events) => {
  assert.ok(Array.isArray(events) && events.includes(event));
  return event.text;
};
p = batchProgress(batch, make([...base, replyA, told]));
assert.equal(p.items.map(i => i.state + i.reason).join(), "已回仅状态,已回含摘要");
assert.equal(p.complete, true);
context.briefShared = () => { throw new Error("synthetic"); };
assert.equal(batchProgress(batch, make([...base, replyA])).items[0].reason, "");
delete context.briefShared;

// Failures and interruptions are exceptions, never returns.
p = batchProgress(batch, make([...base, replyA, ev(25, "调用失败", b, root)]));
assert.equal(states(p), "已回,异常");
assert.equal(p.issues, 1);
assert.equal(p.complete, false);
p = batchProgress(batch, make([...base, ev(22, "中断", b)]));
assert.equal(p.items[1].state, "异常");
p = batchProgress(batch, { ...make(base), nodes: [root, a].map(x => node(x)).concat(node(b, { state: "失败" })) });
assert.equal(p.items[1].state, "异常");
// A return that reports a failed or interrupted subtask is never a success.
for (const text of ["子任务失败", "子任务中断", " 子任务失败：超时"]) {
  p = batchProgress(batch, make([...base, { ...replyA, text }, replyB]));
  assert.equal(states(p), "异常,已回");
  assert.equal(p.returned, 1);
  assert.equal(p.complete, false);
  assert.equal(batchCovers(batch, batchProgress(batch, task), "task-1", { ...replyA, text }, ""), false);
}
assert.equal(batchProgress(batch, make([...base, { ...replyA, text: "修好了子任务失败的问题" }])).items[0].state, "已回");
// Nor is a return from a branch whose node now reads failed or interrupted.
for (const state of ["失败", "中断"]) {
  p = batchProgress(batch, { ...make([...base, replyA, replyB]), nodes: [node(root), node(a, { state }), node(b)] });
  assert.equal(states(p), "异常,已回");
  assert.equal(p.items[0].reason, state);
  assert.equal(p.items[0].event, replyA);
  assert.equal(p.complete, false);
}

// Waiting for confirmation is its own state and clears once confirmed.
p = batchProgress(batch, make([...base, ev(15, "等待确认", b)]));
assert.equal(p.items[1].state, "等待确认");
assert.equal(p.pending, 1);
p = batchProgress(batch, make([...base, ev(15, "等待确认", b), ev(16, "已确认", b)]));
assert.equal(p.items[1].state, "未回");
// The branch's own states from before the assignment are ignored.
p = batchProgress(batch, make([ev(7, "等待确认", b), ...base]));
assert.equal(p.items[1].state, "未回");
assert.equal(p.pending, 0);
p = batchProgress(batch, make([ev(7, "失败", b), ev(8, "中断", b), ...base]));
assert.equal(p.items[1].state, "未回");
p = batchProgress(batch, make([ev(7, "等待确认", b), ...base, ev(15, "已确认", b), ev(16, "等待确认", b)]));
assert.equal(p.items[1].state, "等待确认");

// Ambiguity: repeated assignment, same instant, restarted node, trimmed window.
p = batchProgress(batch, make([...base, replyA, ev(30, "派工", root, a)]));
assert.equal(p.items[0].state, "待核对");
assert.equal(p.uncertain, 1);
p = batchProgress(batch, make([...base, ev(10, "回传", a, root)]));
assert.equal(p.items[0].state, "待核对");
p = batchProgress(batch, { ...make([...base, replyA]), nodes: [node(root), node(a, { start: "2026-01-01T11:00:00Z" }), node(b)] });
assert.equal(p.items[0].state, "待核对");
p = batchProgress(batch, make([replyA], { partial: true }));
assert.equal(states(p), "待核对,待核对");
assert.equal(p.review.length, 1);
p = batchProgress(batch, { ...make(base), nodes: [node(root), node(b)] });
assert.equal(p.items[0].state, "待核对");
// Repeated and duplicate assignments need a check even before any outcome.
p = batchProgress(batch, make([...base, ev(30, "派工", root, a)]));
assert.equal(states(p), "待核对,未回");
assert.match(p.items[0].reason, /之后又有派工/);
p = batchProgress(batch, make([...base, ev(10, "派工", root, a)]));
assert.equal(states(p), "待核对,未回");
assert.match(p.items[0].reason, /同一时间有重复派工/);
// An unanswered earlier assignment cannot be paired, with or without a return.
const twice = make([ev(8, "派工", root, a), ...base.slice(1)]);
const doubled = batchCreate(twice, root, picks(twice, root, [a]), 0);
p = batchProgress(doubled, twice);
assert.equal(p.items[0].state, "待核对");
assert.match(p.items[0].reason, /更早的派工未见回传/);
p = batchProgress(doubled, make([...twice.events, replyA]));
assert.equal(p.items[0].state, "待核对");
assert.equal(p.returned, 0);
// An answered earlier assignment leaves the anchored one readable.
const answered = make([ev(3, "派工", root, a), ...base]);
assert.equal(batchProgress(batchCreate(answered, root, picks(answered, root, [a]), 0), answered).items[0].state, "未回");

// A stale or clipped record never completes a batch.
p = batchProgress(batch, make([...base, replyA, replyB], { stale: true }));
assert.equal(p.returned, 2);
assert.equal(p.complete, false);
p = batchProgress(batch, make([...base, replyA, replyB], { partial: true }));
assert.equal(p.returned, 2);
assert.equal(p.complete, false);

// Later members never join. There is no manual mark, and none is ever counted.
const grown = make([...base, ev(18, "派工", root, late), ev(19, "回传", late, root)]);
grown.nodes.push(node(late));
assert.equal(batchProgress(batch, grown).total, 2);
const marked = batchCreate(task, root, chosen.map(x => ({ ...x, manual: true })), 0);
assert.equal(marked.members.some(m => "manual" in m), false);
p = batchProgress(marked, task);
assert.equal(p.returned, 0);
assert.equal(p.items.some(i => "manual" in i), false);
const source = fs.readFileSync(path.join(__dirname, "..", "ui", "batch.js"), "utf8") +
  fs.readFileSync(path.join(__dirname, "..", "ui", "batch.css"), "utf8");
assert.equal(/manual|手动/i.test(source), false);

// The draft offers every direct assignment but ticks only the open ones.
const ext = [...base, ev(11, "派工", root, c), ev(13, "回传", c, root)];
let offer = batchOffer(make(ext), root);
assert.equal(offer.map(r => r.path).join(), [a, b, c].join());
assert.equal(offer.map(r => r.on).join(), "true,true,false");
offer = batchOffer(make([...ext, ev(15, "等待确认", b)]), root);
assert.equal(offer[1].state, "等待确认");
assert.equal(offer[1].on, true);
assert.equal(batchOffer(make([...ext, ev(22, "失败", b)]), root)[1].on, false);
assert.equal(batchOffer(twice, root)[0].on, false);

// The same batch survives a switch to a namespaced overview.
const pre = s => s && "g0" + s;
const overview = {
  key: "task-1", prefix: "g0", nodes: task.nodes.map(n => ({ ...n, path: pre(n.path) })),
  events: [...base, replyA].map(e => ({ ...e, src: pre(e.src), dst: pre(e.dst) })),
};
p = batchProgress(batch, overview);
assert.equal(states(p), "已回,未回");
assert.equal(p.items[0].path, "g0" + a);

// covers: only ordinary, pairable returns of this batch.
const live = batchProgress(batch, task);
assert.equal(batchCovers(batch, live, "task-1", replyA, ""), true);
assert.equal(batchCovers(batch, live, "task-1", replyB, ""), true);
assert.equal(batchCovers(batch, live, "other", replyA, ""), false);
assert.equal(batchCovers(batch, live, "task-1", replyA, "g0"), false);
assert.equal(batchCovers(batch, live, "task-1", { ...replyA, src: "g0" + a, dst: "g0" + root }, "g0"), true);
assert.equal(batchCovers(batch, live, "task-1", ev(25, "调用失败", b, root), ""), false);
assert.equal(batchCovers(batch, live, "task-1", ev(25, "完成", b), ""), false);
assert.equal(batchCovers(batch, live, "task-1", ev(25, "回传", sub, a), ""), false);
assert.equal(batchCovers(batch, live, "task-1", ev(25, "回传", c, root), ""), false);
assert.equal(batchCovers(batch, live, "task-1", base[0], ""), false);
assert.equal(batchCovers(batch, null, "task-1", replyA, ""), false);
assert.equal(batchCovers(null, live, "task-1", replyA, ""), false);
const unsure = batchProgress(batch, make([...base, replyA, ev(30, "派工", root, a)]));
assert.equal(batchCovers(batch, unsure, "task-1", ev(35, "回传", a, root), ""), false);
// A clipped or stale record never suppresses an ordinary notice.
assert.equal(batchCovers(batch, batchProgress(batch, make(base, { partial: true })), "task-1", replyA, ""), false);
assert.equal(batchCovers(batch, batchProgress(batch, make(base, { stale: true })), "task-1", replyA, ""), false);

// Notices: one summary, exceptions and confirmations deduplicated.
const seen = new Set();
const types = events => batchNotices(seen, batchProgress(batch, make(events))).map(n => n.type).join();
assert.equal(types(base), "");
assert.equal(types([...base, ev(15, "等待确认", b)]), "pending");
assert.equal(types([...base, ev(15, "等待确认", b)]), "");
assert.equal(types([...base, ev(15, "等待确认", b), ev(22, "失败", b)]), "issue");
assert.equal(types([...base, ev(15, "等待确认", b), ev(22, "失败", b)]), "");
assert.equal(types([...base, replyA, replyB]), "done");
assert.equal(types([...base, replyA, replyB]), "");
assert.equal(types([...base, replyA]), "");
assert.equal(types([...base, replyA, replyB]), "");
// Nothing is reported or remembered from a clipped or stale record.
for (const flag of [{ partial: true }, { stale: true }]) {
  const quiet = new Set();
  const events = [...base, replyA, ev(15, "等待确认", b), ev(22, "失败", b)];
  assert.equal(batchNotices(quiet, batchProgress(batch, make(events, flag))).length, 0);
  assert.equal(batchNotices(quiet, batchProgress(batch, make([...base, replyA, replyB], flag))).length, 0);
  assert.equal(quiet.size, 0);
}

// The installed interface is fixed, and idle calls return at once.
const api = installBatch({ tasks: () => { taskCalls++; return []; }, locate() {}, jump() {} });
assert.equal(Object.keys(api).sort().join(), "covers,open,reset,suspend,sync");
api.sync();
api.suspend();
assert.equal(taskCalls, 0);
assert.equal(api.covers("task-1", replyA, ""), false);
assert.equal(api.open("/missing/root"), false);
api.reset();
assert.equal(button.hidden, true);

// The sheet itself, over the stand-in DOM.
let shownTasks = [make(ext)];
const ui = installBatch({ tasks: () => shownTasks, locate() {}, jump() {} });
const sheetNow = () => doc.body.children.filter(n => n.id === "batchSheet").at(-1);
const boxes = () => sheetNow().all().filter(n => n.tag === "input");
const lockNow = () => sheetNow().all().find(n => n.className === "batchPrimary");
const warned = () => sheetNow().all().some(n => n.className.includes("batchWarn") && n.textContent.includes("未锁定"));
const noticed = () => doc.body.children.some(n => n.id === "batchNotice");
const ticks = () => boxes().map(x => x.checked).join();

assert.equal(ui.open(root), true);
assert.equal(sheetNow().open, true);
assert.equal(ticks(), "true,true,false");
assert.equal(lockNow().textContent, "锁定这批 · 2");
assert.equal(sheetNow().all().some(n => /batchManual/.test(n.className) || /手动/.test(n.textContent)), false);

// A toggle keeps the same row, the same focus and only moves the count.
const lockBefore = lockNow(), boxB = boxes()[1];
boxB.focus();
boxB.checked = false;
boxB.onchange();
assert.equal(doc.activeElement, boxB);
assert.equal(boxes()[1], boxB);
assert.equal(lockNow(), lockBefore);
assert.equal(lockBefore.textContent, "锁定这批 · 1");
boxB.checked = true;
boxB.onchange();
assert.equal(lockBefore.textContent, "锁定这批 · 2");
assert.equal(lockBefore.disabled, false);
assert.equal(warned(), false);

// The record moved under the selection: nothing locks, the choice is refreshed.
shownTasks = [make([...ext, ev(30, "派工", root, b)])];
lockBefore.onclick();
assert.equal(button.hidden, true);
assert.equal(warned(), true);
assert.equal(ticks(), "true,false,false");
assert.equal(lockNow().textContent, "锁定这批 · 1");
assert.equal(doc.activeElement, lockNow());
shownTasks = [make(ext, { stale: true })];
lockNow().onclick();
assert.equal(button.hidden, true);
ui.reset();

// An unchanged, fresh selection locks exactly what was ticked.
shownTasks = [make(ext)];
ui.open(root);
lockNow().onclick();
assert.equal(button.hidden, false);
assert.equal(button.textContent, "已回 0/2");
sheetNow().close();
assert.equal(ui.covers("task-1", replyA, ""), true);
const next = { d: make([...ext, replyA]) };
assert.equal(ui.covers("task-1", replyA, "", next), true);
assert.equal(ui.covers("task-1", replyA, "", { ...next, partial:true }), false);
assert.equal(ui.covers("task-1", replyA, "", { d: make([...ext, ev(14,"派工",root,a), replyA]) }), false);
assert.equal(ui.covers("task-1", ev(18,"完成",c), "", next), false);
const incident = ev(18,"失败",a);
assert.equal(ui.covers("task-1", incident, "", {d:make([...ext, incident])}), true);
assert.equal(ui.covers("task-1", { ...replyA, text: "子任务中断" }, ""), false);
assert.equal(ui.open(a), true);                   // one batch per window: shows it instead
assert.equal(boxes().length, 2);                  // only the two tone switches, no draft rows
sheetNow().close();

// A clipped record: no completion, no alert, no suppression. Then a quiet baseline.
shownTasks = [make(ext, { partial: true })];
assert.equal(ui.covers("task-1", replyA, ""), false);
ui.sync();
assert.equal(button.textContent, "已回 0/2 · 待核对");
shownTasks = [make([...ext, replyA, replyB], { partial: true })];
ui.sync();
assert.equal(button.textContent, "已回 2/2 · 待核对");
assert.equal(noticed(), false);
shownTasks = [make([...ext, replyA, replyB])];
ui.sync();
assert.equal(button.textContent, "已回 2/2");
assert.equal(noticed(), false);
// After the baseline, a new exception on a full record is announced.
shownTasks = [make([...ext, replyA, replyB, ev(40, "中断", b)])];
ui.sync();
assert.equal(button.textContent, "已回 1/2 · 异常 1");
assert.equal(noticed(), true);
ui.reset();

// A draft never follows another task, and a new one starts from defaults.
shownTasks = [make(ext)];
ui.open(root);
boxes()[0].checked = false;
boxes()[0].onchange();
shownTasks = [{ ...make(ext), key: "task-2" }];
ui.sync();
assert.equal(sheetNow().open, false);
assert.equal(button.hidden, true);
shownTasks = [make(ext)];
ui.sync();
assert.equal(sheetNow().open, false);
ui.open(root);
assert.equal(ticks(), "true,true,false");
assert.equal(warned(), false);
ui.reset();
assert.equal(button.hidden, true);
console.log("batch ok");
