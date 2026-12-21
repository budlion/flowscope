// (since, until] is the viewing window, in milliseconds. Keep the original
// events so the viewer can jump to an exact record even across timestamp ties.
function recapChanges(tasks, since, until) {
  const priority = ["失败", "中断", "已恢复", "回传", "返回", "完成", "运行中", "有变化"];
  const rank = (item) => priority.indexOf(item.kind);
  const changes = [];
  for (const task of tasks) {
    const nodes = new Map(task.nodes.map((n) => [n.path, n]));
    const branches = new Map();
    let partial = !!task.partial, latest = -Infinity;
    for (const e of task.events) {
      const time = Date.parse(e.time);
      if (!Number.isFinite(time)) partial = true;
      if (!(time > since && time <= until)) continue;
      const node = nodes.get(e.src);
      // A delivery is an action by the sender, not a state change at the recipient.
      if (!node) {
        partial = true;
        continue;
      }
      let branch = branches.get(e.src);
      if (!branch) {
        branch = { last: Date.parse(node.last), state: node.state };
        branches.set(e.src, branch);
      }
      latest = Math.max(time, latest);
      const remember = (key, kind) => {
        if (!branch[key] || time >= branch[key].time)
          branch[key] = { time, kind, event: e };
      };
      remember("change", "有变化");
      if (e.kind === "回传" && e.dst && e.dst !== e.src) {
        remember("reply", "回传");
        // Claude can report the failure of a delegated call only as a
        // terminal node state alongside the corresponding return.
        if (branch.state === "失败" && time === branch.last && !task.stale)
          remember("problem", "失败");
      }
      if (e.kind === "调用中断" && e.dst) remember("problem", "中断");
      if (e.kind === "调用失败" && e.dst) remember("problem", "失败");
      if (e.kind === "返回" && e.dst) remember("reply", "返回");
      if (e.dst) continue;
      if (e.kind === "失败" || e.kind === "中断") remember("problem", e.kind);
      if (e.kind === "完成") remember("done", "完成");
    }
    if (!branches.size) continue;
    const items = [];
    for (const [path, b] of branches) {
      let { kind, event } = b.problem || b.reply || b.done || b.change;
      let priorFailure = null;
      // A return, a retry or a completion on a sibling is not recovery.
      if (b.problem && b.done?.time > b.problem.time) {
        priorFailure = b.problem.event;
        kind = "已恢复";
        event = b.done.event;
      } else if (kind === "有变化" && !task.stale && b.state === "运行中" &&
                 b.change.time === b.last && until - b.last <= 300000) {
        kind = "运行中";
      }
      items.push({ path, kind, event, priorFailure });
    }
    items.sort((a, b) => rank(a) - rank(b) || Date.parse(b.event.time) - Date.parse(a.event.time));
    changes.push({ key: task.key, items, partial, stale: !!task.stale, latest });
  }
  return changes.sort((a, b) =>
    rank(a.items[0]) - rank(b.items[0]) || b.latest - a.latest);
}

// Trace recorded assignments backwards. At each step a direct message
// between the same parties can add context, never a claim of causality.
function handoffTrail(events, target) {
  const stop = events.indexOf(target);
  if (stop < 0) return [];
  const trail = [target];
  const seen = new Set();
  let actor = target.src, end = stop, until = Date.parse(target.time);
  while (actor && trail.length < 8 && !seen.has(actor)) {
    seen.add(actor);
    let assignment = -1;
    const incoming = new Map();
    for (let i = end - 1; i >= 0; i--) {
      const e = events[i];
      if (e.cluster !== target.cluster || e.dst !== actor || !e.src ||
          e.src === actor || !(Date.parse(e.time) <= until)) continue;
      if (e.kind === "派工" || e.kind === "调用") {
        assignment = i;
        break;
      }
      if ((e.kind === "消息" || e.kind === "回传") && !incoming.has(e.src))
        incoming.set(e.src, i);
    }
    // If the selected source has no recorded assignment, only look at
    // the last direct incoming handoff. Don't pull in siblings at an ancestor.
    if (assignment < 0) {
      if (!incoming.size || end !== stop || ["派工","调用"].includes(target.kind)) break;
      assignment = target.dst ? incoming.get(target.dst) : incoming.values().next().value;
      if (assignment === undefined) break;
    }
    const edge = events[assignment];
    const message = incoming.get(edge.src);
    if (message > assignment && trail.length <= 6 &&
        Date.parse(events[message].time) >= Date.parse(edge.time))
      trail.push(events[message]);
    trail.push(edge);
    actor = edge.src;
    until = Date.parse(edge.time);
    end = assignment;
  }
  return trail.reverse();
}
