// Synthetic CLI status and session evidence, independent of the DOM.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const sandbox = new Function(fs.readFileSync("ui/graph.js","utf8") +
  ";return {indexEvents,callObservation,callDescription}")();
const events = [
  { time: "2026-12-23T07:00:00Z", src: "/root", dst: "/root/ag-1", kind: "调用", text: "调用" },
  { time: "2026-12-23T07:00:10Z", src: "/root/ag-1", dst: "/root", kind: "返回", text: "返回" },
  { time: "2026-12-23T07:01:00Z", src: "/root", dst: "/root/cl-1", kind: "调用", text: "调用" },
  { time: "2026-12-23T07:01:15Z", src: "/root/cl-1", dst: "/root", kind: "返回", text: "返回" },
  { time: "2026-12-23T07:02:00Z", src: "/root", dst: "/root/cl-2", kind: "调用", text: "调用" },
  { time: "2026-12-23T07:02:05Z", src: "/root/cl-2", dst: "", kind: "进展", text: "摘要 · 核验接口" },
  { time: "2026-12-23T07:02:20Z", src: "/root/cl-2", dst: "/root", kind: "返回", text: "返回" },
  { time: "2026-12-23T07:03:00Z", src: "/root", dst: "/root/cl-3", kind: "调用", text: "调用" },
  { time: "2026-12-23T07:03:12Z", src: "/root/cl-3", dst: "/root", kind: "调用失败", text: "调用失败" },
  { time: "2026-12-23T07:04:12Z", src: "/root/cl-4", dst: "/root", kind: "返回", text: "返回" },
];
const idx = sandbox.indexEvents(events);

// Filtered Antigravity call that received response.
const agNode = { path: "/root/ag-1", role: "cli:antigravity", state: "已返回", trace: "filtered" };
const agObs = sandbox.callObservation(agNode, idx, events.length, true);
const agDesc = sandbox.callDescription(agObs, true);
assert.equal(agObs.status, "已返回");
assert.equal(agObs.linked, false);
assert.equal(agObs.runtime, "antigravity");
assert.equal(agDesc.response, "已收到返回");
assert.equal(agDesc.association, "未关联子会话");
assert.match(agDesc.detail, /Antigravity/);
assert.match(agDesc.detail, /单独开启/);

// Filtered non-Antigravity call should not blame Antigravity.
const clFiltered = sandbox.callDescription(
  { status: "已返回", linked: false, reason: "filtered", runtime: "claude", request: events[2], result: events[3] },
  true,
);
assert.equal(clFiltered.response, "已收到返回");
assert.equal(clFiltered.association, "未关联子会话");
assert.doesNotMatch(clFiltered.detail, /Antigravity/);
assert.match(clFiltered.detail, /Claude Code/);

// Interval gap with both request and return.
const clIntNode = { path: "/root/cl-1", role: "cli:claude", state: "已返回", trace: "interval" };
const clIntObs = sandbox.callObservation(clIntNode, idx, events.length, true);
const clIntDesc = sandbox.callDescription(clIntObs, true);
assert.equal(clIntDesc.response, "已收到返回");
assert.equal(clIntDesc.association, "未关联子会话");
assert.match(clIntDesc.detail, /核对调用时段/);

// Interval gap missing request event in excerpt.
const clGapNode = { path: "/root/cl-4", role: "cli:claude", state: "已返回", trace: "interval" };
const clGapObs = sandbox.callObservation(clGapNode, idx, events.length, true);
const clGapDesc = sandbox.callDescription(clGapObs, true);
assert.equal(clGapDesc.response, "已收到返回");
assert.equal(clGapDesc.association, "未关联子会话");
assert.match(clGapDesc.detail, /核对调用时段/);
assert.match(clGapDesc.detail, /缺少请求事件/);

// Failed unlinked call must show failure status separately, never "仅返回结果".
const failNode = { path: "/root/cl-3", role: "cli:claude", state: "失败", trace: "no-id" };
const failDesc = sandbox.callDescription(sandbox.callObservation(failNode, idx, events.length, true), true);
assert.equal(failDesc.response, "调用失败");
assert.equal(failDesc.association, "未关联子会话");
assert.doesNotMatch(failDesc.label, /仅返回结果/);

// Replay prefix safety: never reveal future response, future link, or live trace reason.
const linkedNode = { path: "/root/cl-2", role: "cli-linked:claude", state: "已返回", trace: "explicit" };
// At end=5: only "调用" at index 4 is visible; child local at index 5 and "返回" at index 6 are future.
const beforeChild = sandbox.callObservation(linkedNode, idx, 5, false);
const beforeChildDesc = sandbox.callDescription(beforeChild, false);
assert.equal(beforeChild.status, "已请求");
assert.equal(beforeChild.linked, false);
assert.equal(beforeChild.reason, "");
assert.equal(beforeChildDesc.response, "未见返回");
assert.equal(beforeChildDesc.association, "未关联子会话");
assert.doesNotMatch(beforeChildDesc.detail, /启动参数/);

// At end=6: child local event at index 5 is visible, but return at index 6 is still future.
const midReplay = sandbox.callObservation(linkedNode, idx, 6, false);
const midReplayDesc = sandbox.callDescription(midReplay, false);
assert.equal(midReplay.linked, true);
assert.equal(midReplay.status, "已请求");
assert.equal(midReplayDesc.response, "未见返回");
assert.equal(midReplayDesc.association, "已关联子会话");
assert.match(midReplayDesc.detail, /尚未见返回/);

// Even for agNode (live trace: "filtered", state: "已返回"), replay at end=1 leaks nothing future.
const agEarly = sandbox.callObservation(agNode, idx, 1, false);
const agEarlyDesc = sandbox.callDescription(agEarly, false);
assert.equal(agEarly.status, "已请求");
assert.equal(agEarly.reason, "");
assert.equal(agEarlyDesc.response, "未见返回");
assert.doesNotMatch(agEarlyDesc.detail, /Antigravity|可选采集/);
// Defense in depth: passing a live obs into callDescription(..., false) must still not leak reason.
const guarded = sandbox.callDescription(agObs, false);
assert.doesNotMatch(guarded.detail, /Antigravity|可选采集/);
