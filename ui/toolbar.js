// The Apple hosts opt in to short labels, appearance and activity state.
// Web content never invokes native actions.
function installToolbar() {
  const menu = $("barMenu"), more = $("barMore"), back = $("navBack");
  const title = $("projectName"), subtitle = $("barSource");
  const mobile = window.webkit?.messageHandlers?.flowTitle;
  const state = $("statePanel"), trigger = $("stateToggle");
  function showState(open) {
    state.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      tips.close();
      activityTip.clear();
      reveal(state, -4);
    }
  }
  trigger.onclick = () => showState(state.hidden);
  on(state, "click", e => { if (e.target.closest("button")) showState(false); });
  for (const type of ["pointerdown", "focusin"]) on(scope, type, e => {
    if (!state.hidden && !state.contains(e.target) && !trigger.contains(e.target)) showState(false);
  });
  let lastTitle = "", native = macHost, lastMode;
  const caption = (button, value) => {
    if (!button) return;
    let label = button.querySelector("span");
    if (!label) {
      label = scope.createElement("span");
      button.append(label);
    }
    label.textContent = value;
  };
  caption($("pop"), "在独立窗口打开");
  caption($("serverSettings"), "设备配对与同步");
  caption(menu.querySelector("form button"), "退出登录");
  function close(returnFocus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
    if (returnFocus) more.focus({preventScroll:true});
  }
  more.onclick = () => {
    if (!menu.hidden) return close();
    tips.close();
    $("chooser").hidden = true;
    caption($("toggle"), $("dock").hidden ? "显示活动面板" : "收起活动面板");
    caption($("barMode"), overview() ? "打开当前对话" : "返回总览");
    $("finish").textContent = rack ? "切换到夜色" : "切换到瓷白";
    $("finish").setAttribute("aria-label", $("finish").textContent);
    menu.hidden = false;
    more.setAttribute("aria-expanded", "true");
    reveal(menu, -4);
    if (more.matches(":focus-visible"))
      [...menu.querySelectorAll("button")].find(b=>b.offsetWidth)?.focus({preventScroll:true});
  };
  on(menu,"click",e=>{ if (e.target.closest("button")) close(); });
  on(scope,"pointerdown",e=>{ if (!menu.contains(e.target) && !more.contains(e.target)) close(); });
  on(scope,"focusin",e=>{ if (e.target !== more && !menu.contains(e.target)) close(); });
  on(window,"keydown",e=>{
    if (!state.hidden && e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      showState(false);
      trigger.focus({preventScroll:true});
      return;
    }
    if (!menu.hidden && e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      close(true);
    }
  },{capture:true});
  $("barMode").onclick = () => $(overview() ? "single" : "swarm").click();
  back.onclick = () => $(overview() ? "task" : "swarm").click();

  function refresh(row) {
    const all = overview();
    if (all !== lastMode) {
      lastMode = all;
      showState(false);
      back.setAttribute("aria-label",all ? "选择任务" : "返回总览");
      back.title = back.getAttribute("aria-label");
      back.innerHTML = icon(all
        ? "M3 5h14M3 10h14M3 15h9" : "M12.6 3.5 6 10l6.6 6.5");
    }
    const head = all ? "任务总览" : row?.title || "选择对话";
    const place = all ? groups.size+" 个对话" : row ? [source(row), row.deviceLabel || row.project].filter(Boolean).join(" · ") : "";
    const origin = window.demo ? "离线演示" : board.dataset.hosted ? location.host : syncInfo?.mode === "server" ? "服务器" : "本机";
    const detail = [place, cursor !== null ? "历史回放" : all || !row?.deviceLabel ? origin : ""].filter(Boolean).join(" · ");
    if (title.textContent !== head) {
      title.textContent = head;
      reveal(title,2);
    }
    if (subtitle.textContent !== detail) subtitle.textContent = detail;
    if (!native) return;
    const model = {...operations.signalInfo(),title:head.slice(0,128), detail:detail.slice(0,160),
      overview:all, darkCanvas:!rack, alert:$("recapOpen").classList.contains("hasAlert")};
    const next = JSON.stringify(model);
    if (next !== lastTitle) {
      lastTitle = next;
      (mobile || window.webkit?.messageHandlers?.flowMode)?.postMessage(model);
    }
  }
  if (mobile && /RelayComb(Pad|Phone)/.test(navigator.userAgent)) {
    window.flowEmbedToolbar = () => {
      native = true;
      board.classList.add("nativeToolbar");
      refresh(rows.find(r=>r.id === id));
      return true;
    };
  }
  return {refresh};
}
