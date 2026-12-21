// The local checkmark belongs to an observed return, never to a task outcome.
const deliveryLabels = ["关联环节", "设计", "开发", "测试", "审查", "汇报", "发布"];

// Stable opaque lookup keys across single-task and namespaced overview paths.
// These are local identifiers, not access credentials.
function deliveryKey(parts) {
  let a = 2166136261, b = 5381;
  const s = JSON.stringify(parts);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 33) ^ c;
  }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
}

function deliveryRows(task, saved) {
  const prefix = task.prefix || "";
  const branches = new Map();
  for (const node of task.nodes) {
    if (!node.path.startsWith(prefix + "/root/")) continue;
    const key = deliveryKey([task.key, node.path.slice(prefix.length), node.start]);
    const label = saved?.[key]?.label;
    branches.set(node.path, {
      key, node, parent: node.path.slice(0, node.path.lastIndexOf("/")),
      label: deliveryLabels.includes(label) ? label : deliveryLabels[0],
      assign: null, reply: null, timeCount: 0,
    });
  }
  // Treat the two directions independently. A final message does not carry
  // a correlation ID that would pair it to one of several assignments.
  for (const e of task.events) {
    if (!["派工","回传","调用","返回","调用失败","调用中断"].includes(e.kind)) continue;
    const send = e.kind === "派工" || e.kind === "调用";
    const item = branches.get(send ? e.dst : e.src);
    if (!item || (send ? e.src : e.dst) !== item.parent) continue;
    const field = send ? "assign" : "reply";
    const time = Date.parse(e.time);
    if (!Number.isFinite(time)) continue;
    const prior = Date.parse(item[field]?.time);
    if (time < prior) continue;
    if (!send) item.timeCount = time === prior ? item.timeCount + 1 : 1;
    item[field] = e;
  }
  for (const item of branches.values()) {
    const { key, assign, reply, timeCount } = item;
    item.receipt = reply ? deliveryKey([reply.time, timeCount]) : "";
    item.seen = !!reply && saved?.[key]?.seen === item.receipt;
    item.laterAssignment = !!reply && !!assign && Date.parse(assign.time) > Date.parse(reply.time);
  }
  return [...branches.values()];
}

function deliveryUpdate(saved, item, label, seen) {
  const entries = Object.entries(saved || {}).filter(([key]) => key !== item.key);
  const value = {};
  if (label !== deliveryLabels[0] && deliveryLabels.includes(label)) value.label = label;
  if (seen && item.receipt) value.seen = item.receipt;
  if (value.label || value.seen) entries.push([item.key, value]);
  return Object.fromEntries(entries.slice(-512));
}

function renderDelivery(container, task, controls) {
  const saved = controls.load("delivery");
  const items = deliveryRows(task, saved);
  const list = container.ownerDocument.createElement("div");
  list.className = "deliveryList";
  const note = (text, warning = false) => {
    const p = list.ownerDocument.createElement("p");
    p.className = warning ? "deliveryWarning" : "deliveryNote";
    p.textContent = text;
    list.append(p);
  };
  if (task.stale) note("当前为上次快照，恢复连接后请重新核对。", true);
  if (task.partial) note("仅显示部分记录，未见记录的环节请回到原对话核实。", true);
  if (!items.length) {
    note("当前记录中没有子分支。有子 Agent 加入后，可在这里核对派工和回传。");
    container.replaceChildren(list);
    return;
  }
  const returned = items.filter(item => item.reply).length;
  const seen = items.filter(item => item.seen).length;
  note(items.length + " 个分支 · " + returned + " 个有回传 · " + seen + " 个已查看");
  const stamp = (event, label, cls) => {
    const text = event ? clock(event.time) : "未见记录";
    const title = event ? new Date(event.time).toLocaleString() : text;
    return '<button type="button" class="' + cls + '" title="' + esc(title) +
      '" aria-label="' + label + ' ' + esc(title) + '"' + (event ? "" : " disabled") +
      '><span>' + label + '</span>' + esc(text) + '</button>';
  };
  for (const item of items) {
    const { node, assign, reply, seen, label } = item;
    const cli = cliRole(node.role);
    const who = node.nick || name(node.path);
    const state = node.status || node.state || "未知";
    const danger = state === "失败" || state === "中断";
    const row = list.ownerDocument.createElement("div");
    row.className = "deliveryRow";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", who);
    row.innerHTML = `
      <div class="deliveryHead">
        <button type="button" class="deliveryTarget" title="定位 ${esc(who)}">${esc(who)}</button>
        <span class="deliveryState${danger ? " deliveryAlert" : ""}">${esc(state)}</span>
        <select class="deliveryLabel" aria-label="${esc(who)}的核对环节">
          ${deliveryLabels.map(s => '<option' + (s === label ? " selected" : "") + '>' + s + '</option>').join("")}
        </select>
      </div>
      <div class="deliverySteps">
        ${stamp(assign, cli ? "发起调用" : "最近派工", "deliveryAssign")}
        ${stamp(reply, cli ? ["调用失败","调用中断"].includes(reply?.kind) ? reply.kind : "工具返回" : "最近回传", "deliveryReturn")}
        <button type="button" class="deliverySeen" aria-pressed="${seen}" ${reply ? "" : "disabled"}>
          <span aria-hidden="true">${seen ? "✓" : ""}</span>我已查看
        </button>
      </div>`;
    list.append(row);
    if (item.laterAssignment) note("回传后又有派工，请核对各自的时间。");
    const button = cls => row.querySelector("." + cls);
    const save = (newLabel, checked) => {
      controls.save("delivery", deliveryUpdate(controls.load("delivery"), item, newLabel, checked));
      controls.refresh();
    };
    button("deliveryTarget").onclick = () => controls.locate(node.path);
    if (assign) button("deliveryAssign").onclick = () => controls.jump(assign);
    if (reply) button("deliveryReturn").onclick = () => controls.jump(reply);
    button("deliveryLabel").onchange = e => save(e.target.value, seen);
    if (reply) button("deliverySeen").onclick = () => save(label, !seen);
  }
  note("环节和查看标记仅存于本机。新回传需重新查看。收到回传或已查看均不代表验收通过。");
  container.replaceChildren(list);
}
