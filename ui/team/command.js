import {
  matchMembers,
  mentionIndex,
  addressedIntent,
  spokenRecipient,
  normalizeName,
  mentionRange,
  replaceMention,
  askBlocker,
  missingTools,
} from './directory.js';
const engines = { claude: 'Claude Code', agy: 'Antigravity' };
const operations = {
  create: '确认创建',
  auto: '确认调整',
  assign: '确认配置',
  duty: '保存个人职责',
  run: '确认启动',
};
const microphone = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
  <rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4"/>
</svg>`;

function hasNativeDictation() {
  return typeof window.webkit?.messageHandlers?.teamDictate?.postMessage === 'function';
}

function detectPlatform() {
  const nav = typeof navigator === 'object' ? navigator : {};
  const ua = nav.userAgent || '';
  const plat = nav.userAgentData?.platform || nav.platform || '';
  const touchMac = /Mac/i.test(plat) && Number(nav.maxTouchPoints) > 1;
  if (/iPad|iPhone|iPod/i.test(ua) || touchMac) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Win/i.test(plat) || /Windows/i.test(ua)) return 'windows';
  if (/Mac/i.test(plat) || /Macintosh|Mac OS/i.test(ua)) return 'mac';
  return 'other';
}

function dictationHelpText(native = hasNativeDictation()) {
  const plat = detectPlatform();
  const prefix = native
    ? '未能直接启动系统听写，请使用系统听写快捷键。'
    : '网页版不直接录音，请使用系统听写输入。';
  const guide = {
    mac: 'macOS 可使用系统听写快捷键（默认连按两次 Fn 或麦克风键），或在「系统设置 → 键盘 → 听写」中开启与设置。',
    windows: 'Windows 可按 Win + H 启动系统语音输入。',
    ios: 'iPad / iPhone 可点开屏幕键盘右下角的麦克风图标开始听写。',
    android: 'Android 可点开系统输入法键盘上的麦克风图标开始语音输入。',
    other: '请使用当前系统或输入法自带的语音听写快捷键。',
  }[plat];
  return prefix + guide;
}

function examplesFor(data, hasTask) {
  if (data.writable === false) {
    return [
      ['inspect', '查看测试进度'],
      ['team', '打开角色库'],
    ];
  }
  const items = [['plus', data.execute ? '创建需求，支持深色模式并开始执行' : '创建需求，支持深色模式']];
  if (!data.remote || (hasTask && data.allowRun)) {
    items.push(['group', '给界面开发配置 iOS 开发者，用 Claude 和 Antigravity 并行']);
    items.push(['chat', '@设计师 请看看首页的层级是否清楚']);
  }
  items.push(['inspect', '查看测试进度']);
  if (data.execute && hasTask) {
    items.push(['wait', '暂停自动执行']);
  } else if (!data.remote && data.preview !== 'sample') {
    items.push(['checkCircle', '初始化项目']);
  } else if (!data.remote) {
    items.push(['team', '在发布前加一位安全审查员，负责检查依赖']);
  } else {
    items.push(['team', '角色库']);
  }
  return items;
}

function modelUnavailableText(data) {
  if (data.remote) return '远程工作台已禁用按模型提炼，仅支持本机规则解析。';
  if (data.preview === 'sample') return '离线示例仅支持规则解析，不调用模型。';
  if (data.writable === false) return '只读模式仅支持规则解析，不调用模型。';
  if (!data.execute) return '当前未开启工具调用，仅支持规则解析。';
  if (!((data.freeCalls ?? data.remaining) > 0)) return '本次会话调用额度已用完，仅支持规则解析。';
  return '本机未检测到可用模型工具，仅支持规则解析。';
}

function willInvokeCall(body) {
  if (!body || typeof body !== 'object') return false;
  if (body.op === 'run') return true;
  if (body.op === 'create' || body.op === 'auto') return body.auto === true;
  return false;
}

function confirmButtonLabel(body, calls) {
  if (body.op === 'create') return calls ? '确认创建并调用' : '确认创建（不调用）';
  if (body.op === 'auto') return calls ? '确认开启并调用' : '确认暂停（不调用）';
  if (body.op === 'run') return '确认启动并调用';
  if (body.op === 'assign') return '确认配置（不调用）';
  return `${operations[body.op]}（${calls ? '会调用' : '不调用'}）`;
}

export function createCommand({
  api,
  svg,
  providers,
  identity,
  getSelected,
  onContacts,
  openNode,
  peopleFor,
  esc,
  ic,
  getData,
  getTask,
  submit,
  focus,
  openSetup,
  openLibrary,
  roleDraft,
  rememberAdvice,
  titles,
}) {
  function available() {
    const { remote, preview, execute, remaining, available, writable } = getData();
    if (
      remote ||
      preview === 'sample' ||
      !execute ||
      !((getData().freeCalls ?? remaining) > 0) ||
      writable === false
    )
      return [];
    return Object.keys(engines).filter((tool) => available?.includes(tool));
  }

  const dock = document.querySelector('#dock');
  const drafts = new Map();
  const follow = new Map();
  const scope = () => JSON.stringify([getData().project, getTask()?.id, getTask()?.rev]);
  let mounted;
  window.teamDictationHelp = () => {
    const hint = dock.querySelector('.command-dictation');
    if (hint && !dock.hidden) hint.textContent = dictationHelpText();
  };
  function syncCommand() {
    const data = getData();
    dock.hidden = !data.writable;
    if (dock.hidden) return;
    const key = scope();
    const signature = JSON.stringify([key, data.remote, data.allowRun, data.execute, available()]);
    if (mounted?.signature === signature) {
      mounted.update();
      return;
    }
    const wasFocused = mounted?.input === document.activeElement;
    const cursor = wasFocused && mounted.key === key ? mounted.input.selectionStart : null;
    const taskId = getTask()?.id ?? null;
    const tools = available();
    const shownExamples = examplesFor(data, Boolean(taskId));
    const modelSection = data.remote
      ? `<div class="command-model command-model-disabled" data-disabled="remote" aria-disabled="true">
          ${ic('lock', 15)}<span>远程工作台已禁用按模型提炼，仅使用规则解析。</span>
        </div>`
      : `<details class="command-model">
        <summary>${ic('wave', 16)}用模型提炼一次${ic('next', 14)}</summary>
        ${
          tools.length
            ? `<small>发送本条指令、角色名与技能名称，消耗 1 次调用。提交变更前仍需确认。</small>
        <div class="command-engines">
          ${tools
            .map(
              (tool) => `<button type="button" class="ctrl" data-engine="${tool}" disabled>
            ${engines[tool]} · 1 次</button>`,
            )
            .join('')}
        </div>`
            : `<small>${esc(modelUnavailableText(data))}</small>`
        }
      </details>`;

    dock.innerHTML =
      '<div class="command-window" role="region" aria-label="与超级节点对话">' +
      '<div class="command-more" hidden>' +
      modelSection +
      '<div class="command-examples">' +
      shownExamples
        .map(
          ([icon, text], i) =>
            '<button type="button" data-example="' +
            i +
            '">' +
            ic(icon, 16) +
            '<span>' +
            esc(text) +
            '</span>' +
            ic('next', 14) +
            '</button>',
        )
        .join('') +
      '</div></div>' +
      '<div class="recent-answer" role="status" hidden><button type="button" data-act="tab:history"></button><button type="button" data-command="dismiss" aria-label="收起回复">' +
      ic('close', 13) +
      '</button></div>' +
      '<small class="command-dictation" role="status"></small>' +
      '<div class="command-result" role="status" tabindex="-1"></div>' +
      '<div class="targets" id="addressees" role="listbox" aria-label="节点、角色与成员" hidden></div>' +
      '<div class="route" hidden><small role="status"></small><button type="button" data-command="dispatch">派发任务</button></div>' +
      '<div class="command-editor">' +
      '<button type="button" data-command="mention" title="选择节点、角色或成员" aria-label="选择节点、角色或成员">@</button>' +
      '<textarea name="command" rows="1" aria-label="给超级节点的指令" placeholder="提需求、配节点，或 @ 成员对话…" title="回车发送，Shift + 回车换行" aria-autocomplete="list" aria-controls="addressees"></textarea>' +
      '<button type="button" data-command="more" aria-expanded="false" title="指令示例和模型" aria-label="指令示例和模型">' +
      ic('wave', 18) +
      '</button>' +
      '<button type="button" data-team-dictate aria-label="系统听写" title="系统听写">' +
      microphone +
      '</button>' +
      '<button type="button" data-command="preview" aria-keyshortcuts="Enter Meta+Enter Control+Enter" disabled>' +
      ic('send', 18) +
      '</button></div></div>';
    const view = dock.firstElementChild;
    const input = view.querySelector('textarea'),
      mic = view.querySelector('[data-team-dictate]');
    const hint = view.querySelector('.command-dictation'),
      result = view.querySelector('.command-result');
    const more = view.querySelector('.command-more');
    const route = view.querySelector('.route'),
      targets = view.querySelector('.targets');
    const send = view.querySelector('[data-command=preview]'),
      dispatch = view.querySelector('[data-command=dispatch]');
    const sameTask = () => scope() === key;
    const current = () => !dock.hidden && dock.contains(view) && sameTask();
    input.value = drafts.get(key) || '';
    let pending = null,
      busy = false,
      composing = false,
      choices = [],
      range,
      index = 0,
      known,
      stamp = '',
      seen = '';
    function directory() {
      const t = getTask(),
        d = getData(),
        agents = t?.agents || d.defaults,
        templates = t?.templates || d.templates;
      const roster = [],
        options = [],
        aliases = {};
      const steps = Object.keys(agents).filter((k) => agents[k].length && titles[k]);
      for (const k of steps) {
        const spec = templates[k],
          alt = [spec?.name, d.skills[spec?.skill]?.name].filter(Boolean);
        aliases[k] = [titles[k] + '节点', ...alt];
        options.push({ label: titles[k], kind: '节点', role: k });
        for (const a of new Set(alt))
          if (a !== titles[k]) options.push({ label: a, kind: titles[k], role: k });
        for (const member of peopleFor(t, k)) {
          roster.push(member);
          options.push({ label: d.people[member], kind: titles[k], member, role: k });
        }
      }
      const next = JSON.stringify([options, roster, aliases]);
      if (next === stamp) return false;
      stamp = next;
      known = { roster, people: d.people, titles, aliases, options: options.filter((x) => x.label) };
      known.index = mentionIndex(known);
      return true;
    }
    function recipients() {
      const text = input.value.trim();
      const spoken = spokenRecipient(text, known);
      const match = matchMembers(spoken ? '@' + spoken : text, known);
      const intent = match.active && !spoken ? addressedIntent(text, match, titles) : { kind: 'chat' };
      const members = match.members,
        addressed = members.map((m) => known.people[m]);
      const first = members[0]?.split('.')[0];
      const single = first && members.every((m) => m.split('.')[0] === first);
      const ambiguous = match.mentions.some(
        (item) => new Set(item.members.map((m) => m.split('.')[0])).size > 1,
      );
      const d = getData(),
        t = getTask(),
        remaining = d.freeCalls ?? d.remaining;
      const err = match.unknown.length
        ? '未识别 ' + match.unknown.join('、')
        : ambiguous
          ? '重名角色，请改用成员名'
          : askBlocker(d) ||
            (missingTools(d, members).length
              ? '所选成员工具未安装'
              : members.length > remaining
                ? '调用余额不足'
                : '');
      const message = spoken
        ? text
        : match.mentions
            .reduce((s, m) => s.replace(m.raw, ''), text.normalize('NFKC').replace(/\s+/g, ' '))
            .trim();
      const canRun =
        single &&
        providers[first] &&
        t?.ready.includes(first) &&
        !t.choices?.[first]?.length &&
        !t.opinions?.[first] &&
        !d.runs.some(
          (r) =>
            r.task === t.id &&
            r.stage === first &&
            ['queued', 'paused', 'running', 'reserved', 'unknown', 'stopping'].includes(r.status),
        );
      const correction =
        single &&
        !d.remote &&
        /^[@＠].+?\s+(?:记住|请记住|以后|今后|下次|务必|不要再|总是|优先).+/u.test(text) &&
        (!d.execute || !remaining || /记住/.test(message));
      if (ambiguous && intent.kind !== 'create') intent.kind = 'block';
      return {
        ...match,
        intent,
        first,
        canRun: canRun && !spoken,
        correction,
        addressed,
        message,
        err,
        remaining,
      };
    }
    function latest() {
      const area = view.querySelector('.recent-answer');
      const ids = follow.get(key);
      area.hidden = !ids || !!input.value || !!result.textContent || !more.hidden;
      if (area.hidden) return;
      const current = (getTask() || getData().discussion).messages.filter((m) => ids.includes(m.id));
      const status = current
        .map((m) => {
          const state = getData().runs.find((r) => r.id === m.id)?.status;
          const pending =
            { failed: '调用失败', cancelled: '已取消', paused: '已暂停', stale: '已过期', unknown: '需核对' }[
              state
            ] || '正在回复…';
          return '@' + (m.speaker || known.people[m.member]) + '　' + (m.answer || pending);
        })
        .join('　·　');
      const link = area.firstElementChild;
      if (link.textContent !== status) {
        link.textContent = status;
        link.title = '到记忆中查看完整对话';
      }
    }
    function reflect() {
      latest();
      const r = recipients();
      const { kind } = r.intent;
      const chat = r.active && !r.correction && kind === 'chat';
      const action = chat ? (r.members.length > 1 ? '发送讨论' : '发消息') : '预览指令';
      const label = action + ' · 回车发送，Shift + 回车换行';
      if (targets.hidden) onContacts(kind === 'block' || kind === 'create' ? [] : r.members);
      send.title = label;
      send.setAttribute('aria-label', action);
      route.hidden = !r.active || !!pending || !targets.hidden;
      const status = route.querySelector('small');
      let caption = r.err;
      if (kind === 'assign') caption = '配置 ' + titles[r.first] + ' · 先预览，不调用';
      else if (kind === 'duty') caption = '修改 @' + r.addressed[0] + ' 的职责 · 本项目，下次调用生效';
      else if (kind === 'create') caption = '新建需求 · 先核对内容';
      else if (kind === 'block') caption = r.intent.error || r.err;
      else if (r.correction) caption = '保存为待复核经验';
      else if (!caption)
        caption =
          r.addressed.map((n) => '@' + n).join('、') +
          ' · ' +
          action +
          ' · ' +
          r.members.length +
          ' 次 / 余 ' +
          r.remaining +
          ' 次';
      if (status.textContent !== caption) status.textContent = caption;
      status.title = caption;
      route.classList.toggle('invalid', kind === 'block' || (chat && !!r.err));
      dispatch.hidden = !chat || !r.canRun || !!r.err;
      dispatch.title = '按本条指令启动' + (titles[r.first] || '') + '，确认后执行';
      for (const button of view.querySelectorAll('button:not(.target)')) {
        button.disabled =
          busy ||
          (pending && ['mention', 'more'].includes(button.dataset.command)) ||
          (button === dispatch && !r.message) ||
          (Boolean(button.dataset.engine) && (getData().remote || r.active)) ||
          ((button.dataset.engine || button === send) && (!input.value.trim() || !!pending));
      }
      input.readOnly = busy;
      view.setAttribute('aria-busy', String(busy));
    }
    function notice(text, error = false) {
      pending = null;
      result.classList.toggle('command-error', error);
      result.textContent = text;
    }
    function showMore(on) {
      more.hidden = !on;
      view.querySelector('[data-command=more]').setAttribute('aria-expanded', String(on));
    }
    function highlight() {
      for (const [i, b] of Array.from(targets.children).entries())
        b.setAttribute('aria-selected', String(i === index));
      const b = targets.children[index];
      if (b) {
        const choice = choices[index];
        onContacts(choice.member ? [choice.member] : peopleFor(getTask(), choice.role));
        input.setAttribute('aria-activedescendant', b.id);
        b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    // Reuse the outgoing chips for the exit animation. Keyboard routing changes immediately.
    function closeTargets() {
      if (targets.hidden) return;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches && targets.animate) {
        const offset = targets.scrollLeft;
        const ghost = document.createElement('div');
        ghost.className = 'departing';
        ghost.append(...targets.children);
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        ghost.querySelectorAll('button').forEach((button) => {
          button.removeAttribute('id');
          button.removeAttribute('role');
          button.removeAttribute('data-pick');
        });
        view.append(ghost);
        ghost.scrollLeft = offset;
        const exit = ghost.animate([{ opacity: 0.82 }, { opacity: 0, transform: 'translateY(6px)' }], {
          duration: 116,
          easing: 'ease-out',
        });
        exit.onfinish = exit.oncancel = () => ghost.remove();
      }
      targets.hidden = true;
    }
    function suggest(show = true) {
      range = show && !pending && mentionRange(input.value, input.selectionStart);
      const q = range && normalizeName(range.query);
      const selected = getSelected();
      const next = range
        ? known.options
            .filter((o) => normalizeName(o.label).includes(q))
            .sort(
              (a, b) =>
                Number(b.role === selected) - Number(a.role === selected) ||
                Number(normalizeName(b.label) === q) - Number(normalizeName(a.label) === q),
            )
        : [];
      const changed = next.length !== choices.length || next.some((item, i) => item !== choices[i]);
      choices = next;
      if (!choices.length) closeTargets();
      else {
        view.querySelector('.departing')?.remove();
        targets.hidden = false;
      }
      if (changed) {
        index = 0;
        targets.innerHTML = choices
          .map(
            (o, i) =>
              '<button type="button" role="option" class="target" id="to-' +
              i +
              '" data-pick="' +
              i +
              '">' +
              (o.member ? svg(o.member.split('.')[1], 17) : ic('nodes', 15)) +
              '<span>' +
              esc(o.label) +
              '</span><small>' +
              esc(o.kind) +
              '</small></button>',
          )
          .join('');
      }
      highlight();
      if (!targets.hidden) route.hidden = true;
      else reflect();
    }
    function resize() {
      input.style.height = 'auto';
      input.style.height = Math.max(24, input.scrollHeight) + 'px';
    }
    function edit() {
      if (input.value) drafts.set(key, input.value);
      else drafts.delete(key);
      showMore(false);
      hint.textContent = '';
      notice('');
      resize();
      reflect();
    }
    function insert(label, complete = true) {
      const pos = (complete && mentionRange(input.value, input.selectionStart)) || {
        start: input.selectionStart,
        end: input.selectionEnd,
      };
      const next = replaceMention(input.value, pos, label);
      input.value = next.text;
      input.focus();
      input.setSelectionRange(next.caret, next.caret);
      edit();
      suggest(false);
      if (!route.hidden) route.classList.add('just-picked');
    }
    route.addEventListener('animationend', (e) => {
      if (e.animationName === 'route-pulse') route.classList.remove('just-picked');
    });
    function update() {
      const changed = directory();
      if (changed && input.value && seen && !busy) {
        notice('团队配置已更新，请核对接收人。', true);
        suggest(false);
      }
      seen = stamp;
      reflect();
    }
    function clear() {
      drafts.delete(key);
      if (!current()) return;
      input.value = '';
      edit();
      suggest(false);
    }
    function confirm(body, summary, calls, title = '请确认以下变更') {
      pending = { body, text: input.value.trim() };
      showMore(false);
      result.innerHTML =
        '<div class="confirm-summary"><h4>' +
        esc(title) +
        '</h4><p>' +
        esc(summary) +
        '</p>' +
        '<div class="command-impact" data-calls="' +
        calls +
        '">' +
        ic(calls ? 'wave' : 'lock', 14) +
        '<span>' +
        (calls ? '确认后调用工具并占用项目额度。' : '不会调用工具。') +
        '</span></div></div>' +
        '<div class="command-confirm"><button type="button" class="ctrl" data-command="edit">继续修改</button>' +
        '<button type="button" class="ctrl cta" data-command="apply">' +
        esc(confirmButtonLabel(body, calls)) +
        '</button></div>';
      result.focus({ preventScroll: true });
      result.scrollTop = 0;
      reflect();
    }
    function listen() {
      input.focus();
      showMore(false);
      if (!hasNativeDictation()) {
        if (hint.textContent) hint.textContent = '';
        else window.teamDictationHelp();
        return;
      }
      try {
        window.webkit.messageHandlers.teamDictate.postMessage('start');
      } catch {
        window.teamDictationHelp();
      }
    }
    async function direct(r, run = false) {
      const text = input.value.trim(),
        t = getTask();
      if (!r.message) return notice('请在 @ 后写下指令。', true);
      if (Array.from(text).length > 900) return notice('给成员的消息最多 900 字。', true);
      if (r.err || !r.members.length) return notice(r.err || '请选择成员。', true);
      const address = { ...identity(t || getData().discussion), members: r.members, addressed: r.addressed };
      if (run) {
        if (!r.canRun) return notice('当前节点尚未就绪，请先查看前置步骤。', true);
        confirm(
          { ...address, op: 'run', step: r.first, directive: text },
          t.id +
            ' · ' +
            titles[r.first] +
            ' · ' +
            r.addressed.join('、') +
            ' · ' +
            r.members.length +
            ' 次调用\n' +
            text +
            (t.auto ? '\n本需求已开启自动领取，后续节点按流程继续。' : ''),
          true,
          '派发给选定成员',
        );
      } else await commit({ ...address, op: 'ask', text });
    }
    function valid(body) {
      return (
        body &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        typeof body.op === 'string' &&
        Object.hasOwn(operations, body.op) &&
        getData().writable !== false
      );
    }
    async function preview(tool) {
      const text = input.value.trim();
      if (!text || busy || pending || composing || !current()) return;
      if (Array.from(text).length > 1200) return notice('指令最多 1200 字，请精简后再试。', true);
      if (!sameTask()) return notice('当前项目或需求已切换，请重新输入。', true);
      if (tool && getData().remote) return notice('远程工作台已禁用按模型提炼，请使用规则解析。', true);
      if (tool && !available().includes(tool)) return notice('该模型不可用，请改用本机预览。', true);
      showMore(false);
      suggest(false);
      hint.textContent = '';
      const picked = recipients();
      const intent = picked.intent;
      if (intent.kind === 'block') return notice(intent.error || picked.err, true);
      if (intent.kind === 'duty') {
        const d = getData(),
          member = picked.members[0];
        if (!d.duties || d.remote) return notice('请在本机项目中修改个人职责。', true);
        if (Array.from(intent.duty).length > 600) return notice('个人职责最多 600 字。', true);
        const previous = d.duties[member] || '';
        return confirm(
          { op: 'duty', member, addressed: d.people[member], previous, duty: intent.duty },
          titles[picked.first] +
            ' · @' +
            d.people[member] +
            '\n' +
            (previous || '角色默认职责') +
            ' → ' +
            intent.duty +
            '\n仅此项目，下次调用时提供给该成员。已排队和运行中的调用不变。',
          false,
          '确认修改个人职责',
        );
      }
      if (picked.active && intent.kind === 'chat') {
        if (
          picked.correction &&
          !picked.unknown.length &&
          picked.first &&
          rememberAdvice(picked.first, picked.message)
        )
          return;
        return direct(picked);
      }
      const step = intent.step || getSelected() || 'lead';
      busy = true;
      reflect();
      notice(tool ? '正在用 ' + engines[tool] + ' 提炼…' : '正在本机解析…');

      try {
        const reply = await api({
          op: 'intent',
          text: intent.text || text,
          step,
          id: taskId,
          ...(tool ? { tool } : {}),
        });
        if (!current() || input.value.trim() !== text) return;
        if (!sameTask()) throw Error('当前项目或需求已切换，请重新预览。');
        if (intent.kind === 'assign' && reply.action === 'configure' && reply.step === step) {
          openNode(step);
          return clear();
        }
        if (intent.kind === 'assign' && (reply.body?.op !== 'assign' || reply.body.step !== step))
          return notice('请明确指定该节点的工具或模板，例如「@设计师 改用 Claude」。', true);
        if (intent.kind === 'create' && reply.body?.op !== 'create')
          return notice('请写明新需求的目标。', true);
        const mode = getData();
        if (mode.remote) {
          if (reply.action === 'role' || (reply.body?.op === 'assign' && (!mode.allowRun || !reply.body.id)))
            return notice('请在项目主机添加角色或修改默认设置。仅已获执行授权的邀请可调整当前需求。', true);
          if (reply.action === 'ask' && !mode.allowRun)
            return notice('此次邀请仅允许查看与登记需求。请主机重新授权后代问。', true);
        }
        if (['negative', 'forbid'].includes(reply.hold))
          return notice(reply.note || '没有执行操作。请说明要登记的具体需求。', true);
        const target = reply.step;
        const known = typeof target === 'string' && Object.hasOwn(titles, target);
        const hasText = typeof reply.text === 'string' && reply.text.trim();
        if (
          reply.action === 'apply' &&
          valid(reply.body) &&
          typeof reply.summary === 'string' &&
          reply.summary.trim()
        ) {
          const calls = willInvokeCall(reply.body);
          if (reply.body.op === 'assign' && reply.body.id) {
            const current = getTask(),
              key = reply.body.step;
            if (
              current?.done[key] ||
              current?.batch?.[key] ||
              current?.opinions[key] ||
              mode.runs?.some(
                (r) =>
                  r.task === current?.id &&
                  r.stage === key &&
                  ['queued', 'paused', 'running', 'reserved', 'unknown', 'stopping'].includes(r.status),
              )
            )
              return notice(
                mode.remote
                  ? '这个节点已开始工作，不能更改本次配置。'
                  : '该节点已开始工作。请在指令中指定“后续新需求”以修改默认配置。',
                true,
              );
          }
          return confirm(
            reply.body,
            reply.summary,
            calls,
            tool ? engines[tool] + ' · 请确认以下变更' : undefined,
          );
        }
        if (reply.action === 'ask' && known && hasText) {
          input.setSelectionRange(0, 0);
          insert(titles[target]);
          notice('已选收件人，核对后按发送。');
          return;
        }
        let navigate;
        if (reply.action === 'show' && known) navigate = () => focus(target);
        if (reply.action === 'configure' && known) navigate = () => openNode(target);
        if (reply.action === 'init') navigate = openSetup;
        if (reply.action === 'library') navigate = openLibrary;
        if (reply.action === 'role' && hasText) navigate = () => roleDraft(reply.text, reply.skill);
        if (!navigate) throw Error(reply.summary || '无法识别这条指令。');
        await navigate();
        clear();
      } catch (error) {
        if (current()) notice(error.message || '无法预览', true);
      } finally {
        busy = false;
        reflect();
      }
    }

    async function commit(body) {
      if (busy || !current()) return;
      busy = true;
      notice(body.op === 'ask' ? '正在转交给超级节点…' : '正在提交…');
      reflect();
      try {
        const oldMessages = new Set((getTask() || getData().discussion).messages.map((m) => m.id));
        await submit(body, { inline: true });
        if (body.op === 'ask' && sameTask()) {
          const rows = (getTask() || getData().discussion).messages.filter(
            (m) => !oldMessages.has(m.id) && m.question === body.text && body.members.includes(m.member),
          );
          if (rows.length)
            follow.set(
              key,
              rows.map((m) => m.id),
            );
        }
        clear();
      } catch (error) {
        if (current()) notice(error.message || '提交失败，请核对后重试。', true);
      } finally {
        busy = false;
        reflect();
      }
    }
    function apply() {
      if (!pending || busy || !current()) return;
      const { body, text } = pending;
      if (text !== input.value.trim() || !valid(body)) {
        notice('内容已变化，请重新预览。', true);
        reflect();
        return;
      }
      return commit(body);
    }
    input.oninput = (event) => {
      edit();
      suggest(!composing && !event.isComposing);
    };
    // Composition events need actual listeners in Chromium/WebKit. On Safari
    // the keydown committing a candidate may even follow compositionend.
    let committedAt = -Infinity;
    input.addEventListener('compositionstart', () => {
      composing = true;
      suggest(false);
    });
    input.addEventListener('compositionend', (event) => {
      composing = false;
      if (event.isTrusted) committedAt = event.timeStamp;
      suggest();
    });
    input.onclick = () => suggest();
    input.onkeydown = (e) => {
      if (e.isComposing || composing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat || busy || pending || e.timeStamp - committedAt < 40) return;
        if (!targets.hidden) insert(choices[index].label);
        else if (!send.disabled) preview();
        return;
      }
      if (e.key === 'Escape') {
        if (!targets.hidden) suggest(false);
        else if (!more.hidden) showMore(false);
        else {
          hint.textContent = '';
          notice('');
          reflect();
        }
        return;
      }
      if (!targets.hidden) {
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
          e.preventDefault();
          index = (index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
          highlight();
          return;
        }
      }
    };
    view.onclick = (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled || busy) return;
      const { example, command, engine, pick } = button.dataset;
      if (pick != null) return insert(choices[Number(pick)].label);
      if (command === 'mention') {
        if (!targets.hidden) {
          suggest(false);
          input.focus();
          return;
        }
        input.focus();
        const start = input.selectionStart;
        if (!mentionRange(input.value, start))
          input.setRangeText(
            (start && !/\s$/u.test(input.value.slice(0, start)) ? ' ' : '') + '@',
            start,
            input.selectionEnd,
            'end',
          );
        edit();
        suggest();
        return;
      }
      suggest(false);
      if (command === 'dismiss') {
        follow.delete(key);
        latest();
        return;
      }
      if (button === mic) return listen();
      if (command === 'more') {
        showMore(more.hidden);
        latest();
        return;
      }
      if (example != null) {
        input.value = shownExamples[Number(example)][1];
        edit();
        input.focus();
        return;
      }
      if (command === 'edit') {
        notice('');
        reflect();
        input.focus();
      } else if (command === 'apply') apply();
      else if (command === 'dispatch') direct(recipients(), true);
      else if (command === 'preview' || engine) preview(engine);
    };
    // Only stage text. Never interrupt a draft, composition or unconfirmed command.
    function importSuggestion(text) {
      if (!current() || busy || pending || composing || input.value || getData().remote) return false;
      input.value = text;
      edit();
      return true;
    }
    mounted = { signature, key, input, update, insert, listen, importSuggestion };
    update();
    resize();
    if (cursor != null) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(cursor, cursor);
    }
  }
  function openCommand(k, dictate = false) {
    syncCommand();
    if (dock.hidden) return;
    if (dictate) return mounted.listen();
    if (k && !mounted.input.readOnly) mounted.insert(getData().people[k] || titles[k], false);
    else mounted.input.focus();
  }
  return { openCommand, syncCommand, importSuggestion: (text) => mounted?.importSuggestion(text) };
}
