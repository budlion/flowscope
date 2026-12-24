// Team directory dialog: roster lookup, ask-on-behalf, meeting and parallel consult.
// Pure helpers are exported separately so they can be tested without a DOM.

const WORD = /[\p{L}\p{N}_]/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const EMAIL_LOCAL = /[a-z0-9._%+-]/;
const EMAIL_TAIL = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![a-z0-9_-])/;
const TOKEN = /^[\p{L}\p{N}_][\p{L}\p{N}_./-]*/u;
const wordy = (c) => !!c && WORD.test(c) && !CJK.test(c);

// Folds full-width forms (＠, ／, ideographic space, full-width letters), case and runs of whitespace.
export function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Known names, longest first. A role title maps to every member of that role.
export function mentionIndex({ roster = [], people = {}, titles = {}, aliases = {} } = {}) {
  const names = new Map();
  const add = (label, member) => {
    const name = normalizeName(label).trim().replace(/^@+/, '').trim();
    if (!name) return;
    if (!names.has(name)) names.set(name, new Set());
    names.get(name).add(member);
  };
  for (const member of roster) {
    add(people[member], member);
    const role = member.split('.')[0];
    add(titles[role], member);
    for (const alias of aliases[role] || []) add(alias, member);
  }
  return [...names]
    .map(([name, members]) => ({ name, members: roster.filter((member) => members.has(member)) }))
    .sort((a, b) => b.name.length - a.name.length || (a.name < b.name ? -1 : 1));
}

// A Latin or numeric name must not be followed by more of the same word, so @Adam never matches Ada.
function continues(name, after) {
  if (!after || !wordy(name[name.length - 1])) return false;
  return wordy(after[0]) || (after[0] === '-' && wordy(after[1]));
}

/**
 * Resolves @ mentions in free text against the known roster.
 * @param {string} text message text
 * @param {{roster: string[], people: Record<string,string>, titles: Record<string,string>}} known
 *   roster holds member keys such as "build.claude"; people maps a member key to its display name;
 *   titles maps a role key to its title.
 * @returns {{active: boolean, members: string[], unknown: string[], mentions: {raw: string, name: string, members: string[]}[]}}
 *   active is true when the text holds at least one mention (known or not); members follow roster order.
 */
export function matchMembers(text, known = {}) {
  const roster = known.roster || [];
  const index = known.index || mentionIndex(known);
  const plain = String(text ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ');
  const lower = plain.toLowerCase();
  const shown = lower.length === plain.length ? plain : lower;
  const hits = new Set();
  const unknown = [];
  const mentions = [];
  for (let i = 0; i < lower.length; i++) {
    if (lower[i] !== '@') continue;
    const rest = lower.slice(i + 1);
    if (i && EMAIL_LOCAL.test(lower[i - 1]) && EMAIL_TAIL.test(rest)) continue;
    const entry = index.find(
      (item) => rest.startsWith(item.name) && !continues(item.name, rest.slice(item.name.length)),
    );
    if (entry) {
      mentions.push({
        raw: '@' + shown.slice(i + 1, i + 1 + entry.name.length),
        name: entry.name,
        members: entry.members,
      });
      for (const member of entry.members) hits.add(member);
      i += entry.name.length;
      continue;
    }
    const token = (rest.match(TOKEN)?.[0] || '').replace(/[./-]+$/, '');
    if (!token) continue;
    const raw = '@' + shown.slice(i + 1, i + 1 + token.length);
    if (!unknown.includes(raw)) unknown.push(raw);
    mentions.push({ raw, name: '', members: [] });
    i += token.length;
  }
  return {
    active: mentions.length > 0,
    members: roster.filter((member) => hits.has(member)),
    unknown,
    mentions,
  };
}

// Why nothing can be sent right now. Empty string means sending is allowed.
export function askBlocker(data) {
  if (data.remote && !data.allowRun)
    return '当前是远程查看，不能在这里发起代问或征询。请在运行工作台的电脑上操作。';
  if (!data.execute) return '调用尚未启用。请先开启调用并设置上限。';
  if (!(data.freeCalls ?? data.remaining)) return '本次调用额度已用完。请提高上限后再发送。';
  return '';
}

// Members whose tool is not installed on this machine.
export function missingTools(data, members) {
  if (!data.execute || !Array.isArray(data.available)) return [];
  return members.filter((member) => !data.available.includes(member.split('.')[1]));
}

// Text for the status area: who is selected, how many, and what it costs.
export function selectionStatus({ names = [], unknown = [], remaining, mentioned, fixed, blocked, meeting }) {
  if (unknown.length)
    return { text: '未识别 ' + unknown.join('、') + '，请核对成员名或角色名。', warn: true };
  const count = names.length;
  if (!count) return { text: meeting ? '尚未选择成员，讨论至少两人。' : '尚未选择成员。', warn: false };
  const listed = names.slice(0, 4).join('、') + (count > 4 ? ' 等' : '');
  const lead = fixed ? '将分别征询 ' : mentioned ? '按 @ 提及选择 ' : '已选择 ';
  const over = !blocked && count > remaining;
  return {
    text:
      lead +
      listed +
      ' 共 ' +
      count +
      ' 人' +
      (blocked ? '' : ' · 需 ' + count + ' 次调用，余 ' + remaining + ' 次' + (over ? '，余额不足' : '')),
    warn: over,
  };
}

export function createDirectory({
  getData,
  getSelected,
  modal,
  openBox,
  submit,
  drafts,
  titles,
  tools = {},
  peopleFor,
  who,
  memberStatus,
  identity,
  esc,
  svg,
  btn,
  note,
}) {
  const label = (member) => who(member) || titles[member.split('.')[0]] || member;
  const toolLabel = (member) => {
    const tool = member.split('.')[1];
    return label(member) + '（' + (tools[tool] || tool) + '）';
  };

  return function directory(t, op, k) {
    const data = getData();
    const roster = Object.keys(t?.agents || data.defaults).flatMap((role) => peopleFor(t, role));
    const target = k?.includes('.') ? k : peopleFor(t, k || getSelected() || 'lead')[0] || roster[0];
    const looking = op === 'roster';
    const key = (t?.id || 'team') + '-' + (t?.rev || 0) + '-' + op + '-' + target;
    const meeting = op === 'meet';
    const separate = op === 'consult';
    const seats = separate ? peopleFor(t, k) : [];
    const absent = separate ? missingTools(data, seats) : [];
    const initial = separate ? seats : meeting ? [] : [target];
    const blocker = looking
      ? ''
      : askBlocker(data) ||
        (separate && (absent.length || !initial.length)
          ? (absent.length ? absent.map(toolLabel).join('、') + ' 的工具未安装' : '这个角色还没有成员') +
            '，无法征询。'
          : '');
    const known = { roster, people: data.people, titles };
    const html = roster
      .map((member) => {
        const [role, tool] = member.split('.');
        const text = esc(titles[role] + ' · ' + who(member));
        const inner =
          svg(tool, 19) + '<span>' + text + '</span><small>' + memberStatus(t, member) + '</small>';
        return looking
          ? btn('jump:' + role, inner, 'lookup')
          : '<label class="lookup"><input type="checkbox" name="member" value="' +
              member +
              '" ' +
              (initial.includes(member) ? 'checked' : '') +
              '>' +
              inner +
              '</label>';
      })
      .join('');
    const list =
      '<input type="search" aria-label="查找成员" placeholder="查找角色或 @名字" ' +
      (looking ? 'autofocus' : '') +
      '><div class="roster">' +
      html +
      '</div>';
    const message =
      '<label data-draft="' +
      esc(key) +
      '">给超级节点的消息<textarea autofocus name="message" maxlength="900" placeholder="输入问题，或直接 @成员名、@角色">' +
      esc(drafts.get(key) || '') +
      '</textarea></label>';
    const status = '<div class="info" role="status" aria-live="polite" data-directory-status hidden></div>';
    const advice = looking
      ? ''
      : blocker
        ? note(blocker, 'amber')
        : separate
          ? absent.length
            ? note(absent.map(toolLabel).join('、') + ' 的工具未安装，本次不会征询。', 'amber')
            : ''
          : note('每人一次调用。填写 @ 时以提及的成员为准。讨论按顺序发言，单独代问内容不会转入讨论。');
    openBox(
      looking ? '团队成员' : separate ? '并行征询 · ' + titles[k] : meeting ? '召集讨论' : '请超级节点代问',
      (looking ? '' : message) +
        (separate
          ? initial.length
            ? note(initial.map(who).join('、') + ' 将分别回答，各使用一次调用，彼此不共享答复。')
            : ''
          : list) +
        (looking ? '' : status) +
        advice,
      looking || blocker ? '' : '发送',
      async () => {
        const now = getData();
        const stop = askBlocker(now);
        if (stop) throw Error(stop);
        const text = modal.querySelector('textarea').value.trim();
        const found = separate ? null : sync();
        const members = separate
          ? initial
          : Array.from(modal.querySelectorAll('[name=member]:checked'), (x) => x.value);
        if (found?.unknown.length)
          throw Error('有未识别的成员：' + found.unknown.join('、') + '，请检查 @ 名称。');
        if (!text || !members.length || (meeting && members.length < 2))
          throw Error(meeting ? '请填写问题并选择至少两人。' : '请填写问题并选择成员。');
        const gone = missingTools(now, members);
        if (gone.length) throw Error(gone.map(toolLabel).join('、') + ' 的工具未安装，请取消选择后再发送。');
        if (members.length > (now.freeCalls ?? now.remaining)) throw Error('调用余额不足以覆盖所选成员。');
        await submit({
          op: 'ask',
          parallel: separate,
          ...identity(t || now.discussion),
          members,
          text,
        });
        drafts.delete(key);
      },
    );

    const search = modal.querySelector('[type=search]');
    const box = modal.querySelector('textarea');
    const area = modal.querySelector('[data-directory-status]');
    const checks = Array.from(modal.querySelectorAll('[name=member]'));
    let manual = new Set(initial);
    let mentioned = false;

    function show(state) {
      if (!area) return;
      area.textContent = state.text;
      area.hidden = !state.text;
      area.classList.toggle('amber', !!state.warn);
    }
    function report(found, extra = '') {
      const chosen = separate ? initial : checks.filter((x) => x.checked).map((x) => x.value);
      const state = selectionStatus({
        names: chosen.map(label),
        unknown: found.unknown,
        remaining: getData().freeCalls ?? getData().remaining,
        mentioned: found.active,
        fixed: separate,
        blocked: !!blocker,
        meeting,
      });
      show(extra ? { text: state.text + ' ' + extra, warn: state.warn } : state);
    }
    // Mentions drive the checkboxes while present. Removing them brings the hand-picked set back.
    function sync(extra) {
      const found = matchMembers(box.value, known);
      const picked = found.active ? new Set(found.members) : manual;
      if (found.active || mentioned) for (const item of checks) item.checked = picked.has(item.value);
      mentioned = found.active;
      report(found, extra);
      return found;
    }

    if (search)
      search.oninput = () => {
        const term = normalizeName(search.value).trim();
        modal
          .querySelectorAll('.lookup')
          .forEach((item) => (item.hidden = !normalizeName(item.textContent).includes(term)));
      };
    if (!box) return;
    if (separate) {
      const fixed = () =>
        initial.length
          ? report(
              { unknown: [], active: false },
              /[@＠]/.test(box.value) ? '征询对象已固定，@ 不会改变对象。' : '',
            )
          : show({ text: '' });
      box.oninput = fixed;
      fixed();
      return;
    }
    const clear = () => {
      const fail = modal.querySelector('#fail');
      if (fail) fail.textContent = '';
    };
    box.oninput = () => {
      clear();
      sync();
    };
    const pane = modal.querySelector('.roster');
    if (pane)
      pane.onchange = (event) => {
        if (event.target?.name !== 'member') return;
        clear();
        if (mentioned) return void sync('删除 @ 后可手动选择。');
        manual = new Set(checks.filter((x) => x.checked).map((x) => x.value));
        sync();
      };
    sync();
    const first = checks.find((x) => x.checked);
    first?.closest('.lookup')?.scrollIntoView?.({ block: 'nearest' });
  };
}

// Caret offsets use the same UTF-16 indexing as setRangeText, including emoji.
const EMAILISH = /[A-Za-z0-9._%+-]$/;
export function mentionRange(text, caret = text.length) {
  const end = Math.max(0, Math.min(caret, text.length));
  const head = text.slice(0, end);
  const start = Math.max(head.lastIndexOf('@'), head.lastIndexOf('＠'));
  if (start < 0 || EMAILISH.test(head.slice(0, start))) return null;
  const query = head.slice(start + 1);
  return /^(?:[\p{L}\p{N}_./-]+(?:[ 　][\p{L}\p{N}_./-]+)*)?$/u.test(query) ? { start, end, query } : null;
}

export function replaceMention(text, range, label) {
  const { start, end } = range ?? { start: text.length, end: text.length };
  const before = text.slice(0, start);
  const after = text.slice(end);
  const name = String(label)
    .trim()
    .replace(/^[@＠]/, '');
  const head = before + (before && !/\s$/u.test(before) ? ' ' : '') + '@' + name;
  return { text: head + (after.startsWith(' ') ? '' : ' ') + after, caret: head.length + 1 };
}

// Only turn a spoken addressee into an implicit @ when it is unambiguous.
// "设计师，帮我看看" is a conversation. "设计师改用 Claude" is a setting.
export function spokenRecipient(text, known) {
  const plain = normalizeName(text).trim();
  if (!plain || plain.includes('@')) return '';
  const start = plain.match(
    /^(?:请|麻烦)?\s*(?:帮我)?\s*(?:问问|问一下|问一问|咨询一下|问|请教|跟|和|找|让)\s*/u,
  );
  const raw = plain.slice(start?.[0].length || 0);
  for (const { name } of known.index || mentionIndex(known)) {
    if (!raw.startsWith(name)) continue;
    const rest = raw.slice(name.length);
    if (continues(name, rest) || !rest.trim()) continue;
    if (/^\s*(?:节点)?\s*(?:改用|设置|改为|配置|切换|换成|并行|使用|用|设为)/u.test(rest)) return '';
    if (start || /^\s*(?:[,:]|请|帮我|你觉得|你看|能不能|能否)/u.test(rest)) return name;
  }
  return '';
}

// Recognise an addressed command before falling back to chat. Only previews may change settings.
export function addressedIntent(text, match, titles) {
  const s = normalizeName(text).trim();
  const chat = { kind: 'chat' };
  const block = (error) => ({ kind: 'block', error });
  const asking = /\?|[吗呢么][。.!~ ]*$|怎么|如何|是否|能不能|能否|要不要|可不可以|你觉得|如果/u.test(s);
  if (/^(?:请|帮我)?(?:创建|新建|登记)(?:一个|一条|一项)?(?:需求|任务)\s*[:,]?\s*\S/u.test(s))
    return { kind: 'create', text };
  if (match.unknown.length) return block('未识别 ' + match.unknown.join('、') + '，请核对收件人。');
  if (!match.mentions.length || asking || /["'“‘「『][^"”’」』]*@/u.test(s)) return chat;
  // Replace only the first known mention, never interpolate user text into a pattern.
  const original = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const at = original.indexOf(match.mentions[0].raw);
  if (at < 0) return chat;
  const before = original.slice(0, at).trim();
  const tail = original
    .slice(at + match.mentions[0].raw.length)
    .replace(/^[,:\s]+/u, '')
    .replace(/^(?:的)?(?:工具|执行工具|成员|节点|角色模板)\s*(?=改为|切换到|设置为|设为|换成|改成)/u, '');
  const picker = /^(?:请|帮我)?(?:配置|设置|调整)\s*$/u.test(before) && /^(?:节点)?(?:成员)?$/u.test(tail);
  if (!picker && !/^(?:请|麻烦|帮我)?\s*(?:给|为|把|将|让)?$/u.test(before)) return chat;
  const duty = tail.match(/^(?:的\s*)?(?:个人)?职责\s*(?::|设为|设置为|设成|改为|改成|定为)\s*:?\s*(.*)$/u);
  if (duty) {
    if (match.members.length !== 1 || match.mentions.length !== 1)
      return block('个人职责一次只设置一人，请 @ 具体成员。');
    if (!duty[1]) return block('请说明职责内容，或在个人职责中清空以恢复默认值。');
    return { kind: 'duty', duty: duty[1] };
  }
  if (/不要|不用|不必|不能|不是|不可|无需|请勿|别再|先不|暂不|取消|撤销|算了/u.test(s)) return chat;
  const config =
    /^(?:请|帮我)?(?:节点)?\s*(?:配置(?!文件|项|好|完|的)|改用|换成|换用|切换到|设为|改为|改成|设置为|使用|用)/u;
  if (
    !picker &&
    !config.test(tail) &&
    !(/(?:给|为|把|将|让)$/u.test(before) && /配置|改用|切换|并行/u.test(tail))
  )
    return chat;
  if (match.mentions.length !== 1) return block('一次只能配置一个角色，请只 @ 一个角色。');
  const step = match.members[0]?.split('.')[0];
  if (!step || !titles[step]) return block('请指定要配置的节点。');
  if (picker || /^(?:配置|设置)(?:节点|成员)?$/u.test(tail))
    return { kind: 'assign', step, text: '配置当前节点' };
  // A tool mentioned in general feedback is not necessarily a reassignment.
  if (
    /^(?:请)?(?:使用|用)/u.test(tail) &&
    !/并行|执行成员|模板|作为|^用\s*(?:Claude(?: Code)?|Antigravity|agy)$/i.test(tail)
  )
    return chat;
  return { kind: 'assign', step, text: '给' + titles[step] + '配置 ' + tail };
}
