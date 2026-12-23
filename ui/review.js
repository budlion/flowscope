// Only the viewer holds review markers. Never put task names, prompts,
// paths, server addresses or credentials in these preferences.
function installReview() {
  const sheet = $("recap"), body = $("recapBody"), range = $("recapRange");
  const nativePad = /RelayCombPad/.test(navigator.userAgent);
  board.classList.toggle("pad-station", nativePad);
  const privateHost = macHost || /RelayComb(Pad|Phone)/.test(navigator.userAgent);
  const scopeKey = "relaycomb.review.1." + (window.demo ? "demo" : "viewer");
  let sessionOnly = privateHost || window !== parent;
  const memory = new Map();
  function load(field) {
    if (memory.has(field)) return memory.get(field);
    try {
      const result = JSON.parse(localStorage.getItem(scopeKey + field));
      if (result && typeof result === "object" && !Array.isArray(result)) {
        memory.set(field, result);
        return result;
      }
    } catch { sessionOnly = true; }
    return {};
  }
  function save(field, value) {
    memory.set(field, value);
    try { localStorage.setItem(scopeKey + field, JSON.stringify(value)); }
    catch { sessionOnly = true; }
  }
  function mark(field, key, value) {
    const entries = Object.entries(load(field)).filter(([k]) => k !== key);
    if (value) entries.push([key, value]);
    save(field, Object.fromEntries(entries.slice(-256)));
  }
  const taskKey = r => deliveryKey([r.origin, r.device, r.runtime, r.id, r.start]);
  const isWatched = key => load("watch")[key] === true;
  const issue = kind => kind === "调用中断" || kind === "调用失败" || kind === "失败" || kind === "中断";
  let tab = "changes", selection = "", disconnected = false, noticeTimer;
  let station = false, dockBefore = true, previousView = null;
  let trace = null, step = 0, cutoff = 0;
  const expandedTasks = new Set();
  let noticeKey = "", markedAt = 0;

  // Limit every projection to events available at the current replay cursor.
  function tasksHere() {
    const specs = overview() ? [...groups.values()] :
      [{ key: "", row: rows.find(r => r.id === id) }];
    const tasks = new Map();
    for (const {key: prefix, row, partial, letter} of specs) {
      if (!row) continue;
      tasks.set(prefix, {
        prefix, letter, row, key: taskKey(row), nodes: [], events: [],
        partial: !!(partial || row.truncated),
        stale: disconnected || !!row.stale || !!(row.origin === "server" && syncInfo && syncInfo.state !== "已同步"),
      });
    }
    for (const n of nodes) {
      const task = tasks.get(n.cluster || "");
      if (!task || !graph.representative.has(n.path)) continue;
      const shown = agents.get(n.path);
      let state = shown?.status ?? n.state;
      if (cursor !== null && cliRole(n.role)) state = shown?.status || "未知";
      else if (cursor !== null) {
        const local = historyIndex.paths.get(n.path)?.local || [];
        const event = events[local[before(local, endIndex) - 1]];
        state = event && ["完成", "失败", "中断"].includes(event.kind) ? event.kind : "未知";
      } else if (task.stale && state === "运行中") state = "待同步";
      task.nodes.push({ ...n, state, last: cursor !== null ? null : n.last });
    }
    for (let i = 0; i < endIndex; i++) tasks.get(events[i].cluster || "")?.events.push(events[i]);
    return [...tasks.values()].filter(t => t.nodes.length);
  }
  function until() {
    return (window.demo || cursor !== null) && endIndex
      ? Date.parse(events[endIndex - 1].time) : Date.now();
  }
  function endTrace() {
    if (!trace) return;
    trace = null;
    $("traceBar").hidden = true;
    $("traceStamp").textContent = "";
    $("traceEvent").textContent = $("traceEvent").title = "";
    board.classList.remove("tracing");
    invalidate();
  }
  function showStep(trail, index) {
    const event = trail[index];
    const position = events.indexOf(event);
    if (position < 0) return endTrace();
    tips.close();
    if (!$("dock").hidden) toggle(true);
    for (const p of folded)
      if ([event.src, event.dst].some(s => s?.startsWith(p + "/"))) folded.delete(p);
    const target = ["派工","调用"].includes(event.kind) ? event.dst : event.src;
    currentGroup = event.cluster || currentGroup;
    focusId = target;
    panel = "全部";
    seek(position);
    selected = event;
    feed();
    const anchor = agents.has(target) ? target : [event.src, event.dst].find(p => agents.has(p));
    if (anchor) glide(() => centerOn(anchor));
    trace = trail;
    step = index;
    $("traceStamp").textContent = "交接回放  " + (index + 1) + " / " + trail.length + "  ·  " + clock(event.time);
    $("traceEvent").textContent = event.kind + "  ·  " + name(event.src) + (event.dst ? " → " + name(event.dst) : "");
    $("traceEvent").title = $("traceEvent").textContent;
    $("traceBack").disabled = !step;
    $("traceNext").disabled = step === trace.length - 1;
    $("traceLive").textContent = window.demo ? "返回演示" : "返回实时";
    $("traceBar").hidden = false;
    board.classList.add("tracing");
    reveal($("traceEvent"), 4);
    invalidate();
  }
  function jump(event) {
    const trail = handoffTrail(events, event);
    if (!trail.length) {
      render();
      $("recapContext").textContent = "记录已更新，请重新选择。";
      return;
    }
    sheet.close();
    showStep(trail, trail.length - 1);
  }
  function returnLive() {
    endTrace();
    selected = null;
    focusId = "";
    seek(null);
    homeView();
  }
  $("traceBack").onclick = () => showStep(trace, step - 1);
  $("traceNext").onclick = () => showStep(trace, step + 1);
  $("traceLive").onclick = returnLive;
  const controls = {
    jump, save, load, refresh: () => render(),
    locate(path) { sheet.close(); toggle(true); locate(path); },
  };
  const batch = installBatch({ tasks: tasksHere, locate: controls.locate, jump });
  let briefKey = "";
  function resetExtras() {
    batch.reset();
    clearBrief();
    briefKey = "";
  }
  function openBatch(path) {
    if (station || disconnected) return;
    if (playing) { playing = false; timeline(); }
    tips.close();
    activityTip.clear();
    batch.open(path);
  }
  $("briefOpen").onclick = () => {
    const task = tasksHere().find(t => t.key === selection);
    if (!task || task.stale || disconnected) return;
    briefKey = task.key;
    openBrief(task, controls);
  };
  function star(task) {
    const button = scope.createElement("button"), watched = isWatched(task.key);
    button.className = "watchStar";
    button.title = watched ? "取消关注" : "关注任务";
    button.setAttribute("aria-pressed", String(watched));
    button.setAttribute("aria-label", button.title + " · " + task.row.title);
    button.innerHTML = icon("M10 2l2.5 5 5.5.8-4 3.9.95 5.5L10 14.6l-4.95 2.6.95-5.5-4-3.9L7.5 7Z");
    button.onclick = () => {
      mark("watch", task.key, !watched);
      render();
    };
    return button;
  }
  function note(text, css = "") {
    const p = scope.createElement("p");
    p.className = "reviewNote " + css;
    p.textContent = text;
    body.append(p);
  }
  function taskLine(task, subtitle, action, danger = false) {
    const line = scope.createElement("div");
    line.className = "reviewLine";
    const b = scope.createElement("button");
    b.className = "reviewJump";
    b.innerHTML = runtimeIcon(task.row) + '<span><b class="cut">' + esc(task.row.title) +
      '</b><span class="cut' + (danger ? ' urgent' : '') + '">' + esc(subtitle) + '</span></span>';
    b.title = task.row.title + " · " + subtitle;
    b.onclick = action;
    line.append(b, star(task));
    body.append(line);
    return line;
  }
  function renderChanges(tasks) {
    const marked = load("marks");
    const manual = range.value === "marked";
    const emptyMark = tasks.some(t => !marked[t.key]);
    const results = manual
      ? recapChanges(tasks.map(t => ({ ...t, events: t.events.filter(e =>
          Date.parse(e.time) > (marked[t.key] || cutoff - 1800000)) })), -Infinity, cutoff)
      : recapChanges(tasks, cutoff - Number(range.value) * 60000, cutoff);
    const problems = results.filter(c => issue(c.items[0].kind)).length;
    if (manual && emptyMark) note("未标记的任务先回顾最近 30 分钟。");
    if (!results.length) {
      note(tasks.length ? "在可见记录中，这段时间没有新变化。" : "还没有可回顾的任务。", "reviewEmpty");
      return;
    }
    note(results.length + " 个任务有变化" + (problems ? "  ·  " + problems + " 个有异常记录" : "") +
      "  ·  点按查看交接", "reviewTotals");
    for (const change of results) {
      const task = tasks.find(t => t.key === change.key);
      const first = change.items[0];
      const extra = change.stale ? "上次快照" : change.partial ? "节选" : "";
      const summary = item => name(item.path) + " · " + item.kind + "  " + clock(item.event.time);
      const line = taskLine(task, summary(first) + (extra ? " · " + extra : ""),
        () => jump(first.event), issue(first.kind));
      if (change.items.length < 2 && !first.priorFailure) continue;
      const button = scope.createElement("button");
      const expanded = expandedTasks.has(change.key);
      button.className = "reviewExpand";
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute("aria-label", "查看 " + change.items.length + " 个分支的变化");
      button.innerHTML = change.items.length + icon("M5 8l5 5 5-5");
      button.onclick = () => {
        if (expanded) expandedTasks.delete(change.key);
        else expandedTasks.add(change.key);
        render();
      };
      line.insertBefore(button, line.lastChild);
      if (expanded) {
        for (const item of change.items) {
          const add = (text, event, alert) => {
            const b = scope.createElement("button");
            b.className = "reviewStep" + (alert ? " urgent" : "");
            b.textContent = text;
            b.onclick = () => jump(event);
            body.append(b);
          };
          if (item.priorFailure) add(name(item.path) + " · 曾有异常  " + clock(item.priorFailure.time), item.priorFailure, true);
          add(summary(item), item.event, issue(item.kind));
        }
      }
    }
  }
  function renderWatch(tasks) {
    note("关注后，在当前画布实时查看时提醒失败、中断、回传和完成。");
    const visible = new Set(tasks.map(t => t.key));
    const ordered = [...tasks].sort((a,b) => Number(isWatched(b.key)) - Number(isWatched(a.key)));
    for (const task of ordered) {
      const text = task.stale ? "上次快照" : countNodes(task.nodes);
      taskLine(task, source(task.row) + " · " + text + (isWatched(task.key) ? " · 已关注" : ""),
        () => controls.locate(task.prefix + "/root"));
    }
    if (cursor !== null) return;
    for (const row of rows) {
      const key = taskKey(row);
      if (!isWatched(key) || visible.has(key)) continue;
      taskLine({key, row}, "当前画布外 · 打开后接收提醒", () => { sheet.close(); choose(row.id); });
    }
    if (!tasks.length) note("当前没有可关注的分支。", "reviewEmpty");
  }
  function render() {
    if (!sheet.open) return;
    const tasks = tasksHere();
    const scroll = body.scrollTop;
    const active = scope.activeElement;
    const focusables = () => [...body.querySelectorAll("button,select")];
    const index = body.contains(active) ? focusables().indexOf(active) : -1;
    cutoff = until();
    const delivery = tab === "delivery", changes = tab === "changes";
    $("recapTitle").textContent = changes ? "我离开之后" : delivery ? "交付核对" : "我的关注";
    for (const key of ["changes", "watch", "delivery"])
      $(key + "Tab").setAttribute("aria-pressed", String(tab === key));
    $("recapTools").hidden = !delivery && !changes;
    const picker = $("deliveryTask");
    range.hidden = !changes;
    $("recapMark").hidden = !changes || cursor !== null;
    $("recapMark").textContent = markedAt && range.value === "marked" ? "已标记 " + clock(markedAt) : "标记看到这里";
    $("recapMark").disabled = !tasks.some(t => !t.stale);
    picker.hidden = !delivery || tasks.length < 1;
    body.replaceChildren();
    $("briefOpen").hidden = !delivery || !tasks.length;
    if (changes) {
      renderAttention(body, tasks, controls, cutoff);
      renderChanges(tasks);
    }
    else if (delivery) {
      const task = tasks.find(t => t.key === selection) || tasks.find(t => t.prefix === currentGroup) || tasks[0];
      if (task) {
        const options = tasks.map(t => (t.letter ? t.letter + " · " : "") + t.row.title);
        if (tasks.length !== picker.options.length || tasks.some((t,i) =>
          picker.options[i].value !== t.key || picker.options[i].text !== options[i]))
          picker.replaceChildren(...tasks.map((t,i) => new Option(options[i], t.key)));
        picker.value = selection = task.key;
        $("briefOpen").disabled = task.stale || disconnected;
        renderDelivery(body, task, controls);
      } else note("还没有可核对的任务。", "reviewEmpty");
    } else renderWatch(tasks);
    const context = [];
    if (cursor !== null) context.push("回放至 " + clock(cutoff));
    if (tasks.some(t => t.stale) || disconnected) context.push("上次快照，状态可能已变化");
    if (tasks.some(t => t.partial)) context.push("记录有节选");
    if (overview()) context.push("仅当前总览");
    if (sessionOnly) context.push("标记仅限当前会话");
    else context.push("标记仅存此浏览器");
    $("recapContext").textContent = context.join(" · ");
    if (index >= 0) focusables()[index]?.focus({preventScroll:true});
    body.scrollTop = scroll;
  }
  function switchTab(key) {
    tab = key;
    render();
    body.scrollTop = 0;
    reveal(body, 4);
  }
  function open(key = "changes") {
    if (station) return;
    tips.close();
    clearNotice();
    $("chooser").hidden = true;
    if (playing) { playing = false; timeline(); }
    markedAt = 0;
    selection = "";
    expandedTasks.clear();
    sheet.showModal();
    switchTab(key);
  }
  for (const key of ["changes", "delivery", "watch"])
    $(key + "Tab").onclick = () => switchTab(key);
  $("recapOpen").onclick = () => open();
  $("recapClose").onclick = () => sheet.close();
  on(sheet, "click", e => {
    if (e.target !== sheet) return;
    const box = sheet.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
      sheet.close();
  });
  on(sheet, "close", () => {
    if (sheet.open) return;
    body.replaceChildren();
    $("deliveryTask").replaceChildren();
    expandedTasks.clear();
  });
  range.onchange = () => switchTab("changes");
  $("deliveryTask").onchange = e => { selection = e.target.value; switchTab("delivery"); };
  $("recapMark").onclick = () => {
    if (cursor !== null) return;
    for (const task of tasksHere()) {
      if (!task.stale) mark("marks", task.key, cutoff);
    }
    markedAt = cutoff;
    range.value = "marked";
    render();
  };
  // Compare against the last visible snapshot. The task's latest time alone
  // cannot distinguish simultaneous events or a late result from a sibling.
  let baseline = false;
  function clearNotice() {
    noticeKey = "";
    clearTimeout(noticeTimer);
    $("watchNotice").hidden = true;
    $("watchNotice").textContent = "";
  }
  function observe(d) {
    const ready = baseline;
    baseline = !scope.hidden && cursor === null && !window.demo;
    if (!baseline || !ready) return;
    const incoming = new Map(d.rows.map(r => [r.id, r]));
    const refs = d.clusters || [{id, key:""}];
    let latest = null, stillHere = false;
    for (const ref of refs) {
      const row = incoming.get(ref.id);
      if (!row || row.stale || (row.origin === "server" && d.sync?.state !== "已同步")) continue;
      const key = taskKey(row);
      if (!isWatched(key)) continue;
      const previous = overview() ? groups.get(ref.key)?.row : rows.find(r => r.id === ref.id);
      if (!previous || previous.stale || taskKey(previous) !== key) continue;
      if (key === noticeKey) stillHere = true;
      const relevant = e => (e.cluster || "") === ref.key &&
        ["回传","失败","中断","完成","返回","调用失败","调用中断"].includes(e.kind);
      const prior = events.filter(relevant);
      const incomingEvents = d.events.filter(relevant);
      // The previous canvas can still describe an older assignment. Evaluate
      // the incoming snapshot once, only for a watched batch with new events.
      const next = { d, partial: !!(ref.partial || row.truncated) };
      const added = arrivals(prior, incomingEvents).filter(e => !batch.covers(key, e, ref.key, next));
      if (!added.length) continue;
      const changes = recapChanges([{
        key, events:added, nodes:d.nodes.filter(n => (n.cluster || "") === ref.key),
      }], -Infinity, Infinity);
      const item = changes[0]?.items[0];
      if (!item || ["运行中","有变化"].includes(item.kind)) continue;
      if (!latest || (issue(item.kind) && !issue(latest.item.kind)))
        latest = {key, item, row, who:d.nodes.find(n => n.path === item.path)?.nick};
    }
    if (noticeKey && !stillHere) clearNotice();
    if (latest) {
      const toast = $("watchNotice");
      clearNotice();
      noticeKey = latest.key;
      toast.textContent = "关注 · " + latest.item.kind + " · " + (latest.who || "Agent") + "  " + latest.row.title;
      toast.hidden = false;
      reveal(toast, 3);
      noticeTimer = setTimeout(clearNotice, 6500);
    }
  }
  $("watchNotice").onclick = () => {
    if (station) { clearNotice(); return; }
    range.value = "30";
    open();
  };
  on(scope, "visibilitychange", () => {
    baseline = false;
    clearNotice();
    if (scope.hidden) batch.suspend();
    else if (!disconnected) batch.sync();
  });
  signal.addEventListener("abort", resetExtras, {once:true});
  signal.addEventListener("abort", clearNotice, {once:true});

  // A station is always a live, read-only canvas. Idle timer ownership stays
  // with the iPad host. A web page cannot request native wake privileges.
  $("stationStart").hidden = nativePad;
  $("stationExit").hidden = nativePad;
  function stationInfo() {
    if (!station) return;
    let active = 0, alerts = 0, stale = disconnected;
    const current = rows.find(r => r.id === id);
    const shown = overview() ? [...groups.values()].map(g => g.row) : [current];
    for (const row of shown) if (row?.stale) stale = true;
    for (const a of nodes) {
      if (issue(a.state)) alerts++;
      if ((agents.get(a.path)?.status ?? a.state) === "运行中") active++;
    }
    $("stationTitle").textContent = overview() ? "任务总览" : current?.title || "正在读取任务";
    $("stationStatus").textContent = (window.demo ? "模拟 · " : "") +
      (stale ? "上次快照 · 待同步" : active + " 个运行中") +
      " · " + countNodes(nodes);
    $("stationLock").setAttribute("aria-pressed", String(!overview()));
    $("stationLock").title = overview() ? "锁定当前任务" : "返回总览";
    $("stationLock").setAttribute("aria-label", $("stationLock").title);
    $("stationLock").disabled = overview() && !groups.has(currentGroup);
    const foot = $("stationFoot");
    foot.classList.toggle("urgent", !!alerts);
    const last = events[endIndex - 1];
    foot.textContent = alerts ? alerts + " 个分支有异常 · 点按定位" :
      last ? clock(last.time) + "  " + activity(last) : "等待新的活动";
    foot.disabled = !alerts && !last;
  }
  function setStation(enabled) {
    if (station === enabled) return station;
    if (enabled && scope.querySelector("dialog[open]:not(#recap)")) return false;
    if (sheet.open) sheet.close();
    tips.close();
    clearNotice();
    $("chooser").hidden = true;
    if (enabled) {
      dockBefore = $("dock").hidden;
      if (cursor !== null || pendingSeek !== null) seek(null);
      toggle(true);
    }
    station = enabled;
    board.classList.toggle("station", station);
    $("stationTop").hidden = $("stationFoot").hidden = !station;
    if (!enabled) {
      if (previousView && previousView !== id) choose(previousView);
      previousView = null;
      toggle(dockBefore);
    }
    if (!enabled) {
      for (const el of ["stationTitle", "stationStatus", "stationFoot"]) $(el).textContent = "";
    }
    stationInfo();
    camera();
    invalidate();
    return station;
  }
  window.flowStation = enabled => setStation(enabled === true);
  $("stationStart").onclick = () => setStation(true);
  $("stationExit").onclick = () => setStation(false);
  $("stationLock").onclick = () => {
    previousView ??= id;
    $(overview() ? "single" : "swarm").click();
    toggle(true);
  };
  $("stationFoot").onclick = () => {
    const problems = nodes.filter(a => issue(a.state));
    const index = problems.findIndex(a => a.path === focusId);
    const path = problems.length ? problems[(index + 1) % problems.length].path : events[endIndex-1]?.src;
    if (path) locate(path);
  };
  return {
    get station() { return station; },
    get disconnected() {return disconnected;},
    importMarks(items) {
      const map=new Map(rows.map(row=>[row.id,taskKey(row)]));
      const watches=load("watch"), marks=load("marks");
      for(const v of items.slice(0,256)){
        const key=map.get(v.id);if(!key)continue;
        if(v.watch===true)watches[key]=true;
        if(Number.isFinite(v.seen)&&v.seen>0)marks[key]=Math.max(marks[key]||0,v.seen);
      }
      for(const [field,values] of [["marks",marks],["watch",watches]])
        save(field,Object.fromEntries(Object.entries(values).slice(-256)));
    },
    observe, endTrace, batchOpen: openBatch,
    unchanged() {
      if (!baseline && !scope.hidden && cursor === null && !window.demo) batch.sync();
      baseline = !scope.hidden && cursor === null && !window.demo;
    },
    missingLock() {
      previousView = null;
      choose("@all:");
      toggle(true);
    },
    dim(a) {
      if (trace) return a.path !== selected?.src && a.path !== selected?.dst;
      return station && a.status === "完成" && hover !== a.path && focusId !== a.path;
    },
    connection(ok) {
      if (disconnected === !ok) return;
      disconnected = !ok;
      if (disconnected) {
        baseline = false;
        clearNotice();
        batch.suspend();
        clearBrief();
        briefKey = "";
      }
      stationInfo();
      if (sheet.open) render();
    },
    sync() {
      batch.sync();
      if (briefKey && !rows.some(r => taskKey(r) === briefKey && !r.stale &&
          !(r.origin === "server" && syncInfo && syncInfo.state !== "已同步"))) {
        clearBrief();
        briefKey = "";
      }
      const hasAlert = !disconnected && nodes.some(n => issue(agents.get(n.path)?.status));
      $("recapOpen").classList.toggle("hasAlert", hasAlert);
      stationInfo();
      if (sheet.open) render();
    },
    reset() {
      resetExtras();
      endTrace();
      if (sheet.open) sheet.close();
      baseline = false;
      clearNotice();
    },
    escape() {
      if (!$("agentTip").hidden) return false;
      if (trace) { returnLive(); return true; }
      if (station && !nativePad) { setStation(false); return true; }
      return false;
    },
  };
}
