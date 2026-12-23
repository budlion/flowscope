// Priority attention and short-window consecutive failure clues for the review sheet.
// Pure functions stay deterministic and side-effect-free for synthetic Node tests.

const ATTENTION_DEFAULT_MIN_STREAK = 3;
const ATTENTION_DEFAULT_GAP_MS = 5 * 60 * 1000;
const ATTENTION_DEFAULT_SPAN_MS = 15 * 60 * 1000;
const attentionExpandedState = new WeakMap();

function parseAttentionTime(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value === "string" && value) return Date.parse(value);
  return NaN;
}

function attentionCliKey(role) {
  if (typeof cliRole === "function") return cliRole(role);
  if (typeof role !== "string" || !role.startsWith("cli")) return "";
  const match = /^cli(?:-linked)?:([a-z]+)$/.exec(role);
  return match ? match[1] : "";
}

function attentionToolLabel(tool) {
  if (typeof harnessName === "function") return harnessName(tool);
  return tool || "工具";
}

function attentionNodeLabel(node, fallbackPath) {
  if (node?.nick) return String(node.nick);
  const path = node?.path || fallbackPath || "";
  if (typeof name === "function" && path) return String(name(path));
  const seg = path.slice(path.lastIndexOf("/") + 1);
  return seg || "Agent";
}

function attentionClock(ts) {
  if (!Number.isFinite(ts)) return "";
  if (typeof clock === "function") return String(clock(ts));
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, "0");
  return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}

function attentionWaitText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return "不足 1 分钟";
  const min = Math.floor(sec / 60);
  if (min < 60) return min + " 分钟";
  const hr = Math.floor(min / 60);
  const rem = min % 60;
  return rem ? hr + " 小时 " + rem + " 分钟" : hr + " 小时";
}

function attentionParentPath(path) {
  if (typeof path !== "string") return "";
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

function isTaskUnreliable(task) {
  return !task || !!(task.stale || task.row?.stale || task.partial || task.row?.truncated);
}

function eventsUntil(events, cutoff) {
  if (!Array.isArray(events)) return [];
  if (!Number.isFinite(cutoff)) return events.slice();
  return events.filter(e => {
    if (!e) return false;
    const t = parseAttentionTime(e.time);
    return Number.isFinite(t) && t <= cutoff;
  });
}

function dedupeNodes(nodes) {
  const byPath = new Map();
  for (const n of nodes || []) {
    if (n && typeof n.path === "string" && n.path) byPath.set(n.path, n);
  }
  return [...byPath.values()];
}

function isFailureKind(kind) {
  return kind === "失败" || kind === "调用失败";
}

function isInterruptKind(kind) {
  return kind === "中断" || kind === "调用中断";
}

function collectAttention(tasks, until) {
  const cutoff = Number.isFinite(parseAttentionTime(until)) ? parseAttentionTime(until) : Date.now();
  const items = [];
  for (const task of tasks || []) {
    if (isTaskUnreliable(task)) continue;
    const visible = eventsUntil(task.events, cutoff);
    const byPath = new Map();
    const touch = path => {
      let info = byPath.get(path);
      if (!info) {
        info = { confirms: [], lastFailure: null, lastEvent: null };
        byPath.set(path, info);
      }
      return info;
    };
    for (const e of visible) {
      if (!e.src) continue;
      const info = touch(e.src);
      info.lastEvent = e;
      if (e.kind === "等待确认") info.confirms.push(e);
      else if (e.kind === "已确认") info.confirms.shift();
      else if (e.kind === "完成" || isFailureKind(e.kind) || isInterruptKind(e.kind)) {
        info.confirms.length = 0;
      }
      if (isFailureKind(e.kind) || isInterruptKind(e.kind)) info.lastFailure = e;
    }
    const taskKey = String(task.key || task.row?.id || "");
    const taskTitle = String(task.row?.title || "");
    for (const node of dedupeNodes(task.nodes)) {
      if (node.state === "待同步" || node.state === "未知") continue;
      const info = byPath.get(node.path);
      const openConfirms = info?.confirms || [];
      const waiting = node.state === "等待确认" || (openConfirms.length > 0 && node.state === "运行中");
      if (waiting) {
        const first = openConfirms[0] || null;
        const replay = openConfirms[openConfirms.length - 1] || info?.lastEvent || null;
        const since = parseAttentionTime(first?.time ?? node.last ?? node.start);
        items.push({
          rank: 0,
          kind: "等待确认",
          since,
          waitMs: Number.isFinite(since) ? Math.max(0, cutoff - since) : -1,
          taskKey,
          taskTitle,
          node,
          path: node.path,
          label: attentionNodeLabel(node),
          event: replay,
        });
        continue;
      }
      if (isFailureKind(node.state) || isInterruptKind(node.state)) {
        const kind = isFailureKind(node.state) ? "失败" : "中断";
        const replay = info?.lastFailure || info?.lastEvent || null;
        const since = parseAttentionTime(replay?.time ?? node.last ?? node.start);
        items.push({
          rank: 1,
          kind,
          since,
          waitMs: Number.isFinite(since) ? Math.max(0, cutoff - since) : -1,
          taskKey,
          taskTitle,
          node,
          path: node.path,
          label: attentionNodeLabel(node),
          event: replay,
        });
      }
    }
  }
  return items.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const aValid = Number.isFinite(a.since);
    const bValid = Number.isFinite(b.since);
    if (aValid !== bValid) return aValid ? -1 : 1;
    if (aValid && a.since !== b.since) return a.since - b.since;
    return a.taskKey.localeCompare(b.taskKey) || a.path.localeCompare(b.path);
  });
}

// A branch can have other work in flight even when no sibling is visible.
// Require one explicit final usage reading per failed call. Parent counters,
// context occupancy and quota snapshots are never attributed to retries.
function attributableUsageDelta(streakCalls, events) {
  const calls = new Map(streakCalls.map(call => [call.path, call]));
  const observed = new Set();
  let delta = 0;
  for (const e of events) {
    const call = calls.get(e.src);
    if (!call || !e.usage || !isFailureKind(e.kind) || parseAttentionTime(e.time) !== call.endMs) continue;
    const { scope, unit, tokens, cumulative } = e.usage;
    if (scope !== "call" || unit !== "tokens" || cumulative || observed.has(e.src) ||
        !Number.isSafeInteger(tokens) || tokens < 0) return null;
    observed.add(e.src);
    delta += tokens;
  }
  return observed.size === calls.size && delta && Number.isSafeInteger(delta)
    ? { delta, unit: "tokens", basis: "per-call" } : null;
}

function collectRetryClues(tasks, until, options = {}) {
  const cutoff = Number.isFinite(parseAttentionTime(until)) ? parseAttentionTime(until) : Date.now();
  const minCount = Number.isInteger(options.minCount) && options.minCount >= 2
    ? options.minCount
    : ATTENTION_DEFAULT_MIN_STREAK;
  const maxGapMs = Number.isFinite(options.maxGapMs) && options.maxGapMs > 0
    ? options.maxGapMs
    : ATTENTION_DEFAULT_GAP_MS;
  const maxSpanMs = Number.isFinite(options.maxSpanMs) && options.maxSpanMs > 0
    ? options.maxSpanMs
    : ATTENTION_DEFAULT_SPAN_MS;

  const clues = [];
  for (const task of tasks || []) {
    if (isTaskUnreliable(task)) continue;
    const visible = eventsUntil(task.events, cutoff);
    const reqByPath = new Map();
    const resByPath = new Map();
    for (const e of visible) {
      if (e.kind === "调用" && e.dst && e.src === attentionParentPath(e.dst)) {
        if (!reqByPath.has(e.dst)) reqByPath.set(e.dst, e);
      }
      if (e.src && ["返回", "调用失败", "调用中断", "失败", "中断", "完成"].includes(e.kind)) {
        resByPath.set(e.src, e);
      }
    }
    const nodes = dedupeNodes(task.nodes);
    const nodeByPath = new Map(nodes.map(n => [n.path, n]));
    const groups = new Map();
    for (const node of nodes) {
      const tool = attentionCliKey(node.role);
      if (!tool) continue;
      const parentPath = attentionParentPath(node.path);
      if (!parentPath) continue;
      const req = reqByPath.get(node.path) || null;
      const res = resByPath.get(node.path) || null;
      const startMs = parseAttentionTime(req?.time ?? node.start);
      const endMs = parseAttentionTime(res?.time ?? node.last ?? node.start);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs || endMs > cutoff) continue;
      const isFailure = isFailureKind(node.state);
      const key = parentPath + "|" + tool;
      let list = groups.get(key);
      if (!list) {
        list = [];
        groups.set(key, list);
      }
      list.push({
        path: node.path,
        parentPath,
        tool,
        startMs,
        endMs,
        isFailure,
        event: res || req || null,
      });
    }

    const taskKey = String(task.key || task.row?.id || "");
    const taskTitle = String(task.row?.title || "");
    for (const list of groups.values()) {
      list.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.path.localeCompare(b.path));
      let chain = [];
      let waveEndMs = -Infinity;
      const chains = [];
      const flush = () => {
        if (chain.length >= minCount) chains.push(chain.slice());
        chain = [];
        waveEndMs = -Infinity;
      };
      for (const call of list) {
        if (!call.isFailure) {
          flush();
          continue;
        }
        if (!chain.length) {
          chain = [call];
          waveEndMs = call.endMs;
          continue;
        }
        const prev = chain[chain.length - 1];
        const sequential = call.startMs >= waveEndMs &&
          (waveEndMs > prev.startMs || call.startMs > waveEndMs);
        if (!sequential) {
          // Parallel invocation or duplicate timestamp snapshot: never count as a retry.
          waveEndMs = Math.max(waveEndMs, call.endMs);
          continue;
        }
        if (call.startMs - prev.endMs > maxGapMs) {
          flush();
          chain = [call];
          waveEndMs = call.endMs;
          continue;
        }
        chain.push(call);
        waveEndMs = call.endMs;
        while (chain.length > 1 && chain[chain.length - 1].endMs - chain[0].startMs > maxSpanMs) {
          chain.shift();
        }
      }
      flush();
      if (!chains.length) continue;
      const latest = chains[chains.length - 1];
      const last = latest[latest.length - 1];
      const parentNode = nodeByPath.get(last.parentPath);
      const replay = [...latest].reverse().find(c => c.event)?.event || null;
      const usage = attributableUsageDelta(latest, visible);
      clues.push({
        taskKey,
        taskTitle,
        parentPath: last.parentPath,
        parentLabel: attentionNodeLabel(parentNode, last.parentPath),
        tool: last.tool,
        toolLabel: attentionToolLabel(last.tool),
        count: latest.length,
        firstTime: latest[0].startMs,
        lastTime: last.endMs,
        lastPath: last.path,
        paths: latest.map(c => c.path),
        event: replay,
        usage,
      });
    }
  }
  return clues.sort((a, b) => b.lastTime - a.lastTime || b.count - a.count);
}

function formatUsageDelta(usage) {
  if (!usage || !Number.isFinite(usage.delta)) return "仅失败事实";
  const value = Math.round(usage.delta).toLocaleString("en-US");
  return "窗口用量差 +" + value + " " + usage.unit;
}

function renderAttention(container, tasks, controls, until) {
  if (!container) return false;
  const items = collectAttention(tasks, until);
  const clues = collectRetryClues(tasks, until);
  if (!items.length && !clues.length) {
    attentionExpandedState.delete(container);
    return false;
  }

  const doc = container.ownerDocument || (typeof document !== "undefined" ? document : null);
  if (!doc) return false;
  const multiTask = Array.isArray(tasks) && tasks.length > 1;

  function buildPanel() {
    const panel = doc.createElement("section");
    panel.className = "attentionPanel";
    panel.setAttribute("aria-label", "需要关注");

    if (items.length) {
      const expanded = items.length > 2 && !!attentionExpandedState.get(container);
      const visible = expanded ? items : items.slice(0, 2);

      const head = doc.createElement("div");
      head.className = "attentionHead";
      const title = doc.createElement("span");
      title.className = "attentionTitle";
      title.textContent = "优先关注 · " + items.length;
      head.append(title);

      if (items.length > 2) {
        const toggle = doc.createElement("button");
        toggle.type = "button";
        toggle.className = "attentionToggle";
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.textContent = expanded ? "收起" : "展开全部（" + items.length + "）";
        toggle.onclick = () => {
          attentionExpandedState.set(container, !expanded);
          const next = buildPanel();
          if (typeof panel.replaceWith === "function") panel.replaceWith(next);
          else if (panel.parentNode) panel.parentNode.replaceChild(next, panel);
        };
        head.append(toggle);
      }
      panel.append(head);

      const list = doc.createElement("div");
      list.className = "attentionList";
      for (const item of visible) {
        const card = doc.createElement("div");
        card.className = "attentionCard " + (item.rank === 0 ? "is-waiting" : "is-danger");

        const main = doc.createElement("button");
        main.type = "button";
        main.className = "attentionMain";
        main.onclick = () => controls?.locate?.(item.path);

        const badge = doc.createElement("span");
        badge.className = "attentionBadge";
        badge.textContent = item.kind;

        const copy = doc.createElement("span");
        copy.className = "attentionCopy";
        const nameEl = doc.createElement("strong");
        nameEl.className = "attentionName";
        nameEl.textContent = item.label;

        const parts = [];
        if (multiTask && item.taskTitle) parts.push(item.taskTitle);
        const wait = attentionWaitText(item.waitMs);
        if (wait) parts.push("已等 " + wait);
        const stamp = attentionClock(item.since);
        if (stamp) parts.push(stamp);

        const meta = doc.createElement("span");
        meta.className = "attentionMeta";
        meta.textContent = parts.join(" · ");

        copy.append(nameEl, meta);
        main.append(badge, copy);

        const actions = doc.createElement("div");
        actions.className = "attentionActions";

        const locateBtn = doc.createElement("button");
        locateBtn.type = "button";
        locateBtn.className = "attentionBtn";
        locateBtn.textContent = "定位";
        locateBtn.setAttribute("aria-label", "定位 " + item.label);
        locateBtn.onclick = () => controls?.locate?.(item.path);
        actions.append(locateBtn);

        if (item.event) {
          const replayBtn = doc.createElement("button");
          replayBtn.type = "button";
          replayBtn.className = "attentionBtn";
          replayBtn.textContent = "回放";
          replayBtn.setAttribute("aria-label", "回放 " + item.label);
          replayBtn.onclick = () => controls?.jump?.(item.event);
          actions.append(replayBtn);
        }

        card.append(main, actions);
        list.append(card);
      }
      panel.append(list);
    }

    if (clues.length) {
      const head = doc.createElement("div");
      head.className = "attentionHead" + (items.length ? " attentionSubHead" : "");
      const title = doc.createElement("span");
      title.className = "attentionTitle";
      title.textContent = "短窗口连续失败 · 重试线索";
      head.append(title);
      panel.append(head);

      const list = doc.createElement("div");
      list.className = "attentionList";
      for (const clue of clues) {
        const card = doc.createElement("div");
        card.className = "attentionCard is-clue";

        const main = doc.createElement("button");
        main.type = "button";
        main.className = "attentionMain";
        main.onclick = () => controls?.locate?.(clue.lastPath);

        const badge = doc.createElement("span");
        badge.className = "attentionBadge";
        badge.textContent = "重试线索";

        const copy = doc.createElement("span");
        copy.className = "attentionCopy";
        const nameEl = doc.createElement("strong");
        nameEl.className = "attentionName";
        nameEl.textContent = clue.parentLabel + " · " + clue.toolLabel + " 连续失败 " + clue.count + " 次";

        const parts = [];
        if (multiTask && clue.taskTitle) parts.push(clue.taskTitle);
        parts.push(attentionClock(clue.firstTime) + "–" + attentionClock(clue.lastTime));
        parts.push(formatUsageDelta(clue.usage));

        const meta = doc.createElement("span");
        meta.className = "attentionMeta";
        meta.textContent = parts.join(" · ");

        copy.append(nameEl, meta);
        main.append(badge, copy);

        const actions = doc.createElement("div");
        actions.className = "attentionActions";

        if (clue.event) {
          const replayBtn = doc.createElement("button");
          replayBtn.type = "button";
          replayBtn.className = "attentionBtn";
          replayBtn.textContent = "回放";
          replayBtn.setAttribute("aria-label", "回放 " + clue.toolLabel + " 连续失败");
          replayBtn.onclick = () => controls?.jump?.(clue.event);
          actions.append(replayBtn);
        }

        const locateBtn = doc.createElement("button");
        locateBtn.type = "button";
        locateBtn.className = "attentionBtn";
        locateBtn.textContent = "定位";
        locateBtn.setAttribute("aria-label", "定位 " + clue.toolLabel);
        locateBtn.onclick = () => controls?.locate?.(clue.lastPath);
        actions.append(locateBtn);

        card.append(main, actions);
        list.append(card);
      }
      panel.append(list);
    }

    return panel;
  }

  container.append(buildPanel());
  return true;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    collectAttention,
    collectRetryClues,
    attributableUsageDelta,
    renderAttention,
  };
}
