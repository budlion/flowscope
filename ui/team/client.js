import { createDirectory } from './directory.js';
import { createSetup } from './setup.js';
import { createAsk } from './ask.js';
import { createCommand } from './command.js';
import { createLearning } from './learning.js';
import { bindDelivery, deliveryPreview } from './delivery.js';
import { brief } from './brief.js';
import { drawGraph, highlightContacts } from './graph.js';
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
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  page: 'M6 3h8l5 5v12q0 1-1 1H6q-1 0-1-1V4q0-1 1-1Zm8 0v5h5M9 12h6m-6 4h4',
  pause: 'M8 5v14M16 5v14',
  duties: 'M8 5H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M8 3h8v4H8zM8 12h8m-8 4h5',
  edit: 'M14 5l5 5m-13 3 11-11 5 5-11 11-7 2z',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6',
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
  stop: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9h6v6H9Z',
  play: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM10 8.5v7l5.5-3.5Z',
  warn: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7.7v5.1m0 3.3v.2',
  group: 'M14 9a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20q0-5 8-5t8 5ZM17 5q5 3.7 0 7m2 3q3 1 3 5',
  wave: 'M3 11v2m4-6v10m5-14v18m5-14v10m4-7v4',
  queue: 'M4 6h16M4 12h10M4 18h6',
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
  (id === 'wait' || id === 'more' ? 3.3 : 1.8) +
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
  ask: 'M9 3Q9 12 1 13Q9 14 9 22Q10 14 18 13Q10 12 9 3ZM18 1Q18 6 14 6Q18 6 18 11Q18 6 23 6Q18 6 18 1',
  pin: 'M14 3l7 7-3 1-3 4v4l-5-5-5-5h4l4-3zM10 14l-7 7',
  minus: 'M4 12h16',
  copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
  branch: 'M6 3v12m0 2a2 2 0 1 0 .01 0M18 4a2 2 0 1 0 .01 0M6 15q12 0 12-7',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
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
  release: '发布',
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
  person = '',
  contacts = [],
  tab = 'graph',
  action,
  trial,
  busy = false,
  timer,
  changed = 0,
  lastScreen = '';
const drafts = new Map();
const views = new Map();
const remember = () => {
  const port = $('#canvas .rc6g-port');
  if (id)
    views.set(id, {
      selected,
      person,
      tab,
      x: port?.scrollLeft,
      y: port?.scrollTop,
      edgeSelection,
    });
};
const pending = (r) => ['queued', 'paused', 'reserved', 'running', 'unknown', 'stopping'].includes(r.status);
const active = (t) => data.runs.filter((r) => r.task === t.id && pending(r));
let edgeSelection = null,
  lastStep,
  viewWidth,
  lastCanvasWidth,
  graphKey;
new ResizeObserver(([entry]) => {
  const width = entry.contentRect.width;
  if (!width || !data || tab !== 'graph') return;
  const geometry = width + '-' + entry.contentRect.height;
  if (geometry === viewWidth) return;
  const port = $('#canvas .rc6g-port');
  viewWidth = geometry;
  if (!port) return;
  // When a centered map becomes compact keep the entire team in view.
  // A deliberate horizontal pan, on the other hand, belongs to the user.
  const centered =
    lastCanvasWidth !== width &&
    (!lastCanvasWidth ||
      Math.abs(port.scrollLeft - Math.max(0, port.scrollWidth - lastCanvasWidth) / 2) <= 2);
  lastCanvasWidth = width;
  if (!!$('#canvas .rc6g-compact') !== width < 680) render();
  const resized = $('#canvas .rc6g-port');
  if (!resized) return;
  const activeNode = resized.querySelector('[data-stage][aria-pressed=true]');
  if (centered) resized.scrollLeft = (resized.scrollWidth - resized.clientWidth) / 2;
  if (activeNode) {
    const a = activeNode.getBoundingClientRect(),
      b = resized.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right) resized.scrollLeft += a.left - b.left + (a.width - b.width) / 2;
    if (a.bottom > b.bottom - 12 && a.top < b.bottom && a.top > b.top + 12)
      resized.scrollTop += a.bottom - b.bottom + 14;
  }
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

const tools = { claude: 'Claude Code', agy: 'Antigravity' };
const kinds = { git: 'Git CI/CD', local: '本地打包', custom: '自定义交接' };
const members = (t, k) => (t?.agents || data.defaults)[k] || [];
const peopleFor = (t, k) => members(t, k).map((tool) => k + '.' + tool);
const who = (key) => (data.people[key] ? '@' + data.people[key] : '');
function toolText(t, k) {
  return members(t, k)
    .map((a) => tools[a])
    .join(' + ');
}
function identity(t) {
  return t ? { id: t.id, seq: t.seq, rev: t.rev } : {};
}
function locked(t, k) {
  return (
    !!t &&
    !!(t.done[k] || t.batch?.[k] || t.opinions[k] || t.draft?.[k] || active(t).some((r) => r.stage === k))
  );
}
function specOf(t, k) {
  return (t?.templates || data.templates)[k];
}
function memberStatus(t, key) {
  const [role, tool] = key.split('.');
  const scope = t || data.discussion;
  const live = active(scope).find(
    (r) =>
      r.tool === tool &&
      (r.stage === role ||
        (r.stage === 'chat' && scope.messages.some((m) => m.id === r.id && m.member === key))),
  );
  if (live) return statuses[live.status];
  if (t?.choices?.[role]?.some((x) => x.tool === tool)) return '待选用';
  const prev = data.runs.find(
    (r) => r.task === scope.id && r.stage === role && r.tool === tool && r.rev === scope.rev,
  );
  return prev ? statuses[prev.status] : data.execute && !data.available.includes(tool) ? '未安装' : '待命';
}
const localOwner = () => data.writable && !data.remote;
const canWork = () => localOwner() || (data.remote && data.allowRun);
const retired = (k) => data.retired?.some((r) => r.id === k);
const canEdit = (t, k) => !retired(k) && (localOwner() || (canWork() && !!t && !locked(t, k)));
const free = () => data.freeCalls ?? data.remaining;
function updateCheckStatus(result) {
  const n = result.checks.filter((c) => c.status === 'blocked').length;
  setupAttention = n > 0;
  setupLabel = n ? '项目检查 · ' + n + ' 项待处理' : '项目检查 · 就绪';
}
function onChecked(result) {
  updateCheckStatus(result);
  chrome(task());
}
const extras = {
  onChecked,
  api,
  openBox,
  modal,
  esc,
  ic,
  getData: () => data,
  getTask: () => task(),
  refresh,
  titles,
};
const { openSetup, skillPicker, bindSkillPicker, openLibrary: showLibrary } = createSetup(extras);
const { openLearning, learningRow } = createLearning(extras);
function roleDraft(text, skill) {
  if (!localOwner()) return flash('新增角色将修改后续需求，请在主机操作。');
  const preset = data.skills[skill];
  if (!text && preset) {
    const before = [
      'ios',
      'windows',
      'macos',
      'android',
      'frontend',
      'apple',
      'fluent',
      'material',
      'design',
    ].includes(skill)
      ? 'ui'
      : ['security', 'devops', 'qa', 'review', 'release'].includes(skill)
        ? 'release'
        : 'core';
    return confirmRole(
      task(),
      { title: preset.name, before, instructions: preset.definition },
      skill,
      'local',
    );
  }
  return api({ op: 'rolePreview', text })
    .then(({ role, suggested }) => {
      if (!modal.open) confirmRole(task(), role, suggested || skill, 'local');
    })
    .catch((e) => flash(e.message));
}
function openLibrary() {
  const t = task(),
    k = selected || (t ? stepNow(t) : 'lead');
  const pick = localOwner() ? (id) => roleDraft('', id) : null;
  showLibrary(
    pick,
    canEdit(t, k) && specOf(t, k)
      ? async (id) => {
          try {
            const list = k === 'release' ? (await api({ op: 'workflows' })).workflows : [];
            if (t?.id === task()?.id && !modal.open) configure(task(), k, true, list, id);
          } catch (e) {
            flash(e.message);
          }
        }
      : null,
  );
}
const { openCommand, syncCommand, importSuggestion } = createCommand({
  ...extras,
  submit,
  focus,
  openSetup,
  openLibrary,
  roleDraft,
  svg,
  providers,
  identity,
  getSelected: () => selected,
  openNode: (role) => {
    if (!canEdit(task(), role)) throw Error('这个节点需要在项目主机上配置。');
    focus(role);
    configure(task(), role, false);
  },
  onContacts: (keys) => {
    contacts = keys;
    showContacts();
  },
  peopleFor,
  rememberAdvice: (k, text) => {
    if (!localOwner() || retired(k)) return false;
    openLearning(k, text);
    return true;
  },
});
const quickAsk = createAsk({
  root: $('#team-ask'),
  modal, ic, esc, openBox, localOwner, importSuggestion,
  context: () => {
    const activeTask = taskSafe();
    return {
      data, task: activeTask, role: selected || (activeTask ? stepNow(activeTask) : 'lead'),
      member: person, titles, peopleFor, state, memberStatus, explain, stepNow,
    };
  },
});
function showContacts() {
  highlightContacts($('#canvas'), contacts.length ? contacts : person ? [person] : []);
}
let setupLabel = '项目检查';
let setupAttention = false;
// A queued or running call belongs on its member row. Keep exceptional and older calls
// in runLine, which also exposes their recovery controls and revision.
function inlineCalls(t, k) {
  const calls = new Map();
  if (!t || k === 'lead') return calls;
  const runs = active(t).filter((r) => r.stage === k);
  for (const tool of members(t, k)) {
    const matches = runs.filter((r) => r.tool === tool);
    const r = matches[0];
    if (matches.length === 1 && r.rev === t.rev && ['reserved', 'queued', 'running'].includes(r.status))
      calls.set(tool, r);
  }
  return calls;
}

function memberRow(t, key, inline) {
  const [role, tool] = key.split('.');
  const editable = localOwner() && !retired(role);
  const duty = data.duties?.[key];
  const name = who(key);
  const dutyHint = duty ? '编辑职责 · ' + duty : '自定义职责';
  const controls = editable
    ? '<div class="member-actions" role="group" aria-label="' + esc(name + ' 的设置') + '">' +
      btn('rename:' + key, ic('edit', 16), 'icon', '修改 ' + name + ' 的名字', 'title="修改名字"') +
      btn(
        'duty:' + key,
        ic('duties', 16),
        'icon member-duty' + (duty ? ' defined' : ''),
        name + ' · ' + dutyHint,
        'title="' + esc(dutyHint) + '"',
      ) +
      '</div>'
    : duty
      ? '<small>' + esc(duty) + '</small>'
      : '';
  const run = inline.get(tool);
  const clock = run && new Date((run.started || run.queued) * 1000).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const status = run ? statuses[run.status] : memberStatus(t, key);
  const live = status === '执行中';
  const returned = status === '已返回';
  const icon = live ? '<span class="signal"></span>' : returned ? ic('check', 14) : '';
  const expandable = !!(controls || run);
  const identity =
    svg(tool, 17) +
    '<span class="member-id"><b>' +
    esc(name) +
    (expandable ? ic('next', 12) : '') +
    '</b></span>' +
    '<small class="member-state' + (live || returned ? ' live' : '') + '">' +
    icon + status + '</small>';
  const label = esc([name, tools[tool], status, expandable ? '成员详情' : ''].filter(Boolean).join(' · '));
  const meta = run
    ? '<small class="member-meta" title="' + esc(runInfo(run)) + '" aria-label="' + esc(runInfo(run)) +
      '">r' + esc(String(run.rev)) + ' · ' + esc(clock) + '</small>'
    : '';
  // Selecting a member focuses the row. Only the user opens the secondary controls.
  const row = expandable
    ? '<details data-member-key="' + esc(key) + '">' +
      '<summary class="person" aria-label="' + label + '" title="' + esc(tools[tool]) + '">' +
      identity + '</summary><div class="member-tools">' + controls + meta + '</div></details>'
    : '<div class="person" role="group" aria-label="' + label + '" title="' + esc(tools[tool]) + '">' +
      identity + '</div>';
  return (
    '<div class="member-info" data-person="' + esc(key) + '"' +
    (person === key ? ' aria-current="true"' : '') + '>' +
    row +
    (canWork() && run
      ? btn(
          'stop:' + run.id,
          ic('stop', 17),
          'icon run-stop',
          '停止 ' + name + ' 的工作',
          'title="停止本次工作"',
        )
      : '') +
    (canWork() ? tiny('chat:' + key, '请超级节点联系 ' + name, 'chat') : '') +
    '</div>'
  );
}

function resumePending(t) {
  return t?.resumeAuto && !t.auto && localOwner() && !t.done.release;
}

function autoControl(t) {
  return data.execute && t && canWork() && !t.done.release
    ? ctl('auto', t.auto ? '暂停自动领取' : resumePending(t) ? '恢复自动领取' : '开启自动领取', t.auto ? 'pause' : 'play', 'text')
    : '';
}

function nodeSettings(t, k, context) {
  const spec = specOf(t, k);
  const kind = kinds[spec.kind] || data.skills[spec.skill || k]?.name || spec.name;
  return (
    '<details class="node-settings" data-section="options">' +
    '<summary aria-label="更多操作与节点设置" title="更多操作与节点设置">' +
    ic('more', 19) +
    '</summary>' +
    '<div class="node-options"><div class="split"><h4>节点设置</h4>' +
    badge(t ? t.id + ' · r' + t.rev : '团队设置', 'dim') +
    '</div>' +
    (canWork() ? ctl('chat:' + k, '联系' + titles[k], 'chat', 'text') : '') +
    (members(t, k).length === 2 && canWork()
      ? ctl('consult:' + k, '分别征询两位成员', 'group', 'text')
      : '') +
    (canEdit(t, k) ? ctl('setup:' + k, locked(t, k) ? '修改默认成员' : '配置成员', 'group', 'text') : '') +
    (canEdit(t, k)
      ? btn(
          'template:' + k,
          ic('board') + '<span>模板</span><strong>' + esc(kind) + '</strong>' + ic('next', 13),
          'spec',
          '配置模板 · ' + kind,
        )
      : detail(
          '模板 · ' + kind,
          spec.instructions + '\n' + (data.skills[spec.skill || k]?.definition || ''),
        )) +
    (localOwner() && !retired(k) ? learningRow(k) : '') +
    (localOwner() && data.extra.some((r) => r.id === k)
      ? ctl('retire:' + k, '从默认流程移除', 'close', 'text')
      : '') +
    (resumePending(t) ? '' : autoControl(t)) +
    context +
    '</div></details>'
  );
}

function delivery(t, k) {
  const record = t?.done[k];
  if (!record) return '';
  const prior = record.revision && record.revision !== t.rev ? '沿用 r' + record.revision : '';
  const label = '交付记录' + (prior ? ' · ' + prior : '');
  const excerpt = deliveryPreview(record.text);
  return (
    '<details class="delivery" data-section="delivery-' +
    esc(String(record.revision || t.rev)) +
    '">' +
    '<summary title="' +
    esc(label) +
    '" aria-label="' +
    esc(label + ' · ' + excerpt) +
    '">' +
    ic('page', 15) +
    (prior ? '<small>' + esc(prior) + '</small>' : '') +
    '<span class="preview">' +
    esc(excerpt) +
    '</span>' +
    '<span class="full-label">交付记录</span><span class="fold">' +
    ic('next', 13) +
    '</span></summary><div class="details"></div></details>'
  );
}

function nodeSummary(t, k, inline) {
  const spec = specOf(t, k);
  const manual = !providers[k];
  const people = peopleFor(t, k);
  const label =
    (manual ? '协作顾问' : '执行成员') + (people.length > 1 ? (manual ? ' · 两人' : ' · 并行') : '');
  return (
    '<div class="node-overview" role="group" aria-label="' +
    label +
    '">' +
    people.map((key) => memberRow(t, key, inline)).join('') +
    '</div>' +
    delivery(t, k) +
    (retired(k) ? note('已从默认流程移除，此需求保留原角色。') : '') +
    (k === 'lead' && data.writable
      ? '<div class="wrap">' +
        (localOwner() ? ctl('addRole', '添加角色', 'plus', 'tinted') : '') +
        ctl('library', '角色库', 'memory', 'text') +
        ctl('roster', '成员状态', 'group', 'text') +
        (canWork() ? ctl('meet', '召集讨论', 'chat', 'text') : '') +
        '</div>'
      : '') +
    (k === 'release'
      ? note(
          (spec.target ? spec.target + ' · ' : '') + '两项复核通过后，确认并导出发布交接单。分发需单独授权。',
        )
      : '') +
    (manual && k !== 'lead' && t?.ready.includes(k)
      ? '<small class="manual">成员可参与讨论，' +
        (k === 'integrate' ? '候选在本机组装。' : '最终操作由你确认。') +
        '</small>'
      : '') +
    (!t ? note(spec.instructions) : '')
  );
}
function scopeOption(t, k) {
  if (data.remote) return note('仅修改当前需求 · ' + t.id);
  return t && !locked(t, k)
    ? '<label>生效范围<select name="scope"><option value="current">仅此需求 · ' +
        t.id +
        '</option><option value="next">后续新需求</option></select></label>'
    : note(t ? '当前节点已有运行或交付。修改只用于新需求。' : '保存为项目默认，供新需求使用。');
}
function options(list, selectedValue) {
  return Object.entries(list)
    .map(
      ([v, s]) =>
        '<option value="' +
        esc(v) +
        '"' +
        (selectedValue === v ? ' selected' : '') +
        '>' +
        esc(s) +
        '</option>',
    )
    .join('');
}
function toolPicker(current) {
  return (
    '<div class="pickers">' +
    Object.keys(tools)
      .map(
        (key) =>
          '<label><input type="checkbox" name="agents" value="' +
          key +
          '" ' +
          (current.includes(key) ? 'checked' : '') +
          '>' +
          svg(key, 22) +
          tools[key] +
          (!data.available.includes(key) ? ' · 未安装' : '') +
          '</label>',
      )
      .join('') +
    '</div>'
  );
}
function pickedTools() {
  const choices = Array.from(modal.querySelectorAll('[name=agents]:checked'), (x) => x.value);
  if (!choices.length) throw Error('请选择至少一个工具。');
  return choices;
}
function configure(t, k, isTemplate, workflows = [], suggested) {
  const scope = () => (data.remote ? t : modal.querySelector('[name=scope]')?.value === 'current' ? t : null);
  const input = (name) => modal.querySelector('[name="' + name + '"]');
  const save = () => {
    const body = { ...identity(scope()), step: k };
    if (!isTemplate) return submit({ ...body, op: 'agents', tools: pickedTools() });
    const kind = input('kind')?.value || 'role';
    if (kind === 'git' && input('workflow').value && !workflows.includes(input('workflow').value))
      throw Error('该工作流已不存在，请重新选择。');
    return submit({
      ...body,
      op: 'template',
      template: {
        kind,
        skill: input('skill').value,
        name: input('title').value.trim(),
        instructions: input('instructions').value.trim(),
        target: kind === 'git' ? input('workflow').value : input('target')?.value.trim() || '',
      },
    });
  };
  openBox(
    titles[k] + (isTemplate ? '模板' : '成员'),
    scopeOption(t, k) + '<div class="config-form"></div>',
    '保存',
    save,
  );
  function draw() {
    const s = specOf(scope(), k),
      box = modal.querySelector('.config-form');
    if (!isTemplate) {
      box.innerHTML =
        toolPicker(members(scope(), k)) +
        note(
          providers[k]
            ? '同时选择两位后，分别占用一次调用。两人完成后由你选择结果。'
            : '审批与发布由你确认。可选择多位成员提供独立意见。',
        );
      return;
    }
    const release = k === 'release';
    box.innerHTML =
      field('title', '模板名称', s.name, true) +
      (release
        ? '<label>发布方式<select name="kind">' +
          options(kinds, s.kind) +
          '</select></label>' +
          '<label class="workflow">Git 工作流<select name="workflow">' +
          options(
            Object.fromEntries([
              ['', '默认工作流'],
              ...workflows.map((f) => [f, f]),
              ...(s.kind === 'git' && s.target && !workflows.includes(s.target)
                ? [[s.target, '已失效 · 请重选 ' + s.target]]
                : []),
            ]),
            s.target,
          ) +
          '</select></label>' +
          '<label class="target">交接目标（可选）<input name="target" maxlength="160" value="' +
          esc(s.kind === 'git' ? '' : s.target) +
          '"></label>'
        : '') +
      skillPicker(suggested || s.skill || (data.skills[k] ? k : 'advisor')) +
      field('instructions', '职责与交付要求', s.instructions) +
      note(
        release
          ? '从当前提交中选择工作流。模板仅生成交接内容，不会发起推送或运行脚本。'
          : '在节点执行或代问时使用。模板不会改变工具权限。',
      );
    bindSkillPicker(box);
    input('title').maxLength = 36;
    input('instructions').maxLength = 1200;
    if (release) {
      function update() {
        const kind = input('kind').value;
        box.querySelector('.workflow').hidden = kind !== 'git';
        box.querySelector('.target').hidden = kind === 'git';
      }
      input('kind').onchange = () => {
        const preset = {
          git: '核对候选、复核证据和回退方案，准备 Git CI/CD 发布交接。',
          local: '核对候选和复核证据，准备本地打包、签名与回退清单。',
          custom: '核对候选和复核证据，按指定方式交接。',
        };
        if (Object.values(preset).includes(input('instructions').value))
          input('instructions').value = preset[input('kind').value];
        update();
      };
      update();
    }
  }
  const cache = new Map();
  let last = input('scope')?.value;
  if (input('scope'))
    input('scope').onchange = () => {
      const old = modal.querySelector('.config-form');
      cache.set(last, old);
      last = input('scope').value;
      if (cache.has(last)) old.replaceWith(cache.get(last));
      else {
        const panel = document.createElement('div');
        panel.className = 'config-form';
        old.replaceWith(panel);
        draw();
      }
    };
  draw();
}
function addRole(t) {
  const enabled = !data.remote && data.execute && free() && data.preview !== 'sample';
  const engines = {
    ...Object.fromEntries((enabled ? data.available : []).map((k) => [k, tools[k] + ' · 1 次调用'])),
    local: '本地提取 · 不调用模型',
  };
  openBox(
    '让超级节点增加角色',
    '<label>想请谁加入？<textarea name="instruction" autofocus maxlength="1200" placeholder="例如，在发布前增加一位安全审查员，负责核对依赖更新"></textarea></label><label>生成方式<select name="engine">' +
      options(engines, 'local') +
      '</select></label>' +
      note(
        enabled
          ? '使用模型时只发送这一段说明。确认前不会修改项目。'
          : '本地提取支持「在…前增加…，负责…」。开启调用后也可由模型生成。',
      ),
    '预览角色',
    async () => {
      const text = modal.querySelector('[name=instruction]').value.trim();
      const tool = modal.querySelector('[name=engine]').value;
      if (!text) throw Error('请填写角色或职责。');
      const { role, suggested } = await api({
        op: 'rolePreview',
        text,
        tool: tool === 'local' ? null : tool,
      });
      if (!modal.open) return;
      modal.close();
      confirmRole(t, role, suggested, tool);
    },
  );
  const engine = modal.querySelector('[name=engine]');
  engine.onchange = () =>
    (modal.querySelector('[data-act=confirm]').textContent =
      engine.value === 'local' ? '预览角色' : '预览角色 · 调用 1 次');
}
function confirmRole(t, role, skill, tool) {
  const anchors = ['pm', 'design', 'tech', 'core', 'ui', 'integrate', 'qa', 'review', 'release'];
  const current = t && !t.auto && !t.draft && !t.done.release;
  openBox(
    '确认新角色',
    field('name', '角色名称', role.title, true) +
      '<label>作为哪一步的前置？<select name="before">' +
      options(Object.fromEntries(anchors.map((x) => [x, titles[x]])), role.before) +
      '</select></label>' +
      field('instructions', '职责与交付要求', role.instructions) +
      skillPicker(skill || 'advisor') +
      toolPicker([tool === 'local' ? data.available[0] || 'claude' : tool]) +
      (current ? check('now', '同时加入当前需求的未启动步骤', !locked(t, role.before)) : '') +
      note('保存到项目流程。该角色先交付建议，后续节点才能继续。不会自动批准或发布。'),
    '加入团队',
    async () => {
      const value = (k) => modal.querySelector('[name="' + k + '"]').value.trim();
      const now = modal.querySelector('[name=now]')?.checked;
      await submit({
        op: 'addRole',
        skill: value('skill'),
        role: {
          title: value('name'),
          before: value('before'),
          instructions: value('instructions'),
        },
        tools: pickedTools(),
        ...(now ? identity(t) : {}),
      });
    },
  );
  bindSkillPicker(modal);
}
const directory = createDirectory({
  getData: () => data,
  getSelected: () => selected,
  modal,
  openBox,
  submit,
  drafts,
  titles,
  tools,
  peopleFor,
  who,
  memberStatus,
  identity,
  esc,
  svg,
  btn,
  note,
});
function candidates(t, k) {
  const choices = t.choices?.[k] || [];
  return (
    '<h4>并行结果 · 选择后继续</h4>' +
    choices
      .map(
        (c) =>
          detail(who(k + '.' + c.tool) + ' · ' + tools[c.tool], c.text, true) +
          ctl('choose:' + k + '.' + c.id, '采用 ' + who(k + '.' + c.tool), 'check', 'tinted', !canWork()),
      )
      .join('') +
    members(t, k)
      .filter((a) => !choices.some((c) => c.tool === a))
      .map((a) =>
        ctl(
          'retry:' + k + '.' + a,
          '重试 ' + tools[a],
          'run',
          '',
          !data.writable || !data.execute || !free(),
        ),
      )
      .join('')
  );
}

function state(t, k) {
  if (t.choices?.[k]?.length) return '待选用';
  if (t.draft?.[k]) return '已交付';
  if (k === 'lead') return '统筹中';
  if ((k === 'impact' || k === 'art') && !t.draft) return '待命';
  if (k === 'change') return '评审变更';
  if (t.done[k]) return completed[k] || '已交付';
  const list = active(t).filter((r) => r.stage === k);
  const run = list.find((r) => r.status === 'running') || list[0];
  if (run)
    return list.length > 1 && list.every((r) => r.status === 'running') ? '并行中' : statuses[run.status];
  if (t.problems[k]) return '需核对';
  if (t.ready.includes(k)) return human[k] || (k === 'handoff' ? '待签收' : '可领取');
  return '待前置';
}
function explain(t) {
  if (t.draft) return '修订待处理';
  const busy = active(t).filter((r) => r.stage !== 'chat');
  if (busy.length)
    return [...new Set(busy.map((r) => titles[r.stage] + ' · ' + state(t, r.stage)))].join(' / ');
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
        {
          agy: 'Antigravity',
          claude: 'Claude Code',
          chat: '讨论席位',
          change: '变更核对',
        }[k],
        run ? run.task + ' · ' + titles[run.stage] : data.execute ? '等待任务' : '执行未开启',
        badge(run ? statuses[run.status] : data.execute ? '空闲' : '关闭', run ? '' : 'dim'),
        k === 'chat' ? 'emblem' : k === 'change' ? 'tech' : k,
      );
    })
    .join('');
}
function progressOf(t) {
  const steps = Object.keys(t.agents).filter((k) => k !== 'lead' && !['impact', 'art'].includes(k));
  const sum = steps.filter((k) => t.done[k]).length;
  return sum + ' / ' + steps.length;
}
// The list shows the most useful action. The tooltip retains all concurrent stages.
function ticketState(t) {
  const status = (label, icon, tone = 'quiet') => ({ label, icon, tone });
  if (t.draft) return status('修订待处理', 'edit', 'wait');
  const runs = active(t).filter((r) => r.stage !== 'chat');
  const stages = new Set(runs.map((r) => r.stage));
  const ready = t.ready.filter((k) => !stages.has(k));
  const paused = runs.find((r) => r.status === 'unknown') || runs.find((r) => r.status === 'paused');
  if (paused)
    return status(
      statuses[paused.status] + ' · ' + titles[paused.stage],
      paused.status === 'paused' ? 'pause' : 'warn',
      'wait',
    );
  const problem = ready.find((k) => t.problems[k]);
  if (problem) return status('需核对 · ' + titles[problem], 'warn', 'wait');
  const choice = ready.find((k) => t.choices?.[k]?.length);
  if (choice) return status('待选用 · ' + titles[choice], 'inspect', 'wait');
  const decisions = ready.filter((k) => human[k]);
  if (decisions.length)
    return status(
      decisions.length > 1 ? decisions.length + ' 项待处理' : human[decisions[0]],
      'clock',
      'wait',
    );
  if (stages.size > 1) {
    const live = runs.some((r) => r.status === 'running');
    return status(stages.size + ' 个阶段' + (live ? '进行中' : '待执行'), 'flow', live ? 'live' : 'quiet');
  }
  if (runs.length) {
    const k = runs[0].stage;
    const live = runs.some((r) => r.status === 'running');
    return status(titles[k] + ' · ' + state(t, k), live ? 'wave' : 'queue', live ? 'live' : 'quiet');
  }
  if (!ready.length) return status('决定已记录', 'check');
  if (ready.length > 1) return status(ready.length + ' 个阶段可领取', 'flow');
  const k = ready[0];
  return status(titles[k] + ' · ' + state(t, k), 'play');
}

const taskProgress = (t) => '已完成 ' + progressOf(t) + ' 步';

function tickets(picker = false) {
  return (
    data.tasks
      .map((t) => {
        const { label, icon, tone } = ticketState(t);
        const ref = t.id + ' · r' + t.rev + ' · ' + taskProgress(t);
        const hint = picker
          ? ' title="' + esc(t.title + ' · ' + ref + '\n' + explain(t)) + '"'
          : ' data-hint="' + esc(explain(t)) + '"';
        return btn(
          'switch:' + t.id,
          '<b>' +
            esc(t.title) +
            '</b><span class="ticket-meta ' +
            tone +
            '">' +
            ic(icon, 14) +
            '<span>' +
            esc(label) +
            '</span><small>' +
            esc(t.id) +
            '</small></span>',
          'ticket',
          t.title + ' · ' + label + ' · ' + t.id,
          press(t.id === id) + hint + ' aria-description="' + esc(ref) + '"',
        );
      })
      .join('') || note('还没有需求')
  );
}

// Keep the hint outside the scrolling rail so the last row can show it in full.
const ticketTip = $('.ticket-tip');
let ticketTimer, focusedTicket;
function hideTicketTip() {
  clearTimeout(ticketTimer);
  focusedTicket = null;
  ticketTip.hidden = true;
}
function positionTicketTip(button) {
  const box = button.getBoundingClientRect();
  const list = button.parentElement.getBoundingClientRect();
  if (box.bottom <= list.top || box.top >= list.bottom) return hideTicketTip();
  ticketTip.style.left = box.right + 16 + 'px';
  const h = ticketTip.offsetHeight;
  const top = box.top + (box.height - h) / 2;
  ticketTip.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + 'px';
}
function showTicketTip(button, keyboard) {
  hideTicketTip();
  const show = () => {
    if (!button.isConnected || !button.getClientRects().length) return;
    const title = document.createElement('b');
    title.textContent = button.querySelector('b').textContent;
    const info = document.createElement('small');
    info.textContent = button.getAttribute('aria-description');
    ticketTip.replaceChildren(title, document.createElement('br'), button.dataset.hint, info);
    ticketTip.hidden = false;
    if (keyboard) focusedTicket = button;
    positionTicketTip(button);
  };
  if (keyboard) show();
  else ticketTimer = setTimeout(show, 260);
}

const taskRail = $('#rail');
taskRail.addEventListener('pointerover', (event) => {
  const button = event.target.closest('.ticket');
  if (button && event.pointerType !== 'touch' && !button.contains(event.relatedTarget))
    showTicketTip(button, false);
});
taskRail.addEventListener('pointerout', (event) => {
  const button = event.target.closest('.ticket');
  if (button && !button.contains(event.relatedTarget)) hideTicketTip();
});
taskRail.addEventListener('focusin', (event) => {
  if (event.target.matches('.ticket:focus-visible')) showTicketTip(event.target, true);
});
taskRail.addEventListener('focusout', hideTicketTip);
// Tab can scroll the list after focusin. Follow the focused row and dismiss pointer hints.
taskRail.addEventListener('scroll', () => {
  if (focusedTicket) positionTicketTip(focusedTicket);
  else hideTicketTip();
}, true);
window.addEventListener('resize', hideTicketTip);
window.addEventListener('blur', hideTicketTip);

function railTool(action, label, icon, attention = false) {
  return btn(
    action,
    ic(icon, 17),
    'rail-tool' + (attention ? ' attention' : ''),
    label,
    'title="' + esc(label) + '"',
  );
}

function railFooter(open = false) {
  const count = data.runs.filter((r) =>
    ['running', 'reserved', 'unknown', 'stopping'].includes(r.status),
  ).length;
  const check = data.writable
    ? railTool('initialize', setupLabel, setupAttention ? 'warn' : 'inspect', setupAttention)
    : '';
  return `<div class="railfoot"><details class="resource" ${open ? 'open' : ''}><summary>执行席位 ${count}/4</summary>${seats()}</details>
 <div class="rail-tools">${check}${railTool('library', '角色库', 'memory')}</div></div>`;
}

function chrome(t) {
  hideTicketTip();
  const rail = taskRail,
    offset = rail.querySelector('.tickets')?.scrollTop || 0;
  const open = rail.querySelector('.resource')?.open;
  const project = esc(data.project || 'RelayComb');
  rail.innerHTML = `<div class="brand" title="${project}">${svg('logo', 24)}<span>${project}</span></div>
 <div class="split"><h4>需求 <span>${data.tasks.length}</span></h4>${data.writable ? tiny('new', '新建需求', 'plus') : ''}</div>
 <div class="tickets">${tickets()}</div>
 ${railFooter(open)}`;
  rail.querySelector('.tickets').scrollTop = offset;
  const access = !data.writable
    ? '只读'
    : data.remote
      ? data.allowRun
        ? '远程 · ' + free() + ' 次'
        : '远程 · 查看与登记'
      : data.preview === 'sample'
        ? '离线模拟'
        : data.execute
          ? '可用 ' + free() + ' 次'
          : '执行关闭';
  $('#top').innerHTML =
    `<div class="toolbar"><div class="title">${tiny('tasks', '选择需求', 'menu')}<div><h1>${esc(t?.title || '团队工作台')}</h1><small>${t ? taskProgress(t) : project}</small></div></div>
 <div class="switch">${[
   ['graph', '协作图', 'flow'],
   ['history', '记忆', 'memory'],
   ['recipe', '编排', 'fork'],
 ]
   .map(([k, s, i]) => btn('tab:' + k, ic(i, 16) + s, '', '', press(tab === k)))
   .join('')}</div>
 <div class="tools">${badge(access, data.execute ? '' : 'dim')}${quickAsk.trigger()}${data.writable ? tiny('new', '向超级节点提需求', 'plus') : ''}${tiny('theme', '切换外观', 'moon')}</div></div>`;
  syncCommand();
  quickAsk.sync();
}
function conditions(t) {
  return group(
    ...t.items.map((v, i) =>
      row(
        'K' + (i + 1) + '　' + v,
        '',
        badge(t.done.handoff ? '已签收' : t.done.approve ? '待签收' : '待确认', t.done.handoff ? '' : 'dim'),
      ),
    ),
  );
}
function disabledRetry(t, k) {
  return (
    !data.execute && localOwner() && data.preview === 'project' && t?.problems[k] &&
    t.ready.includes(k) && providers[k] && !t.opinions[k] && !t.choices?.[k]?.length &&
    !active(t).some((r) => r.stage === k)
  );
}

function execution(t, k, inline = new Map()) {
  const runs = active(t).filter((r) => r.stage === k);
  if (runs.length) {
    const more = runs.filter((r) => inline.get(r.tool) !== r);
    return more.length ? group(...more.map(runLine)) : '';
  }
  if (t.choices?.[k]?.length) return candidates(t, k);
  if (!canWork() || !t.ready.includes(k) || !providers[k] || t.opinions[k]) return '';
  const needed = members(t, k).length || 1;
  const unavailable = members(t, k).filter((tool) => !data.available.includes(tool));
  if (data.execute && unavailable.length)
    return note('主机缺少 ' + unavailable.map((t) => tools[t]).join('、') + '，请安装或更换成员。', 'amber');
  if (data.execute && needed > free())
    return note(
      '本次需要 ' + needed + ' 次调用，扣除排队后可用 ' + free() + ' 次。请在主机增加额度。',
      'amber',
    );
  const problem = t.problems[k];
  const legacy = problem === '输出格式、文件范围或签收不符' && ['pm', 'tech', 'design', 'art'].includes(k);
  // A disabled retry and a separate quota banner repeat the same instruction.
  if (disabledRetry(t, k)) {
    return note(legacy ? '旧版未记录原因。开启调用后可重试。' : '开启调用后可重试。' + problem, 'amber retry-hint');
  }
  return (
    (problem ? note(legacy ? '旧版未记录失败原因，可重试此节点。' : problem, 'amber') : '') +
    main(
      'run:' + k,
      t.problems[k]
        ? '重试'
        : k === 'handoff'
          ? '发送交接材料'
          : k === 'qa' || k === 'review'
            ? '请求复核意见'
            : members(t, k).length > 1
              ? '并行执行 · 2 次调用'
              : '交给 ' + toolText(t, k),
      'send',
      !data.execute || !free(),
    )
  );
}
function runInfo(r) {
  return 'r' + r.rev + ' · ' + when(r.started || r.queued) + ' · ' + r.id.slice(0, 7);
}
function runLine(r) {
  const can = canWork() && pending(r) && (!data.remote || r.status !== 'unknown') && r.status !== 'stopping';
  const control = r.status === 'paused' ? ctl('resume:' + r.id, '继续', '', '', !data.execute) : '';
  const op = r.status === 'unknown' ? ctl('reconcile:' + r.id, '核实') : ctl('stop:' + r.id, '停止');
  return row(
    (who(r.stage + '.' + r.tool) || titles[r.stage]) + ' · ' + statuses[r.status],
    (r.tool === 'agy' ? 'Antigravity' : 'Claude Code') +
      '\n' +
      runInfo(r) +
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
    (localOwner()
      ? main('adopt', '评审变更', 'inspect', !d.art || !d.impact) + ctl('defer', '搁置并保留当前版本')
      : '')
  );
}
function inspect(t, k) {
  if (k === 'change' && t?.draft) return changePanel(t);
  if (!specOf(t, k)) return '';
  let context = '';
  const inline = inlineCalls(t, k);
  let body = nodeSummary(t, k, inline) + (t && k !== 'lead' ? execution(t, k, inline) : '');
  const recent = (t || data.discussion).messages.filter((m) => m.role === k).slice(-2);
  if (recent.length)
    context += detail(
      '最近代问 · ' + recent.length,
      recent
        .map(
          (m) =>
            (who(m.member) || titles[k]) +
            ' ' +
            m.question +
            '\n' +
            (m.answer || statuses[data.runs.find((r) => r.id === m.id)?.status] || '等待回复'),
        )
        .join('\n\n'),
    );
  if (!t)
    return (
      nodeSettings(t, k, context) +
      body +
      (k === 'lead' && data.writable ? main('new', '新建需求', 'plus') : '')
    );
  if (k === 'lead') {
    context +=
      conditions(t) +
      group(
        ...Object.keys(t.agents)
          .filter((r) => r !== 'lead')
          .map((r) =>
            row(
              titles[r],
              peopleFor(t, r).map(who).join(' · '),
              ctl('focus:' + r, state(t, r), 'next', 'text'),
              icons[r],
            ),
          ),
      );
    return nodeSettings(t, k, context) + body;
  }
  const anchor = t.extra?.find((x) => x.id === k)?.before || k;
  const parents = [
    ...(anchor === 'review' && t.mode === 'serial' ? ['integrate', 'qa'] : upstream[anchor] || []),
    ...(t.extra || []).filter((x) => x.before === k).map((x) => x.id),
  ];

  if (selected === k && edgeSelection) {
    const { from, label } = edgeSelection;
    body += detail(
      titles[from] + ' → ' + titles[k] + ' · ' + label,
      t.done[from]?.text || state(t, from),
      true,
    );
  }
  const needsAction = t.ready.includes(k) || t.problems[k] || t.rework?.[k];
  if (k === 'approve' || k === 'handoff' || k === 'pm') {
    if (needsAction && k !== 'pm') body += conditions(t);
    else context += conditions(t);
  }
  if (k === 'approve') {
    const review =
      detail('产品定义', t.done.pm?.text || '待交付') + detail('设计稿', t.done.design?.text || '待交付');
    if (needsAction) body += review;
    else context += review;
  }
  if (k === 'core' || k === 'ui') {
    const files = detail('限定文件', t.paths[k].join('\n'), true);
    if (needsAction) body += files;
    else context += files;
  }
  if (t.rework?.[k])
    body += detail(
      '返工要求 · 基于上次候选 ' + t.rework[k].candidate.slice(0, 10),
      t.rework[k].feedback,
      true,
    );
  if (t.ready.includes(k) && !localOwner() && ['approve', 'integrate', 'release', 'qa', 'review'].includes(k))
    body += note('此步骤的确认与签收需由项目主机完成。');
  for (const p of parents.filter((p) => p.startsWith('role_') && t.done[p]))
    body += detail(titles[p] + ' · 顾问结论', t.done[p].text, true);
  if (t.ready.includes(k) && localOwner()) {
    if (k === 'approve')
      body +=
        '<div class="wrap">' +
        main('approve', '评审并批准方案', 'inspect') +
        ctl('revise', '退回修改') +
        '</div>';
    if (k === 'integrate') body += main('integrate', '组装候选补丁', 'nodes');
    if (k === 'release')
      body +=
        note('两项复核已记录。此处只保存决定，不执行分发。') +
        main('decision', '记录我的决定', 'checkCircle');
  }
  if (t.candidate && ['integrate', 'qa', 'review', 'release'].includes(k)) {
    body +=
      detail('候选 c' + t.round + ' · ' + t.candidate.slice(0, 12), t.done.integrate.patch) +
      ctl('download', '下载候选补丁', 'down');
  }
  if (t.opinions[k]) body += detail('工具意见 · 仍需人工核实', t.opinions[k], true);
  if (k === 'release' && t.done.release?.handoff) body += ctl('handoff', '导出发布交接单', 'down', 'tinted');
  if (localOwner() && ['qa', 'review'].includes(k) && t.ready.includes(k)) {
    body += ctl('pass:' + k, '登记人工复核通过', 'checkCircle') + ctl('reject:' + k, '退回开发');
  }
  if (parents.length) {
    const links =
      '<section class="node-parents"><h4>直接前置</h4><div>' +
      parents
        .map((p) =>
          btn(
            'focus:' + p,
            (icons[p] ? svg(icons[p], 17) : '') +
              '<span>' +
              esc(titles[p]) +
              '</span>' +
              '<small>' +
              esc(state(t, p)) +
              '</small>' +
              ic('next', 13),
            'parent-link',
            '查看' + titles[p] + ' · ' + state(t, p),
          ),
        )
        .join('') +
      '</div></section>';

    if (state(t, k) === '待前置') body += links;
    else context += links;
  }
  return nodeSettings(t, k, context) + body;
}
function history(t) {
  const project = () =>
    heading('项目讨论') +
    group(
      ...data.discussion.messages
        .slice()
        .reverse()
        .map((m) => row(who(m.member) + ' · ' + titles[m.role], m.question + '\n' + (m.answer || '待回复'))),
      ...active(data.discussion).map(runLine),
    );
  if (!t) return project();
  return (
    heading('项目记忆', t.id + ' · r' + t.rev + ' · ' + t.base.slice(0, 10)) +
    conditions(t) +
    (t.flows?.length
      ? detail(
          '近期交接 · ' + t.flows.length,
          [...t.flows]
            .reverse()
            .map(
              (f) =>
                when(f.at) +
                ' · r' +
                f.rev +
                ' · ' +
                titles[f.from] +
                ' → ' +
                titles[f.to] +
                ' · ' +
                f.label +
                ' ' +
                who(f.member) +
                '\n' +
                f.text,
            )
            .join('\n\n'),
        )
      : '') +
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
                  titles[m.role] +
                  ' ' +
                  who(m.member),
                m.question +
                  '\n' +
                  (m.answer || statuses[data.runs.find((r) => r.id === m.id)?.status] || '未回复'),
                m.answer && t.done.tech && !t.draft && !t.candidate && localOwner() && m.rev === t.rev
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
          `<li><small>${when(e.at)} · r${e.rev}</small>${esc(e.text)}${e.note ? detail(e.reviewer || '记录', e.note) : ''}${e.archived && !data.remote ? ctl('archive:' + e.seq, '下载已退回的 ' + e.archived, 'down') : ''}</li>`,
      )
      .join('') +
    '</ol>' +
    (data.discussion.messages.length ? project() : '')
  );
}
function recipe() {
  return (
    (localOwner() ? ctl('addRole', '通过超级节点添加角色', 'plus', 'tinted') : '') +
    (data.extra.length
      ? heading('默认角色 · ' + data.extra.length + ' / 8') +
        group(
          ...data.extra.map((r) =>
            row(
              r.title,
              '在' + titles[r.before] + '前提供建议',
              localOwner() ? ctl('retire:' + r.id, '移除', 'close', 'text') : '',
            ),
          ),
        )
      : '') +
    heading('让超级节点编排复核', '当前默认 v' + data.policy.version + ' · ' + modeName(data.policy.mode)) +
    (localOwner()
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
      trial.mode === data.policy.mode ? '与当前复核顺序一致' : '设为新需求默认',
      'lock',
      '',
      trial.mode === data.policy.mode,
    )
  );
}

function inspectorHeader(t, k, showBack) {
  if (tab === 'recipe' || (k === 'change' && t?.draft) || !specOf(t, k))
    return showBack ? ctl('next', '当前进展', 'back', 'text') : '<h4>下一步</h4>';
  const status = t ? state(t, k) : '项目默认';
  const people = peopleFor(t, k);
  const repeated = people.length === 1 && memberStatus(t, people[0]) === status;
  const delivered = status === '已交付' && people.length === 1 && memberStatus(t, people[0]) === '已返回';
  return (
    '<div class="node-title">' +
    (showBack ? btn('next', ic('back'), 'icon', '返回当前进展', 'title="返回当前进展"') : '') +
    (icons[k] ? svg(icons[k], 18) : ic(k === 'release' ? 'send' : 'nodes', 18)) +
    '<h2>' +
    esc(titles[k]) +
    '</h2>' +
    (repeated || delivered ? '' : badge(status)) +
    '</div>'
  );
}

// A member's label and run state change independently of its disclosure.
const disclosureKey = (d) =>
  d.dataset.section || d.dataset.memberKey || d.querySelector('summary').textContent;

function closeMemberActions(except) {
  for (const menu of document.querySelectorAll('#lens details[data-member-key][open]')) {
    if (!menu.contains(except)) menu.open = false;
  }
}

// Collapse on click, not pointerdown. The following row must stay under the pointer until the click lands.
document.addEventListener('click', (e) => closeMemberActions(e.target), true);
document.addEventListener('focusin', (e) => {
  if (e.target.matches(':focus-visible')) closeMemberActions(e.target);
});

// Attach only after restoring disclosures, so polling never replays an open animation.
function watchDisclosure(section) {
  let open = section.open;
  section.addEventListener('toggle', () => {
    if (open === section.open) return;
    open = section.open;
    section.lastElementChild.classList.toggle('revealed', open);
  });
}

// Persist identifiers only. Never pass project content, drafts or execution grants to the bridge.
let lastView;
function rememberView() {
  const bridge = window.webkit?.messageHandlers?.teamView;
  if (!id || !bridge || data.preview !== 'project' || !localOwner()) return;
  const view = { id, tab, selected, person };
  const key = JSON.stringify(view);
  if (lastView === key) return;
  bridge.postMessage(view);
  lastView = key;
}

function restoreView(view) {
  const t = data.tasks.find((item) => item.id === view.id);
  if (!t) return;
  id = t.id;
  if (['graph', 'history', 'recipe'].includes(view.tab)) tab = view.tab;
  const k = view.selected;
  if (typeof k === 'string' && (Object.hasOwn(t.agents, k) || (k === 'change' && t.draft))) selected = k;
  if (selected && peopleFor(t, selected).includes(view.person)) person = view.person;
}

function render() {
  const t = task();
  const k = selected || (t ? stepNow(t) : 'lead');
  if (person && !peopleFor(t, k).includes(person)) person = '';
  chrome(t);
  const doc = $('#document'),
    graph = $('#canvas');
  doc.hidden = tab === 'graph';
  graph.hidden = tab !== 'graph';
  $('#maptop').hidden = graph.hidden;
  if (graph.hidden) {
    doc.innerHTML = '<div class="doc">' + (tab === 'history' ? history(t) : recipe()) + '</div>';
  } else {
    const canChange = t?.done.tech && !t.candidate && localOwner();
    $('#maptop').innerHTML =
      ctl('focus:lead', '超级节点', 'team', 'text') +
      '<div class="wrap">' +
      (t ? ctl('next', explain(t), 'flow', 'status') : badge('项目默认')) +
      (t?.draft
        ? ctl('focus:change', '查看提案', 'inspect', 'tinted')
        : canChange
          ? ctl('proposal', '提出变更', 'fork')
          : '') +
      '</div>' +
      ctl('focus:release', '发布 · ' + (kinds[specOf(t, 'release').kind] || 'Git'), 'send', 'text');
    const states = Object.fromEntries(
      Object.keys(titles).map((x) => [x, t ? state(t, x) : x === 'lead' ? '待命' : '待前置']),
    );
    states.mode = t?.mode || data.policy.mode;
    states.assignments = t?.agents || data.defaults;
    states.extra = t ? t.extra || [] : data.extra;
    const roster = Object.keys(states.assignments).flatMap((role) => peopleFor(t, role));
    states.people = data.people;
    states.duties = data.duties;
    states.memberStates = Object.fromEntries(roster.map((key) => [key, memberStatus(t, key)]));
    states.flowScope = JSON.stringify([data.project, t?.id || '@team']);
    states.flows = ((t || data.discussion).flows || [])
      .filter((f) => f.rev === (t?.rev || 1))
      .map((f) => ({
        ...f,
        time: when(f.at),
        label: f.label + (f.member ? ' · ' + who(f.member) : ''),
      }));
    const affected = t?.draft
      ? ['design', 'approve', 'handoff', 'ui', ...(t.draft.impact?.compatible ? [] : ['tech', 'core'])]
      : [];
    const first = !graph.firstChild || lastScreen !== id;
    const key = JSON.stringify([id, states, k, affected, graph.clientWidth < 680]);
    if (graphKey !== key) {
      drawGraph(graph, states, k, affected, focus, (key) => focus(key.split('.')[0], null, key));
      showContacts();
      graphKey = key;
    }
    const port = graph.querySelector('.rc6g-port');
    if (first) {
      port.scrollLeft = (port.scrollWidth - port.clientWidth) / 2;
      port.scrollTop = 0;
    }
    const current = port.querySelector('[data-stage][aria-pressed="true"]');
    if (current && (first || lastStep !== k)) {
      const a = current.getBoundingClientRect(),
        b = port.getBoundingClientRect();
      if (a.top < b.top + 10 || a.bottom > b.bottom - 12 || a.left < b.left || a.right > b.right)
        port.scrollTo({
          top: port.scrollTop + a.top + a.height / 2 - b.top - b.height / 2,
          left: port.scrollLeft + a.left + a.width / 2 - b.left - b.width / 2,
          behavior: first || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    }
    lastStep = k;
    lastScreen = id;
  }
  const lens = $('#lens');
  const same = lens.dataset.node === id + '|' + k + '|' + tab;
  const scroll = same ? lens.scrollTop : 0;
  const sourceView = same && lens.querySelector('.delivery-source[aria-pressed=true]')?.closest('details');
  lens.dataset.node = id + '|' + k + '|' + tab;
  const expanded = same
    ? new Map([...lens.querySelectorAll('details')].map((d) => [disclosureKey(d), d.open]))
    : new Map();
  const showOptions = tab !== 'recipe' && !(k === 'change' && t?.draft) && !!specOf(t, k);
  const previousState = lens.dataset.state;
  lens.dataset.state = showOptions
    ? peopleFor(t, k)
        .map((key) => memberStatus(t, key))
        .join('|')
    : '';
  lens.classList.toggle('entering', !same || previousState !== lens.dataset.state);
  lens.innerHTML =
    '<div class="split sidecap">' +
    inspectorHeader(t, k, selected || graph.hidden) +
    '<div class="wrap">' +
    (showOptions ? '' : badge(t ? t.id + ' · r' + t.rev : '团队设置', 'dim')) +
    tiny('expand', $('.shell').classList.contains('expanded') ? '收起详情' : '展开详情', 'expand') +
    '</div>' +
    '</div><div class="lensbody">' +
    (tab === 'recipe'
      ? heading('版本范围') +
        note('调整复核顺序只影响新需求。') +
        group(...data.tasks.map((a) => row(a.id + ' · ' + a.title, modeName(a.mode), badge('v' + a.flow))))
      : inspect(t, k) +
        (t && data.execute && !free()
          ? note(
              '本次可用调用额度已用尽。队列已保留。' +
                (data.queued > data.remaining ? ' 尚缺 ' + (data.queued - data.remaining) + ' 次。' : '') +
                '请在主机调整额度，再继续队列。',
              'amber',
            )
          : '') +
        (t && !data.execute && !disabledRetry(t, k)
          ? note(
              data.remote
                ? '当前可登记和查看需求。如需执行，请主机开启调用并重新授权邀请。'
                : data.preview === 'project'
                  ? window.relayCombRestoredView
                    ? '已恢复项目进度。点顶部「开启调用」设置本次额度，再继续任务。'
                    : '工具执行已关闭。点窗口工具栏的「开启调用」设置本次上限。'
                  : '工具执行已关闭。在本机启动工作台时使用 --execute 和 --max-calls 开启。',
            )
          : '') +
        (showOptions && !resumePending(t) ? '' : autoControl(t))) +
    '</div>';
  for (const d of lens.querySelectorAll('details')) {
    const key = disclosureKey(d);
    if (expanded.has(key)) d.open = expanded.get(key);
    if (d.matches('.delivery')) {
      bindDelivery(d, t.done[k].text || '', sourceView?.dataset?.section === d.dataset.section);
    }
    if (d.matches('.delivery, .node-settings, [data-member-key]')) {
      watchDisclosure(d);
    }
  }
  lens.scrollTop = scroll;
  rememberView();
}
function focus(k, edge = null, member = '') {
  person = member;
  edgeSelection = edge;
  selected = k;
  tab = 'graph';
  render();
  showContacts();
  const lens = $('#lens');
  lens.scrollTop = 0;
  if (member) {
    const row = lens.querySelector('[aria-current="true"]');
    if (row) {
      closeMemberActions();
      const a = row.getBoundingClientRect(),
        b = lens.getBoundingClientRect();
      if (a.bottom > b.bottom) lens.scrollTop = a.top - b.top - 30;
      row.querySelector('summary, button[data-act^="chat:"]')?.focus({ preventScroll: true });
    }
  }
  if (innerWidth < 800) $('#lens').scrollIntoView({ block: 'start' });
}
function flash(text, sticky = false) {
  clearTimeout(timer);
  $('#flash').textContent = text;
  $('#flash').classList.add('open');
  if (!sticky) timer = setTimeout(() => $('#flash').classList.remove('open'), 1800);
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
  if (response.status === 403)
    throw Error(
      data?.remote ? '授权已结束，请返回项目总览，向主机索取新邀请。' : '请使用本次启动的工作台专属链接。',
    );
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
  const changedProfile =
    data &&
    (data.discussion.seq !== next.discussion.seq ||
      data.remaining !== next.remaining ||
      data.queued !== next.queued ||
      JSON.stringify([data.people, data.duties, data.defaults, data.templates, data.learning]) !==
        JSON.stringify([next.people, next.duties, next.defaults, next.templates, next.learning]));
  const firstLoad = !data;
  data = next;
  const restored = firstLoad && localOwner() && data.preview === 'project' && window.relayCombRestoredView;
  if (firstLoad && localOwner() && data.preview !== 'sample' && !restored) {
    api({ op: 'initialize' })
      .then((result) => {
        updateCheckStatus(result);
        if (!modal.open) chrome(task());
      })
      .catch(() => {
        setupAttention = true;
        setupLabel = '重新检查项目';
        if (!modal.open) chrome(task());
      });
  }
  for (const role of [...(data.retired || []), ...data.extra]) {
    titles[role.id] = role.title;
    icons[role.id] = 'product';
    providers[role.id] = true;
  }
  if (restored) restoreView(restored);
  id = task()?.id || data.tasks[0]?.id;
  const focused = document.activeElement;
  const panel = focused?.closest('#rail,#bar,#lens,#dock,#document,#maptop,header');
  const key = focused?.dataset.act;
  const where = panel?.id ? '#' + panel.id : 'header';
  const actionKey = key ? '[data-act="' + CSS.escape(key) + '"]' : null;
  const oldLabel = focused?.matches('summary') ? disclosureKey(focused.parentElement) : null;
  if (!force && tab === 'recipe' && document.activeElement?.id === 'rule') {
    chrome(task());
    return;
  }
  if (force || !old || task()?.seq !== before || changedProfile) {
    if (selected?.startsWith('role_') && !specOf(task(), selected)) selected = 'lead';
    if (selected === 'change' && !task()?.draft) selected = '';
    render();
  } else chrome(task());
  if (panel && !modal.open && !focused.isConnected && task()?.id === old?.id) {
    const activePanel = $(where);
    const target = actionKey
      ? activePanel?.querySelector(actionKey)
      : oldLabel
        ? [...activePanel.querySelectorAll('summary')].find(
            (n) => disclosureKey(n.parentElement) === oldLabel,
          )
        : null;
    target?.focus({ preventScroll: true });
  }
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
      if (/^(连接中断|已受理)/.test($('#flash').textContent)) $('#flash').classList.remove('open');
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
  modal.innerHTML = `<div class="split">${svg('logo', 28)}${tiny('close', '关闭', 'close')}</div><h2 id="modalTitle">${esc(title)}</h2><div class="sheet-body">${body}</div><div id="fail" role="alert"></div>${yes ? '<footer>' + ctl('close', '取消') + main('confirm', yes) + '</footer>' : ''}`;
  if (!modal.open) modal.showModal();
  modal
    .querySelector('[autofocus], input:not([type=checkbox]), textarea, select, [data-act=confirm]')
    ?.focus({ preventScroll: true });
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
  if (op === 'new') return brief({ api, submit, openBox, esc, ic, flow, remote: data.remote });
  if (op === 'addRole') return addRole(t);
  if (op === 'setup') return configure(t, k, false);
  if (op === 'duty' && localOwner()) {
    const previous = data.duties?.[k] || '',
      addressed = data.people[k];
    const role = k.split('.')[0];
    return openBox(
      '@' + addressed + ' · 个人职责',
      '<label>在' +
        esc(titles[role]) +
        '节点负责什么？<textarea name="duty" rows="4" maxlength="600" placeholder="例如，专门核对键盘操作和无障碍体验">' +
        esc(previous) +
        '</textarea></label>' +
        note('从本项目下次调用起提供给该成员，请勿填写密钥。已排队和运行中的调用不变。留空恢复默认职责。') +
        detail('角色默认职责', specOf(t, role).instructions),
      '保存职责',
      () => submit({ op: 'duty', member: k, addressed, previous, duty: value('duty') }),
    );
  }
  if (op === 'rename')
    return openBox(
      '成员名字',
      field('alias', '英文名', data.people[k], true) +
        note('此项目中的名字保持唯一。改名后仍使用原来的消息记录。'),
      '保存',
      () => submit({ op: 'rename', member: k, name: value('alias') }),
    );
  if (['chat', 'meet', 'roster', 'consult'].includes(op)) return directory(t, op, k);
  if (op === 'choose' || op === 'retry') {
    const [step, key] = k.split('.');
    return openBox(
      op === 'choose' ? '采用这份结果？' : '重试 ' + tools[key] + '？',
      note(
        op === 'choose' ? '结果将交给后续节点，未采用的执行记录保留。' : '仅重新调用这位成员，保留其他结果。',
      ),
      '确认',
      () => send(op, { step, ...(op === 'choose' ? { run: key } : { tool: key }) }),
    );
  }
  if (['stop', 'reconcile', 'resume'].includes(op) && data.runs.some((r) => r.id === k && r.task === '@team'))
    return openBox(
      '更新讨论状态',
      note(
        {
          stop: '停止这次代问？',
          reconcile: '仅在已核实旧进程结束后继续。',
          resume: '重新提交已保存的问题？',
        }[op],
      ),
      '确认',
      () =>
        submit({
          op,
          ...identity(data.discussion),
          run: k,
          confirmed: op === 'reconcile',
        }),
    );
  if (op === 'policy') {
    const previewed = trial,
      words = drafts.get('rule') ?? '设计和质量并行复核';
    return openBox(
      '仅应用于新需求？',
      note(modeName(trial.mode) + '。既有需求保持原版本。'),
      '确认复核顺序',
      () =>
        submit({
          op: 'policy',
          text: words,
          flow: previewed.flow,
          trial: previewed.trial,
        }),
    );
  }
  if (!t) return;
  if (op === 'proposal' || op === 'revise' || op === 'suggest') {
    const m = t.messages.find((x) => x.id === k);
    const revise = op === 'revise';
    return openBox(
      revise ? '退回本版方案' : '起草修订 · r' + (t.rev + 1),
      field('text', '本次调整', m?.answer?.slice(0, 3000) || '') +
        requirements() +
        note(revise ? '现有方案归档后重新准备。' : '当前版本继续执行，提案处理前不能集成。'),
      revise ? '退回修改' : '创建变更草稿',
      () =>
        send(revise ? 'revise' : 'proposal', {
          text: value('text'),
          items: items(),
        }),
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
      note('候选 c' + t.round + ' · ' + t.candidate.slice(0, 12) + '　保存决定后仅导出交接单。') +
        detail(
          '交接目标',
          (kinds[t.templates.release.kind] || '') + ' · ' + (t.templates.release.target || '默认目标'),
          true,
        ) +
        ['qa', 'review', ...(t.extra || []).filter((x) => x.before === 'release').map((x) => x.id)]
          .filter((key) => t.done[key])
          .map((key) =>
            detail(titles[key] + ' · ' + (t.done[key].reviewer || '已交付'), t.done[key].text, true),
          )
          .join('') +
        field('text', '决定与依据'),
      '保存并导出交接单',
      async () => {
        await send(op, { text: value('text') });
        if (task()?.id === t.id && task()?.done.release?.handoff) exportHandoff(task());
      },
    );
  const captions = {
    run: [
      '调用 ' + toolText(t, k) + '？',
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
          '将按本需求的流程传递材料并自动调用 Claude Code 和 Antigravity。仅发送分支对应的已选文件，仍需明确批准方案。',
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
function exportHandoff(t) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(t.done.release.handoff, null, 2)], { type: 'application/json' }),
  );
  a.download = t.id + '-handoff.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
let retryable;
async function submit(body, { inline = false } = {}) {
  const key = JSON.stringify(body);
  const request = retryable?.key === key ? retryable.request : crypto.randomUUID();
  let result;
  try {
    result = await api({ ...body, request });
    retryable = null;
  } catch (error) {
    if (error instanceof TypeError) retryable = { key, request };
    throw error;
  }
  if (body.op === 'create') {
    remember();
    id = result.id;
    tab = 'graph';
    selected = '';
    person = '';
    edgeSelection = null;
  }
  if (body.op === 'retireRole' && !task()) selected = 'lead';
  if (body.op === 'policy') trial = null;
  if (!inline && body.op === 'ask' && !selected) tab = 'history';
  if (body.op === 'addRole' && (body.id || !task())) {
    selected = result.id;
    tab = 'graph';
  }
  if (!inline) modal.close();
  try {
    await refresh(true);
  } catch {
    flash('已受理 · ' + (result.id || '已保存') + '。暂时无法刷新，正在重新读取，请勿重复提交。', true);
    return;
  }
  flash(
    {
      retireRole: '默认流程已更新，已有需求保持不变',
      policy: '复核顺序已更新',
      ask: '已交给超级节点',
      agents: '成员配置已保存',
      assign: '配置已应用',
      template: '模板已保存',
      rename: '名字已更新',
      duty: '成员职责已保存 · 从下次调用生效',
      addRole: body.id ? '新角色已加入流程' : '新角色已加入默认流程',
    }[body.op] || '已保存 · ' + result.id,
  );
}
document.addEventListener('input', (e) => {
  if (e.target.id !== 'rule') return;
  drafts.set('rule', e.target.value);
  trial = null;
  $('#trial').innerHTML = preview();
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || busy) return;
  const menu = b.closest('details[data-member-key]');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary').focus({ preventScroll: true });
  }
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
    if (op === 'retire' && localOwner())
      return openBox(
        '移除' + titles[k] + '？',
        note('仅从后续新需求移除。已有需求、交付与成员记录将保留。'),
        '移除角色',
        () => submit({ op: 'retireRole', step: k }),
      );
    if (op === 'learning') return openLearning(k);
    if (op === 'chat') return openCommand(k);
    if (op === 'library') return openLibrary();
    if (op === 'initialize') return openSetup();
    if (op === 'template') {
      const current = task();
      const result = k === 'release' ? await api({ op: 'workflows' }) : {};
      if (current?.id === task()?.id) configure(current, k, true, result.workflows);
      return;
    }
    if (op === 'jump') {
      modal.close();
      focus(k);
      return;
    }
    if (op === 'expand') {
      $('.shell').classList.toggle('expanded');
      render();
      return;
    }
    if (op === 'tasks')
      return openBox('项目需求', '<div class="listing">' + tickets(true) + '</div>' + railFooter());
    if (op === 'switch') {
      remember();
      const saved = views.get(k);
      lastScreen = '';
      id = k;
      selected = saved?.selected || '';
      person = saved?.person || '';
      edgeSelection = saved?.edgeSelection || null;
      tab = saved?.tab || 'graph';
      if (selected?.startsWith('role_') && !specOf(task(), selected)) selected = 'lead';
      if (selected === 'change' && !task()?.draft) selected = '';
      modal.close();
      render();
      if (saved && tab === 'graph') $('#canvas .rc6g-port').scrollTo(saved.x, saved.y);
      return;
    }
    if (op === 'ask-panel') return quickAsk.toggle();
    if (op === 'theme') {
      document.documentElement.classList.toggle('alternate');
      return;
    }
    if (op === 'next') lastStep = null;
    if (op === 'tab' || op === 'next') {
      tab = op === 'next' ? 'graph' : k;
      if (op === 'next') {
        selected = '';
        person = '';
        edgeSelection = null;
      }
      render();
      if (innerWidth < 800) {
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
    if (op === 'download' || op === 'archive' || op === 'handoff') {
      const current = task();
      if (op === 'handoff') return exportHandoff(current);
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
let timerForPoll,
  polling = false;
document.addEventListener('visibilitychange', () => {
  clearTimeout(timerForPoll);
  if (!document.hidden) poll();
});
poll();

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideTicketTip();
  if (e.target.closest('#team-ask')) return;
  if (e.key === 'Escape' && !e.isComposing && !modal.open && e.target.closest('#lens')) {
    const section = e.target.closest('details[open]') || $('#lens .node-settings[open]');
    if (section) {
      e.preventDefault();
      section.open = false;
      section.querySelector('summary').focus();
      return;
    }
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing && !modal.open && data?.writable) {
    e.preventDefault();
    openCommand();
  }
});
