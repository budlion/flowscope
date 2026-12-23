const assert = require("node:assert/strict");
const {
  collectAttention,
  collectRetryClues,
  renderAttention,
} = require("../ui/attention.js");

const base = Date.parse("2026-12-23T10:00:00Z");
const iso = offsetSec => new Date(base + offsetSec * 1000).toISOString();

function makeTask(overrides = {}) {
  return {
    key: "k1",
    prefix: "",
    partial: false,
    stale: false,
    row: { id: "r1", title: "Demo Task", active: true, stale: false, truncated: false },
    nodes: [],
    events: [],
    ...overrides,
  };
}

// 1. Priority ordering: 等待确认 > 失败/中断, longest wait first within same rank.
{
  const evWaitLong = { time: iso(0), src: "/root/a", kind: "等待确认" };
  const evWaitShort = { time: iso(120), src: "/root/b", kind: "等待确认" };
  const evFailLong = { time: iso(30), src: "/root/c", kind: "失败" };
  const evIntShort = { time: iso(180), src: "/root/d", kind: "中断" };
  const task = makeTask({
    nodes: [
      { path: "/root/b", nick: "B-wait-short", state: "运行中", start: iso(0), last: iso(120) },
      { path: "/root/d", nick: "D-int-short", state: "中断", start: iso(0), last: iso(180) },
      { path: "/root/c", nick: "C-fail-long", state: "失败", start: iso(0), last: iso(30) },
      { path: "/root/a", nick: "A-wait-long", state: "等待确认", start: iso(0), last: iso(0) },
    ],
    events: [evWaitLong, evFailLong, evWaitShort, evIntShort],
  });
  const items = collectAttention([task], base + 300 * 1000);
  assert.deepEqual(items.map(i => i.path), ["/root/a", "/root/b", "/root/c", "/root/d"]);
  assert.deepEqual(items.map(i => i.kind), ["等待确认", "等待确认", "失败", "中断"]);
  assert.equal(items[0].event, evWaitLong);
  assert.equal(items[2].event, evFailLong);
}

// 2. Confirmed wait is cleared; stale/offline/partial tasks never false-report.
{
  const confirmed = makeTask({
    nodes: [{ path: "/root", nick: "主控", state: "运行中", start: iso(0), last: iso(60) }],
    events: [
      { time: iso(10), src: "/root", kind: "等待确认" },
      { time: iso(20), src: "/root", kind: "已确认" },
    ],
  });
  assert.equal(collectAttention([confirmed], base + 120 * 1000).length, 0);

  const staleTask = makeTask({
    stale: true,
    nodes: [{ path: "/root", nick: "主控", state: "等待确认", start: iso(0), last: iso(0) }],
    events: [{ time: iso(0), src: "/root", kind: "等待确认" }],
  });
  const partialTask = makeTask({
    partial: true,
    nodes: [{ path: "/root/a", nick: "A", state: "失败", start: iso(0), last: iso(0) }],
    events: [{ time: iso(0), src: "/root/a", kind: "失败" }],
  });
  const truncatedRowTask = makeTask({
    row: { id: "r2", title: "Trunc", truncated: true },
    nodes: [{ path: "/root/a", nick: "A", state: "失败", start: iso(0), last: iso(0) }],
  });
  assert.equal(collectAttention([staleTask, partialTask, truncatedRowTask], base + 120 * 1000).length, 0);
}

// 3. Consecutive failures: sequential short-window streak vs parallel calls & duplicate snapshots.
{
  // 4 sequential failures on /root -> claude within 3 minutes
  const seqNodes = [
    { path: "/root", nick: "主控", state: "运行中", start: iso(0), last: iso(200) },
    { path: "/root/c1", nick: "Claude", role: "cli:claude", state: "失败", start: iso(0), last: iso(20) },
    { path: "/root/c2", nick: "Claude", role: "cli:claude", state: "失败", start: iso(30), last: iso(50) },
    { path: "/root/c3", nick: "Claude", role: "cli:claude", state: "失败", start: iso(60), last: iso(80) },
    { path: "/root/c4", nick: "Claude", role: "cli:claude", state: "失败", start: iso(90), last: iso(110) },
    // Duplicate snapshot of c4 must not inflate count to 5
    { path: "/root/c4", nick: "Claude", role: "cli:claude", state: "失败", start: iso(90), last: iso(110) },
  ];
  const lastFailEvent = { time: iso(110), src: "/root/c4", dst: "/root", kind: "调用失败" };
  const seqEvents = [
    { time: iso(0), src: "/root", dst: "/root/c1", kind: "调用" },
    { time: iso(20), src: "/root/c1", dst: "/root", kind: "调用失败" },
    { time: iso(30), src: "/root", dst: "/root/c2", kind: "调用" },
    { time: iso(50), src: "/root/c2", dst: "/root", kind: "调用失败" },
    { time: iso(60), src: "/root", dst: "/root/c3", kind: "调用" },
    { time: iso(80), src: "/root/c3", dst: "/root", kind: "调用失败" },
    { time: iso(90), src: "/root", dst: "/root/c4", kind: "调用" },
    lastFailEvent,
  ];
  const taskWithTotal = makeTask({
    row: { id: "r1", title: "Seq", ops: { cost: 99, tokens: 999999 } },
    nodes: seqNodes,
    events: seqEvents,
  });
  const clues = collectRetryClues([taskWithTotal], base + 200 * 1000);
  assert.equal(clues.length, 1);
  assert.equal(clues[0].count, 4);
  assert.equal(clues[0].firstTime, base);
  assert.equal(clues[0].lastTime, base + 110 * 1000);
  assert.equal(clues[0].event, lastFailEvent);
  // Task/device total must never be attributed as retry usage.
  assert.equal(clues[0].usage, null);

  // Parallel same-name calls (overlapping intervals) must NOT be counted as retries.
  const parallelTask = makeTask({
    nodes: [
      { path: "/root", nick: "主控", state: "运行中", start: iso(0), last: iso(60) },
      { path: "/root/p1", nick: "Claude", role: "cli:claude", state: "失败", start: iso(0), last: iso(30) },
      { path: "/root/p2", nick: "Claude", role: "cli:claude", state: "失败", start: iso(5), last: iso(35) },
      { path: "/root/p3", nick: "Claude", role: "cli:claude", state: "失败", start: iso(10), last: iso(40) },
      { path: "/root/p4", nick: "Claude", role: "cli:claude", state: "失败", start: iso(15), last: iso(45) },
    ],
  });
  assert.equal(collectRetryClues([parallelTask], base + 120 * 1000).length, 0);

  // Gaps beyond short window must not merge into one streak.
  const sparseTask = makeTask({
    nodes: [
      { path: "/root", nick: "主控", state: "运行中", start: iso(0), last: iso(2000) },
      { path: "/root/s1", nick: "Claude", role: "cli:claude", state: "失败", start: iso(0), last: iso(10) },
      { path: "/root/s2", nick: "Claude", role: "cli:claude", state: "失败", start: iso(600), last: iso(610) },
      { path: "/root/s3", nick: "Claude", role: "cli:claude", state: "失败", start: iso(1200), last: iso(1210) },
    ],
  });
  assert.equal(collectRetryClues([sparseTask], base + 2000 * 1000).length, 0);

  // Stale or partial tasks must not report retry clues.
  assert.equal(collectRetryClues([{ ...taskWithTotal, stale: true }], base + 200 * 1000).length, 0);
  assert.equal(collectRetryClues([{ ...taskWithTotal, partial: true }], base + 200 * 1000).length, 0);
}

// 4. Even an isolated parent may be doing other work. Only call-level totals qualify.
{
  const baseNodes = [
    { path: "/root", nick: "主控", state: "运行中", start: iso(0), last: iso(120) },
    { path: "/root/c1", nick: "Codex", role: "cli:codex", state: "失败", start: iso(10), last: iso(20) },
    { path: "/root/c2", nick: "Codex", role: "cli:codex", state: "失败", start: iso(30), last: iso(40) },
    { path: "/root/c3", nick: "Codex", role: "cli:codex", state: "失败", start: iso(50), last: iso(60) },
  ];
  const isolatedEvents = [
    { time: iso(5), src: "/root", kind: "进展", usage: { total: 1000, cumulative: true, unit: "tokens" } },
    { time: iso(65), src: "/root", kind: "进展", usage: { total: 2600, cumulative: true, unit: "tokens" } },
  ];
  const isolated = collectRetryClues([makeTask({ nodes: baseNodes, events: isolatedEvents })], base + 120 * 1000);
  assert.equal(isolated.length, 1);
  assert.equal(isolated[0].usage, null);
  const direct = baseNodes.slice(1).map(n => ({
    time:n.last, src:n.path, dst:"/root", kind:"调用失败",
    usage:{ scope:"call", unit:"tokens", tokens:120 },
  }));
  const measure = events => collectRetryClues([makeTask({ nodes:baseNodes, events })], base + 120000)[0].usage;
  assert.deepEqual(measure(direct), {delta:360, unit:"tokens", basis:"per-call"});
  assert.equal(measure(direct.slice(1)), null);
  assert.equal(measure([...direct, direct[0]]), null);
  assert.equal(measure(direct.map(e => ({ ...e, usage:{ ...e.usage, scope:"task" } }))), null);
  assert.equal(collectRetryClues([makeTask({ nodes:baseNodes, events:direct })], base + 45000).length, 0);

  // Adding a concurrent sibling under /root invalidates window attribution.
  const withSibling = makeTask({
    nodes: [
      ...baseNodes,
      { path: "/root/other", nick: "Other", role: "cli:claude", state: "已返回", start: iso(15), last: iso(55) },
    ],
    events: isolatedEvents,
  });
  const unattributed = collectRetryClues([withSibling], base + 120 * 1000);
  assert.equal(unattributed.length, 1);
  assert.equal(unattributed[0].usage, null);

  // Device/task scoped usage must never be attributed.
  const deviceScoped = makeTask({
    nodes: baseNodes,
    events: [
      { time: iso(5), src: "/root", kind: "进展", usage: { total: 1000, cumulative: true, scope: "device" } },
      { time: iso(65), src: "/root", kind: "进展", usage: { total: 5000, cumulative: true, scope: "device" } },
    ],
  });
  assert.equal(collectRetryClues([deviceScoped], base + 120 * 1000)[0].usage, null);
}

// 5. DOM rendering: empty no-op, max 2 collapsed + expand all, textContent safety, locate & jump callbacks.
{
  function makeMockDoc() {
    class MockEl {
      constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.className = "";
        this.children = [];
        this.parentNode = null;
        this.attrs = {};
        this._text = "";
        this.ownerDocument = doc;
      }
      get textContent() {
        return this._text + this.children.map(c => c.textContent).join("");
      }
      set textContent(v) {
        this._text = String(v);
        this.children = [];
      }
      setAttribute(k, v) { this.attrs[k] = String(v); }
      getAttribute(k) { return this.attrs[k]; }
      append(...nodes) {
        for (const n of nodes) {
          n.parentNode = this;
          this.children.push(n);
        }
      }
      replaceWith(next) {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) {
          next.parentNode = this.parentNode;
          this.parentNode.children[idx] = next;
        }
      }
      findAll(pred, out = []) {
        if (pred(this)) out.push(this);
        for (const c of this.children) c.findAll(pred, out);
        return out;
      }
    }
    const doc = { createElement: tag => new MockEl(tag) };
    return doc;
  }

  const doc = makeMockDoc();
  const emptyContainer = doc.createElement("div");
  assert.equal(renderAttention(emptyContainer, [makeTask()], {}, base), false);
  assert.equal(emptyContainer.children.length, 0);

  const container = doc.createElement("div");
  const located = [];
  const jumped = [];
  const controls = {
    locate: p => located.push(p),
    jump: e => jumped.push(e),
  };
  const ev1 = { time: iso(0), src: "/root/a", kind: "等待确认" };
  const ev2 = { time: iso(10), src: "/root/b", kind: "失败" };
  const ev3 = { time: iso(20), src: "/root/c", kind: "中断" };
  const task = makeTask({
    nodes: [
      { path: "/root/a", nick: "<b>Alpha</b>", state: "等待确认", start: iso(0), last: iso(0) },
      { path: "/root/b", nick: "Beta", state: "失败", start: iso(0), last: iso(10) },
      { path: "/root/c", nick: "Gamma", state: "中断", start: iso(0), last: iso(20) },
    ],
    events: [ev1, ev2, ev3],
  });

  assert.equal(renderAttention(container, [task], controls, base + 120 * 1000), true);
  // Default collapsed: max 2 cards
  assert.equal(container.findAll(el => el.className.includes("attentionCard")).length, 2);
  // Raw HTML stays literal textContent
  assert(container.textContent.includes("<b>Alpha</b>"));

  // Click expand all -> 3 cards
  const toggle = container.findAll(el => el.className === "attentionToggle")[0];
  assert(toggle);
  toggle.onclick();
  assert.equal(container.findAll(el => el.className.includes("attentionCard")).length, 3);

  // Trigger locate and jump on first card
  const firstCard = container.findAll(el => el.className.includes("attentionCard"))[0];
  const buttons = firstCard.findAll(el => el.className === "attentionBtn");
  buttons[0].onclick();
  buttons[1].onclick();
  assert.deepEqual(located, ["/root/a"]);
  assert.deepEqual(jumped, [ev1]);
}

console.log("Attention priority, stale/partial suppression, sequential retry clues, usage attribution and DOM rendering OK");
