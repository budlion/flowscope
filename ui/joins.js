// Compare the incoming live snapshots, never the folded graph or the replay cursor.
// Keep only the visible tasks and a bounded history of paths that dropped out.
function joinChanges(previous, snapshot, key) {
  const tasks = new Map(), added = [];
  const refs = key.startsWith("@all:") ? snapshot.clusters || [] : [{ id: key, key: "" }];
  const rowsById = new Map(snapshot.rows.map((row) => [row.id, row]));
  const byCluster = new Map(refs.map((ref) => [ref.key, []]));
  for (const node of snapshot.nodes) byCluster.get(node.cluster || "")?.push(node);

  for (const ref of refs) {
    const row = rowsById.get(ref.id), members = byCluster.get(ref.key);
    if (!row || row.stale || !members.length ||
        (row.origin === "server" && snapshot.sync && snapshot.sync.state !== "已同步")) continue;

    const root = ref.key + "/root";
    if (!members.some((n) => n.path === root)) continue;
    const old = previous?.key === key && previous.tasks.get(row.id);
    const continuous = old && old.start === row.start && old.cluster === ref.key;
    // A wider snapshot can reveal old nodes, even when no new work started.
    const complete = !(row.count > members.length);
    const mayJoin = continuous && (old.complete || row.count > old.count);
    const paths = new Set();
    for (const node of members) {
      if (cliRole(node.role)) continue;
      const path = node.path;
      if (!path.startsWith(root + "/") || paths.has(path)) continue;
      paths.add(path);
      if (!mayJoin || old.seen.has(path) || Date.parse(node.start) < old.latest) continue;
      added.push({ task: row.id, path, role: node.role, nick: node.nick });
    }
    const seen = new Set(paths);
    if (continuous) {
      for (const path of old.seen) {
        if (seen.size >= 1024) break;
        seen.add(path);
      }
    }
    const latest = Date.parse(row.last);
    tasks.set(row.id, {
      paths, seen, complete, count: row.count, cluster: ref.key,
      start: row.start, title: row.title,
      latest: Math.max(continuous ? old.latest : 0, Number.isFinite(latest) ? latest : 0),
    });
  }
  return { state: { key, tasks }, added };
}

let joinState, joinBanner, joinTarget, joinTimer, joinLive, joinCount = 0, joinMultiple = false;
function joinTaskLabel() {
  return (joinMultiple ? "最近加入 · " : "") + joinState.tasks.get(joinTarget.task).title;
}
function dismissJoin() {
  clearTimeout(joinTimer);
  joinTarget = null;
  joinCount = 0;
  joinMultiple = false;
  if (joinLive) joinLive.textContent = "";
  if (joinBanner) {
    joinBanner.classList.remove("show");
    joinBanner.setAttribute("aria-hidden", "true");
    joinBanner.inert = true;
  }
}
function resetJoins() {
  joinState = null;
  dismissJoin();
}
function scheduleJoinDismissal() {
  clearTimeout(joinTimer);
  if (joinTarget && !joinBanner.matches(":focus-within"))
    joinTimer = setTimeout(dismissJoin, 5400);
}
function installJoinBanner() {
  const el = scope.createElement("div");
  el.className = "joinBanner";
  el.innerHTML = `
    <button type="button" class="joinOpen" title="在实时画布中定位">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="9" cy="7.5" r="3.6"/>
        <path d="M2.5 19c0-7.1 13-7.1 13 0M19 7v6m-3-3h6"/>
      </svg>
      <span>
        <b><span class="joinWho"></span><span class="joinAction"></span></b>
        <span class="joinTask"></span>
      </span>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>
    </button>
    <button type="button" class="joinClose" aria-label="关闭加入通知">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8m0-8-8 8"/></svg>
    </button>`;
  on(el.querySelector(".joinClose"), "click", dismissJoin);
  on(el.querySelector(".joinOpen"), "click", () => {
    const path = joinTarget?.path;
    dismissJoin();
    if (!path) return;
    // Only this explicit action can leave playback.
    if (cursor !== null || pendingSeek !== null) seek(null);
    $("chooser").hidden = true;
    if (small()) toggle(true);
    locate(path);
  });
  on(el, "focusin", () => clearTimeout(joinTimer));
  on(el, "focusout", () => queueMicrotask(scheduleJoinDismissal));
  on(el, "pointerenter", () => clearTimeout(joinTimer));
  on(el, "pointerleave", scheduleJoinDismissal);
  board.append(el);
  return el;
}
function watchJoins(snapshot, key) {
  if (window.demo || scope.hidden) return resetJoins();
  // Mount the live region before messages arrive. It stays accessible while the
  // floating controls are hidden or animating.
  if (!joinLive) {
    joinLive = scope.createElement("span");
    joinLive.className = "joinLive";
    joinLive.setAttribute("role", "status");
    joinLive.setAttribute("aria-live", "polite");
    joinLive.setAttribute("aria-atomic", "true");
    board.append(joinLive);
  }
  const { state, added } = joinChanges(joinState, snapshot, key);
  joinState = state;
  if (joinTarget && !state.tasks.get(joinTarget.task)?.paths.has(joinTarget.path)) dismissJoin();
  if (!added.length) {
    if (joinTarget) {
      const label = joinBanner.querySelector(".joinTask");
      if (label.textContent !== joinTaskLabel()) label.textContent = joinTaskLabel();
    }
    return;
  }
  if (!joinBanner) joinBanner = installJoinBanner();
  const firstTask = joinTarget?.task || added[0].task;
  joinMultiple ||= added.some((entry) => entry.task !== firstTask);
  joinCount += added.length;
  joinTarget = added[added.length - 1];
  const label = joinTarget.nick || name(joinTarget.path);
  const who = joinTarget.role ? roleOf(joinTarget) + " · " + label : label;
  const action = joinCount === 1 ? " 已加入" : " 等 " + joinCount + " 位 Agent 已加入";
  const title = joinTaskLabel();
  const button = joinBanner.querySelector(".joinOpen");
  button.title = cursor === null ? "在实时画布中定位" : "回到实时并定位";
  joinBanner.inert = false;
  joinBanner.removeAttribute("aria-hidden");
  joinBanner.querySelector(".joinWho").textContent = who;
  joinBanner.querySelector(".joinAction").textContent = action;
  joinBanner.querySelector(".joinTask").textContent = title;
  joinLive.textContent = who + action + "，" + title;
  joinBanner.classList.add("show");
  scheduleJoinDismissal();
}
on(scope, "visibilitychange", resetJoins);
signal.addEventListener("abort", () => {
  resetJoins();
  joinBanner?.remove();
  joinLive?.remove();
}, { once: true });
