// The locator stays a regular keyboard/click target. Only a deliberate hold
// takes over its pointer sequence, leaving map panning and page scrolling alone.
function installTrail() {
  const trigger = $("locate");
  const make = (tag, id, label) => {
    const el = document.createElement(tag);
    el.id = id;
    el.hidden = true;
    el.setAttribute("aria-label", label);
    if (tag === "button") el.type = "button";
    board.append(el);
    return el;
  };
  const crumbs = make("nav","trailCrumbs","所在分支");
  const hint = make("output","trailHint","滑动选择节点");
  const jump = make("button","trailReturn","查看屏幕外的新回传");
  const undo = make("button","trailUndo","回到跳转前的位置");
  undo.textContent = "↶  回到原位";
  trigger.setAttribute("aria-description","轻点查找，长按后上下滑动切换父子节点");
  let gesture, hold, suppressUntil = 0, labelKey = "", restore, expiry;
  const incoming = new Map();
  const current = () => agents.get(focusId) || agents.get(anchorPath) ||
    groups.get(currentGroup)?.root || agents.get("/root") || agents.values().next().value;
  function lineage(a) {
    const branch = [];
    while (a && branch.length < 64) {
      branch.push(a);
      a = agents.get(a.parentPath);
    }
    return branch.reverse();
  }
  function close() {
    clearTimeout(hold);
    gesture = null;
    hint.hidden = true;
  }
  function preview() {
    const g = gesture;
    const offset = Math.round((g.y - g.start) / 38);
    g.index = Math.min(g.list.length - 1, Math.max(0, g.base + offset));
    hint.textContent = (g.index ? "↑ " : "") + name(g.list[g.index]) +
      (g.index < g.list.length - 1 ? " ↓" : "");
    hint.hidden = false;
  }
  on(trigger, "pointerdown", e => {
    if (!e.isPrimary || e.button !== 0 || !agents.size) return;
    close();
    suppressUntil = 0;
    trigger.setPointerCapture(e.pointerId);
    gesture = {pointer:e.pointerId, start:e.clientY, y:e.clientY};
    hold = setTimeout(() => {
      const g = gesture, path = lineage(current());
      if (!g || !path.length) return;
      g.base = path.length - 1;
      while (path.length < 64) {
        const next = path.at(-1).children?.[0];
        if (!next || !agents.has(next.path)) break;
        path.push(next);
      }
      g.list = path.map(a => a.path);
      preview();
      reveal(hint);
    }, 400);
  });
  on(trigger, "pointermove", e => {
    if (e.pointerId !== gesture?.pointer) return;
    gesture.y = e.clientY;
    if (gesture.list) preview();
    else if (Math.abs(gesture.y-gesture.start) > 10) close();
  });
  on(trigger, "pointerup", e => {
    if (e.pointerId !== gesture?.pointer) return;
    const path = gesture.list?.[gesture.index];
    close();
    if (path) {
      suppressUntil = performance.now() + 600;
      revealNode(path);
    }
  });
  for (const event of ["pointercancel","lostpointercapture"]) on(trigger,event,close);
  on(trigger,"contextmenu",e => e.preventDefault());
  on(trigger,"click",e => {
    if (e.detail && performance.now() < suppressUntil) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, {capture:true});
  function reset() {
    close();
    clearTimeout(expiry);
    restore = null;
    incoming.clear();
    jump.hidden = undo.hidden = crumbs.hidden = true;
  }
  function offer(batch, since) {
    if (cursor !== null || !board.hasAttribute("data-map")) return;
    for (const e of batch) {
      if ((e.kind !== "回传" && e.kind !== "返回") || !e.dst ||
          e.dst !== e.src.slice(0,e.src.lastIndexOf("/")) || (since && e.time < since)) continue;
      incoming.delete(e.src);
      incoming.set(e.src, e.time);
      if (incoming.size > 48) incoming.delete(incoming.keys().next().value);
    }
  }
  function edge() {
    if (!incoming.size) { jump.hidden = true; return; }
    const hinge = board.mapHinge;
    const w = hinge?.book ? hinge.near : width, h = hinge && !hinge.book ? hinge.near : height;
    let x, y;
    for (const [path, time] of incoming) {
      const a = graph?.representative.get(path);
      const lane = historyIndex.paths.get(path);
      const reply = returnIndex(lane, events, endIndex);
      if (!a || events[reply]?.time !== time || groups.get(a.cluster)?.row.stale ||
          (!overview() && rows.find(r => r.id === id)?.stale)) {
        incoming.delete(path);
        continue;
      }
      const px = ox + a.x, py = oy + a.y;
      if (px >= 32 && px <= width-32 && py >= 80 && py <= height-100 &&
          (!hinge || (hinge.book ? px : py) < hinge.near || (hinge.book ? px : py) > hinge.far)) {
        incoming.delete(path);
        continue;
      }
      x = px - w/2;
      y = py - h/2;
    }
    if (!incoming.size || w < 140 || h < 248) { jump.hidden = true; return; }
    const angle = Math.atan2(y,x);
    const scale = Math.min((w/2-60)/Math.max(1,Math.abs(x)),(h/2-112)/Math.max(1,Math.abs(y)));
    jump.style.left = (w/2 + x*scale) + "px";
    jump.style.top = (h/2 + y*scale) + "px";
    const text = "→↘↓↙←↖↑↗"[(Math.round(angle*4/Math.PI)+8)%8] + " " + incoming.size + " 回传";
    if (jump.textContent !== text) jump.textContent = text;
    if (jump.hidden && !restore) { jump.hidden = false; reveal(jump); }
  }
  on(jump,"click",() => {
    const path = Array.from(incoming.keys()).at(-1);
    if (!path) return;
    restore = {anchorPath,focusId,dx,dy,currentGroup,folds:[...folded]};
    incoming.delete(path);
    jump.hidden = true;
    undo.hidden = false;
    revealNode(path);
    clearTimeout(expiry);
    expiry = setTimeout(() => { restore = null; undo.hidden = true; edge(); }, 7000);
  });
  on(undo,"click",() => {
    if (!restore) return;
    const old = restore;
    reset();
    tips.close();
    stopGlide();
    folded.clear();
    for (const path of old.folds) folded.add(path);
    currentGroup = groups.has(old.currentGroup) ? old.currentGroup : currentGroup;
    focusId = graph.representative.has(old.focusId) ? old.focusId : "";
    update();
    glide(() => { centerOn(old.anchorPath); panTo(old.dx,old.dy); });
  });
  function refresh() {
    if (!board.hasAttribute("data-map")) { reset(); return; }
    if (cursor !== null && (incoming.size || restore)) reset();
    edge();
    const paths = (focusId || anchorPath) ? lineage(current()).slice(-3) : [];
    crumbs.hidden = paths.length < 2;
    const key = JSON.stringify(paths.map(a => [a.path,name(a.path)]));
    if (key === labelKey) return;
    labelKey = key;
    crumbs.replaceChildren(...paths.map((a,i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name(a.path);
      b.title = b.textContent;
      if (i === paths.length-1) b.setAttribute("aria-current","location");
      b.onclick = () => revealNode(a.path);
      return b;
    }));
  }
  on(window, "blur", close);
  on(board, "maplayout", refresh);
  signal.addEventListener("abort", () => {
    reset();
    for (const element of [crumbs,hint,jump,undo]) element.remove();
  }, {once:true});
  return {offer,refresh,edge,reset};
}

// Bind the bookmark to one authenticated browser session. Only store opaque
// comparisons and a replay position. A new login cannot restore another view.
function installBookmark() {
  const scope = board.dataset.resume;
  const key = "relaycomb.map.v1";
  const enabled = scope && !location.hash && /Android/i.test(navigator.userAgent);
  let record, timer, last;
  const tag = value => {
    let hash = 2166136261;
    for (const ch of scope + value) hash = Math.imul(hash ^ ch.charCodeAt(0),16777619);
    return (hash >>> 0).toString(36);
  };
  const eventTag = e => tag([e.time,e.src,e.dst,e.kind].join("|"));
  if (enabled) {
    try {
      const data = JSON.parse(localStorage.getItem(key));
      if (data?.scope === scope && Date.now()-data.saved < 30*86400000) record = data;
      else localStorage.removeItem(key);
    } catch {}
  }
  function save() {
    if (!enabled || !rev || record || !nodes.length) return;
    const state = {scope, overview:overview(), task:tag(overview() ? groups.get(currentGroup)?.row.id : id),
      node:tag(focusId || anchorPath), position:events[cursor] ? eventTag(events[cursor]) : null};
    const next = JSON.stringify(state);
    if (next === last) return;
    try {
      localStorage.setItem(key, JSON.stringify({...state,saved:Date.now()}));
      last = next;
    } catch {}
  }
  function schedule() {
    if (!enabled || timer) return;
    timer = setTimeout(() => { timer = 0; save(); }, 650);
  }
  function restore() {
    if (!record || !rows.length) return false;
    const target = rows.find(r => tag(r.id) === record.task);
    if (!target) { record = null; return false; }
    if (!record.overview && id !== target.id) {
      choose(target.id);
      return true;
    }
    const old = record;
    record = null;
    if (old.overview) currentGroup = [...groups.values()].find(g => g.row.id === target.id)?.key || currentGroup;
    const index = old.position ? events.findIndex(e => eventTag(e) === old.position) : -1;
    if (index >= 0) cursor = index;
    const node = nodes.find(a => tag(a.path) === old.node && (!old.overview || a.cluster === currentGroup));
    if (node) focusId = anchorPath = node.path;
    return false;
  }
  if (enabled) {
    on(window,"pagehide",save);
    on(document,"visibilitychange",() => { if (document.hidden) save(); });
    signal.addEventListener("abort",() => clearTimeout(timer),{once:true});
  }
  return {schedule,restore};
}
