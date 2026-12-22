// Read the same graph and history prefix as the cells. The spotlight is an
// opacity mask, so filters neither unfold branches nor re-pack the canvas.
function spotlightRoutes(visible, history, end, pivot, mode) {
  const root = visible.get(pivot), lit = new Set([pivot]), matches = [];
  if (!root) return {lit, matches};
  const include = a => {
    matches.push(a.path);
    while (a && !lit.has(a.path)) {
      lit.add(a.path);
      a = visible.get(a.parentPath);
    }
  };
  if (mode === "all" || mode === "up") {
    for (let a = visible.get(root.parentPath); a; a = visible.get(a.parentPath)) include(a);
  }
  const queue = [root];
  let slow, duration = -1;
  for (const a of queue) {
    if (mode === "up") break;
    queue.push(...a.children);
    if (mode === "approval" && a.status === "等待确认") include(a);
    if (mode === "failed" && ["中断","失败"].includes(a.status)) include(a);
    if (a === root) continue;
    if (mode === "all" || mode === "down") include(a);
    if (mode !== "waiting" && mode !== "duration") continue;
    const lane = history.paths.get(a.path);
    const requests = lane?.assignments || [], replies = lane?.replies || [];
    const n = before(requests, end), m = before(replies, end);
    if (!n) continue;
    if (mode === "waiting" && (!m || replies[m-1] < requests[n-1])) include(a);
    // Never pair ambiguous dispatches. These spans are observed wall time
    // to a return, not runtime or a sum of potentially parallel work.
    if (mode !== "duration" || n !== 1 || m !== 1 || replies[0] <= requests[0]) continue;
    const span = Date.parse(history.events[replies[0]].time) - Date.parse(history.events[requests[0]].time);
    if (span >= 0 && span > duration) {
      duration = span;
      slow = a;
    }
  }
  if (slow) include(slow);
  return {lit, matches, duration};
}

// Use wall time for aligned tracks when reliable, with an event-order fallback.
// This scale is shared by all rows including tasks with differing start times.
function trackScale(items) {
  const times = items.map(e => Date.parse(e.time));
  const first = times[0], span = times.at(-1) - first;
  const timed = span > 0 && times.every((t, i) => Number.isFinite(t) && (!i || t >= times[i-1]));
  const positions = times.map((t, i) => timed ? (t-first)/span : i/Math.max(1,times.length-1));
  return {
    timed,
    percent: i => positions[i] * 100,
    nearest(value) {
      const right = before(positions,value);
      if (value >= 1) return positions.length - 1;
      if (!right) return 0;
      return value - positions[right-1] < positions[right] - value ? right-1 : right;
    },
  };
}

function installSpotlight() {
  const slot = scope.createElement("section");
  slot.id = "spotTray";
  slot.hidden = true;
  slot.setAttribute("aria-label","调用关系与时间轨道");
  const close = icon("M5 5l10 10M15 5 5 15");
  slot.innerHTML =
    '<div id="beam" hidden><button id="beamNode" class="cut" title="定位聚光节点"></button>' +
    '<select id="beamMode" aria-label="聚光范围">' +
    '<option value="all">调用关系</option><option value="up">调用方</option>' +
    '<option value="down">下游分支</option><option value="waiting">未见回传</option>' +
    '<option value="approval">等待确认</option>' +
    '<option value="failed">失败与中断</option><option value="duration">最久回传</option></select>' +
    '<button id="beamNext" title="定位下一个匹配节点"></button>' +
    '<button id="beamClose" aria-label="退出聚光">' + close + '</button></div>' +
    '<div id="tracks" hidden><div class="trackHead"><strong>多轨回放</strong>' +
    '<span id="trackEvent" class="cut"></span><button id="trackClose" aria-label="收起多轨回放">' +
    close + '</button></div><div id="trackScroll"><div id="trackNames"></div>' +
    '<div id="trackSurface"><div id="trackInk"></div><i id="trackCursor"></i></div></div>' +
    '<div id="trackAxis"><span id="trackStart"></span><span id="trackUnit"></span>' +
    '<span id="trackEnd"></span></div></div>';
  board.append(slot);
  const button = scope.createElement("button");
  button.type = "button";
  button.id = "multiTrack";
  button.title = "多轨回放";
  button.setAttribute("aria-label",button.title);
  button.setAttribute("aria-controls","tracks");
  button.setAttribute("aria-expanded","false");
  button.innerHTML = icon("M2 4h12 M7 10h11 M2 16h8 M17 2v4 M4 8v4 M13 14v4");
  $("stepNext").after(button);
  const followButton = scope.createElement("button");
  followButton.id = "followActivity";
  followButton.type = "button";
  followButton.setAttribute("aria-pressed","false");
  followButton.innerHTML = icon("M3 7V3h4 M13 3h4v4 M17 13v4h-4 M7 17H3v-4 M7 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0") +
    "<span>跟随最新活动</span>";
  $("toggle").after(followButton);
  const beam = $("beam"), selector = $("beamMode"), next = $("beamNext");
  const tracksPanel = $("tracks"), trackNames = $("trackNames"), surface = $("trackSurface");
  let target = "", mask = null, results = [], position = 0;
  let fade = null, following = false, seen = null, lift = 0;
  const opacityFor = (set,path) => !set || set.has(path) ? 1 : 0.24;
  function opacity(path) {
    const value = opacityFor(mask,path);
    if (!fade) return value;
    const p = Math.min(1, (layoutTime - fade.start)/195);
    if (p >= 1 || reduced.matches || snapLayout) {
      fade = null;
      return value;
    }
    return value + (opacityFor(fade.previous,path)-value) * (1-p)**3;
  }
  function setMask(newMask) {
    if (mask === newMask || (mask && newMask && mask.size === newMask.size &&
        [...newMask].every(path => mask.has(path)))) return;
    fade = null;
    if (!reduced.matches && !scrubbing && !snapLayout && agents.size) {
      fade = {previous:mask, start:layoutTime};
      layoutUntil = Math.max(layoutUntil, layoutTime+195);
    }
    mask = newMask;
    invalidate();
  }
  function syncTray() {
    slot.hidden = beam.hidden && tracksPanel.hidden;
    board.classList.toggle("hasSpotTray",!slot.hidden);
    board.classList.toggle("hasTracks",!tracksPanel.hidden);
  }
  function clear() {
    target = "";
    results = [];
    beam.hidden = true;
    $("beamNode").textContent = next.textContent = "";
    setMask(null);
    syncTray();
  }
  function refresh() {
    if (!target) return;
    if (!agents.has(target)) return clear();
    const mode = selector.value;
    const {lit,matches,duration} = spotlightRoutes(agents,historyIndex,endIndex,target,mode);
    setMask(lit);
    results = matches;
    const group = groups.get(agents.get(target).cluster);
    const who = (group ? group.letter + " · " : "") + name(target);
    if ($("beamNode").textContent !== who) $("beamNode").textContent = who;
    next.disabled = !matches.length;
    const label = !matches.length ? "无匹配"
      : mode === "duration" ? (duration/1000).toLocaleString(undefined,{maximumFractionDigits:1}) + " 秒 ↗"
      : matches.length + " 项 ↗";
    if (next.textContent !== label) next.textContent = label;
    next.title = mode === "duration"
      ? "定位单次派工到单次回传间隔最久的可见分支，排除多次派工或回传"
      : "定位下一个可见匹配节点";
  }
  function show(path) {
    if (!agents.has(path)) return false;
    follow(false);
    review.endTrace();
    target = path;
    selector.value = "all";
    position = 0;
    beam.hidden = false;
    syncTray();
    refresh();
    reveal(beam);
    return true;
  }
  selector.onchange = () => { position = 0; refresh(); };
  next.onclick = () => {
    if (results.length) glide(() => centerOn(results[position++ % results.length]));
  };
  $("beamNode").onclick = () => glide(() => centerOn(target));
  $("beamClose").onclick = clear;

  // Manual navigation always wins. In overview follow the newest observed
  // event's actual cluster; never switch the user's locked task.
  function live(event = events[endIndex-1]) {
    if (!following || !event || cursor !== null || event === seen || drag || document.hidden ||
        !scope.getElementById("chooser").hidden || scope.querySelector("dialog[open]")) return;
    const node = graph?.representative.get(event.dst || event.src) || graph?.representative.get(event.src);
    if (!node) return;
    seen = event;
    if (overview() && node.cluster !== currentGroup) {
      currentGroup = node.cluster;
      updateGroups(event);
    }
    if (node.path !== anchorPath || dx || dy) glide(() => centerOn(node.path));
  }
  function follow(enable) {
    const active = enable === true;
    if (following === active) return active;
    if (active) {
      clear();
      toggleTracks(false);
      tips.close();
      stopGlide();
      if (cursor !== null || pendingSeek !== null) seek(null);
      selected = null;
      focusId = "";
      feed();
    }
    following = active;
    seen = null;
    followButton.setAttribute("aria-pressed", String(active));
    followButton.querySelector("span").textContent = active ? "停止跟随活动" : "跟随最新活动";
    if (active) live();
    toolbar.refresh(rows.find(r=>r.id===id));
    invalidate();
    return following;
  }
  followButton.onclick = () => follow(!following);
  window.flowIsFollowing = () => following;
  window.flowFollowLive = follow;
  window.flowPencilMark = () => {
    if (target) {clear(); return false;}
    return show(hover || focusId || groups.get(currentGroup)?.root?.path || "/root");
  };
  on(document,"visibilitychange",() => { if (!document.hidden) live(); });

  // A glass sheet over the existing footer. The fixed-size canvas and its
  // clock remain the sole rendering and playback authorities.
  let sourceEvents, scale, renderedEnd, renderedGraph, pointer, firstGroup;
  // Lift the view as one sheet opens, keeping the same scale and world layout.
  // Use a stable space reservation as lanes appear and disappear while seeking.
  function positionTracks() {
    const next = tracksPanel.hidden || review.station ? 0
      : Math.min(height * 0.26, Math.min(height * 0.24, 196)/2 + 50);
    if (lift === next) return;
    lift = next;
    glide(camera);
  }
  on(window,"resize",positionTracks);
  const stationChanges = new MutationObserver(() => {
    if (review.station && !tracksPanel.hidden) toggleTracks(false);
  });
  stationChanges.observe(board,{attributes:true,attributeFilter:["class"]});
  signal.addEventListener("abort",()=>stationChanges.disconnect(),{once:true});
  const ink = $("trackInk");
  surface.setAttribute("role","slider");
  surface.tabIndex = 0;
  surface.setAttribute("aria-label","按轨道时间回放事件");
  surface.setAttribute("aria-valuemin","0");
  function toggleTracks(open) {
    if ((open && review.station) || tracksPanel.hidden === !open) return;
    tracksPanel.hidden = !open;
    button.setAttribute("aria-expanded",String(open));
    syncTray();
    positionTracks();
    if (open) {
      firstGroup = agents.get(target)?.cluster || currentGroup;
      tips.close();
      follow(false);
      tracks();
      reveal(tracksPanel);
    } else {
      sourceEvents = scale = renderedGraph = pointer = null;
      trackNames.replaceChildren();
      ink.replaceChildren();
      for (const key of ["trackStart","trackEvent","trackEnd"]) $(key).textContent = "";
      surface.removeAttribute("aria-valuetext");
    }
  }
  $("trackClose").onclick = () => toggleTracks(false);
  button.onclick = () => toggleTracks(tracksPanel.hidden);
  function tracks() {
    button.disabled = !events.length;
    if (tracksPanel.hidden) return;
    if (!events.length || review.station) return toggleTracks(false);
    if (sourceEvents === events && renderedGraph === graph && renderedEnd === endIndex) return;
    if (sourceEvents !== events) {
      sourceEvents = events;
      scale = trackScale(events);
      $("trackStart").textContent = scale.timed ? clock(events[0].time) : "1";
      $("trackEnd").textContent = scale.timed ? clock(events.at(-1).time) : events.length;
      $("trackUnit").textContent = (scale.timed ? "活动跨度" : "事件顺序") + " · 箭头表示交接";
      surface.setAttribute("aria-valuemax",events.length-1);
    }
    renderedGraph = graph;
    renderedEnd = endIndex;
    const e = events[endIndex-1], value = clock(e.time) + " · " + e.kind + " · " + activity(e);
    $("trackEvent").textContent = value;
    $("trackEvent").title = value;
    surface.setAttribute("aria-valuenow",endIndex-1);
    surface.setAttribute("aria-valuetext",value);
    $("trackCursor").style.left = scale.percent(endIndex-1) + "%";
    const lanes = new Map(), spans = [];
    const ordered = [...agents.values()];
    if (firstGroup) ordered.sort((a,b) => Number(b.cluster === firstGroup) - Number(a.cluster === firstGroup));
    for (const a of ordered) {
      const offsets = historyIndex.paths.get(a.path)?.全部;
      const count = offsets ? before(offsets,endIndex) : 0;
      if (!count) continue;
      const lane = lanes.size;
      lanes.set(a.path,lane);
      let item = trackNames.children[lane];
      if (!item) {
        item = scope.createElement("button");
        item.className = "cut";
        item.type = "button";
        item.onclick = () => {clear(); locate(item.path);};
        trackNames.append(item);
      }
      item.path = a.path;
      const label = (groups.get(a.cluster)?.letter ? groups.get(a.cluster).letter + " · " : "") + name(a.path);
      if (item.textContent !== label) item.textContent = label;
      item.title = label + " · " + a.status;
      item.setAttribute("aria-label","定位 " + item.title);
      const tint = stateColors[a.status] || stateColors.静默;
      const left = scale.percent(offsets[0]), right = scale.percent(offsets[count-1]);
      item.style.setProperty("--lane",tint);
      const current = e.src === a.path || e.dst === a.path;
      item.classList.toggle("current",current);
      spans.push('<i class="trackSpan" style="--lane:' + tint + ';--row:' + lane + ';left:' +
        left + '%;width:' + (right-left) + '%"></i>');
    }
    while (trackNames.children.length > lanes.size) trackNames.lastChild.remove();
    // Only recorded handoffs get arrows. Cap the number painted at a time
    // without discarding any of the underlying events when seeking.
    const transfers = historyIndex.paths.get("").通信;
    const candidates = before(transfers,endIndex);
    let remaining = 64;
    for (let j = candidates-1; j >= Math.max(0,candidates-512) && remaining; --j) {
      const i = transfers[j], handoff = events[i];
      const from = lanes.get(handoff.src), to = lanes.get(handoff.dst);
      if (from == null || to == null || from === to) continue;
      if (!["派工","回传","调用","返回","调用失败","调用中断"].includes(handoff.kind)) continue;
      spans.push('<i class="trackArrow' + (to < from ? ' up' : '') + '" data-offset="' + i +
        '" title="' + esc(clock(handoff.time) + " · " + handoff.kind + " · " + activity(handoff)) +
        '" style="color:' +
        color(handoff) + ';left:' + scale.percent(i) + '%;--row:' + Math.min(from,to) +
        ';--reach:' + Math.abs(to-from) + '"></i>');
      --remaining;
    }
    $("trackUnit").title = "横线表示首次至最近一次活动，箭头最多显示最近 512 条通信中的 64 次交接";
    // Labels from event records are escaped. All geometry is numeric.
    ink.innerHTML = spans.join("");
  }
  function queueTrack(index) {
    if (!events.length) return;
    stopGlide();
    playing = false;
    pendingSeek = Math.max(0, Math.min(events.length-1,index));
    invalidate();
  }
  function pointTrack(e) {
    if (!pointer || pointer.id !== e.pointerId || !scale || !pointer.width) return;
    if (Math.abs(e.clientX-pointer.start) > 2) pointer.offset = null;
    queueTrack(pointer.offset ?? scale.nearest((e.clientX-pointer.x)/pointer.width));
  }
  on(surface,"pointerdown",e=>{
    if (!e.isPrimary || e.button !== 0 || !scale) return;
    surface.setPointerCapture(e.pointerId);
    const rect = surface.getBoundingClientRect();
    // Chrome may retarget touches near a thin arrow or a button. Snap only
    // when the contact point itself lands on a handoff.
    const hit = e.pointerType === "touch" ? scope.elementFromPoint(e.clientX,e.clientY) : e.target;
    const offset = hit?.dataset.offset;
    pointer = {id:e.pointerId,x:rect.x,width:rect.width,start:e.clientX,
      offset:offset == null ? null : +offset};
    if (e.pointerType !== "touch") pointTrack(e);
  });
  on(surface,"pointermove",pointTrack);
  on(surface,"pointerup",e=>{
    if (pointer?.id !== e.pointerId) return;
    pointTrack(e);
    pointer = null;
    flushSeek();
  });
  on(surface,"lostpointercapture",e=>{if (pointer?.id === e.pointerId) pointer = null;});
  on(surface,"keydown",e=>{
    const step = {ArrowLeft:-1, ArrowDown:-1, ArrowUp:1, ArrowRight:1,
      PageDown:-10, PageUp:10, Home:-events.length, End:events.length}[e.key];
    if (typeof step !== "number") return;
    e.preventDefault();
    queueTrack((pendingSeek ?? cursor ?? events.length-1) + step);
  });
  function escape() {
    if (!tracksPanel.hidden) toggleTracks(false);
    else if (target) clear();
    else return false;
    return true;
  }
  function reset() {
    clear();
    toggleTracks(false);
    follow(false);
    fade = null;
  }
  return {get target(){return target;},get lift(){return lift;},
    get active(){return !!mask;},includes:path=>mask?.has(path),
    show,refresh,tracks,escape,opacity,live,follow,reset};
}
