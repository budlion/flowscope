// A decision brief is a local, session-only draft built from returns the viewer
// has directly observed. Nothing here dispatches work or runs a template.
// Templates keep whitelisted structure only: never titles, paths, addresses,
// identifiers, prompts or any free text.
const briefRoles = ["未指定", "设计", "开发", "测试", "审查", "汇报", "发布"];
const briefTools = ["未指定", "Codex", "Claude Code", "Antigravity", "命令行工具"];
const briefChecks = ["核对回传时间", "查看共享摘要", "运行测试", "独立审查", "对照验收标准", "人工确认"];
const briefKinds = ["回传", "返回", "调用失败", "调用中断", "回传失败", "回传中断"];
const briefLimits = { picks: 8, steps: 12, templates: 24, text: 600 };
const briefMissing = "未共享摘要";
const briefState = { drafts: new Map(), dialog: null, fallback: null };
// The reporter's fixed vocabulary (src/fs_reporter.py ACTIONS and TOPICS).
const briefPrefix = "摘要 · ";
const briefActions = ["修复", "排查", "优化", "开发", "更新", "核验", "构建", "部署"];
const briefTopics = ["移动端", "桌面端", "网页", "界面", "交互", "多 Agent 协作", "调用追踪", "额度与成本",
  "数据同步", "访问控制", "网络连接", "服务端", "数据存储", "配置", "性能", "兼容性", "文档", "测试",
  "版本发布", "代码质量"];
const briefCliTools = new Map([["codex", "Codex"], ["claude", "Claude Code"], ["antigravity", "Antigravity"]]);

// Only event.text is read, and only when it is exactly what the reporter emits:
// 摘要 · 动作 · 主题、主题, with at most one action and two distinct topics, either
// part optional but not both. Any other text, command or free wording is dropped.
function briefSummary(event) {
  const text = event && typeof event.text === "string" ? event.text : "";
  if (!text.startsWith(briefPrefix)) return "";
  const rest = text.slice(briefPrefix.length), parts = rest.split(" · ");
  if (briefActions.includes(parts[0])) parts.shift();
  if (parts.length > 1) return "";
  const topics = parts.length ? parts[0].split("、") : [];
  if (topics.length > 2 || new Set(topics).size !== topics.length ||
      !topics.every(t => briefTopics.includes(t))) return "";
  return rest;
}

// A handoff reads its own summary. A CLI return is a status only, so it may
// borrow the single message sent at the same time in the same direction.
// Several such messages are ambiguous and none of them is used.
function briefShared(event, events) {
  if (event.kind === "回传") return briefSummary(event);
  if (event.kind !== "返回") return "";
  const same = (Array.isArray(events) ? events : []).filter(m => m && m.kind === "消息" &&
    m.time === event.time && m.src === event.src && m.dst === event.dst);
  return same.length === 1 ? briefSummary(same[0]) : "";
}

// A failed or interrupted outcome is never presented as a successful return.
function briefFailure(row) {
  const e = row.reply;
  if (e.kind === "调用失败" || e.kind === "调用中断") return e.kind;
  if (e.kind !== "回传") return "";
  const state = row.laterAssignment ? "" : row.node?.status || row.node?.state;
  if (e.text === "子任务失败" || state === "失败") return "回传失败";
  if (e.text === "子任务中断" || state === "中断") return "回传中断";
  return "";
}

// A path, or any segment of one, is never shown as a nickname.
function briefSource(node) {
  const nick = typeof node?.nick === "string" ? node.nick.replace(/\s+/g, " ").trim() : "";
  if (nick && !/[\/\\]/.test(nick) && !String(node.path || "").split("/").includes(nick)) return nick.slice(0, 40);
  const tool = briefTool(node);
  return tool === briefTools[0] ? "Agent" : tool;
}

// One candidate per branch with an observed return from that branch to its
// real direct parent. The id carries the receipt, so a newer return never
// inherits a pick.
function briefCandidates(task, saved) {
  const out = [], real = new Set(task.nodes.map(n => n.path));
  for (const row of deliveryRows(task, saved)) {
    const event = row.reply;
    if (!event || !row.receipt || !real.has(row.parent)) continue;
    const failure = briefFailure(row);
    const summary = failure ? "" : briefShared(event, task.events);
    out.push({
      id: row.key + "." + row.receipt, time: event.time, event,
      kind: failure || (event.kind === "返回" ? "返回" : "回传"),
      source: briefSource(row.node), summary, missing: !summary, failed: !!failure,
      superseded: !!row.laterAssignment, seen: !!row.seen,
    });
  }
  return out.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

function briefPick(ids, candidates, max = briefLimits.picks) {
  const known = new Set(candidates.map(c => c.id));
  return [...new Set(Array.isArray(ids) ? ids : [])].filter(id => known.has(id)).slice(0, Math.max(3, max));
}

function briefStamp(time) {
  const t = Date.parse(time);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 19).replace("T", " ") + "Z" : "时间未知";
}

function briefNote(text) {
  return String(text || "").replace(/\r/g, "").trim().slice(0, briefLimits.text);
}

function briefText(draft, candidates, stamp = briefStamp) {
  const picked = briefPick(draft?.picks, candidates).map(id => candidates.find(c => c.id === id));
  const failed = picked.filter(c => c.failed).length;
  const lines = ["决策简报 · 本地草稿", "", "依据（" + (picked.length - failed) + " 条直接回传" +
    (failed ? "，另 " + failed + " 条失败或中断" : "") + "）"];
  if (!picked.length) lines.push("未选择回传。");
  picked.forEach((c, i) => {
    lines.push((i + 1) + ". " + stamp(c.time) + " · " + c.source + " · " + c.kind + "：" +
      (c.failed ? "未成功，不计入回传，请回到原对话核实"
        : c.missing ? briefMissing + "，请回到原对话核实" : c.summary) +
      (c.superseded ? "（早于最近派工，仅对应此前派工）" : ""));
  });
  lines.push("", "取舍", briefNote(draft?.tradeoff) || "未填写", "",
    "验收标准", briefNote(draft?.criteria) || "未填写", "",
    "注：仅引用上报端固定词表摘要，不含原文或命令。收到回传或已查看均不代表验收通过。");
  return lines.join("\n");
}

function briefAccepted(task, confirmed) {
  return confirmed === true || task?.row?.ops?.outcome === "accepted";
}

// A real tool invocation names its tool in the role, which outranks any
// runtime inherited from the caller.
function briefTool(node) {
  const cli = typeof node?.role === "string" && /^cli(?:-linked)?:([a-z]+)$/.exec(node.role);
  if (cli) return briefCliTools.get(cli[1]) || "命令行工具";
  const hint =[node?.runtime, node?.role, node?.tool].filter(v => typeof v === "string").join(" ");
  if (/codex/i.test(hint)) return "Codex";
  if (/claude/i.test(hint)) return "Claude Code";
  if (/antigravity|\bagy\b/i.test(hint)) return "Antigravity";
  if (/cli|工具|tool/i.test(hint)) return "命令行工具";
  return briefTools[0];
}

// Rebuild from the whitelist. Unknown fields and values never survive.
function briefTemplateClean(value) {
  const steps = [];
  for (const s of Array.isArray(value?.steps) ? value.steps.slice(0, briefLimits.steps) : []) {
    const picked = Array.isArray(s?.checks) ? s.checks : [];
    steps.push({
      role: briefRoles.includes(s?.role) ? s.role : briefRoles[0],
      tool: briefTools.includes(s?.tool) ? s.tool : briefTools[0],
      after: Number.isInteger(s?.after) && s.after >= 0 && s.after <= steps.length ? s.after : 0,
      checks: briefChecks.filter(c => picked.includes(c)),
    });
  }
  return { steps };
}

function briefTemplateList(value) {
  return (Array.isArray(value?.items) ? value.items : []).map(briefTemplateClean)
    .filter(t => t.steps.length).slice(-briefLimits.templates);
}

// Only an accepted task may become a template. Dependencies are step numbers.
function briefTemplateFrom(task, saved, confirmed) {
  if (!briefAccepted(task, confirmed)) return null;
  const rows = deliveryRows(task, saved).slice(0, briefLimits.steps);
  const order = new Map(rows.map((row, i) => [row.node.path, i + 1]));
  const template = briefTemplateClean({ steps: rows.map(row => ({
    role: row.label, tool: briefTool(row.node), after: order.get(row.parent) || 0,
    checks: row.reply ? [briefChecks[0]] : [],
  })) });
  return template.steps.length ? template : null;
}

function briefTemplateText(template, number) {
  const lines = ["模板 " + number + "（本地，不会自动执行）"];
  briefTemplateClean(template).steps.forEach((s, i) => {
    lines.push((i + 1) + ". " + s.role + " · " + s.tool + " · " + (s.after ? "接环节 " + s.after : "起点") +
      " · 验收：" + (s.checks.join("、") || "未设置"));
  });
  return lines.join("\n");
}

function briefStore(controls) {
  return {
    read() {
      let value;
      try { value = controls.load("templates"); } catch {}
      const list = briefTemplateList(value);
      return list.length || !briefState.fallback ? list : briefTemplateList(briefState.fallback);
    },
    write(list) {
      const value = { items: briefTemplateList({ items: list }) };
      briefState.fallback = value;
      try { controls.save("templates", value); } catch {}
    },
  };
}

function briefEl(doc, tag, cls, text, attrs) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
  if (tag === "button") node.type = "button";
  return node;
}

function closeBrief() {
  const dialog = briefState.dialog;
  briefState.dialog = null;
  if (!dialog) return;
  try { if (dialog.open) dialog.close(); } catch {}
  dialog.replaceChildren();
  dialog.remove();
}

// Call on reset, disconnect or lost access. Removes the dialog and every draft.
function clearBrief() {
  closeBrief();
  briefState.drafts.clear();
}

function openBrief(task, controls) {
  if (typeof document === "undefined" || !task || !task.key || !controls) return null;
  closeBrief();
  const doc = document, make = (...args) => briefEl(doc, ...args);
  const local = time => {
    const t = Date.parse(time);
    return Number.isFinite(t) ? new Date(t).toLocaleString() : "时间未知";
  };
  let saved = {};
  try { saved = controls.load("delivery") || {}; } catch {}
  const candidates = briefCandidates(task, saved);
  let draft = briefState.drafts.get(task.key);
  if (!draft) {
    draft = { picks: [], tradeoff: "", criteria: "", accepted: false };
    briefState.drafts.set(task.key, draft);
    if (briefState.drafts.size > 16) briefState.drafts.delete(briefState.drafts.keys().next().value);
  }
  const before = draft.picks.length;
  draft.picks = briefPick(draft.picks, candidates);
  const dropped = before - draft.picks.length;

  const dialog = make("dialog", "", null, { id: "brief", "aria-labelledby": "briefTitle" });
  const head = make("div", "briefHead");
  const shut = make("button", "briefClose", "关闭");
  head.append(make("h2", "", "决策简报", { id: "briefTitle" }), shut);
  const body = make("div", "briefBody");
  const status = make("p", "briefStatus", "", { role: "status", "aria-live": "polite" });
  const say = text => { status.textContent = text; };
  const section = (title, hint) => {
    const box = make("section", "briefSection");
    box.append(make("h3", "", title));
    if (hint) box.append(make("p", "briefHint", hint));
    body.append(box);
    return box;
  };
  body.append(make("p", "briefTask cut", String(task.row?.title || "当前任务")));
  if (task.stale) body.append(make("p", "briefWarn", "当前为上次快照，恢复连接后请重新核对。"));
  if (task.partial) body.append(make("p", "briefWarn", "记录有节选，未见的回传请回到原对话核实。"));
  if (dropped) body.append(make("p", "briefWarn", dropped + " 条已选回传已被新回传取代，请重新选择。"));

  const preview = make("textarea", "briefPreview", null, { readonly: "", rows: "9", "aria-label": "简报预览" });
  const count = make("span", "briefCount");
  const update = () => {
    preview.value = briefText(draft, candidates, local);
    count.textContent = "已选 " + draft.picks.length + " / " + briefLimits.picks;
  };

  const evidence = section("依据", "只列出发往直接上级的回传，可多选。摘要仅取上报端固定词表，失败或中断单独标注。");
  if (!candidates.length) evidence.append(make("p", "briefEmpty", "当前记录中没有直接回传。"));
  for (const c of candidates) {
    const row = make("div", "briefRow");
    const label = make("label", "briefPick");
    const box = make("input", "", null, { type: "checkbox" });
    box.checked = draft.picks.includes(c.id);
    box.onchange = () => {
      const rest = draft.picks.filter(id => id !== c.id);
      if (box.checked && rest.length >= briefLimits.picks) {
        box.checked = false;
        say("最多选择 " + briefLimits.picks + " 条回传。");
        return;
      }
      draft.picks = box.checked ? [...rest, c.id] : rest;
      update();
    };
    const text = make("span", "briefPickText");
    text.append(make("b", "cut", c.source + " · " + c.kind),
      make("span", "briefWhen", local(c.time) + (c.seen ? " · 已查看" : "")),
      make("span", c.missing ? "briefMissing" : "briefSummary",
        c.failed ? "未成功，不计入回传" : c.missing ? briefMissing : c.summary));
    if (c.superseded) text.append(make("span", "briefWarn", "早于最近派工，仅对应此前派工"));
    label.append(box, text);
    const jump = make("button", "briefJump", "交接", { "aria-label": "查看 " + c.source + " 的交接回放" });
    jump.onclick = () => { closeBrief(); controls.jump?.(c.event); };
    row.append(label, jump);
    evidence.append(row);
  }

  const field = (title, key, placeholder) => {
    const area = make("textarea", "briefInput", null,
      { rows: "3", maxlength: String(briefLimits.text), placeholder, "aria-label": title });
    area.value = draft[key];
    area.oninput = () => { draft[key] = area.value; update(); };
    section(title).append(area);
    return area;
  };
  field("取舍", "tradeoff", "选择了什么，放弃了什么，为什么");
  const criteria = field("验收标准", "criteria", "可观察的通过条件与一个失败情形");

  const out = section("预览", "核对后手动复制。简报不会自动发送或保存到服务器。");
  const copy = make("button", "briefAction", "复制简报");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(preview.value);
      say("已复制到剪贴板。");
    } catch {
      preview.focus();
      preview.select();
      say("无法写入剪贴板，已选中全文，请手动复制。");
    }
  };
  const bar = make("div", "briefBar");
  bar.append(count, copy);
  out.append(preview, bar);

  // Templates: whitelisted choices only, edited through selects and toggles.
  const store = briefStore(controls);
  const templates = section("本地模板", "已验收的任务可提取为模板。只保存角色、已知工具、匿名依赖和验收步骤，不会自动执行。");
  const recorded = briefAccepted(task, false);
  const extract = make("button", "briefAction", "提取为本地模板");
  if (recorded) templates.append(make("p", "briefHint", "记录显示此任务已验收。"));
  else {
    const label = make("label", "briefPick");
    const box = make("input", "", null, { type: "checkbox" });
    box.checked = draft.accepted;
    box.onchange = () => { draft.accepted = box.checked; extract.disabled = !box.checked; };
    label.append(box, make("span", "briefPickText", "我确认已在本地验收此任务"));
    templates.append(label);
  }
  extract.disabled = !briefAccepted(task, draft.accepted);
  const list = make("div", "briefTemplates");
  let editing = -1;
  const choice = (values, value, title, change) => {
    const select = make("select", "", null, { "aria-label": title });
    values.forEach(([v, text]) => select.append(new Option(text, v)));
    select.value = String(value);
    select.onchange = () => change(select.value);
    return select;
  };
  const draw = focus => {
    const all = store.read();
    const commit = (redraw, target) => { store.write(all); if (redraw) draw(target); };
    list.replaceChildren();
    if (!all.length) list.append(make("p", "briefEmpty", "还没有模板。"));
    all.forEach((template, index) => {
      const card = make("div", "briefTemplate", null, { role: "group", "aria-label": "模板 " + (index + 1) });
      const top = make("div", "briefBar");
      const open = editing === index;
      const edit = make("button", "briefLink", open ? "收起" : "编辑", { "aria-expanded": String(open) });
      edit.onclick = () => { editing = open ? -1 : index; draw("edit" + index); };
      edit.dataset.brief = "edit" + index;
      const reuse = make("button", "briefLink", "套用");
      reuse.onclick = () => {
        const text = briefTemplateText(template, index + 1);
        draft.criteria = briefNote((draft.criteria ? draft.criteria + "\n" : "") + text);
        criteria.value = draft.criteria;
        update();
        say("模板已加入验收标准，可继续编辑。");
      };
      const remove = make("button", "briefLink briefDanger", "删除");
      remove.onclick = () => { all.splice(index, 1); editing = -1; say("模板已删除。"); commit(true, "extract"); };
      top.append(make("b", "", "模板 " + (index + 1) + " · " + template.steps.length + " 个环节"), edit, reuse, remove);
      card.append(top);
      if (open) {
        template.steps.forEach((step, i) => {
          const line = make("div", "briefStep", null, { role: "group", "aria-label": "环节 " + (i + 1) });
          const after = [["0", "起点"]];
          for (let k = 1; k <= i; k++) after.push([String(k), "接环节 " + k]);
          const drop = make("button", "briefLink briefDanger", "移除");
          drop.disabled = template.steps.length < 2;
          drop.onclick = () => {
            template.steps.splice(i, 1);
            for (const s of template.steps) s.after = s.after === i + 1 ? 0 : s.after > i + 1 ? s.after - 1 : s.after;
            commit(true, "edit" + index);
          };
          line.append(make("span", "briefStepNo", String(i + 1)),
            choice(briefRoles.map(v => [v, v]), step.role, "角色", v => { step.role = v; commit(); }),
            choice(briefTools.map(v => [v, v]), step.tool, "工具", v => { step.tool = v; commit(); }),
            choice(after, step.after, "依赖", v => { step.after = Number(v); commit(); }), drop);
          const checks = make("div", "briefChecks");
          for (const check of briefChecks) {
            const toggle = make("button", "briefCheck", check, { "aria-pressed": String(step.checks.includes(check)) });
            toggle.onclick = () => {
              const on = !step.checks.includes(check);
              step.checks = briefChecks.filter(c => c === check ? on : step.checks.includes(c));
              toggle.setAttribute("aria-pressed", String(on));
              commit();
            };
            checks.append(toggle);
          }
          card.append(line, checks);
        });
        const add = make("button", "briefLink", "添加环节");
        add.disabled = template.steps.length >= briefLimits.steps;
        add.dataset.brief = "add" + index;
        add.onclick = () => {
          template.steps.push({ role: briefRoles[0], tool: briefTools[0], after: 0, checks: [] });
          commit(true, "add" + index);
        };
        card.append(add);
      }
      list.append(card);
    });
    if (focus) (list.querySelector('[data-brief="' + focus + '"]') || extract).focus({ preventScroll: true });
  };
  extract.onclick = () => {
    const template = briefTemplateFrom(task, saved, draft.accepted);
    if (!template) { say("当前记录中没有可提取的环节。"); return; }
    const all = store.read();
    if (all.length >= briefLimits.templates) { say("模板已达上限，请先删除不用的模板。"); return; }
    all.push(template);
    store.write(all);
    editing = all.length - 1;
    say("已提取为模板 " + all.length + "，请检查后再复用。");
    draw("edit" + editing);
  };
  templates.append(extract, list);
  draw();

  const foot = make("p", "briefFoot", "决策记录仅在本次会话保留，断线或失去访问时清除。模板仅存于本机。");
  dialog.append(head, body, status, foot);
  shut.onclick = closeBrief;
  dialog.addEventListener("close", () => { if (briefState.dialog === dialog) closeBrief(); });
  dialog.addEventListener("click", e => {
    if (e.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) closeBrief();
  });
  (doc.getElementById("recap")?.parentNode || doc.body).append(dialog);
  briefState.dialog = dialog;
  update();
  dialog.showModal();
  return dialog;
}
