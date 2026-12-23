// A batch is a window-local reading aid over observed handoffs. It never
// dispatches, authorizes or stores anything, and it is gone after a reload.
const batchReturns = ["回传", "返回"], batchFailures = ["调用失败", "调用中断"];
const batchOpen = ["未回", "等待确认"];

// A return that reports a failed or interrupted subtask is not a delivery.
function batchFailedText(event) {
  const hit = /^子任务(失败|中断)/.exec(String(event?.text ?? "").trim());
  return hit ? hit[0] : "";
}

// Whether a counted return carried a summary, when the viewer can tell.
function batchBrief(event, events) {
  if (typeof briefShared !== "function") return "";
  try { return briefShared(event, events) ? "含摘要" : "仅状态"; } catch { return ""; }
}

// Direct children that the parent explicitly dispatched or called.
function batchCandidates(task, parent) {
  const found = new Map();
  for (const node of task.nodes)
    if (node.path.slice(0, node.path.lastIndexOf("/")) === parent)
      found.set(node.path, { path: node.path, node, assign: null });
  for (const e of task.events) {
    if (e.kind !== "派工" && e.kind !== "调用") continue;
    const item = found.get(e.dst), time = Date.parse(e.time);
    if (!item || e.src !== parent || !Number.isFinite(time)) continue;
    if (item.assign && time < Date.parse(item.assign.time)) continue;
    item.assign = e;
  }
  return [...found.values()].filter(item => item.assign);
}

// The exact identity a selection is made against: path, start and assignment.
function batchPick(c) {
  return { path: c.path, start: c.node.start ?? null, anchor: Date.parse(c.assign.time) };
}

// Members keep a prefix-free path, the node's start and the assignment time,
// so an overview switch keeps the batch and an earlier return never counts.
// Every pick must still match the fresh record exactly, or nothing is locked.
function batchCreate(task, parent, picks, now) {
  if (!task || task.stale || !Array.isArray(picks) || !picks.length) return null;
  const prefix = task.prefix || "";
  const known = new Map(batchCandidates(task, parent).map(c => [c.path, c]));
  const members = [];
  for (const pick of picks) {
    const c = known.get(pick?.path);
    if (!c) return null;
    const exact = batchPick(c), rel = c.path.slice(prefix.length);
    if (exact.start !== (pick.start ?? null) || exact.anchor !== pick.anchor) return null;
    if (members.some(m => m.rel === rel)) return null;
    members.push({
      rel, start: exact.start, anchor: exact.anchor,
      nick: typeof c.node.nick === "string" ? c.node.nick : "",
    });
  }
  return { taskKey: task.key, parent: parent.slice(prefix.length), members, created: now };
}

// Only a 回传/返回 addressed to the direct parent after the anchored
// assignment counts. A child's own 完成 is not a delivery to its caller.
function batchProgress(batch, task) {
  const prefix = task.prefix || "", parent = prefix + batch.parent;
  const nodes = new Map(task.nodes.map(n => [n.path, n]));
  const lanes = new Map();
  for (const m of batch.members) lanes.set(prefix + m.rel, {
    m, anchors: 0, later: 0, priorSend: -Infinity, priorReply: -Infinity, same: false,
    outcome: null, outcomeTime: -Infinity, pending: 0, pendingEvent: null,
  });
  for (const e of task.events) {
    const send = e.kind === "派工" || e.kind === "调用";
    const lane = lanes.get(send ? e.dst : e.src);
    if (!lane) continue;
    const time = Date.parse(e.time), anchor = lane.m.anchor;
    if (send) {
      if (e.src !== parent || !Number.isFinite(time)) continue;
      if (time === anchor) lane.anchors++;
      else if (time > anchor) lane.later++;
      else lane.priorSend = Math.max(lane.priorSend, time);
      continue;
    }
    const directed = e.dst === parent &&
      (batchReturns.includes(e.kind) || batchFailures.includes(e.kind));
    const own = !e.dst && ["等待确认", "已确认", "完成", "失败", "中断"].includes(e.kind);
    if (!directed && !own) continue;
    if (!Number.isFinite(time)) { if (directed) lane.same = true; continue; }
    if (own) {
      // The branch's own states from before this assignment belong to earlier work.
      if (time < anchor) continue;
      if (e.kind === "等待确认") { lane.pending++; lane.pendingEvent = e; }
      else if (e.kind === "已确认") lane.pending = Math.max(0, lane.pending - 1);
      else lane.pending = 0;
      if (e.kind !== "失败" && e.kind !== "中断") continue;
      if (time === anchor) continue;
    } else if (time < anchor) {
      lane.priorReply = Math.max(lane.priorReply, time);
      continue;
    } else if (time === anchor) { lane.same = true; continue; }
    if (time >= lane.outcomeTime) { lane.outcome = e; lane.outcomeTime = time; }
  }
  const items = [];
  for (const [path, lane] of lanes) {
    const { m, outcome } = lane, node = nodes.get(path);
    const down = node && (node.state === "失败" || node.state === "中断") ? node.state : "";
    const returned = !!outcome && batchReturns.includes(outcome.kind);
    const failed = returned ? batchFailedText(outcome) : "";
    // Duplicate, repeated or unanswered earlier assignments cannot be paired.
    const unsure = lane.anchors > 1 ? "同一时间有重复派工，无法确定对应哪一次" :
      lane.later ? "之后又有派工，无法确定对应哪一次" :
      lane.priorSend > lane.priorReply ? "更早的派工未见回传，无法确定对应哪一次" : "";
    let state = "未回", reason = "", event = null;
    const set = (s, r, e = null) => { state = s; reason = r; event = e; };
    if (!node) set("待核对", "当前画布未见这个分支");
    else if ((node.start ?? null) !== m.start) set("待核对", "分支已重新开始");
    else if (lane.same) set("待核对", "回传与派工时间相同，先后不明");
    else if (!lane.anchors) set("待核对", "派工记录已不在可见范围");
    else if (unsure) set("待核对", unsure + (down ? " · 分支" + down : ""), outcome);
    else if (outcome && !returned) set("异常", outcome.kind, outcome);
    else if (failed) set("异常", failed, outcome);
    else if (down) set("异常", down, outcome);
    else if (returned) set("已回", batchBrief(outcome, task.events), outcome);
    else if (lane.pending > 0 || node.state === "等待确认") set("等待确认", "", lane.pendingEvent);
    items.push({ rel: m.rel, path, node, nick: m.nick, state, reason, event });
  }
  const count = s => items.filter(i => i.state === s).length;
  const review = [];
  if (task.stale) review.push("上次快照");
  if (task.partial) review.push("记录有节选");
  const returned = count("已回");
  return {
    items, total: items.length, returned, issues: count("异常"), pending: count("等待确认"),
    uncertain: count("待核对"), review,
    complete: items.length > 0 && returned === items.length && !review.length,
  };
}

// Rows offered for a new batch. Only branches still open are ticked by default.
function batchOffer(task, parent) {
  const prefix = task.prefix || "";
  const rows = batchCandidates(task, parent).map(c =>
    ({ ...c, ...batchPick(c), rel: c.path.slice(prefix.length) }));
  const probe = batchProgress({
    taskKey: task.key, parent: parent.slice(prefix.length),
    members: rows.map(r => ({ rel: r.rel, start: r.start, anchor: r.anchor, nick: "" })),
  }, task);
  return rows.map((r, i) => {
    const { state, reason, event } = probe.items[i];
    return { ...r, state, reason, event, on: batchOpen.includes(state) };
  });
}

// True only for an ordinary return this batch will fold into its one summary.
// A clipped or stale record never suppresses anything.
function batchCovers(batch, progress, key, event, prefix) {
  if (!batch || !progress || progress.review.length || !event) return false;
  if (key !== batch.taskKey || !batchReturns.includes(event.kind) || batchFailedText(event)) return false;
  const p = prefix || "";
  if (event.dst !== p + batch.parent) return false;
  const m = batch.members.find(m => p + m.rel === event.src);
  if (!m || !(Date.parse(event.time) > m.anchor)) return false;
  const item = progress.items.find(i => i.rel === m.rel);
  return !!item && ["未回", "已回", "等待确认"].includes(item.state);
}

// Each exception or confirmation is reported once and the summary only once.
// Nothing is reported, or marked as reported, from a clipped or stale record.
function batchNotices(seen, progress) {
  const out = [];
  if (progress.review.length) return out;
  const add = (type, id, item) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ type, id, item });
  };
  for (const item of progress.items) {
    if (item.state === "异常") add("issue", item.rel + "|异常|" + (item.event?.time || item.reason), item);
    if (item.state === "等待确认") add("pending", item.rel + "|确认|" + (item.event?.time || ""), item);
  }
  if (progress.complete) add("done", "done", null);
  return out;
}

function installBatch({ tasks, locate, jump }) {
  const doc = scope, button = $("batchProgress");
  let batch = null, progress = null, draft = null, baseline = false, frozen = "";
  let sheet = null, title = null, body = null, foot = null, closer = null, toast = null;
  let timer = 0, audio = null, shown = "";
  const seen = new Set(), sound = { pending: false, done: false };
  const demo = () => typeof window !== "undefined" && !!window.demo;
  const replaying = () => typeof cursor !== "undefined" && cursor !== null;
  const label = item => item.nick || item.node?.nick ||
    (typeof name === "function" ? name(item.path) : item.path.slice(item.path.lastIndexOf("/") + 1));
  const stamp = event => {
    try { return event ? clock(event.time) : ""; } catch { return ""; }
  };
  function el(tag, cls, text) {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  }
  function owner(path) {
    let best = null;
    for (const t of tasks()) {
      const p = t.prefix || "";
      if (path.startsWith(p + "/") && (!best || p.length > (best.prefix || "").length)) best = t;
    }
    return best;
  }
  // The draft's own task, only while its parent still belongs to that task.
  function draftTask() {
    if (!draft) return null;
    const task = tasks().find(t => t.key === draft.taskKey);
    return task && owner((task.prefix || "") + draft.parent)?.key === draft.taskKey ? task : null;
  }
  // Rows whose path, start and assignment are unchanged keep the user's choice.
  function seed(task, old) {
    draft.rows = batchOffer(task, (task.prefix || "") + draft.parent).map(row => {
      const was = old?.find(r => r.rel === row.rel);
      return was && was.start === row.start && was.anchor === row.anchor ? { ...row, on: was.on } : row;
    });
  }
  function hideToast() {
    clearTimeout(timer);
    timer = 0;
    if (toast) { toast.hidden = true; toast.textContent = ""; }
  }
  function beep(pitch) {
    try {
      if (!audio || audio.state === "closed") return;
      const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime;
      osc.frequency.value = pitch;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(t);
      osc.stop(t + 0.32);
    } catch {}
  }
  function announce(list) {
    if (!list.length) return;
    if (sound.pending && list.some(n => n.type === "pending")) beep(660);
    if (sound.done && list.some(n => n.type === "done")) beep(880);
    if (sheet?.open) return;
    const rank = { issue: 0, pending: 1, done: 2 };
    const text = [...list].sort((a, b) => rank[a.type] - rank[b.type]).slice(0, 2).map(n =>
      n.type === "done" ? "这批 " + progress.total + " 个直接派工均已见回传" :
      n.type === "issue" ? "这批 · " + (n.item.reason || "异常") + " · " + label(n.item) :
      "这批 · 等待确认 · " + label(n.item)).join("  ·  ");
    if (!toast) {
      toast = el("button", "batchNotice");
      toast.id = "batchNotice";
      toast.setAttribute("role", "status");
      toast.onclick = () => { hideToast(); show(); };
      doc.body.append(toast);
    }
    hideToast();
    toast.textContent = text;
    toast.hidden = false;
    timer = setTimeout(hideToast, 6500);
  }
  function paint() {
    if (!batch) {
      button.hidden = true;
      button.textContent = button.title = "";
      button.classList.remove("batchAlert", "batchCheck", "batchDone");
      button.removeAttribute("aria-label");
      return;
    }
    const p = progress;
    const check = !!p && (p.uncertain > 0 || p.review.length > 0) || frozen === "stale" || !p;
    let text = "已回 " + (p ? p.returned : "–") + "/" + batch.members.length;
    if (p?.issues) text += " · 异常 " + p.issues;
    if (check) text += " · 待核对";
    else if (frozen) text += " · 暂停";
    button.textContent = text;
    button.title = text + (frozen === "replay" ? "（回放中，显示离开实时前的进度）" :
      frozen ? "（已暂停，恢复实时后更新）" : "") + " · 点按查看这批";
    button.setAttribute("aria-label", button.title);
    button.classList.toggle("batchAlert", !!p?.issues);
    button.classList.toggle("batchCheck", check);
    button.classList.toggle("batchDone", !!p?.complete && !check && !frozen);
    button.hidden = false;
  }
  function ensure() {
    if (sheet) return;
    sheet = el("dialog", "batchSheet");
    sheet.id = "batchSheet";
    sheet.setAttribute("aria-labelledby", "batchTitle");
    const head = el("div", "batchHead");
    closer = el("button", "batchClose", "×");
    title = el("h2", "", "");
    title.id = "batchTitle";
    closer.setAttribute("aria-label", "关闭");
    closer.onclick = () => sheet.close();
    head.append(title, closer);
    body = el("div", "batchBody");
    foot = el("div", "batchFoot");
    sheet.append(head, body, foot);
    sheet.addEventListener("click", e => {
      if (e.target !== sheet) return;
      const box = sheet.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
        sheet.close();
    });
    sheet.addEventListener("close", () => {
      draft = null;
      shown = "";
      if (!body) return;
      body.replaceChildren();
      foot.replaceChildren();
    });
    doc.body.append(sheet);
  }
  const note = (text, cls = "batchNote") => {
    const p = el("p", cls, text);
    body.append(p);
    return p;
  };
  const visibility = "只统计当前窗口可见记录中，明确发给直接上级的回传或返回。分支自行完成、失败或中断不算已回，" +
    "标明子任务失败或中断的回传记为异常，回传可以没有摘要。" +
    "批次仅存于本窗口，换任务或刷新后清除。见到回传不代表验收通过。";
  function go(action, value) {
    draft = null;
    sheet.close();
    action(value);
  }
  function renderDraft(refocus) {
    title.textContent = "建立回传批次";
    const task = draftTask(), rows = draft.rows;
    const blocked = replaying() ? "回放中不能建立批次，请先返回实时。" :
      !task ? "任务已不在当前画布。" : task.stale ? "当前为上次快照，恢复同步后再建立。" : "";
    body.replaceChildren();
    foot.replaceChildren();
    if (draft.warn) note(draft.warn, "batchNote batchWarn").setAttribute("role", "alert");
    if (!rows.length) note("这个节点在可见记录中没有直接派工或调用。", "batchNote batchEmpty");
    else note("勾选要一起等待的直接派工，默认只勾选未回或等待确认的分支。锁定后新加入的分支不会计入，同一窗口只保留一批。");
    if (task?.partial) note("记录有节选，未见的派工或回传请回到原对话核对。", "batchNote batchWarn");
    const cancel = el("button", "batchQuiet", "取消"), lock = el("button", "batchPrimary");
    const count = () => {
      const n = rows.filter(r => r.on).length;
      lock.textContent = "锁定这批 · " + n;
      lock.disabled = !!blocked || !n;
    };
    for (const r of rows) {
      const who = label(r), row = el("div", "batchRow"), choose = el("label", "batchPick");
      const box = el("input");
      box.type = "checkbox";
      box.checked = r.on;
      // A toggle keeps the row and its focus. Only the count changes.
      box.onchange = () => { r.on = box.checked; count(); };
      choose.append(box, el("span", "batchName", who));
      const state = el("span", "batchState", "派工 " + stamp(r.assign) + " · " +
        (r.state === "已回" ? "已见回传 " + stamp(r.event) : r.state) + (r.reason ? " · " + r.reason : ""));
      const find = el("button", "batchLocate", "定位");
      find.setAttribute("aria-label", "定位 " + who);
      find.onclick = () => go(locate, r.path);
      row.append(choose, state, find);
      body.append(row);
    }
    if (blocked) note(blocked, "batchNote batchWarn");
    note(visibility);
    cancel.onclick = () => sheet.close();
    lock.onclick = () => {
      if (!draft) return;
      const fresh = draftTask(), live = !!fresh && !replaying();
      const root = live ? (fresh.prefix || "") : "";
      // Exactly the ticked path, start and assignment, or nothing at all.
      const made = live && batchCreate(fresh, root + draft.parent, rows.filter(r => r.on).map(r =>
        ({ path: root + r.rel, start: r.start, anchor: r.anchor })), Date.now());
      if (!made) {
        if (live) seed(fresh, rows);
        draft.warn = live ? "勾选的派工记录已变化或不再是最新，未锁定任何分支。已按最新记录刷新选择，请核对后再锁定。" : "";
        renderDraft(true);
        return;
      }
      batch = made;
      progress = null;
      draft = null;
      baseline = false;
      seen.clear();
      sync();
      if (!progress) paint();
      renderBatch(true);
      closer.focus?.({ preventScroll: true });
    };
    foot.append(cancel, lock);
    count();
    if (refocus) (lock.disabled ? cancel : lock).focus?.({ preventScroll: true });
  }
  function renderBatch(force) {
    const p = progress;
    const mark = JSON.stringify([frozen, p?.review, p?.items.map(i => [i.state, i.reason, i.event?.time])]);
    if (!force && mark === shown) return;
    shown = mark;
    const active = doc.activeElement;
    const focusables = () => [...sheet.querySelectorAll("button,input")];
    const index = sheet.contains(active) ? focusables().indexOf(active) : -1;
    const scroll = body.scrollTop;
    title.textContent = "这批回传";
    body.replaceChildren();
    foot.replaceChildren();
    note(p ? "已回 " + p.returned + "/" + p.total + (p.issues ? " · 异常 " + p.issues : "") +
      (p.pending ? " · 等待确认 " + p.pending : "") + (p.uncertain ? " · 待核对 " + p.uncertain : "")
      : "等待实时记录后显示进度。", "batchNote batchTotals");
    if (frozen) note(frozen === "replay" ? "回放中，显示的是离开实时前的进度。" :
      "连接中断或页面不在前台，进度已暂停，恢复后请重新核对。", "batchNote batchWarn");
    for (const text of p?.review || [])
      note(text + "，期间不判定完成也不提示，未见的回传请回到原对话核对。", "batchNote batchWarn");
    for (const item of p?.items || []) {
      const who = label(item), row = el("div", "batchRow");
      const target = el("button", "batchTarget", who);
      target.title = "定位 " + who;
      target.onclick = () => go(locate, item.path);
      const state = el("span", "batchState batchIs" +
        ({ 已回: "Done", 异常: "Alert", 待核对: "Check", 等待确认: "Wait" }[item.state] || "Open"),
        item.state + (item.reason ? " · " + item.reason : ""));
      row.append(target, state);
      if (item.event) {
        const when = el("button", "batchWhen", stamp(item.event));
        when.setAttribute("aria-label", "回放 " + who + " " + item.event.kind + " " + stamp(item.event));
        when.onclick = () => go(jump, item.event);
        row.append(when);
      }
      body.append(row);
    }
    note(visibility);
    const tones = el("div", "batchTones");
    for (const [key, text] of [["pending", "等待确认提示音"], ["done", "批次完成提示音"]]) {
      const wrap = el("label", "batchPick"), box = el("input");
      box.type = "checkbox";
      box.checked = sound[key];
      box.onchange = () => {
        sound[key] = box.checked;
        if (!box.checked) return;
        try {
          audio ||= new (window.AudioContext || window.webkitAudioContext)();
          audio.resume?.();
        } catch { sound[key] = box.checked = false; }
      };
      wrap.append(box, el("span", "", text));
      tones.append(wrap);
    }
    const drop = el("button", "batchQuiet batchDrop", "取消这批");
    drop.onclick = clear;
    foot.append(tones, drop);
    if (index >= 0) focusables()[index]?.focus({ preventScroll: true });
    body.scrollTop = scroll;
  }
  function show() {
    if (!batch && !draft) return;
    ensure();
    hideToast();
    if (batch) renderBatch(true);
    else renderDraft(false);
    if (!sheet.open) {
      try { sheet.showModal(); } catch { draft = null; }
    }
  }
  function clear() {
    batch = progress = draft = null;
    baseline = false;
    frozen = shown = "";
    seen.clear();
    sound.pending = sound.done = false;
    hideToast();
    if (sheet) {
      if (sheet.open) sheet.close();
      sheet.remove();
      sheet = title = body = foot = closer = null;
    }
    if (toast) { toast.remove(); toast = null; }
    if (audio) {
      try { audio.close()?.catch?.(() => {}); } catch {}
      audio = null;
    }
    paint();
  }
  function sync() {
    if (draft) {
      // A draft never outlives its task and never follows another one.
      if (!draftTask()) {
        draft = null;
        if (sheet?.open) sheet.close();
      }
      return;
    }
    if (!batch) return;
    const task = tasks().find(t => t.key === batch.taskKey);
    const pause = replaying() ? "replay" : !task || task.stale ? "stale" : doc.hidden ? "paused" : "";
    if (pause) {
      // Whatever arrives while away becomes the new baseline, never an alert.
      baseline = false;
      if (frozen !== pause) {
        frozen = pause;
        hideToast();
        paint();
        if (sheet?.open && !draft) renderBatch(false);
      }
      return;
    }
    frozen = "";
    progress = batchProgress(batch, task);
    if (progress.review.length) {
      // A clipped record is shown but never announced. What it hid is
      // absorbed as the baseline once the full record is back.
      baseline = false;
      hideToast();
    } else {
      const fresh = batchNotices(seen, progress);
      if (baseline && !demo()) announce(fresh);
      baseline = true;
    }
    paint();
    if (sheet?.open && !draft) renderBatch(false);
  }
  button.addEventListener("click", () => { if (batch) show(); });
  paint();
  return {
    open(path) {
      if (batch) { show(); return true; }
      const task = typeof path === "string" ? owner(path) : null;
      if (!task) return false;
      // Always a new draft, so no choice carries over from another task or node.
      draft = { taskKey: task.key, parent: path.slice((task.prefix || "").length), rows: [], warn: "" };
      seed(task);
      show();
      return true;
    },
    sync,
    reset: clear,
    suspend() {
      if (!batch) return;
      baseline = false;
      frozen ||= "paused";
      hideToast();
      paint();
      if (sheet?.open && !draft) renderBatch(false);
    },
    covers(key, event, prefix, next) {
      if (!batch || !baseline || frozen || demo() || seen.has("done") || key !== batch.taskKey) return false;
      if (next) {
        if (next.partial) return false;
        const member = x => (x.cluster || "") === prefix;
        next.progress ??= batchProgress(batch, {
          prefix, nodes: next.d.nodes.filter(member), events: next.d.events.filter(member),
        });
        const item = next.progress.items.find(i => i.path === event.src);
        if (item?.state === "异常")
          return item.event?.time === event.time && item.event.kind === event.kind;
        if (item?.state !== "已回") return false;
        if (event.kind === "完成") return true;
        return batchCovers(batch, next.progress, key, event, prefix);
      }
      const task = tasks().find(t => t.key === key);
      if (!task || task.partial || task.stale) return false;
      return batchCovers(batch, batchProgress(batch, task), key, event, prefix);
    },
  };
}
