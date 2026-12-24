// Read-only answers from the current workbench snapshot. No command or model calls.
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const flat = (v) => str(v).replace(/\s+/g, '').toLowerCase();
const STEP = '批准|审批|通过|发布|上线|部署|交接|移交|提交|合并|完成';
const ACT =
  '驳回|打回|退回|删除|移除|清空|修改|更改|编辑|改成|改为|设置|设为|调整|变更|更新|创建|新建|新增|添加|指派|分配|分派|安排|重新|重试|重跑|回滚|撤销|取消|执行|运行|启动|停止|暂停|终止|关闭|标记|重置|发送|通知|催';
const OPS = new RegExp(
  `(^|请|帮我|帮忙|替我|麻烦|并|然后|再|立即|马上|直接|把.+?)((${STEP})(?!了|过|的|状态|情况|进度|记录|结果|环节|阶段|节点|谁)|${ACT})`,
);
const OPS_EN =
  /^(please\s+)?(approve|reject|release|deploy|publish|delete|remove|create|assign|retry|rerun|rollback|cancel|merge|commit|push|run|exec|start|stop)\b(?!\s+(status|state))/;
const RAW =
  /日志|工具调用|调用记录|原始|终端输出|命令输出|stdout|stderr|\braw\b|\blogs?\b|\btools?\b|\btrace/;
const QUEUE = /队列|排队|排期|任务列表|任务清单|所有任务|全部任务|哪些任务|queue|backlog/;
const WHO = /分工|负责|职责|谁|角色|成员|谁在|忙什么|在做什么|who|owner/;
const GAPS = /验收|缺口|缺少|缺什么|缺哪|还差|差什么|证据|gap|missing/;
const STATUS = /状态|进度|进展|到哪|环节|步骤|阶段|卡在|阻塞|下一步|接下来|status|progress/;
const HELP = '试试「查看项目队列」「查看当前分工」或「列出验收缺口」。';
const HAS = '已有证据';

const no = (title, body) => ({ title, body, source: '本地查询（只读）', can: false });
const src = (task, label) => (task ? [label, task.id, 'r' + task.rev].join(' · ') : label);

function queue(ctx) {
  const { data, explain } = ctx;
  const title = data.project;
  const rows = data.tasks.map((t) => [t.title, explain(t)]);
  if (!rows.length) return no(title, '没有已登记的需求。');
  return { title, body: '', count: rows.length + ' 项需求', source: '项目需求 · ' + title, can: true, rows };
}

function duty(ctx, s) {
  const { data, task, titles, member, peopleFor, stepNow, state } = ctx;
  const roles = Object.keys(task?.templates || data.templates);
  const named = roles.find((k) => titles[k] && s.includes(flat(titles[k])));
  const role = named || ctx.role || (task ? stepNow(task) : 'lead');
  const members = peopleFor(task, role);
  const individual = !named && members.includes(member);
  const keys = individual ? [member] : members;
  const label = titles[role] || role;
  const template = (task?.templates || data.templates)[role]?.instructions;
  const people = keys.map((k) => [
    data.people[k] || label,
    (!data.remote && data.writable && data.duties?.[k]) || template,
  ]);
  const split = people.length > 1 && people.some(([, v]) => v !== people[0][1]);
  const title = people.map(([name]) => name).join('、') || label;
  const body = split
    ? people.map(([n, d]) => n + ' · ' + (d || '未设置职责')).join('\n')
    : people[0]?.[1] || template || '当前没有职责说明。';
  const status = task ? (individual ? ctx.memberStatus(task, member) : state(task, role)) : '';
  return {
    title,
    body,
    source: src(task, label),
    can: !!(people.length || template || status),
    ...(status && { state: status }),
  };
}

function gaps(ctx) {
  const task = ctx.task,
    titles = ctx.titles || {};
  if (!task) return no('验收缺口', '当前没有选中的任务，无法核对验收证据。');
  const mark = (k) => (str(task.done[k]?.text) ? HAS : '缺少证据');
  const rows = [
    [str(titles.qa) || 'QA', mark('qa')],
    [str(titles.review) || '评审', mark('review')],
  ];
  const miss = rows.filter((r) => r[1] !== HAS).map((r) => r[0]);
  const n = task.items.length;
  const p = Object.keys(task.problems).length;
  const body = [
    n ? `共 ${n} 项验收要求，按阶段记录证据。` : '未登记验收项。',
    p > 0 ? `另有 ${p} 个已登记问题。` : '',
  ].join('');
  return {
    title: '验收缺口',
    body,
    source: src(task, '验收证据'),
    can: true,
    rows,
    state: miss.length ? '证据缺失' : '证据齐全',
  };
}

export function answerQuestion(q, ctx) {
  if (!ctx?.data) return no('尚未连接', '请等待项目载入。');
  const low = String(q ?? '')
    .toLowerCase()
    .trim();
  const s = low.replace(/\s+/g, '');
  if (!s) return no('请输入问题', HELP);
  if (OPS.test(s) || OPS_EN.test(low))
    return no('不能执行操作', '这里只读取本地数据，不会执行批准、交接、发布、修改等操作。');
  if (RAW.test(s) || RAW.test(low))
    return no('不提供原始记录', '只提供队列、分工和验收缺口的摘要，不展示原始日志或工具调用。');
  if (QUEUE.test(s)) return queue(ctx);
  if (WHO.test(s)) return duty(ctx, s);
  if (GAPS.test(s)) return gaps(ctx);
  if (STATUS.test(s)) return duty(ctx, s);
  return no('暂不支持该问题', HELP);
}
