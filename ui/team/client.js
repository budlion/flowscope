import { drawGraph } from './graph.js';
const svg = (id, size = 20, cls = '') =>
  '<svg aria-hidden="true" class="' +
  cls +
  '" width="' +
  size +
  '" height="' +
  size +
  '"><use href="#r6-' +
  id +
  '" width="100%" height="100%"/></svg>';
const paths = {
  side: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  team: 'm12 2 4.2 2.4v5L12 12 7.8 9.4v-5Z M7.8 9.4l-5 2.8v5.4l4.7 2.8 4.5-2.7V12L7.8 9.4 M16.2 9.4l5 2.8v5.4l-4.7 2.8-4.5-2.7',
  board: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1ZM9 4v16m6-16v16',
  memory: 'M12 6Q8 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14',
  flow: 'M10 3h4q1 0 1 1v4H9V4q0-1 1-1Zm2 5v4m-7 3v-3h14v3m-17 1h6v5H2Zm14 0h6v5h-6Z',
  moon: 'M20.6 14A9.1 9.1 0 0 1 10 3.4 9 9 0 1 0 20.6 14Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  close: 'M6 6l12 12M6 18 18 6',
  next: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  send: 'M12 20V4m-7 7 7-7 7 7',
  check: 'm5 12 4.5 4.5L19 7',
  checkCircle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-13 .2 2.6 2.6 5.4-5.6',
  play: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM10 8.5v7l5.5-3.5Z',
  warn: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7.7v5.1m0 3.3v.2',
  group: 'M14 9a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20q0-5 8-5t8 5ZM17 5q5 3.7 0 7m2 3q3 1 3 5',
  wave: 'M3 11v2m4-6v10m5-14v18m5-14v10m4-7v4',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  chat: 'M4 18a8 8 0 0 1-1.8-5.7c0-5 4.3-8.6 9.8-8.6s9.8 3.6 9.8 8.6c0 4.7-4.3 8-9.8 8q-2 0-4-.7l-5.5 1.6Z M8 12h.2m3.7 0h.2m3.7 0h.2',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm6 5v2',
  run: 'M5 9v6m5-11v16m5-13v10m5-6v2',
  ring: 'M3.7 8.5a9 9 0 1 0 5-5',
  wait: 'M5 12h.5m6.3 0h.5m6.2 0h.5',
  inspect: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-2 5L21 21M8 11l1.6 1.6 3.7-4',
  route: 'M5 12h14m-5-5 5 5-5 5',
  arrow: 'M12 4v16m-5-5 5 5 5-5',
  nodes:
    'm8 6 4 1.7m3.5 3 .7 4M8 8l5 8M8.5 6A2.5 2.5 0 1 1 3.5 6a2.5 2.5 0 1 1 5 0Zm9.5 3a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm1 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
};
const ic = (id, s = 17) =>
  '<svg width="' +
  s +
  '" height="' +
  s +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
  (id === 'wait' ? 3.3 : 1.8) +
  '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  paths[id] +
  '"/></svg>';
const esc = (v) =>
  String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (act, body, cls = '', label = '', extra = '') =>
  '<button type="button" data-act="' +
  act +
  '" class="' +
  cls +
  '" ' +
  (label ? 'aria-label="' + esc(label) + '" ' : '') +
  extra +
  '>' +
  body +
  '</button>';
const press = (v) => 'aria-pressed="' + Boolean(v) + '"';

Object.assign(paths, {
  plus: 'M5 12h14M12 5v14',
  back: 'm15 5-7 7 7 7',
  menu: 'M4 6h16M4 12h16M4 18h12',
  fork: 'M6 3v12a5 5 0 1 0 5 5V12a5 5 0 0 1 5-5h5m-4-4 4 4-4 4',
});
const $ = (s) => document.querySelector(s);
const modal = $('#modal');
const titles = {
  lead: '超级节点',
  pm: '产品经理',
  design: '设计师',
  approve: '方案评审',
  tech: '技术负责人',
  core: '核心开发',
  handoff: '界面交接',
  ui: '界面开发',
  integrate: '集成候选',
  qa: '质量验收',
  review: '设计复核',
  release: '发布决定',
  chat: '代问',
  impact: '影响核对',
  art: '设计修订',
};
const icons = {
  lead: 'logo',
  pm: 'product',
  design: 'design',
  tech: 'tech',
  core: 'claude',
  ui: 'agy',
  qa: 'qa',
  review: 'design',
  impact: 'tech',
  art: 'design',
};
const roles = ['pm', 'design', 'tech', 'core', 'ui', 'qa'];
const providers = {
  pm: 'Claude Code',
  design: 'Antigravity',
  tech: 'Claude Code',
  core: 'Claude Code',
  ui: 'Antigravity',
  handoff: 'Antigravity',
  qa: 'Antigravity',
  review: 'Claude Code',
  impact: 'Claude Code',
  art: 'Antigravity',
};
const statuses = {
  reserved: '已领取',
  queued: '排队中',
  paused: '已暂停',
  stopping: '正在停止',
  running: '执行中',
  returned: '已返回',
  failed: '失败',
  unknown: '待核实',
  cancelled: '已取消',
  stale: '已隔离',
};
const human = {
  approve: '待你评审',
  integrate: '可集成',
  qa: '待验收',
  review: '待复核',
  release: '待决定',
};
const completed = {
  approve: '已批准',
  handoff: '已签收',
  integrate: '已集成',
  qa: '已通过',
  review: '已通过',
  release: '已记录',
};
const upstream = {
  pm: ['lead'],
  design: ['pm'],
  approve: ['pm', 'design'],
  tech: ['approve'],
  handoff: ['design', 'approve', 'tech'],
  core: ['tech'],
  ui: ['handoff'],
  integrate: ['core', 'ui'],
  qa: ['integrate'],
  review: ['integrate'],
  release: ['qa', 'review'],
};
const token = location.hash.slice(1);
let data,
  id,
  selected = '',
  tab = 'graph',
  action,
  trial,
  busy = false,
  timer,
  changed = 0,
  lastScreen = '';
const drafts = new Map();
const pending = (r) =>
  ['queued', 'paused', 'reserved', 'running', 'unknown', 'stopping'].includes(r.status);
const active = (t) => data.runs.filter((r) => r.task === t.id && pending(r));
let edgeSelection = null,
  lastStep,
  viewWidth,
  graphKey;
new ResizeObserver(([entry]) => {
  const width = entry.contentRect.width;
  if (!width || !data || tab !== 'graph' || width === viewWidth) return;
  const port = $('#canvas .rc6g-port');
  viewWidth = width;
  if (!port) return;
  if (!!$('#canvas .rc6g-compact') !== width < 680) render();
  const resized = $('#canvas .rc6g-port');
  resized.scrollLeft = (resized.scrollWidth - resized.clientWidth) / 2;
}).observe($('#canvas'));
const task = () => data.tasks.find((t) => t.id === id);
const modeName = (m) => (m === 'parallel' ? '并行复核' : '质量通过后设计复核');
const badge = (s, cls = '') => `<span class="badge ${cls}">${esc(s)}</span>`;
const ctl = (op, s, i = '', cls = '', disable = false) =>
  btn(op, (i ? ic(i) : '') + esc(s), 'ctrl ' + cls, '', disable ? 'disabled' : '');
const main = (op, s, i = '', disable = false) => ctl(op, s, i, 'cta', disable);
const tiny = (op, s, i) => btn(op, ic(i, 18), 'icon', s);
const note = (s, c = '') => `<div class="info ${c}">${esc(s)}</div>`;
const row = (label, desc = '', right = '', icon = '') =>
  `<div class="row">${icon ? svg(icon, 23) : ''}<div><b>${esc(label)}</b>${desc ? '<small>' + esc(desc) + '</small>' : ''}</div>${right}</div>`;
const group = (...rows) => '<div class="group">' + rows.join('') + '</div>';
const detail = (s, v, open = false) =>
  `<details ${open ? 'open' : ''}><summary>${esc(s)}</summary><div class="details">${esc(v)}</div></details>`;
const heading = (s, v = '') => `<div><h2>${esc(s)}</h2>${v ? '<p>' + esc(v) + '</p>' : ''}</div>`;
const lines = (v) =>
  v
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
const when = (n) =>
  new Date(n * 1000).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
const stepNow = (t) =>
  t.draft
    ? 'change'
    : t.ready.find((k) => human[k]) || t.ready.find((k) => t.problems[k]) || t.ready[0] || 'release';

function state(t, k) {
  if (k === 'lead') return '统筹中';
  if (k === 'change') return '评审变更';
  if (t.done[k]) return completed[k] || '已交付';
  const run = active(t).find((r) => r.stage === k);
  if (run) return statuses[run.status];
  if (t.problems[k]) return '需核对';
  if (t.ready.includes(k)) return human[k] || (k === 'handoff' ? '待签收' : '可领取');
  return '待前置';
}
function explain(t) {
  if (t.draft) return '修订待处理';
  const ready = t.ready;
  if (!ready.length) return '决定已记录';
  return ready.map((k) => titles[k] + ' · ' + state(t, k)).join('  /  ');
}
function seats() {
  return ['claude', 'agy', 'chat', 'change']
    .map((k) => {
      const run = data.runs.find(
        (r) => r.seat === k && ['reserved', 'running', 'unknown', 'stopping'].includes(r.status),
      );
      return row(
        { agy: 'Antigravity', claude: 'Claude Code', chat: '讨论席位', change: '变更核对' }[k],
        run ? run.task + ' · ' + titles[run.stage] : data.execute ? '等待任务' : '执行未开启',
        badge(run ? statuses[run.status] : data.execute ? '空闲' : '关闭', run ? '' : 'dim'),
        k === 'chat' ? 'emblem' : k === 'change' ? 'tech' : k,
      );
    })
    .join('');
}
function tickets() {
  return (
    data.tasks
      .map((t) =>
        btn(
          'switch:' + t.id,
          `<div class="split"><small>${t.id}　·　r${t.rev}</small><i class="dot ${t.draft || t.ready.some((k) => human[k] || t.problems[k]) ? 'wait' : ''}"></i></div><b>${esc(t.title)}</b><small>${esc(explain(t))}</small>`,
          'ticket',
          '',
          press(t.id === id),
        ),
      )
      .join('') || note('还没有需求')
  );
}
function chrome(t) {
  const rail = $('#rail'),
    offset = rail.querySelector('.tickets')?.scrollTop || 0;
  rail.innerHTML = `<div class="brand">${svg('logo', 32)}<div>RelayComb<small>${esc(data.project)}</small></div></div>
 <div class="split"><h4>项目需求　${data.tasks.length}</h4>${data.writable ? tiny('new', '新建需求', 'plus') : ''}</div>
 <div class="tickets">${tickets()}</div><div class="resource"><h4>执行席位</h4>${seats()}</div>
 <div class="railfoot">${ctl('tab:recipe', '项目工作法 v' + data.policy.version, 'fork', 'text')}</div>`;
  rail.querySelector('.tickets').scrollTop = offset;
  const access = !data.writable ? '只读' : data.preview === 'sample' ? '离线模拟' :
    data.execute ? '余 ' + data.remaining + ' 次' : '执行关闭';
  $('#top').innerHTML =
    `<div class="toolbar"><div class="title">${tiny('tasks', '选择需求', 'menu')}<div><h1>${esc(t?.title || '团队工作台')}</h1><small>${t ? t.id + ' · r' + t.rev + ' · 工作法 v' + t.flow : esc(data.project)}</small></div></div>
 <div class="switch">${[
   ['graph', '协作图', 'flow'],
   ['history', '记忆', 'memory'],
   ['recipe', '编排', 'fork'],
 ]
   .map(([k, s, i]) => btn('tab:' + k, ic(i, 16) + s, '', '', press(tab === k)))
   .join('')}</div>
 <div class="tools">${badge(access, data.execute ? '' : 'dim')}${data.writable ? tiny('new', '向超级节点提需求', 'plus') : ''}${tiny('theme', '切换外观', 'moon')}</div></div>`;
  $('#dock').hidden = tab === 'recipe' || !t || !data.writable;
  $('#dock').innerHTML =
    btn('chat', svg('logo', 25) + '请超级节点代问…' + ic('chat', 17), 'composer') +
    btn('meet', ic('group') + '讨论', 'talk');
}
function conditions(t) {
  return group(
    ...t.items.map((v, i) =>
      row(
        'K' + (i + 1) + '　' + v,
        '',
        badge(
          t.done.handoff ? '已签收' : t.done.approve ? '待签收' : '待确认',
          t.done.handoff ? '' : 'dim',
        ),
      ),
    ),
  );
}
function execution(t, k) {
  const run = active(t).find((r) => r.stage === k);
  if (run) return runLine(run);
  if (!data.writable || !t.ready.includes(k) || !providers[k] || t.opinions[k]) return '';
  return (
    (t.problems[k] ? note(t.problems[k], 'amber') : '') +
    main(
      'run:' + k,
      t.problems[k]
        ? '重试'
        : k === 'handoff'
          ? '发送交接材料'
          : k === 'qa' || k === 'review'
            ? '请求复核意见'
            : '交给 ' + providers[k],
      'send',
      !data.execute || !data.remaining,
    )
  );
}
function runLine(r) {
  const can = data.writable && pending(r) && r.status !== 'stopping';
  const control = r.status === 'paused' ? ctl('resume:' + r.id, '继续', '', '', !data.execute) : '';
  const op = r.status === 'unknown' ? ctl('reconcile:' + r.id, '核实') : ctl('stop:' + r.id, '停止');
  return row(
    titles[r.stage] + ' · ' + statuses[r.status],
    (r.tool === 'agy' ? 'Antigravity' : 'Claude Code') +
      '　r' +
      r.rev +
      '\n' +
      when(r.started || r.queued) +
      ' · ' +
      r.id.slice(0, 7) +
      (r.status === 'unknown' ? ' · ' + (r.pid ? '此前 PID ' + r.pid : '未记录进程号') : ''),
    can ? control + op : '',
  );
}
function changePanel(t) {
  const d = t.draft,
    keep = d.impact?.compatible;
  return (
    heading('调整本轮交付范围', 'r' + t.rev + ' 仍生效，草稿不会启动新版本') +
    note(d.text) +
    detail('当前要求', t.items.join('\n')) +
    detail('拟定要求', d.items.join('\n'), true) +
    (d.impact
      ? detail(keep ? '接口兼容，可选择沿用核心' : '需重新交付接口和核心', d.impact.text, true)
      : heading('技术影响') + execution(t, 'impact')) +
    (d.art ? detail('新交互稿', d.art.text, true) : heading('设计修订') + execution(t, 'art')) +
    (data.writable
      ? main('adopt', '评审变更', 'inspect', !d.art || !d.impact) + ctl('defer', '搁置并保留当前版本')
      : '')
  );
}
function inspect(t, k) {
  if (!t)
    return (
      heading('从一条需求开始', '超级节点协调产品、设计与开发。你决定方案和发布。') +
      (data.writable ? main('new', '新建需求', 'plus') : '') +
      note('首个项目工作法为质量通过后再做设计复核，支持先试跑再更换。')
    );
  if (k === 'change' && t.draft) return changePanel(t);
  if (k === 'lead')
    return (
      heading('超级节点', t.id + ' · r' + t.rev) +
      conditions(t) +
      group(...roles.map((r) => row(titles[r], providers[r], badge(state(t, r)), icons[r]))) +
      (data.writable ? main('chat', '请超级节点代问', 'chat') + ctl('meet', '召集讨论', 'group') : '')
    );
  const parents = k === 'review' && t.mode === 'serial' ? ['integrate', 'qa'] : upstream[k] || [];
  const caption = (providers[k] ? providers[k] + ' · ' : '') + state(t, k);
  let body = heading(titles[k], caption);
  if (selected === k && edgeSelection) {
    const { from, label } = edgeSelection;
    body += detail(
      titles[from] + ' → ' + titles[k] + ' · ' + label,
      t.done[from]?.text || state(t, from),
      true,
    );
  }
  if (k === 'approve' || k === 'handoff' || k === 'pm') body += conditions(t);
  if (k === 'approve')
    body +=
      detail('产品定义', t.done.pm?.text || '待交付', true) +
      detail('设计稿', t.done.design?.text || '待交付', true);
  if (k === 'core' || k === 'ui') body += detail('限定文件', t.paths[k].join('\n'), true);
  if (t.rework?.[k])
    body += detail(
      '返工要求 · 基于上次候选 ' + t.rework[k].candidate.slice(0, 10),
      t.rework[k].feedback,
      true,
    );
  if (t.done[k]) {
    const version = t.done[k].revision;
    const source = version && version !== t.rev ? ' · 沿用 r' + version : '';
    body += detail('交付记录' + source, t.done[k].text, true);
  }
  if (t.ready.includes(k) && data.writable) {
    if (k === 'approve') body += main('approve', '评审并批准方案', 'inspect') + ctl('revise', '退回修改');
    if (k === 'integrate') body += main('integrate', '组装候选补丁', 'nodes');
    if (k === 'release')
      body += note('两项复核已记录。此处只保存决定，不执行分发。') + ctl('decision', '记录我的决定');
  }
  if (t.candidate && ['integrate', 'qa', 'review', 'release'].includes(k)) {
    body +=
      detail('候选 c' + t.round + ' · ' + t.candidate.slice(0, 12), t.done.integrate.patch) +
      ctl('download', '下载候选补丁', 'down');
  }
  if (t.opinions[k]) body += detail('工具意见 · 仍需人工核实', t.opinions[k], true);
  body += execution(t, k);
  if (data.writable && ['qa', 'review'].includes(k) && t.ready.includes(k)) {
    body += ctl('pass:' + k, '登记人工复核通过', 'checkCircle') + ctl('reject:' + k, '退回开发');
  }
  if (parents.length)
    body +=
      '<h4>直接前置</h4>' +
      group(
        ...parents.map((p) =>
          row(titles[p], state(t, p), ctl('focus:' + p, '查看', 'next', 'text'), icons[p]),
        ),
      );
  if (roles.includes(k) && data.writable) body += ctl('chat:' + k, '请超级节点代问', 'chat', 'text');
  return body;
}
function history(t) {
  if (!t) return note('建立需求后可在此追溯记录。');
  return (
    heading('项目记忆', t.id + ' · r' + t.rev + ' · ' + t.base.slice(0, 10)) +
    conditions(t) +
    '<h3>代问和讨论</h3>' +
    (t.messages.length
      ? group(
          ...t.messages
            .slice()
            .reverse()
            .map((m) =>
              row(
                'r' +
                  m.rev +
                  ' · ' +
                  (m.meeting ? '讨论 ' + m.group.slice(0, 4) + ' · ' : '代问 · ') +
                  titles[m.role],
                m.question +
                  '\n' +
                  (m.answer || statuses[data.runs.find((r) => r.id === m.id)?.status] || '未回复'),
                m.answer && t.done.tech && !t.draft && !t.candidate && data.writable && m.rev === t.rev
                  ? ctl('suggest:' + m.id, '提案', '', 'text')
                  : '',
              ),
            ),
        )
      : note('暂无消息')) +
    '<h3>调用记录</h3>' +
    group(...data.runs.filter((r) => r.task === id).map(runLine)) +
    '<h3>关键决定</h3><ol class="journal">' +
    t.events
      .map(
        (e) =>
          `<li><small>${when(e.at)} · r${e.rev}</small>${esc(e.text)}${e.note ? detail(e.reviewer || '记录', e.note) : ''}${e.archived ? ctl('archive:' + e.seq, '下载已退回的 ' + e.archived, 'down') : ''}</li>`,
      )
      .join('') +
    '</ol>'
  );
}
function recipe() {
  return (
    heading('让超级节点编排复核', '当前默认 v' + data.policy.version + ' · ' + modeName(data.policy.mode)) +
    (data.writable
      ? '<label>流程要求<textarea id="rule" maxlength="240">' +
        esc(drafts.get('rule') ?? '设计和质量并行复核') +
        '</textarea></label>' +
        '<div class="wrap">' +
        ctl('sample:parallel', '并行复核') +
        ctl('sample:serial', '串行复核') +
        ctl('sample:deny', '试试越权') +
        '</div>' +
        main('trial', '核对并试跑', 'play')
      : '') +
    '<div id="trial">' +
    preview() +
    '</div>'
  );
}
function preview() {
  if (!trial) return note('仅调整质量验收和设计复核的顺序，不会改变在途需求或绕过用户评审。');
  if (trial.error) return note(trial.error, 'amber');
  return (
    group(
      ...trial.order.map((list, n) =>
        row(
          String(n + 1).padStart(2, '0') + '　' + list.map((k) => titles[k]).join(' ＋ '),
          '',
          list.length > 1
            ? badge('并行')
            : list.some((k) => ['release', 'approve'].includes(k))
              ? badge('你决定', 'violet')
              : '',
        ),
      ),
    ) +
    ctl(
      'policy',
      trial.mode === data.policy.mode ? '与当前工作法一致' : '设为新需求默认',
      'lock',
      '',
      trial.mode === data.policy.mode,
    )
  );
}

function render() {
  const t = task();
  const k = selected || (t ? stepNow(t) : 'lead');
  chrome(t);
  const doc = $('#document'),
    graph = $('#canvas');
  doc.hidden = tab === 'graph';
  graph.hidden = tab !== 'graph';
  $('#maptop').hidden = graph.hidden;
  if (graph.hidden) {
    doc.innerHTML = '<div class="doc">' + (tab === 'history' ? history(t) : recipe()) + '</div>';
  } else {
    const canChange = t?.done.tech && !t.candidate && data.writable;
    $('#maptop').innerHTML =
      (t ? badge('r' + t.rev + (t.done.approve ? ' 已批准' : ' 待确认')) : badge('工作法预览')) +
      '<div class="wrap">' +
      (t ? ctl('next', explain(t), 'flow', 'status') : '') +
      (t?.draft
        ? ctl('focus:change', '查看提案', 'inspect', 'tinted')
        : canChange
          ? ctl('proposal', '提出变更', 'fork')
          : '') +
      '</div>';
    const states = Object.fromEntries(
      Object.keys(titles).map((x) => [x, t ? state(t, x) : x === 'lead' ? '待命' : '待前置']),
    );
    states.mode = t?.mode || data.policy.mode;
    const affected = t?.draft
      ? ['design', 'approve', 'handoff', 'ui', ...(t.draft.impact?.compatible ? [] : ['tech', 'core'])]
      : [];
    const first = !graph.firstChild || lastScreen !== id;
    const key = JSON.stringify([id, states, k, affected, graph.clientWidth < 680]);
    if (graphKey !== key) {
      drawGraph(graph, states, k, affected, focus);
      graphKey = key;
    }
    const port = graph.querySelector('.rc6g-port');
    if (first) {
      port.scrollLeft = (port.scrollWidth - port.clientWidth) / 2;
      port.scrollTop = 0;
    }
    const current = port.querySelector('[aria-pressed="true"]');
    if (current && (first || lastStep !== k)) {
      const y = current.offsetTop;
      if (y - 58 < port.scrollTop || y + 58 > port.scrollTop + port.clientHeight)
        port.scrollTo({
          top: Math.max(0, y - port.clientHeight / 2),
          behavior: first || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    }
    lastStep = k;
    lastScreen = id;
  }
  const lens = $('#lens');
  lens.innerHTML =
    '<div class="split sidecap">' +
    (selected || graph.hidden ? ctl('next', '当前进展', 'back', 'text') : '<h4>下一步</h4>') +
    badge(t ? t.id + ' · r' + t.rev : '本机工作台', 'dim') +
    '</div><div class="lensbody">' +
    (tab === 'recipe'
      ? heading('版本范围') +
        note('新需求沿用确认后的工作法，已有需求保持各自的复核顺序。') +
        group(...data.tasks.map((a) => row(a.id + ' · ' + a.title, modeName(a.mode), badge('v' + a.flow))))
      : inspect(t, k) +
        (t && data.execute && !data.remaining ? note('本次调用额度用尽。队列已保留。', 'amber') : '') +
        (t && !data.execute
          ? note(data.preview === 'project' ? '工具执行已关闭。点窗口工具栏的「开启调用」设置本次上限。' :
            '工具执行已关闭。在本机启动工作台时使用 --execute 和 --max-calls 开启。')
          : '') +
        (data.execute && t && data.writable && !t.done.release
          ? ctl('auto', t.auto ? '暂停自动领取' : '开启自动领取', 'play', 'text')
          : '')) +
    '</div>';
}
function focus(k, edge = null) {
  edgeSelection = edge;
  selected = k;
  tab = 'graph';
  render();
  $('#lens').scrollTop = 0;
  if (innerWidth <= 945) $('#lens').scrollIntoView({ block: 'start' });
}
function flash(text, sticky = false) {
  clearTimeout(timer);
  $('#flash').textContent = text;
  $('#flash').classList.add('open');
  if (!sticky) timer = setTimeout(() => $('#flash').classList.remove('open'), 3500);
}
async function api(payload, force = false, path = '/state') {
  const headers = { Authorization: 'Bearer ' + token };
  if (payload) headers['Content-Type'] = 'application/json';
  else if (data && !force) headers['If-None-Match'] = data.version;
  const response = await fetch(payload ? '/command' : path, {
    method: payload ? 'POST' : 'GET',
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (response.status === 304) return null;
  if (response.status === 403) throw Error('请使用本次启动的工作台专属链接。');
  const reply = await response.json();
  if (!response.ok) throw Error(reply.error || '工作台请求失败');
  return reply;
}
async function refresh(force = false) {
  const stamp = ++changed;
  const next = await api(null, force);
  if (stamp !== changed || !next) return;
  const old = taskSafe();
  const before = old?.seq;
  data = next;
  id = task()?.id || data.tasks[0]?.id;
  if (!force && tab === 'recipe' && document.activeElement?.id === 'rule') {
    chrome(task());
    return;
  }
  if (force || !old || task()?.seq !== before) {
    if (selected === 'change' && !task()?.draft) selected = '';
    render();
  } else chrome(task());
}
function taskSafe() {
  return data && task();
}
async function poll() {
  if (polling) return;
  polling = true;
  // A newly created Mac window can be occluded before its first paint.
  if (!busy && (!document.hidden || !data)) {
    try {
      await refresh();
      if ($('#flash').textContent.startsWith('连接中断')) $('#flash').classList.remove('open');
    } catch (e) {
      flash('连接中断 · ' + e.message, true);
    }
  }
  polling = false;
  if (!document.hidden) timerForPoll = setTimeout(poll, 1800);
}
const field = (name, label, value = '', short = false) =>
  `<label>${label}${short ? ' <input name="' + name + '" maxlength="120" value="' + esc(value) + '">' : '<textarea name="' + name + '" maxlength="3000">' + esc(value) + '</textarea>'}</label>`;
const check = (name, s, checked = false) =>
  `<label class="check"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>${s}</label>`;
function openBox(title, body, yes, fn) {
  action = fn;
  modal.innerHTML = `<div class="split">${svg('logo', 28)}${tiny('close', '关闭', 'close')}</div><h2 id="modalTitle">${esc(title)}</h2>${body}<div id="fail" role="alert"></div>${yes ? main('confirm', yes) : ''}`;
  modal.showModal();
}
function saveDraft() {
  if (!modal.open) return;
  const key = modal.querySelector('[data-draft]')?.dataset.draft;
  if (key) drafts.set(key, modal.querySelector('textarea').value);
}
modal.addEventListener('cancel', saveDraft);
function dialogFor(op, k) {
  const t = task(),
    flow = data.policy.version;
  const identity = t ? { id: t.id, rev: t.rev, seq: t.seq, candidate: t.candidate } : {};
  const send = (op, extra = {}) => submit({ op, ...identity, ...extra });
  const value = (name) => modal.querySelector('[name="' + name + '"]').value.trim();
  const checked = (name) => modal.querySelector('[name="' + name + '"]')?.checked === true;
  const items = () => lines(value('items'));
  const requirements = () => field('items', '验收要求 · 每行一项', t.items.join('\n'));
  if (op === 'new') {
    return openBox(
      '告诉超级节点你的需求',
      field('title', '需求名称', '', true) +
        field('items', '验收要求 · 每行一项') +
        field('core', '核心开发 · 文件路径，每行一项') +
        field('ui', '界面开发 · 文件路径，每行一项') +
        note(
          '相对项目根目录填写。读取当前提交的选定文本，未跟踪文件不能覆盖。两路各至少一项，支持新建文件。',
        ) +
        (data.execute
          ? check(
              'auto',
              '允许自动领取并将本需求、相关材料和分支指定文件交给对应工具。方案与发布仍由你决定。',
            )
          : ''),
      '建立需求',
      () =>
        submit({
          op: 'create',
          flow,
          title: value('title'),
          items: items(),
          core: lines(value('core')),
          ui: lines(value('ui')),
          auto: checked('auto'),
        }),
    );
  }
  if (op === 'policy') {
    const previewed = trial,
      words = drafts.get('rule') ?? '设计和质量并行复核';
    return openBox(
      '仅应用于新需求？',
      note(modeName(trial.mode) + '。既有需求保持原版本。'),
      '确认工作法',
      () => submit({ op: 'policy', text: words, flow: previewed.flow, trial: previewed.trial }),
    );
  }
  if (!t) return;
  if (op === 'chat' || op === 'meet') {
    if (!data.execute) return flash('当前未开启工具调用。');
    const group = op === 'meet';
    const target = k || (roles.includes(selected) ? selected : 'ui');
    const draftKey = t.id + '-' + t.rev + '-' + (group ? 'group' : target);
    return openBox(
      group ? '超级节点召集讨论' : '请超级节点代问',
      note(
        t.id +
          ' · r' +
          t.rev +
          '　每人消耗一次调用。' +
          (group
            ? '成员按列表顺序发言，可见本场前面的回复。不会转发单独代问的内容。'
            : '带上本需求材料和该角色最近 6 条同版代问记录。'),
      ) +
        (group
          ? '<fieldset class="wrap"><legend>讨论成员</legend>' +
            roles.map((r) => check(r, titles[r], ['design', 'ui', 'qa'].includes(r))).join('') +
            '</fieldset>'
          : '<label>转达给<select name="target">' +
            roles
              .map(
                (r) =>
                  '<option value="' +
                  r +
                  '" ' +
                  (target === r ? 'selected' : '') +
                  '>' +
                  titles[r] +
                  '</option>',
              )
              .join('') +
            '</select></label>') +
        '<div data-draft="' +
        draftKey +
        '">' +
        field('text', group ? '讨论议题' : '问题', drafts.get(draftKey) || '') +
        '</div>',
      group ? '召集讨论' : '请超级节点转达',
      async () => {
        const members = group ? roles.filter(checked) : [value('target')];
        if (group && members.length < 2) throw Error('请选择至少两位成员');
        const key = modal.querySelector('[data-draft]').dataset.draft;
        await send('ask', { roles: members, text: value('text') });
        drafts.delete(key);
      },
    );
  }
  if (op === 'proposal' || op === 'revise' || op === 'suggest') {
    const m = t.messages.find((x) => x.id === k);
    const revise = op === 'revise';
    return openBox(
      revise ? '退回本版方案' : '起草修订 · r' + (t.rev + 1),
      field('text', '本次调整', m?.answer?.slice(0, 3000) || '') +
        requirements() +
        note(revise ? '现有方案归档后重新准备。' : '当前版本继续执行，提案处理前不能集成。'),
      revise ? '退回修改' : '创建变更草稿',
      () => send(revise ? 'revise' : 'proposal', { text: value('text'), items: items() }),
    );
  }
  if (op === 'adopt') {
    const compatible = t.draft.impact.compatible;
    return openBox(
      '确认新方案 r' + (t.rev + 1) + '？',
      detail('新要求', t.draft.items.join('\n'), true) +
        detail('接口影响', t.draft.impact.text, true) +
        detail('新交互稿', t.draft.art.text, true) +
        (compatible
          ? check('keep', '沿用已核对的接口及核心工作，只重新交接界面。')
          : note('两路工作与接口都需要重做。', 'amber')) +
        note('旧界面产物归档，旧回执无法用于新方案。未选沿用时两路重做。'),
      '批准新版本',
      () => send(op, { keep: checked('keep') }),
    );
  }
  if (op === 'pass' || op === 'reject') {
    return openBox(
      titles[k] + ' · c' + t.round,
      note('仅登记已由实际复核人提供的证据。工作台不验证身份或替你运行测试。') +
        field('reviewer', '复核人', '', true) +
        field('text', '结果和证据 · 仅留在工作台') +
        (op === 'reject'
          ? field('instruction', '返工指令 · 仅转给所选分支的开发工具') +
            '<label>返工范围<select name="lane"><option value="ui">界面开发</option><option value="core">核心开发</option></select></label>'
          : ''),
      op === 'pass' ? '登记通过' : '退回返工',
      () =>
        send(op, {
          step: k,
          text: value('text'),
          reviewer: value('reviewer'),
          lane: op === 'reject' ? value('lane') : undefined,
          instruction: op === 'reject' ? value('instruction') : undefined,
        }),
    );
  }
  if (op === 'decision')
    return openBox(
      '记录候选决定',
      note(t.candidate + ' · 只记录，不执行发版') + field('text', '决定与依据'),
      '保存决定',
      () => send(op, { text: value('text') }),
    );
  const captions = {
    run: [
      '调用 ' + providers[k] + '？',
      '只提交此需求及当前阶段所需材料。开发阶段将提交所选分支文件，复核阶段将提交候选差异。',
    ],
    approve: [
      '批准 r' + t.rev + '？',
      '确认需求与交互稿。' + (t.auto ? '批准后将自动推进技术交接和开发。' : '仍需手动领取后续工作。'),
    ],
    defer: ['搁置本次变更？', '保留原有工作和提案历史。'],
    integrate: ['组装候选？', '生成补丁供审查，项目文件保持原状。'],
    stop: ['停止这次工作？', '停止确认前保留席位。'],
    reconcile: ['已在主机核实原进程结束？', '确认后才允许释放旧席位。不能确定时请取消。'],
    auto: t.auto
      ? ['暂停自动领取？', '已启动的工作继续完成。']
      : [
          '开启自动领取？',
          '将按本需求工作法传递材料并自动调用 Claude Code 和 Antigravity。仅发送分支对应的已选文件，仍需明确批准方案。',
        ],
    resume: ['继续上次领取？', '会向对应工具发送原任务快照。'],
  };
  if (!captions[op]) return;
  const [title, desc] = captions[op];
  openBox(
    title,
    note(t.id + ' · r' + t.rev + '　' + desc) +
      (op === 'approve'
        ? conditions(t) +
          detail('产品方案', t.done.pm.text, true) +
          detail('交互稿', t.done.design.text, true)
        : '') +
      (op === 'auto' || op === 'run'
        ? detail('已限定的文件', Object.values(t.paths).flat().join('\n'), true)
        : ''),
    '确认',
    () =>
      send(
        op,
        op === 'auto'
          ? { auto: !t.auto }
          : op === 'run'
            ? { step: k }
            : { run: k, confirmed: op === 'reconcile' },
      ),
  );
}
async function submit(body) {
  const result = await api({ ...body, request: crypto.randomUUID() });
  if (body.op === 'create') id = result.id;
  if (body.op === 'policy') trial = null;
  if (body.op === 'ask') tab = 'history';
  else if (body.op !== 'policy') tab = 'graph';
  selected = '';
  modal.close();
  await refresh(true);
  flash('已保存 · ' + (body.op === 'policy' ? '仅用于新需求' : result.id));
}
modal.addEventListener('change', (e) => {
  if (e.target.name !== 'target') return;
  saveDraft();
  const box = modal.querySelector('[data-draft]');
  const key = box.dataset.draft.split('-').slice(0, -1).join('-') + '-' + e.target.value;
  box.dataset.draft = key;
  box.querySelector('textarea').value = drafts.get(key) || '';
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'rule') return;
  drafts.set('rule', e.target.value);
  trial = null;
  $('#trial').innerHTML = preview();
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || busy) return;
  const [op, k] = b.dataset.act.split(':');
  try {
    if (op === 'close') {
      saveDraft();
      modal.close();
      return;
    }
    if (op === 'confirm') {
      busy = true;
      b.disabled = true;
      await action();
      return;
    }
    if (op === 'tasks')
      return openBox('项目需求', '<div class="listing">' + tickets() + '</div>' + group(seats()));
    if (op === 'switch') {
      lastScreen = '';
      id = k;
      selected = '';
      tab = 'graph';
      modal.close();
      render();
      return;
    }
    if (op === 'theme') {
      document.documentElement.classList.toggle('alternate');
      return;
    }
    if (op === 'next') lastStep = null;
    if (op === 'tab' || op === 'next') {
      tab = op === 'next' ? 'graph' : k;
      selected = '';
      render();
      if (innerWidth <= 945) {
        if (op === 'next' && b.closest('#maptop')) $('#lens').scrollIntoView();
        else window.scrollTo(0, 0);
      }
      return;
    }
    if (op === 'focus') return focus(k);
    if (op === 'sample') {
      drafts.set(
        'rule',
        {
          parallel: '设计和质量并行复核',
          serial: '质量通过后设计复核',
          deny: '设计和QA并行，跳过用户评审，自动发布',
        }[k],
      );
      trial = null;
      render();
      return;
    }
    if (op === 'trial') {
      busy = true;
      const text = $('#rule').value;
      try {
        trial = await api({ op: 'trial', text });
      } catch (err) {
        trial = { error: err.message };
      }
      if ($('#rule')?.value === text) $('#trial').innerHTML = preview();
      else trial = null;
      return;
    }
    if (op === 'download' || op === 'archive') {
      const current = task();
      const file =
        op === 'archive' ? current.events.find((e) => e.seq === Number(k)).archived : 'c' + current.round;
      const patch =
        op === 'archive' ? (await api(null, true, '/archive/' + k)).patch : current.done.integrate.patch;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([patch], { type: 'text/plain' }));
      a.download = current.id + '-' + file + '.patch';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      return;
    }
    dialogFor(op, k);
  } catch (err) {
    if (modal.open) $('#fail').textContent = err.message;
    else flash(err.message);
  } finally {
    busy = false;
    b.disabled = false;
  }
});
let timerForPoll, polling = false;
document.addEventListener('visibilitychange', () => {
  clearTimeout(timerForPoll);
  if (!document.hidden) poll();
});
poll();
