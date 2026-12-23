// Resolve a transfer relative to the inspected node. CLI lifecycle records
// carry status only. A separate message can carry an approved summary.
function tipPeer(e, path) {
  if (!e.dst || e.dst === e.src) return "";
  if (invocationLabel(e)) return activity(e);
  return e.src === path ? "发给 " + name(e.dst) : "来自 " + name(e.src);
}
function tipBody(e) {
  if (!e || invocationLabel(e) || agents.get(e.src)?.metadataOnly || agents.get(e.dst)?.metadataOnly) return "";
  return conversationText(e).slice(0, 240);
}
function tipSummary(e) {
  return e.text?.trim().startsWith("摘要 · ");
}

// A passive caption for the current speaker. Use the same event burst as the
// canvas, but wait for paint so newly created cells have real coordinates.
function installActivityTip() {
  const el = $("activityTip"), bodyText = $("activityText");
  let current, pending, idleTimer, wakeTimer, transition, blurred = false;
  // Mirror of the last styles written, so a steady frame writes nothing.
  let drawn = {}, stale = false;
  // Last steady footer slot, reused across speakers in dense or narrow views.
  let anchor = null;
  // Geometry is measured once per caption. A size change of the workspace,
  // footer or current-time chip marks it stale for a single re-measure.
  const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
    if (!current) return;
    stale = true;
    invalidate();
  }) : null;
  if (watcher) for (const node of [board, ...board.querySelectorAll("footer,#now,#dispatch,#dock,#spotTray")]) watcher.observe(node);
  function clear() {
    if (!current && !pending) return;
    clearTimeout(idleTimer);
    clearTimeout(wakeTimer);
    current = pending = wakeTimer = null;
    stale = false;
    drawn = {};
    transition?.cancel();
    transition = null;
    el.hidden = true;
    for (const id of ["activityIcon","activityName","activityKind","activityTime","activityPeer","activityText"]) $(id).textContent = "";
  }
  function blocked() {
    return blurred || document.hidden || drag || scrubbing || pendingSeek !== null ||
      review.station || !$("agentTip").hidden || !$("chooser").hidden || !$("barMenu").hidden || !$("statePanel").hidden ||
      (!$("dock").hidden && small()) || scope.querySelector("dialog[open]");
  }
  function offer(batch, since) {
    if (blocked()) return clear();
    // Coalesce fast replay into one replaceable slot, never a display queue.
    const floor = since ? Date.parse(since) : null;
    const lines = batch.filter(e => (floor === null || Date.parse(e.time) >= floor) &&
      (conversationText(e) || (invocationLabel(e) && e.dst && e.dst !== e.src)));
    if (!lines.length) return;
    pending = lines;
    const delay = current ? current.shown + 560 - performance.now() : 0;
    if (delay > 0 && !wakeTimer)
      wakeTimer = setTimeout(() => { wakeTimer = null; invalidate(); }, delay);
  }
  function hide() {
    if (!current || reduced.matches || !el.animate) return clear();
    if (current.leaving) return;
    clearTimeout(idleTimer);
    current.leaving = true;
    // Hold the last frame until the node is hidden, so the caption cannot
    // flash back at full opacity between the fade and the cleanup.
    transition = el.animate([{opacity:1,translate:"0 0"}, {opacity:0,translate:current.offset || "0 4px"}],
      {duration:150, easing:"ease-in", fill:"forwards"});
    const exit = transition;
    exit.onfinish = exit.oncancel = () => {
      if (transition !== exit) return;
      const next = pending;
      clear();
      pending = next;
      if (next) invalidate();
    };
  }
  on(board, 'maplayout', () => { stale = true; });
  function measure() {
    const rect = board.getBoundingClientRect();
    const obstacles = board.querySelectorAll(
      "#toolbar,#dispatch,#title,#dock,footer,.actions,#now,#clusterTabs,#spotTray,#watchNotice,#usageNotice,.joinBanner.show");
    const avoid = [];
    const hinge = board.mapHinge;
    if (hinge) avoid.push(hinge.book
      ? {left:hinge.near, right:hinge.far, top:0, bottom:height}
      : {left:0, right:width, top:hinge.near, bottom:hinge.far});
    // lo..hi is the free workspace width, foot the line the docked slot sits on.
    let lo = 12, hi = width - 12, foot = height;
    for (const node of obstacles) {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(node).visibility === "hidden") continue;
      const r = {left:box.left-rect.left, top:box.top-rect.top,
        right:box.right-rect.left, bottom:box.bottom-rect.top};
      avoid.push(r);
      if (node.localName === "footer") {
        if (r.top > height/2) foot = Math.min(foot, r.top);
      } else if (box.height > rect.height*.6 && box.width < rect.width*.6) {
        // A side panel narrows the workspace instead of being stepped over.
        if (r.left + r.right > width) hi = Math.min(hi, r.left - 12);
        else lo = Math.max(lo, r.right + 12);
      }
    }
    const room = Math.max(0, Math.floor(hi - lo));
    const cap = room + "px";
    if (drawn.cap !== cap) el.style.maxWidth = drawn.cap = cap;
    return {w:el.offsetWidth, h:el.offsetHeight, avoid, lo, hi, foot, room, narrow:!!small()};
  }
  const speaker = e => e.kind === "派工" || e.kind === "调用" ? e.dst : e.src;
  function accompanyingMessage(e) {
    // A return is a status, never a source of text. Only show a separate,
    // already visible summary sent in the same direction at the same time.
    if (e.kind !== "返回") return;
    const indices = historyIndex.paths.get(e.src)?.messages;
    if (!indices) return;
    const m = events[indices[before(indices, endIndex) - 1]];
    if (m?.kind === "消息" && m.time === e.time && m.src === e.src && m.dst === e.dst &&
        tipSummary(m) && tipBody(m)) return m;
  }
  function available(a) {
    if (!a) return false;
    const row = overview() ? groups.get(a.cluster)?.row : rows.find(r => r.id === id);
    return row && (cursor !== null || (!row.stale &&
      (row.origin !== "server" || !syncInfo || syncInfo.state === "已同步")));
  }
  function present(e) {
    const path = speaker(e);
    const a = agents.get(path), group = groups.get(a.cluster);
    const cli = invocationLabel(e);
    const same = current?.path === path;
    clearTimeout(idleTimer);
    transition?.cancel();
    transition = null;
    $("activityIcon").innerHTML = runtimeIcon(a);
    $("activityName").textContent = cli ? group?.letter || "" :
      (group ? group.letter + " · " : "") + name(path);
    $("activityKind").textContent = cli ||
      (e.kind === "派工" ? "收到派工" : e.kind) + (tipSummary(e) ? "摘要" : "");
    $("activityTime").textContent = clock(e.time);
    $("activityPeer").textContent = tipPeer(e, path);
    const companion = accompanyingMessage(e);
    bodyText.textContent = companion ? "摘要 · " + tipBody(companion) : tipBody(e);
    el.hidden = false;
    current = {path, event:e, companion, edge:same ? current.edge : null, align:same ? current.align : 0, shown:performance.now(), ...measure()};
    if (!position(a)) return clear();
    if (same) reveal(bodyText.textContent ? bodyText : $("activityKind"), 3);
    else if (!reduced.matches && el.animate)
      transition = el.animate([{opacity:0,translate:current.offset}, {opacity:1,translate:"0 0"}],
        {duration:190, easing:"cubic-bezier(.2,.7,.25,1)"});
    idleTimer = setTimeout(hide, 3400);
  }
  function position(a) {
    const {w,h,avoid,lo,hi,foot} = current, x = ox + a.px, y = oy + a.py;
    // Dense hives and narrow screens read from one steady slot above the
    // footer. A class lookup is not a layout read, so it may run per frame.
    const dock = current.narrow || !!el.closest(".largeHive");
    if (current.placed && dock === current.dock && x === current.x && y === current.y) return true;
    // A speaker without painted coordinates, or a caption without a measured
    // size, has no trustworthy anchor: never point a tail at it.
    const trusted = Number.isFinite(x) && Number.isFinite(y) && w > 0 && h > 0;
    const detached = !trusted || x < 0 || x > width || y < 0 || y > height ||
      avoid.some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    if (current.room < 150 || (detached && !dock)) return false;
    const floor = board.classList.contains("nativeToolbar") ? 62 : 10;
    const hit = (l,t) => avoid.find(r => l < r.right+6 && l+w > r.left-6 && t < r.bottom+6 && t+h > r.top-6);
    const padX = overview() ? 34 : 50, padY = overview() ? 30 : 44;
    const covers = (l,t) => x > l-padX && x < l+w+padX && y > t-padY && y < t+h+padY;
    // The docked slot stays put while its speaker moves, unless it would hide it.
    if (dock && current.placed && current.dock && current.edge === "dock" &&
        !covers(current.l,current.t)) {
      current.x = x;
      current.y = y;
      return true;
    }
    // Rest on the footer, then step over any control or chip in the way.
    const settle = l => {
      let t = foot - 10 - h;
      for (let i = 0; i <= avoid.length; i++) {
        const r = hit(l,t);
        if (!r) return t >= floor ? t : null;
        t = r.top - 8 - h;
      }
      return null;
    };
    const mid = Math.max(lo,Math.min((lo+hi-w)/2, hi-w));
    const far = Math.max(lo,hi-w);
    let lefts = x > (lo+hi)/2 ? [mid,lo,far] : [mid,far,lo];
    // The steady slot keeps its place from one speaker to the next while the
    // workspace and caption width are unchanged.
    if (dock && anchor && anchor.lo === lo && anchor.hi === hi && anchor.w === w)
      lefts = [anchor.l, ...lefts.filter(l => l !== anchor.l)];
    // Other members as flat boxes, built once per placement and only when a
    // slot has to be compared. A lead counts fully and three times as much.
    let cells = null;
    const crowd = (l,t) => {
      if (!cells) {
        cells = [];
        for (const cell of hits) {
          if (!cell.hex || cell.path === a.path) continue;
          const peer = agents.get(cell.path);
          const main = !!peer && groups.get(peer.cluster)?.root?.path === cell.path;
          const cx = ox+cell.x, cy = oy+cell.y;
          const rx = cell.w*(main ? .5 : .42), ry = cell.h*(main ? .44 : .3);
          cells.push(cx-rx, cx+rx, cy-ry, cy+ry, main ? 3 : 1);
        }
      }
      let area = 0;
      for (let i = 0; i < cells.length; i += 5)
        area += Math.max(0,Math.min(cells[i+1],l+w)-Math.max(cells[i],l)) *
                Math.max(0,Math.min(cells[i+3],t+h)-Math.max(cells[i+2],t)) * cells[i+4];
      return area;
    };
    let dockCrowd = 0;
    const docked = cover => {
      let pick = null, least = Infinity;
      for (const l of lefts) {
        const t = settle(l);
        if (t === null || (!cover && covers(l,t))) continue;
        // A dense or narrow view takes the first free slot. A small hive
        // takes the one that hides the least of its members.
        const area = dock ? 0 : crowd(l,t);
        if (area < least) { pick = [l,t,"dock","0 4px"]; least = area; }
        if (!least) break;
      }
      if (pick) dockCrowd = least;
      return pick;
    };
    const sticky = current.placed && current.edge && current.edge !== "dock";
    let best = dock && !sticky ? docked(false) : null, score = Infinity;
    if (!best && !detached) {
      const radius = cellRadius(a, overview());
      const dx = Math.round(radius * Math.sqrt(3)/2) + 12, dy = radius + 12;
      const fitX = l => Math.max(lo,Math.min(l, hi - w));
      const fitY = t => Math.max(12,Math.min(t, height - h - 12));
      // Centred on the speaker first, then slid along the same edge so the
      // caption can clear a lead or neighbour while the tail still reaches.
      const alongX = [fitX(x - w/2), fitX(x - 26), fitX(x - w + 26)];
      const alongY = [fitY(y - h/2), fitY(y - 26), fitY(y - h + 26)];
      const slots = [];
      for (let i = 0; i < 3; i++) {
        if (!i || alongX[i] !== alongX[0])
          slots.push([alongX[i], y-dy-h, "above", "0 4px", i], [alongX[i], y+dy, "below", "0 -4px", i]);
        if (!i || alongY[i] !== alongY[0])
          slots.push([x+dx, alongY[i], "right", "-4px 0", i], [x-dx-w, alongY[i], "left", "4px 0", i]);
      }
      // Keep the chosen edge and alignment through motion. Only score
      // neighbours when picking; never measure DOM in the loop.
      const rank = s => s[2] === current.edge ? (s[4] === current.align ? 2 : 1) : 0;
      if (current.edge) slots.sort((p,q) => rank(q) - rank(p));
      for (const slot of slots) {
        const [l,t,edge] = slot;
        if (l < lo-2 || t < floor || l+w > hi+2 || t+h > height-10 || hit(l,t)) continue;
        let area = crowd(l,t);
        // A grazing overlap is not worth leaving the edge already in use.
        if (sticky && edge === current.edge) area = Math.max(0, area - 160) * .7;
        if (area < score) { best = slot; score = area; }
        if (!score) break;
      }
    }
    // No clear room beside the speaker: use the footer slot unless it would
    // hide more of the hive, covering the speaker only when the dense or
    // narrow view leaves nowhere else.
    if (!best || (best[2] !== "dock" && score > 0)) {
      const low = docked(false);
      if (low && (!best || dock || dockCrowd <= score)) best = low;
      else if (!best) best = dock ? docked(true) : null;
    }
    if (!best) return false;
    const [l,t,edge,offset,align = 0] = best;
    if (dock && edge === "dock") anchor = {l,lo,hi,w};
    const vertical = edge === "above" || edge === "below";
    const reach = vertical ? x-l : y-t;
    const tail = Math.round(Math.max(20,Math.min(reach,(vertical ? w : h)-20)));
    // A tail that cannot reach its speaker is dropped, never left pointing
    // elsewhere. Once dropped on an edge it returns only when clearly back in
    // reach, so it does not flicker at the limit.
    const slack = drawn.plain && drawn.edge === edge ? 3 : 8;
    const plain = edge === "dock" || !trusted || !(Math.abs(reach - tail) <= slack);
    const spot = "translate3d(" + Math.round(l) + "px," + Math.round(t) + "px,0)";
    if (drawn.spot !== spot) el.style.transform = drawn.spot = spot;
    if (!plain && drawn.tail !== tail) el.style.setProperty("--tail", (drawn.tail = tail)+"px");
    if (drawn.edge !== edge) el.dataset.edge = drawn.edge = edge;
    if (drawn.plain !== plain) el.toggleAttribute("data-plain", drawn.plain = plain);
    Object.assign(current,{x,y,l,t,edge,offset,align,dock,placed:true});
    return true;
  }
  function place() {
    if (!current && !pending) return;
    if (pending && !wakeTimer && !current?.leaving) {
      if (blocked()) return clear();
      const next = pending.findLast(e => available(agents.get(speaker(e))) &&
        (invocationLabel(e) || tipBody(e)));
      if (next && current && current.path !== speaker(next) && !reduced.matches && el.animate)
        return hide();
      if (next) present(next);
      pending = null;
    }
    if (current) {
      const a = agents.get(current.path);
      // Reflow once after a resize; the chosen edge is kept when it still fits.
      if (a && stale && !review.station) Object.assign(current, measure(), {placed:false});
      stale = false;
      if (!a || review.station || !position(a)) clear();
    }
  }
  function refresh() {
    if (current && (!available(agents.get(current.path)) || blocked() ||
        (current.companion && current.companion.text !== accompanyingMessage(current.event)?.text) ||
        (!invocationLabel(current.event) && !tipBody(current.event)))) clear();
  }
  on(scope, "pointerdown", clear, {capture:true});
  // The caption is passive and unfocusable, so Escape is its keyboard dismissal.
  on(scope, "keydown", e => { if (e.key === "Escape" && current) clear(); });
  on(scope, "visibilitychange", clear);
  on(window, "blur", () => { blurred = true; clear(); });
  on(window, "focus", () => { blurred = false; });
  signal.addEventListener("abort", () => { clear(); watcher?.disconnect(); }, {once:true});
  return {offer, place, clear, refresh};
}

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
  let path = "", pendingPath = "", timer, pinned = false, exit;
  let metrics = null;
  // The batch entry is owned by the page and may be absent in older shells.
  let batch = null;
  function batchButton() {
    if (batch?.isConnected) return batch;
    batch = scope.getElementById("tipBatch");
    if (batch) batch.onclick = () => {
      const target = path;
      close();
      if (agents.has(target)) review.batchOpen?.(target);
    };
    return batch;
  }
  function cancel() {
    exit?.cancel();
    exit = null;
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
    $("tipExchanges").replaceChildren();
    for (const id of ["tipAssignment","tipProgress","tipEvent"]) $(id).textContent = "";
    metrics = null;
    invalidate();
  }
  function dismiss() {
    if (!path || reduced.matches || !tip.animate) return close();
    if (exit) return;
    exit = tip.animate([{opacity:1,translate:"0 0"}, {opacity:0,translate:"0 4px"}],
      {duration:150,easing:"ease-in",fill:"forwards"});
    const animation = exit;
    animation.onfinish = animation.oncancel = () => { if (exit === animation) close(); };
  }
  function place() {
    if (!path || !metrics) return;
    const a = agents.get(path);
    if (!a) return close();
    const x = ox + (a.px ?? a.x), y = oy + (a.py ?? a.y);
    if (x < 0 || x > width || y < 0 || y > height) return close();
    const { w, h, floor, ceiling } = metrics;
    const radius = cellRadius(a, overview());
    const side = Math.round(radius * Math.sqrt(3)/2) + 8, vertical = radius + 8;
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
    top = Math.round(Math.max(floor, Math.min(top, ceiling - h)));
    const hinge = board.mapHinge;
    if (hinge?.book && left < hinge.far && left + w > hinge.near) {
      left = x <= (hinge.near + hinge.far) / 2 ? hinge.far : hinge.near - w;
    } else if (hinge && !hinge.book && top < hinge.far && top + h > hinge.near) {
      top = Math.max(floor, hinge.near - h);
    }
    if (left !== metrics.left) tip.style.left = (metrics.left = left) + "px";
    if (top !== metrics.top) tip.style.top = (metrics.top = top) + "px";
  }
  function recent(lane, assignment) {
    // Both endpoints already index the same event. Read just the visible
    // tail, including a standalone message when no recipient was recorded.
    const offsets = lane?.通信 || [], end = before(offsets, endIndex);
    const latest = offsets.slice(Math.max(0, end - 12), end).reverse();
    const messages = lane?.messages || [];
    const message = messages[before(messages, endIndex) - 1];
    if (message != null && !latest.includes(message)) {
      latest.push(message);
      latest.sort((a,b) => b-a);
    }
    const result = [];
    for (const i of latest) {
      const e = events[i], cli = invocationLabel(e);
      if (e === assignment || (e.dst && e.src === e.dst)) continue;
      const line = tipBody(e);
      if (!cli && (!line || !["派工","消息","回传"].includes(e.kind))) continue;
      const body = line && (tipSummary(e) ? "摘要 · " : "") + line;
      result.push({time:clock(e.time), kind:cli || e.kind, peer:tipPeer(e,path), body,
        error:e.kind === "调用失败" || e.kind === "调用中断",
        message:i === message});
      if (result.length === 3) break;
    }
    return result;
  }
  function renderExchanges(items) {
    const list = $("tipExchanges");
    list.replaceChildren(...items.map(item => {
      const li = scope.createElement("li"), time = scope.createElement("time");
      const kind = scope.createElement("b");
      if (item.message) li.id = "tipMessage";
      li.dataset.kind = item.kind;
      time.textContent = item.time;
      kind.textContent = item.kind;
      if (item.error) kind.className = "tipError";
      li.append(time, kind);
      if (item.peer) {
        const peer = scope.createElement("span");
        peer.textContent = item.peer;
        if (item.body) li.append(" · ", peer);
        else {
          peer.className = "tipRoute";
          li.append(peer);
        }
      }
      if (item.body) {
        const body = scope.createElement("div");
        body.className = "exchangeBody";
        body.textContent = item.body;
        li.append(body);
      }
      return li;
    }));
    if (metrics && items.length) reveal(list.firstElementChild, 3);
  }
  function refresh() {
    inspector.refresh();
    activityTip.refresh();
    if (!path) return;
    const a = agents.get(path);
    if (!a || scrubbing) return close();
    const group = groups.get(a.cluster);
    const row = group?.row || rows.find((r) => r.id === id);
    if (!row) return close();
    const lane = historyIndex.paths.get(path);
    const last = (indices = []) => events[indices[before(indices, endIndex) - 1]];
    const e = last(lane?.全部);
    const request = (a.cli && last(lane?.tasks)) || last(lane?.assignments);
    const assignment = tipBody(request), progress = tipBody(last(lane?.progress));
    const dispatch = request?.kind === "派工" && assignment ? request : null;
    const exchanges = recent(lane, dispatch);
    const usage = a.usage?.limit
      ? "上下文\u00a0" + Math.min(100, Math.round(100 * a.usage.context / a.usage.limit)) + "%" : "";
    const runtime = a.runtime || row.runtime;
    const callerPath = a.cli && a.parentPath;
    const relation = a.cli && callDescription(
      callObservation(a, historyIndex, endIndex, cursor === null), cursor === null);
    const values = {
      tipName: name(path),
      tipState: cellState(a),
      tipTask: (group ? group.letter + " · " : "") + row.title,
      tipCaller: a.invoker ? "来自 " + a.invoker : "",
      tipMeta: [relation ? relation.response : roleOf(a),
        relation ? relation.association : "", source({runtime}),
        !a.cli && a.model !== source({runtime}) ? a.model : "",
        a.cli && !a.linked ? "" : "工具 " + a.calls + " 次", usage, row.stale ? "上次快照" : ""].filter(Boolean).join(" · "),
      tipEvidence: relation ? relation.detail + " 追踪 ›" : "",
      tipAssignment: dispatch ? [clock(dispatch.time), "派工", tipPeer(dispatch,path),
        tipSummary(dispatch) ? "摘要" : "", assignment].filter(Boolean).join(" · ") :
        assignment ? "分工 · " + assignment :
        a.omitted ? "未提取到可共享的摘要" :
        a.metadataOnly && !a.cli ? "仅同步元数据，未共享正文" : "",
      tipProgress: progress && progress !== assignment ? "进展 · " + progress : "",
      tipEvent: e && !e.dst && !invocationLabel(e) && e.text !== "正文未同步" &&
        !["进展","任务","派工","消息","回传"].includes(e.kind)
        ? [clock(e.time), e.kind, hiddenTool(e) ? "已隐藏详情" : ""].filter(Boolean).join(" · ") : "",
      tipFold: a.hidden ? "展开" : "折叠",
    };
    // Batch review is offered only on a lead that has direct reports.
    const lead = !!a.children.length && typeof review.batchOpen === "function" &&
      (group?.root ? group.root.path === path : path === "/root");
    const exchangeKey = JSON.stringify(exchanges);
    const key = JSON.stringify([values, runtime, !!a.children.length, !!a.hidden, lead]);
    if (metrics?.key === key && metrics.exchangeKey === exchangeKey) return;
    if (metrics?.exchangeKey !== exchangeKey) renderExchanges(exchanges);
    for (const [id, value] of Object.entries(values)) {
      const el = $(id);
      if (el.textContent !== value) {
        el.textContent = value;
        if (metrics && ["tipEvent","tipState","tipAssignment","tipProgress"].includes(id)) reveal(el, 3);
      }
    }
    $("tipState").style.setProperty("--state", values.tipState === "已回传" ? mint : stateColors[a.status] || "#889293");
    caller.hidden = !callerPath;
    evidence.hidden = !a.cli;
    if ($("tipIcon").dataset.runtime !== runtime) {
      $("tipIcon").innerHTML = runtimeIcon({runtime});
      $("tipIcon").dataset.runtime = runtime || "";
    }
    $("tipFold").hidden = !a.children.length && !a.hidden;
    const batchEntry = batchButton();
    if (batchEntry) batchEntry.hidden = !lead;
    tip.hidden = false;
    if (!metrics) $("tipContent").scrollTop = 0;
    const origin = board.getBoundingClientRect().top;
    const floor = Math.max(10, $("dispatch").getBoundingClientRect().bottom - origin + 8);
    const foot = board.querySelector("footer").getBoundingClientRect();
    const hinge = board.mapHinge;
    const ceiling = hinge && !hinge.book ? hinge.near :
      foot.height ? Math.min(height - 10, foot.top - origin - 8) : height - 10;
    const gap = cellRadius(a, overview()) + 8;
    const below = ceiling - (oy + (a.py ?? a.y) + gap);
    const above = oy + (a.py ?? a.y) - gap - floor;
    const room = Math.max(below, above);
    const x = ox + (a.px ?? a.x);
    const roomForSide = Math.max(x, width - x) >= tip.offsetWidth + gap + 10;
    const cap = !roomForSide && room >= 186 ? room : ceiling - floor;
    tip.style.maxHeight = Math.max(88, cap) + "px";
    metrics = { key, exchangeKey, floor, ceiling, w: tip.offsetWidth, h: tip.offsetHeight };
    place();
  }
  function show(next, pin = true) {
    cancel();
    if (!agents.has(next)) return close();
    activityTip.clear();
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
    timer = setTimeout(() => next ? show(next, false) : dismiss(), next ? 170 : 220);
  }
  on(tip, "pointerenter", cancel);
  on(tip, "pointerleave", (e) => {
    if (e.pointerType === "mouse") preview("");
  });
  on(tip, "focusin", cancel);
  // Arrow keys walk the visible actions, so the row is one short hop from Tab.
  on(tip, "keydown", (e) => {
    if (!["ArrowLeft","ArrowRight","Home","End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    const row = e.target.closest?.(".tipActions");
    if (!row) return;
    const buttons = [...row.querySelectorAll("button:not([hidden])")];
    const at = buttons.indexOf(e.target);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 :
      (at + step + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll:true });
  });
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
  on(scope, "visibilitychange", () => { if (document.hidden) close(); });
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
  $("tipClose").onclick = dismiss;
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
  return { show, close, dismiss, preview, refresh, place };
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
    let linked = 0, returned = 0, failed = 0, pending = 0, partial = false;
    const current = rows.find(r => r.id === id);
    for (const n of nodes) {
      if (!cliRole(n.role) || !graph?.representative.has(n.path)) continue;
      const obs = callObservation(n, historyIndex, endIndex, live);
      const group = groups.get(n.cluster), row = group?.row || current;
      if (!row) continue;
      partial ||= !!(group?.partial || row.truncated);
      if (obs.linked) linked++;
      if (obs.status === "已请求") pending++;
      else if (obs.status === "已返回") returned++;
      else failed++;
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
    const key = JSON.stringify([page,items.length,shown.length,linked,returned,failed,pending,partial,live,filter.value,selectedPath]);
    if (key === previous) return;
    previous = key;
    $("callsSummary").textContent = [
      items.length + " 次调用",
      returned + " 已收到返回",
      failed ? failed + " 失败/中断" : "",
      pending + " 未见返回",
      linked + " 已关联",
    ].filter(Boolean).join(" · ");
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
      const status = make("span",copy.response + " ↗");
      if (["失败","中断"].includes(obs.status)) status.className = "callError";
      button.append(status,head,make("small",[
        time ? clock(time) : "",copy.association,stale ? "上次快照" : ""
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
