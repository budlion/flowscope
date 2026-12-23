// Self-contained responsive accessible node search dialog.
// Pure DOM API construction, no HTML parsing, no persistence, safe inside Shadow DOM.

const RC_NAV_PAGE_SIZE = 30;
const RC_NAV_STATUS_PRIORITY = [
  "等待确认",
  "等待",
  "运行中",
  "进行中",
  "失败",
  "中断",
  "已请求",
  "已返回",
  "完成",
  "已完成",
];

let rcNavInstanceSeq = 0;

function rcNavToneForStatus(status) {
  if (!status) return "neutral";
  if (status.includes("失败") || status.includes("中断") || status.includes("错误") || status.includes("异常")) {
    return "error";
  }
  if (status.includes("等待") || status.includes("待确认") || status.includes("请求") || status.includes("暂停")) {
    return "waiting";
  }
  if (status.includes("运行") || status.includes("进行") || status.includes("执行") || status.includes("处理")) {
    return "running";
  }
  if (status.includes("完成") || status.includes("已返回") || status.includes("结束") || status.includes("通过")) {
    return "done";
  }
  return "neutral";
}

function rcNavNormalizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const id = entry.id == null ? "" : String(entry.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const labelRaw = entry.label == null ? "" : String(entry.label).trim();
    const statusRaw = entry.status == null ? "" : String(entry.status).trim();
    const groupRaw = entry.group == null ? "" : String(entry.group).trim();
    const label = labelRaw || id;
    const status = statusRaw || "其他";
    const group = groupRaw;
    out.push({
      id,
      label,
      status,
      group,
      searchText: (label + "\n" + group + "\n" + status + "\n" + id).toLowerCase(),
    });
  }
  return out;
}

function rcNavSortStatuses(statuses) {
  return [...statuses].sort((a, b) => {
    const ai = RC_NAV_STATUS_PRIORITY.indexOf(a);
    const bi = RC_NAV_STATUS_PRIORITY.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b, "zh-CN");
  });
}

function rcNavMatchesQuery(item, tokens) {
  if (!tokens.length) return true;
  for (let i = 0; i < tokens.length; i += 1) {
    if (!item.searchText.includes(tokens[i])) return false;
  }
  return true;
}

function rcNavGroupItems(items) {
  const hasExplicitGroup = items.some((item) => item.group.length > 0);
  const buckets = new Map();
  const order = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const key = hasExplicitGroup ? item.group || "未分组" : item.status;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
      order.push(key);
    }
    list.push(item);
  }
  if (!hasExplicitGroup) {
    order.sort((a, b) => {
      const ai = RC_NAV_STATUS_PRIORITY.indexOf(a);
      const bi = RC_NAV_STATUS_PRIORITY.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.localeCompare(b, "zh-CN");
    });
  } else {
    const ungroupedIdx = order.indexOf("未分组");
    if (ungroupedIdx !== -1 && ungroupedIdx !== order.length - 1) {
      order.splice(ungroupedIdx, 1);
      order.push("未分组");
    }
  }
  const flat = [];
  const groupTotals = new Map();
  for (let i = 0; i < order.length; i += 1) {
    const name = order[i];
    const list = buckets.get(name);
    groupTotals.set(name, list.length);
    for (let j = 0; j < list.length; j += 1) {
      flat.push({ item: list[j], groupName: name });
    }
  }
  return { flat, groupTotals };
}

function makeNodeNavigator({ root, getItems, select, signal } = {}) {
  if (!root || (typeof root.append !== "function" && typeof root.appendChild !== "function")) {
    throw new TypeError("makeNodeNavigator requires a root element");
  }

  if (signal && signal.aborted) {
    return {
      open() {},
      close() {},
      refresh() {},
    };
  }

  const doc = root.ownerDocument || (typeof document !== "undefined" ? document : null);
  if (!doc) {
    throw new TypeError("makeNodeNavigator requires a document");
  }
  const win = doc.defaultView || null;
  const uid = "rc-nav-" + (++rcNavInstanceSeq);

  function el(tag, className, text, attrs) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    if (attrs) {
      const keys = Object.keys(attrs);
      for (let i = 0; i < keys.length; i += 1) {
        node.setAttribute(keys[i], attrs[keys[i]]);
      }
    }
    return node;
  }

  const listeners = [];
  let refreshTimer = null;

  function listen(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== "function") return;
    target.addEventListener(type, handler, options);
    listeners.push([target, type, handler, options]);
  }

  function clearAllTimers() {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }

  function getRootNodeSafe() {
    return typeof root.getRootNode === "function" ? root.getRootNode() : doc;
  }

  function getDeepActiveElement() {
    const rn = getRootNodeSafe();
    if (rn && rn !== doc && "activeElement" in rn && rn.activeElement) {
      let cur = rn.activeElement;
      while (cur && cur.shadowRoot && cur.shadowRoot.activeElement) {
        cur = cur.shadowRoot.activeElement;
      }
      return cur;
    }
    let cur = doc.activeElement || null;
    while (cur && cur.shadowRoot && cur.shadowRoot.activeElement) {
      cur = cur.shadowRoot.activeElement;
    }
    return cur;
  }

  function safeFocus(target) {
    if (!target || typeof target.focus !== "function") return;
    if ("isConnected" in target && !target.isConnected) return;
    try {
      target.focus({ preventScroll: true });
    } catch {
      try {
        target.focus();
      } catch {}
    }
  }

  // Build static dialog structure once using pure DOM APIs.
  const dialog = el("dialog", "rc-nav-dialog", null, {
    "aria-modal": "true",
    "aria-labelledby": uid + "-title",
  });
  const surface = el("div", "rc-nav-surface");

  const head = el("div", "rc-nav-head");
  const titleEl = el("h2", "rc-nav-title", "定位节点", { id: uid + "-title" });
  const closeBtn = el("button", "rc-nav-close", "关闭", {
    type: "button",
    "aria-label": "关闭节点定位",
  });
  head.appendChild(titleEl);
  head.appendChild(closeBtn);

  const searchWrap = el("div", "rc-nav-search-wrap");
  const searchInput = el("input", "rc-nav-search", null, {
    type: "text",
    inputmode: "search",
    enterkeyhint: "search",
    autocomplete: "off",
    autocorrect: "off",
    autocapitalize: "none",
    spellcheck: "false",
    placeholder: "搜索节点、分组或状态",
    "aria-label": "搜索节点",
    "aria-controls": uid + "-list",
  });
  const clearBtn = el("button", "rc-nav-clear", "清除", {
    type: "button",
    "aria-label": "清除搜索",
  });
  clearBtn.disabled = true;
  searchWrap.appendChild(searchInput);
  searchWrap.appendChild(clearBtn);

  const filterBar = el("div", "rc-nav-filters", null, {
    role: "group",
    "aria-label": "按状态筛选",
  });

  const metaBar = el("div", "rc-nav-meta");
  const countEl = el("span", "rc-nav-count", "");
  const resetBtn = el("button", "rc-nav-reset", "重置筛选", {
    type: "button",
  });
  resetBtn.hidden = true;
  metaBar.appendChild(countEl);
  metaBar.appendChild(resetBtn);

  const listEl = el("div", "rc-nav-list", null, {
    id: uid + "-list",
    role: "listbox",
    "aria-label": "节点列表",
  });

  const foot = el("div", "rc-nav-foot", null, {
    role: "navigation",
    "aria-label": "分页导航",
  });
  const prevBtn = el("button", "rc-nav-page-btn", "上一页", {
    type: "button",
    "aria-label": "上一页",
  });
  const pageInfoEl = el("span", "rc-nav-page-info", "第 1 / 1 页");
  const nextBtn = el("button", "rc-nav-page-btn", "下一页", {
    type: "button",
    "aria-label": "下一页",
  });
  foot.appendChild(prevBtn);
  foot.appendChild(pageInfoEl);
  foot.appendChild(nextBtn);

  const liveEl = el("div", "rc-nav-sr", "", {
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "true",
  });

  surface.appendChild(head);
  surface.appendChild(searchWrap);
  surface.appendChild(filterBar);
  surface.appendChild(metaBar);
  surface.appendChild(listEl);
  surface.appendChild(foot);
  surface.appendChild(liveEl);
  dialog.appendChild(surface);

  if (typeof root.append === "function") {
    root.append(dialog);
  } else {
    root.appendChild(dialog);
  }

  // In-memory state only (never persisted).
  let disposed = false;
  let query = "";
  let statusFilter = "";
  let page = 0;
  let activeId = "";
  let previousFocus = null;
  let lastLiveText = "";
  let visibleEntries = [];
  let totalPages = 1;
  const rowById = new Map();
  const chipByStatus = new Map();
  let lastListSignature = "";

  const lightMedia =
    win && typeof win.matchMedia === "function" ? win.matchMedia("(prefers-color-scheme: light)") : null;

  function isLightTheme() {
    const rn = getRootNodeSafe();
    const host = rn && rn !== doc ? rn.host : null;
    if (typeof root.closest === "function") {
      if (root.closest('[data-theme="dark"]')) return false;
      if (root.closest('.rack, [data-theme="light"]')) return true;
    }
    if (host && typeof host.closest === "function") {
      if (host.closest('[data-theme="dark"]')) return false;
      if (host.closest('.rack, [data-theme="light"]')) return true;
    }
    const body = doc.body;
    const html = doc.documentElement;
    if (html && html.getAttribute("data-theme") === "dark") return false;
    if (html && html.getAttribute("data-theme") === "light") return true;
    if (body && body.classList && body.classList.contains("rack")) return true;
    if (body && win && typeof win.getComputedStyle === "function") {
      try {
        const cs = win.getComputedStyle(body).colorScheme;
        if (cs === "dark") return false;
        if (cs === "light") return true;
      } catch {}
    }
    return Boolean(lightMedia && lightMedia.matches);
  }

  function syncTheme() {
    if (dialog.classList) {
      dialog.classList.toggle("rc-nav-light", isLightTheme());
    }
  }

  function announce(text) {
    if (!text || text === lastLiveText) return;
    lastLiveText = text;
    liveEl.textContent = text;
  }

  function readItems() {
    if (typeof getItems !== "function") return [];
    try {
      return rcNavNormalizeItems(getItems());
    } catch {
      return [];
    }
  }

  function setActiveRow(id, shouldFocus) {
    activeId = id || "";
    let targetBtn = null;
    for (const [rowId, btn] of rowById.entries()) {
      const selected = rowId === activeId;
      btn.setAttribute("aria-selected", selected ? "true" : "false");
      if (btn.dataset) btn.dataset.active = selected ? "true" : "false";
      else btn.setAttribute("data-active", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
      if (selected) targetBtn = btn;
    }
    if (shouldFocus && targetBtn) {
      safeFocus(targetBtn);
      if (typeof targetBtn.scrollIntoView === "function") {
        try {
          targetBtn.scrollIntoView({ block: "nearest" });
        } catch {}
      }
    }
  }

  function renderFilters(allStatuses, queryCounts, queryTotal, focusedFilterKey) {
    const keys = [""].concat(allStatuses);
    const sig = keys.map((k) => k + ":" + (k === "" ? queryTotal : queryCounts.get(k) || 0) + ":" + (statusFilter === k ? "1" : "0")).join("|");
    if (filterBar.dataset && filterBar.dataset.sig === sig) return;

    chipByStatus.clear();
    const frag = doc.createDocumentFragment();
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const count = key === "" ? queryTotal : queryCounts.get(key) || 0;
      const label = key === "" ? "全部" : key;
      const pressed = statusFilter === key;
      const chip = el("button", "rc-nav-chip", null, {
        type: "button",
        "aria-pressed": pressed ? "true" : "false",
        "aria-label": label + "，" + count + " 个节点",
      });
      if (chip.dataset) chip.dataset.status = key;
      else chip.setAttribute("data-status", key);
      chip.appendChild(el("span", "rc-nav-chip-label", label));
      chip.appendChild(el("span", "rc-nav-chip-count", String(count)));
      chipByStatus.set(key, chip);
      frag.appendChild(chip);
    }
    if (typeof filterBar.replaceChildren === "function") {
      filterBar.replaceChildren(frag);
    } else {
      while (filterBar.firstChild) filterBar.removeChild(filterBar.firstChild);
      filterBar.appendChild(frag);
    }
    if (filterBar.dataset) filterBar.dataset.sig = sig;

    if (focusedFilterKey !== null && dialog.open) {
      const nextChip = chipByStatus.get(focusedFilterKey) || chipByStatus.get("");
      if (nextChip) safeFocus(nextChip);
    }
  }

  function render(options) {
    if (disposed) return;
    const opts = options || {};
    syncTheme();

    const activeEl = dialog.open ? getDeepActiveElement() : null;
    let focusedRowId = null;
    let focusedRowIndex = -1;
    let focusedFilterKey = null;

    if (activeEl && dialog.contains(activeEl)) {
      if (activeEl.classList && activeEl.classList.contains("rc-nav-item")) {
        focusedRowId = activeEl.dataset ? activeEl.dataset.nodeId : activeEl.getAttribute("data-node-id");
        focusedRowIndex = visibleEntries.findIndex((entry) => entry.item.id === focusedRowId);
      } else if (activeEl.classList && activeEl.classList.contains("rc-nav-chip")) {
        focusedFilterKey = activeEl.dataset ? activeEl.dataset.status : activeEl.getAttribute("data-status");
      }
    }

    const allItems = readItems();
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const statusSet = new Set();
    const queryCounts = new Map();
    const queryMatched = [];

    for (let i = 0; i < allItems.length; i += 1) {
      const item = allItems[i];
      statusSet.add(item.status);
      if (rcNavMatchesQuery(item, tokens)) {
        queryMatched.push(item);
        queryCounts.set(item.status, (queryCounts.get(item.status) || 0) + 1);
      }
    }

    if (statusFilter) {
      statusSet.add(statusFilter);
    }

    const sortedStatuses = rcNavSortStatuses(statusSet);
    const filtered = statusFilter
      ? queryMatched.filter((item) => item.status === statusFilter)
      : queryMatched;

    const { flat, groupTotals } = rcNavGroupItems(filtered);
    totalPages = Math.max(1, Math.ceil(flat.length / RC_NAV_PAGE_SIZE));

    // If a row is focused during refresh/reorder, keep focus pinned to that item even across pages.
    if (focusedRowId && !opts.resetPage && !opts.manualPage) {
      const newIndex = flat.findIndex((entry) => entry.item.id === focusedRowId);
      if (newIndex !== -1) {
        page = Math.floor(newIndex / RC_NAV_PAGE_SIZE);
      }
    }

    if (page >= totalPages) page = totalPages - 1;
    if (page < 0) page = 0;

    const startIdx = page * RC_NAV_PAGE_SIZE;
    const endIdx = Math.min(flat.length, startIdx + RC_NAV_PAGE_SIZE);
    visibleEntries = flat.slice(startIdx, endIdx);

    // Determine active item id for roving tabindex and Enter-from-search.
    const visibleIdSet = new Set(visibleEntries.map((entry) => entry.item.id));
    if (focusedRowId && visibleIdSet.has(focusedRowId)) {
      activeId = focusedRowId;
    } else if (!activeId || !visibleIdSet.has(activeId)) {
      activeId = visibleEntries.length ? visibleEntries[0].item.id : "";
    }

    // Update controls state.
    clearBtn.disabled = query.length === 0;
    const hasFilter = query.length > 0 || statusFilter.length > 0;
    resetBtn.hidden = !hasFilter;

    renderFilters(sortedStatuses, queryCounts, queryMatched.length, focusedFilterKey);

    // Readable counts.
    let summaryText = "";
    if (allItems.length === 0) {
      summaryText = "暂无节点";
    } else if (filtered.length === 0) {
      summaryText = "无匹配节点（共 " + allItems.length + " 个节点）";
    } else if (hasFilter) {
      summaryText =
        "匹配 " +
        filtered.length +
        " / " +
        allItems.length +
        " 个节点" +
        (totalPages > 1 ? " · 显示第 " + (startIdx + 1) + "–" + endIdx + " 项" : "");
    } else if (totalPages > 1) {
      summaryText = "显示第 " + (startIdx + 1) + "–" + endIdx + " 项，共 " + allItems.length + " 个节点";
    } else {
      summaryText = "共 " + allItems.length + " 个节点";
    }
    countEl.textContent = summaryText;
    if (opts.announceText) {
      announce(opts.announceText);
    } else if (dialog.open) {
      announce(summaryText);
    }

    // Pagination footer.
    prevBtn.disabled = page <= 0;
    nextBtn.disabled = page >= totalPages - 1;
    pageInfoEl.textContent = "第 " + (page + 1) + " / " + totalPages + " 页";

    // Build list signature to avoid redundant DOM churn when nothing changed.
    const prevScrollTop = listEl.scrollTop;
    const sigParts = [String(allItems.length), String(hasFilter ? 1 : 0)];
    for (let i = 0; i < visibleEntries.length; i += 1) {
      const e = visibleEntries[i];
      sigParts.push(e.groupName, String(groupTotals.get(e.groupName) || 0), e.item.id, e.item.label, e.item.status);
    }
    const listSignature = JSON.stringify(sigParts);

    if (listSignature !== lastListSignature) {
      lastListSignature = listSignature;
      rowById.clear();
      const frag = doc.createDocumentFragment();

      if (visibleEntries.length === 0) {
        const emptyBox = el("div", "rc-nav-empty");
        emptyBox.appendChild(
          el("p", "rc-nav-empty-text", allItems.length === 0 ? "当前画布暂无可定位节点。" : "没有符合当前搜索或状态条件的节点。")
        );
        if (hasFilter) {
          const emptyClear = el("button", "rc-nav-empty-clear", "清除筛选条件", {
            type: "button",
          });
          emptyBox.appendChild(emptyClear);
        }
        frag.appendChild(emptyBox);
      } else {
        let currentGroupName = null;
        let currentGroupEl = null;
        let groupIndex = 0;

        for (let i = 0; i < visibleEntries.length; i += 1) {
          const { item, groupName } = visibleEntries[i];
          if (groupName !== currentGroupName) {
            currentGroupName = groupName;
            groupIndex += 1;
            const headingId = uid + "-g-" + groupIndex;
            currentGroupEl = el("div", "rc-nav-group", null, {
              role: "group",
              "aria-labelledby": headingId,
            });
            const gHead = el("div", "rc-nav-group-head", null, { id: headingId });
            gHead.appendChild(el("span", "rc-nav-group-name", groupName));
            gHead.appendChild(el("span", "rc-nav-group-count", String(groupTotals.get(groupName) || 0) + " 项"));
            currentGroupEl.appendChild(gHead);
            frag.appendChild(currentGroupEl);
          }

          const isSelected = item.id === activeId;
          const btn = el("button", "rc-nav-item", null, {
            type: "button",
            role: "option",
            "aria-selected": isSelected ? "true" : "false",
            tabindex: isSelected ? "0" : "-1",
          });
          if (btn.dataset) {
            btn.dataset.nodeId = item.id;
            btn.dataset.active = isSelected ? "true" : "false";
          } else {
            btn.setAttribute("data-node-id", item.id);
            btn.setAttribute("data-active", isSelected ? "true" : "false");
          }

          const mainSpan = el("span", "rc-nav-item-main");
          mainSpan.appendChild(el("span", "rc-nav-item-label", item.label));

          const tone = rcNavToneForStatus(item.status);
          const badge = el("span", "rc-nav-badge rc-nav-tone-" + tone);
          badge.appendChild(el("span", "rc-nav-dot", null, { "aria-hidden": "true" }));
          badge.appendChild(el("span", "rc-nav-badge-text", item.status));

          btn.appendChild(mainSpan);
          btn.appendChild(badge);
          rowById.set(item.id, btn);
          currentGroupEl.appendChild(btn);
        }
      }

      if (typeof listEl.replaceChildren === "function") {
        listEl.replaceChildren(frag);
      } else {
        while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
        listEl.appendChild(frag);
      }

      if (opts.manualPage || opts.resetPage) {
        listEl.scrollTop = 0;
      } else {
        listEl.scrollTop = prevScrollTop;
      }
    } else if (visibleEntries.length > 0) {
      setActiveRow(activeId, false);
    }

    // Restore stable focus after DOM update when a list row was focused before refresh.
    if (dialog.open && focusedRowId) {
      const sameBtn = rowById.get(focusedRowId);
      if (sameBtn) {
        const needsFocus = getDeepActiveElement() !== sameBtn;
        setActiveRow(focusedRowId, needsFocus);
      } else if (visibleEntries.length > 0) {
        const fallbackIdx = Math.max(0, Math.min(focusedRowIndex === -1 ? 0 : focusedRowIndex, visibleEntries.length - 1));
        setActiveRow(visibleEntries[fallbackIdx].item.id, true);
      } else {
        safeFocus(searchInput);
      }
    }

    // Keep keyboard focus from dropping to body when prev/next button disables itself.
    if (dialog.open && opts.manualPage) {
      if (activeEl === nextBtn && nextBtn.disabled) {
        if (!prevBtn.disabled) safeFocus(prevBtn);
        else if (visibleEntries.length > 0) setActiveRow(visibleEntries[0].item.id, true);
        else safeFocus(searchInput);
      } else if (activeEl === prevBtn && prevBtn.disabled) {
        if (!nextBtn.disabled) safeFocus(nextBtn);
        else if (visibleEntries.length > 0) setActiveRow(visibleEntries[0].item.id, true);
        else safeFocus(searchInput);
      }
    }
  }

  function restorePreviousFocus() {
    const target = previousFocus;
    previousFocus = null;
    if (!target || target === dialog || dialog.contains(target)) return;
    safeFocus(target);
  }

  function close() {
    if (disposed) return;
    clearAllTimers();
    if (dialog.open) {
      try {
        if (typeof dialog.close === "function") {
          dialog.close();
        } else {
          dialog.open = false;
          dialog.removeAttribute("open");
        }
      } catch {
        dialog.removeAttribute("open");
      }
    }
    resetResults();
    restorePreviousFocus();
  }

  function resetResults() {
    clearAllTimers();
    query = searchInput.value = statusFilter = activeId = lastListSignature = lastLiveText = "";
    page = 0;
    visibleEntries = [];
    rowById.clear();
    chipByStatus.clear();
    listEl.replaceChildren();
    filterBar.replaceChildren();
    delete filterBar.dataset.sig;
    liveEl.textContent = countEl.textContent = "";
  }

  function choose(id) {
    if (!id || disposed || !dialog.open) return;
    close();
    if (typeof select === "function") {
      select(id);
    }
  }

  function open() {
    if (disposed) return;
    if (!dialog.open) {
      const cur = getDeepActiveElement();
      if (cur && !dialog.contains(cur)) {
        previousFocus = cur;
      }
      syncTheme();
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.open = true;
        dialog.setAttribute("open", "");
      }
    }
    render({ resetPage: false });
    safeFocus(searchInput);
  }

  function refresh() {
    if (disposed || !dialog.open || refreshTimer !== null) return;
    // Coalesce rapid seeks while keeping the current row focused.
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!disposed && dialog.open) render({ resetPage: false });
    }, 100);
  }

  function clearSearchOnly() {
    query = "";
    searchInput.value = "";
    page = 0;
    render({ resetPage: true, announceText: "已清除搜索" });
    safeFocus(searchInput);
  }

  function clearAllFilters() {
    query = "";
    statusFilter = "";
    searchInput.value = "";
    page = 0;
    render({ resetPage: true, announceText: "已重置全部筛选条件" });
    safeFocus(searchInput);
  }

  function moveFocusBy(delta) {
    if (!visibleEntries.length) return;
    const curIndex = visibleEntries.findIndex((entry) => entry.item.id === activeId);
    if (curIndex === -1) {
      setActiveRow(visibleEntries[0].item.id, true);
      return;
    }
    const nextIndex = curIndex + delta;
    if (nextIndex < 0) {
      safeFocus(searchInput);
      return;
    }
    const clamped = Math.min(visibleEntries.length - 1, nextIndex);
    setActiveRow(visibleEntries[clamped].item.id, true);
  }

  function goToPage(targetPage) {
    const clamped = Math.max(0, Math.min(totalPages - 1, targetPage));
    if (clamped === page) return;
    page = clamped;
    activeId = "";
    render({
      manualPage: true,
      announceText: "已切换到第 " + (page + 1) + " / " + totalPages + " 页",
    });
  }

  // Event bindings.
  listen(closeBtn, "click", () => close());

  listen(clearBtn, "click", () => clearSearchOnly());

  listen(resetBtn, "click", () => clearAllFilters());

  listen(prevBtn, "click", () => goToPage(page - 1));

  listen(nextBtn, "click", () => goToPage(page + 1));

  listen(searchInput, "input", () => {
    query = searchInput.value;
    page = 0;
    render({ resetPage: true });
  });

  listen(filterBar, "click", (e) => {
    const btn = e.target && typeof e.target.closest === "function" ? e.target.closest(".rc-nav-chip") : null;
    if (!btn || !filterBar.contains(btn)) return;
    const nextStatus = btn.dataset ? btn.dataset.status : btn.getAttribute("data-status") || "";
    statusFilter = statusFilter === nextStatus ? "" : nextStatus;
    page = 0;
    render({
      resetPage: true,
      announceText: statusFilter ? "已筛选状态：" + statusFilter : "已显示全部状态",
    });
  });

  listen(listEl, "click", (e) => {
    const emptyClear = e.target && typeof e.target.closest === "function" ? e.target.closest(".rc-nav-empty-clear") : null;
    if (emptyClear && listEl.contains(emptyClear)) {
      clearAllFilters();
      return;
    }
    const btn = e.target && typeof e.target.closest === "function" ? e.target.closest(".rc-nav-item") : null;
    if (!btn || !listEl.contains(btn)) return;
    const id = btn.dataset ? btn.dataset.nodeId : btn.getAttribute("data-node-id");
    if (id) choose(id);
  });

  listen(listEl, "focusin", (e) => {
    const btn = e.target && typeof e.target.closest === "function" ? e.target.closest(".rc-nav-item") : null;
    if (!btn || !listEl.contains(btn)) return;
    const id = btn.dataset ? btn.dataset.nodeId : btn.getAttribute("data-node-id");
    if (id && id !== activeId) {
      setActiveRow(id, false);
    }
  });

  listen(dialog, "keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const key = e.key;

    if (key === "Escape") {
      e.preventDefault();
      close();
      return;
    }

    const activeEl = getDeepActiveElement();
    const inSearch = activeEl === searchInput;
    const inList = Boolean(activeEl && listEl.contains(activeEl) && activeEl.classList && activeEl.classList.contains("rc-nav-item"));

    if (inSearch) {
      if (key === "ArrowDown") {
        if (visibleEntries.length) {
          e.preventDefault();
          const targetId = rowById.has(activeId) ? activeId : visibleEntries[0].item.id;
          setActiveRow(targetId, true);
        }
      } else if (key === "ArrowUp") {
        if (visibleEntries.length) {
          e.preventDefault();
          setActiveRow(visibleEntries[visibleEntries.length - 1].item.id, true);
        }
      } else if (key === "Enter") {
        if (visibleEntries.length) {
          e.preventDefault();
          const targetId = rowById.has(activeId) ? activeId : visibleEntries[0].item.id;
          choose(targetId);
        }
      }
      return;
    }

    if (inList) {
      if (key === "ArrowDown") {
        e.preventDefault();
        moveFocusBy(1);
      } else if (key === "ArrowUp") {
        e.preventDefault();
        moveFocusBy(-1);
      } else if (key === "Home") {
        if (visibleEntries.length) {
          e.preventDefault();
          setActiveRow(visibleEntries[0].item.id, true);
        }
      } else if (key === "End") {
        if (visibleEntries.length) {
          e.preventDefault();
          setActiveRow(visibleEntries[visibleEntries.length - 1].item.id, true);
        }
      } else if (key === "PageDown") {
        if (page < totalPages - 1) {
          e.preventDefault();
          goToPage(page + 1);
          if (visibleEntries.length) setActiveRow(visibleEntries[0].item.id, true);
        }
      } else if (key === "PageUp") {
        if (page > 0) {
          e.preventDefault();
          goToPage(page - 1);
          if (visibleEntries.length) setActiveRow(visibleEntries[0].item.id, true);
        }
      } else if (key === "Enter") {
        e.preventDefault();
        const id = activeEl.dataset ? activeEl.dataset.nodeId : activeEl.getAttribute("data-node-id");
        if (id) choose(id);
      }
    }
  });

  // Backdrop click closes dialog (never triggers on clicks inside .rc-nav-surface).
  listen(dialog, "click", (e) => {
    if (e.target !== dialog) return;
    if (typeof dialog.getBoundingClientRect === "function") {
      const box = dialog.getBoundingClientRect();
      if (
        box.width > 0 &&
        box.height > 0 &&
        e.clientX >= box.left &&
        e.clientX <= box.right &&
        e.clientY >= box.top &&
        e.clientY <= box.bottom
      ) {
        return;
      }
    }
    close();
  });

  listen(dialog, "cancel", (e) => {
    e.preventDefault();
    close();
  });

  listen(dialog, "close", () => {
    if (dialog.open) return;
    resetResults();
    restorePreviousFocus();
  });

  if (lightMedia && typeof lightMedia.addEventListener === "function") {
    listen(lightMedia, "change", () => syncTheme());
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearAllTimers();
    if (dialog.open) {
      try {
        if (typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      } catch {}
    }
    restorePreviousFocus();
    for (let i = 0; i < listeners.length; i += 1) {
      const [target, type, handler, options] = listeners[i];
      try {
        target.removeEventListener(type, handler, options);
      } catch {}
    }
    listeners.length = 0;
    rowById.clear();
    chipByStatus.clear();
    visibleEntries = [];
    if (typeof dialog.replaceChildren === "function") {
      dialog.replaceChildren();
    }
    if (typeof dialog.remove === "function") {
      dialog.remove();
    } else if (dialog.parentNode) {
      dialog.parentNode.removeChild(dialog);
    }
  }

  if (signal) {
    listen(signal, "abort", () => dispose(), { once: true });
  }

  return { open, close, refresh };
}
