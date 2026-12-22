// A single non-modal popover. Keep only a path so replay and new snapshots
// cannot leave an obsolete node or event bound to the buttons.
function installTips(canvas) {
  const tip = $("agentTip");
  const caller = scope.createElement("button");
  caller.id = "tipCaller";
  caller.hidden = true;
  caller.title = "定位调用方";
  $("tipMeta").before(caller);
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
    const relation = !a.cli ? "" : a.linked ? "已关联子会话"
      : cursor === null ? "仅有调用记录" : "当前仅见调用记录";
    const values = {
      tipName: name(path),
      tipState: a.status,
      tipTask: (group ? group.letter + " · " : "") + row.title,
      tipCaller: a.invoker ? "来自 " + a.invoker : "",
      tipMeta: [relation || roleOf(a), a.cli ? "" : a.model || source({runtime}),
        a.cli && !a.linked ? "" : "工具 " + a.calls + " 次", usage, row.stale ? "上次快照" : ""].filter(Boolean).join(" · "),
      tipEvent: e ? [clock(e.time), invocationLabel(e) || e.kind,
        invocationLabel(e) ? activity(e) : hiddenTool(e) ? "已隐藏详情" : e.text !== e.kind ? e.text : ""].filter(Boolean).join(" · ") : "",
      tipFold: a.hidden ? "展开" : "折叠",
    };
    const key = JSON.stringify([values, runtime, !!a.children.length, !!a.hidden]);
    if (metrics?.key === key) return;
    for (const [id, value] of Object.entries(values)) {
      const el = $(id);
      if (el.textContent !== value) {
        el.textContent = value;
        if (metrics && (id === "tipEvent" || id === "tipState")) reveal(el, 3);
      }
    }
    $("tipState").style.setProperty("--state", stateColors[a.status] || "#889293");
    caller.hidden = !callerPath;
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
