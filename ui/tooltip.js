// A single non-modal popover. Keep only a path so replay and new snapshots
// cannot leave an obsolete node or event bound to the buttons.
function installTips(canvas) {
  const tip = $("agentTip");
  const caller = scope.createElement("button");
  caller.id = "tipCaller";
  caller.hidden = true;
  caller.title = "定位调用方";
  $("tipMeta").before(caller);
  const evidence = scope.createElement("button");
  evidence.id = "tipEvidence";
  evidence.type = "button";
  evidence.title = "打开跨工具追踪";
  $("tipMeta").after(evidence);
  const inspector = installCallInspector();
  evidence.onclick = () => {
    const target = path;
    close();
    inspector.open(target);
  };
  let path = "", pendingPath = "", timer, pinned = false;
  let metrics = null;
  function cancel() {
    clearTimeout(timer);
    pendingPath = "";
    timer = null;
  }
  function close() {
    cancel();
    if (!path && !hover) return;
    if (tip.contains(scope.activeElement)) canvas.focus({ preventScroll: true });
    path = hover = "";
    pinned = false;
    tip.hidden = true;
    metrics = null;
    invalidate();
  }
  function place() {
    if (!path || !metrics) return;
    const a = agents.get(path);
    if (!a) return close();
    const x = ox + (a.px ?? a.x), y = oy + (a.py ?? a.y);
    if (x < 0 || x > width || y < 0 || y > height) return close();
    const { w, h } = metrics;
    const side = overview() ? 50 : 79, vertical = overview() ? 58 : 90;
    let left = x + side, top = y - h / 2;
    if (left + w > width - 10) {
      if (x - side - w >= 10) left = x - side - w;
      else {
        left = x - w / 2;
        const above = y - vertical - h;
        top = above >= 12 || y > height / 2 ? above : y + vertical;
      }
    }
    left = Math.round(Math.max(10, Math.min(left, width - w - 10)));
    top = Math.round(Math.max(10, Math.min(top, height - h - 10)));
    if (left !== metrics.left) tip.style.left = (metrics.left = left) + "px";
    if (top !== metrics.top) tip.style.top = (metrics.top = top) + "px";
  }
  function refresh() {
    inspector.refresh();
    if (!path) return;
    const a = agents.get(path);
    if (!a || scrubbing) return close();
    const group = groups.get(a.cluster);
    const row = group?.row || rows.find((r) => r.id === id);
    if (!row) return close();
    const indices = historyIndex.paths.get(path)?.全部 || [];
    const e = events[indices[before(indices, endIndex) - 1]];
    const usage = a.usage?.limit
      ? "上下文\u00a0" + Math.min(100, Math.round(100 * a.usage.context / a.usage.limit)) + "%" : "";
    const runtime = a.runtime || row.runtime;
    const callerPath = a.cli && a.parentPath;
    const relation = a.cli && callDescription(
      callObservation(a, historyIndex, endIndex, cursor === null), cursor === null);
    const values = {
      tipName: name(path),
      tipState: a.status,
      tipTask: (group ? group.letter + " · " : "") + row.title,
      tipCaller: a.invoker ? "来自 " + a.invoker : "",
      tipMeta: [relation?.label || roleOf(a), a.cli ? "" : a.model || source({runtime}),
        a.cli && !a.linked ? "" : "工具 " + a.calls + " 次", usage, row.stale ? "上次快照" : ""].filter(Boolean).join(" · "),
      tipEvidence: relation ? relation.detail + " 追踪 ›" : "",
      tipAssignment: a.assignment ? "分工 · " + a.assignment :
        a.omitted ? "未提取到可共享的摘要" :
        a.metadataOnly && !a.cli ? "仅同步元数据，未共享正文" : "",
      tipProgress: a.progress && a.progress !== a.assignment ? "进展 · " + a.progress : "",
      tipEvent: e && e.text !== "正文未同步" &&
        !(a.progress && (e.kind === "进展" || e.kind === "任务")) &&
        !(a.assignment && e.kind === "派工" && e.dst === path)
        ? [clock(e.time), invocationLabel(e) || e.kind,
        invocationLabel(e) ? activity(e) : hiddenTool(e) ? "已隐藏详情" : e.text !== e.kind ? e.text : ""].filter(Boolean).join(" · ") : "",
      tipFold: a.hidden ? "展开" : "折叠",
    };
    const key = JSON.stringify([values, runtime, !!a.children.length, !!a.hidden]);
    if (metrics?.key === key) return;
    for (const [id, value] of Object.entries(values)) {
      const el = $(id);
      if (el.textContent !== value) {
        el.textContent = value;
        if (metrics && ["tipEvent","tipState","tipAssignment","tipProgress"].includes(id)) reveal(el, 3);
      }
    }
    $("tipState").style.setProperty("--state", stateColors[a.status] || "#889293");
    caller.hidden = !callerPath;
    evidence.hidden = !a.cli;
    if ($("tipIcon").dataset.runtime !== runtime) {
      $("tipIcon").innerHTML = runtimeIcon({runtime});
      $("tipIcon").dataset.runtime = runtime || "";
    }
    $("tipFold").hidden = !a.children.length && !a.hidden;
    tip.hidden = false;
    metrics = { key, w: tip.offsetWidth, h: tip.offsetHeight };
    place();
  }
  function show(next, pin = true) {
    cancel();
    if (!agents.has(next)) return close();
    const changed = next !== path;
    if (changed) metrics = null;
    path = hover = next;
    pinned = pin;
    refresh();
    if (changed && !tip.hidden) reveal(tip, 4);
    invalidate();
  }
  function preview(next) {
    if (pinned || tip.contains(scope.activeElement)) return;
    if (next === path) return cancel();
    if (timer && pendingPath === next) return;
    cancel();
    pendingPath = next;
    // Grace period for moving across the small gap into the popover.
    timer = setTimeout(() => next ? show(next, false) : close(), next ? 170 : 260);
  }
  on(tip, "pointerenter", cancel);
  on(tip, "pointerleave", (e) => {
    if (e.pointerType === "mouse") preview("");
  });
  on(tip, "focusin", cancel);
  on(tip, "focusout", (e) => {
    if (!tip.contains(e.relatedTarget)) close();
  });
  on(scope, "pointerdown", (e) => {
    if (!tip.contains(e.target)) close();
  }, { capture:true });
  on(canvas, "pointerleave", (e) => {
    if (e.pointerType === "mouse" && !drag) preview("");
  });
  on(canvas, "keydown", (e) => {
    if (e.key !== "Enter") return;
    const target = path || focusId || groups.get(currentGroup)?.root?.path || "/root";
    if (!agents.has(target)) return;
    e.preventDefault();
    show(target);
    if (path) $("tipInspect").focus({ preventScroll:true });
  });
  on(window, "blur", close);
  signal.addEventListener("abort", cancel, { once:true });
  caller.onclick = () => {
    const target = agents.get(path)?.parentPath;
    close();
    if (target && agents.has(target)) locate(target);
  };
  const beam = scope.createElement("button");
  beam.type = "button";
  beam.id = "tipSpotlight";
  beam.textContent = "聚光";
  beam.title = "突出显示调用关系";
  beam.onclick = () => {
    const target = path;
    close();
    spotlight.show(target);
  };
  $("tipLocate").after(beam);
  $("tipClose").onclick = close;
  $("tipLocate").onclick = () => {
    const target = path;
    close();
    locate(target);
  };
  $("tipInspect").onclick = () => {
    const target = path;
    close();
    if (!agents.has(target)) return;
    $("dock").dataset.explicit = "yes";
    toggle(false);
    locate(target);
  };
  $("tipFold").onclick = () => {
    const target = path;
    close();
    if (agents.has(target)) foldBranch(target);
  };
  return { show, close, preview, refresh, place };
}

function installCallInspector() {
  const entry = scope.createElement("button"), sheet = scope.createElement("dialog");
  entry.id = "callsOpen";
  entry.type = "button";
  entry.setAttribute("aria-haspopup","dialog");
  entry.innerHTML = icon("M3 4h6v5H3z M11 11h6v5h-6z M6 9v4h5") + "<span>跨工具追踪</span>";
  $("opOpen").after(entry);
  sheet.id = "callInspector";
  sheet.setAttribute("aria-labelledby", "callsTitle");
  sheet.innerHTML = '<div class="callsHeading"><h2 id="callsTitle">跨工具追踪</h2>' +
    '<button type="button" id="callsClose">完成</button></div>' +
    '<div class="callsHeading"><span id="callsSummary"></span>' +
    '<select id="callsFilter" aria-label="筛选跨工具调用"><option value="">全部调用</option>' +
    '<option value="missing">未关联子会话</option><option value="pending">未见返回</option>' +
    '<option value="error">失败或中断</option></select></div><div id="callsList"></div>' +
    '<p id="callsNote"></p>';
  board.append(sheet);
  const list = $("callsList"), filter = $("callsFilter");
  let previous = "", selectedPath = "", limit = 60;
  const make = (tag, text) => {
    const el = scope.createElement(tag);
    el.textContent = text;
    return el;
  };
  function refresh() {
    if (!sheet.open) return;
    const live = cursor === null;
    const items = [];
    let linked = 0, pending = 0, partial = false;
    const current = rows.find(r => r.id === id);
    for (const n of nodes) {
      if (!cliRole(n.role) || !graph?.representative.has(n.path)) continue;
      const obs = callObservation(n, historyIndex, endIndex, live);
      const group = groups.get(n.cluster), row = group?.row || current;
      if (!row) continue;
      partial ||= !!(group?.partial || row.truncated);
      if (obs.linked) linked++;
      if (obs.status === "已请求") pending++;
      const parent = n.path.slice(0,n.path.lastIndexOf("/"));
      const from = parent.endsWith("/root") ? source(row) : name(parent);
      const label = (group ? group.letter + " · " : "") + from + " → " + name(n.path);
      const time = obs.request?.time || (live ? n.start : obs.result?.time);
      const order = historyIndex.paths.get(n.path)?.request ?? Infinity;
      items.push({path:n.path,label,time,order,obs,stale:row.stale});
    }
    const shown = items.filter(({obs}) => filter.value === "missing" ? !obs.linked :
      filter.value === "pending" ? obs.status === "已请求" :
      filter.value === "error" ? ["失败","中断"].includes(obs.status) : true);
    shown.sort((a,b) => a.order - b.order);
    const page = shown.slice(0,limit);
    const target = selectedPath && shown.find(item=>item.path===selectedPath);
    if (target && !page.includes(target)) {
      page.pop();
      page.unshift(target);
    }
    const key = JSON.stringify([page,items.length,shown.length,linked,pending,partial,live,filter.value,selectedPath]);
    if (key === previous) return;
    previous = key;
    $("callsSummary").textContent = items.length + " 次调用 · " + linked + " 已关联 · " + pending + " 未见返回";
    $("callsNote").textContent = (live ? "当前画布" : "当前回放位置") +
      (partial ? " · 记录有节选" : "") + "。选择一行定位调用。子会话结束不代表调用方已收到返回。";
    const focused = list.contains(scope.activeElement) ? scope.activeElement.dataset.path : "";
    list.replaceChildren();
    if (!page.length) list.append(make("p",items.length ? "没有符合筛选条件的调用。" :
      "此处未见跨工具调用。请检查调用方的工具记录，或为下游接入追踪包装器。"));
    for (const {path,label,obs,time,stale} of page) {
      const copy = callDescription(obs,live);
      const button = scope.createElement("button");
      button.type = "button";
      button.dataset.path = path;
      button.className = "callRow";
      if (path === selectedPath) button.setAttribute("aria-current","true");
      const head = make("b",label);
      const status = make("span",obs.status + " ↗");
      if (["失败","中断"].includes(obs.status)) status.className = "callError";
      button.append(status,head,make("small",[
        time ? clock(time) : "",copy.label,stale ? "上次快照" : ""
      ].filter(Boolean).join(" · ")),make("small",copy.detail));
      button.onclick = () => {
        sheet.close();
        if (graph?.representative.has(path)) locate(path);
      };
      list.append(button);
      if (path === focused) button.focus({preventScroll:true});
    }
    if (shown.length > page.length) {
      const more = make("button","继续显示 · 还有 " + (shown.length-page.length) + " 次");
      more.onclick = () => { limit += 60; refresh(); };
      list.append(more);
    }
  }
  function open(path="") {
    previous = filter.value = "";
    selectedPath = path;
    limit = 60;
    sheet.showModal();
    refresh();
    list.scrollTop = 0;
    list.querySelector('[aria-current="true"]')?.scrollIntoView({block:"center"});
  }
  $("callsClose").onclick = () => sheet.close();
  filter.onchange = () => { limit = 60; list.scrollTop = 0; refresh(); };
  entry.onclick = () => open();
  return {open,refresh};
}
