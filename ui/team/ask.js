import { answerQuestion } from './ask-data.js';

const prompts = ['查看项目队列', '查看当前分工', '列出验收缺口'];
const shortcut = '[data-act="ask-panel"]';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Separate, memory-only conversations. No command/API capability is passed to the query adapter.
export function createAsk({ root, context, modal, ic, esc, openBox, localOwner, importSuggestion }) {
  const find = (s) => root.querySelector(s);
  const sessions = new Map();
  let current,
    scope,
    pinned = false,
    composing = false,
    committed = -Infinity;
  let anchor, popup, hideTimer;
  const button = (action, icon, label, attrs = '') =>
    `<button type="button" data-ask="${action}" aria-label="${label}" title="${label}" ${attrs}>${ic(icon, 15)}</button>`;
  const lines = (s) => esc(s).replaceAll('\n', '<br>');
  const shortcuts = prompts
    .map(
      (v, j) =>
        `<button type="button" class="lightRow" data-ask="prompt" data-index="${j}">${ic(['wave', 'branch', 'check'][j], 15)}<span>${v}</span>${ic('route', 15)}</button>`,
    )
    .join('');
  root.innerHTML = `<div class="askTop"><b>随手问</b>
    <button class="askScope" data-ask="scope" aria-controls="ask-scope" aria-expanded="false"><span></span>${ic('down', 12)}</button>
    <span class="askSafety" title="仅读取工作台数据，不调用模型或执行任务">只读</span>
    ${button('pin', 'pin', '固定浮窗', 'aria-pressed="false"')}${button('close', 'minus', '收起随手问 · Esc')}</div>
    <div class="askInfo" id="ask-scope" hidden></div>
    <div class="askAnswers" role="log" aria-label="随手问记录" aria-live="polite"></div>
    <div class="askTools" id="ask-actions" hidden></div>
    <div class="moreAsk" id="ask-prompts" hidden>${shortcuts}</div>
    <form class="askInput">
      ${button('more', 'plus', '快捷提问', 'aria-expanded="false" aria-controls="ask-prompts" hidden')}
      <textarea rows="1" maxlength="640" placeholder="问点什么…" aria-label="随手问问题" title="回车提问，Shift + 回车换行"></textarea>
      <button type="submit" aria-label="提问" title="提问 · 回车" disabled>${ic('send', 15)}</button>
    </form>`;

  const log = find('.askAnswers'),
    input = find('textarea'),
    more = find('[data-ask=more]');
  const visible = () => !root.hidden && !root.inert;
  const key = ({ data, task }) => JSON.stringify([data.project, task?.id, task?.rev]);
  const trigger = () => `<button type="button" class="icon" data-act="ask-panel" aria-label="随手问"
    aria-controls="team-ask" aria-expanded="${visible()}" title="随手问 · ⌘⇧J">${ic('ask', 19)}</button>`;

  function position() {
    if (!visible()) return;
    const top = document.querySelector('#top').getBoundingClientRect();
    root.style.setProperty('--ask-top', Math.max(8, top.bottom - 5) + 'px');
    root.style.right =
      innerWidth >= 1201 ? Math.max(8, innerWidth - lens.getBoundingClientRect().right) + 'px' : '8px';
  }
  // Let the inspector scroll below the floating card without resizing the graph.
  const lens = document.querySelector('#lens');
  new ResizeObserver(([entry]) => {
    lens.style.setProperty('--ask-space', entry.borderBoxSize[0].blockSize + 4 + 'px');
  }).observe(root);
  new ResizeObserver(position).observe(document.querySelector('#top'));
  window.addEventListener('resize', position);
  function dismiss(restore = false) {
    if (!popup) return;
    popup.hidden = true;
    anchor.setAttribute('aria-expanded', 'false');
    if (restore) anchor.focus({ preventScroll: true });
    anchor = popup = null;
  }
  function reveal(b, panel) {
    const wasOpen = anchor === b;
    dismiss();
    if (wasOpen) return;
    anchor = b;
    popup = panel;
    b.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    if (panel.matches('.askTools')) {
      const rect = b.getBoundingClientRect(),
        top = root.getBoundingClientRect().top;
      const y = rect.bottom - top + 3;
      panel.style.top =
        Math.max(
          6,
          y + panel.offsetHeight < root.clientHeight - 6 ? y : rect.top - top - panel.offsetHeight - 3,
        ) + 'px';
    }
    panel.querySelector('button')?.focus({ preventScroll: true });
  }
  function resize() {
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
    find('[type=submit]').disabled = !input.value.trim();
  }
  function labelScope(ctx) {
    const label = current.detached
      ? ctx.data.project
      : ctx.data.people?.[current.member] || ctx.titles[current.role] || ctx.task?.title || ctx.data.project;
    find('.askScope span').textContent = label;
    find('.askScope').title = ctx.data.project + (ctx.task ? ' · ' + ctx.task.title : '');
  }
  // Polling rebuilds the toolbar, not the floating view. Leave drafts, focus and scroll intact.
  function sync() {
    const ctx = context();
    if (!ctx.data) return;
    const next = key(ctx);
    const changed = next !== scope;
    if (changed) {
      dismiss();
      scope = next;
      if (!sessions.has(scope))
        sessions.set(scope, { items: [], text: '', notes: [], role: ctx.role, member: ctx.member });
      current = sessions.get(scope);
      composing = false;
    }
    if (!visible()) return;
    if (!current.text && !current.detached && (current.role !== ctx.role || current.member !== ctx.member)) {
      dismiss();
      current.role = ctx.role;
      current.member = ctx.member;
    }
    labelScope(ctx);
    if (changed) restore();
  }
  function restore() {
    input.value = current.text;
    resize();
    render();
  }
  function close(restoreFocus = true) {
    dismiss();
    composing = false;
    root.inert = true;
    root.classList.add('sleep');
    document.querySelector(shortcut)?.setAttribute('aria-expanded', 'false');
    hideTimer = setTimeout(
      () => {
        root.hidden = true;
      },
      reduced() ? 0 : 170,
    );
    if (restoreFocus) document.querySelector(shortcut)?.focus({ preventScroll: true });
  }
  function toggle() {
    if (visible()) return close();
    if (!context().data || modal.open) return;
    clearTimeout(hideTimer);
    root.hidden = root.inert = false;
    sync();
    restore();
    position();
    document.querySelector(shortcut)?.setAttribute('aria-expanded', 'true');
    void root.offsetWidth;
    root.classList.remove('sleep');
    input.focus({ preventScroll: true });
  }
  const status = (s) =>
    `<span class="askStatus" data-live="${/执行中|进行中|并行中|统筹中/.test(s)}">${esc(s)}</span>`;
  function turn(v, j) {
    const title =
      esc(v.title) + (v.state ? status(v.state) : v.count ? '<small>' + esc(v.count) + '</small>' : '');
    const rows = v.rows
      ?.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${status(value)}</dd></div>`)
      .join('');
    return `<article><div class="askQ">${lines(v.q)}</div>
      <div class="askHead"><b>${title}</b>${button('actions', 'wait', '回答操作', `aria-expanded="false" aria-controls="ask-actions" data-index="${j}"`)}</div>
      ${rows ? '<dl>' + rows + '</dl>' : ''}${v.body ? '<p>' + lines(v.body) + '</p>' : ''}</article>`;
  }
  function render(added = false) {
    dismiss();
    const { items, notes } = current,
      n = items.length;
    root.classList.toggle('hasTurns', !!n);
    more.hidden = !n;
    const past = n === 2 ? items[0].q : `之前的 ${n - 1} 轮对话`;
    log.innerHTML =
      (n > 1
        ? `<button type="button" class="askHistory" data-ask="history" aria-expanded="false" aria-controls="ask-previous">${ic('clock', 14)}<span>${esc(past)}</span>${ic('down', 12)}</button><div class="askPrevious" id="ask-previous" hidden></div>`
        : '') +
      (n ? turn(items[n - 1], n - 1) : `<div class="askList">${shortcuts}</div>`) +
      (notes.length
        ? `<button type="button" class="askSaved" data-ask="drafts">${ic('copy', 14)}已存草稿 ${notes.length}</button>`
        : '');
    if (added) log.querySelector('article').classList.add('new-turn');
    log.scrollTop = 0;
  }
  function history(b) {
    const prev = find('.askPrevious'),
      before = root.offsetHeight;
    if (!prev.hasChildNodes()) prev.innerHTML = current.items.slice(0, -1).map(turn).join('');
    prev.hidden = !prev.hidden;
    b.setAttribute('aria-expanded', String(!prev.hidden));
    b.querySelector('span').textContent = !prev.hidden
      ? '收起历史对话'
      : current.items.length === 2
        ? current.items[0].q
        : `之前的 ${current.items.length - 1} 轮对话`;
    log.scrollTop = 0;
    if (!reduced() && before !== root.offsetHeight)
      root.animate([{ height: before + 'px' }, { height: root.offsetHeight + 'px' }], {
        duration: 150,
        easing: 'ease-out',
      });
  }
  function ask(q) {
    const ctx = context();
    if (!q || !ctx.data || key(ctx) !== scope) return;
    const response = answerQuestion(q, { ...ctx, role: current.role, member: current.member });
    current.items.push({ ...response, q });
    if (current.items.length > 24) current.items.shift();
    render(true);
    input.focus({ preventScroll: true });
  }
  function scopeMenu(b) {
    const ctx = context(),
      pane = find('.askInfo');
    pane.innerHTML =
      `<small>${esc(ctx.data.project)}</small>${ctx.task ? '<b>' + esc(ctx.task.title) + '</b>' : ''}` +
      `<button type="button" data-ask="attach">${ic(current.detached ? 'plus' : 'close', 14)}${current.detached ? '关联' + esc(ctx.titles[ctx.role] || '当前进展') : '取消关联' + esc(find('.askScope span').textContent)}</button>`;
    reveal(b, pane);
  }
  function actions(b, v, j) {
    const pane = find('.askTools');
    pane.innerHTML =
      `<small>${esc(v.source)}</small>` +
      (v.can && localOwner()
        ? `<button data-ask="handoff" data-index="${j}">${ic('route', 15)}交给超级节点</button>`
        : '') +
      `<button data-ask="save" data-index="${j}">${ic('copy', 15)}存为草稿</button>`;
    reveal(b, pane);
  }
  const summary = (v) =>
    [v.title + (v.state ? ' · ' + v.state : ''), v.rows?.map((r) => r.join('　')).join('\n'), v.body]
      .filter(Boolean)
      .join('\n');
  function drafts() {
    const session = current;
    openBox(
      '随手问草稿',
      '<p>仅保留在当前窗口，关闭项目后清空。</p>' +
        session.notes
          .map(
            (v, j) =>
              `<div class="info"><b>${esc(v.q)}</b><p>${lines(summary(v))}</p>
        <button class="ctrl text" data-remove="${j}">移除草稿</button></div>`,
          )
          .join(''),
    );
    for (const b of modal.querySelectorAll('[data-remove]'))
      b.onclick = () => {
        session.notes.splice(+b.dataset.remove, 1);
        if (current === session) render();
        if (current === session && session.notes.length) drafts();
        else modal.close();
      };
  }
  function handoff(v) {
    if (!v.can || !localOwner()) return;
    const session = current,
      text = summary(v);
    openBox(
      '交给超级节点',
      `<div class="info">${lines(text)}</div><p>仅填入当前需求的主对话草稿，不会发送或执行。已有输入会保留。</p>`,
      '确认填入',
      () => {
        if (!localOwner() || session !== current || key(context()) !== scope)
          throw Error('当前需求或权限已改变，请重新核对。');
        if (!importSuggestion(text))
          throw Error('主对话已有草稿或正在处理指令，请先处理，也可取消后选「存为草稿」。');
        modal.close();
        close(false);
        document.querySelector('#dock textarea')?.focus();
      },
    );
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ask]');
    if (!b) return;
    const { ask: op, index } = b.dataset;
    const v = current.items[index];
    if (op === 'pin') {
      pinned = !pinned;
      b.setAttribute('aria-pressed', String(pinned));
      b.title = pinned ? '取消固定' : '固定浮窗';
      b.setAttribute('aria-label', b.title);
    }
    if (op === 'close') close();
    if (op === 'scope') scopeMenu(b);
    if (op === 'attach') {
      current.detached = !current.detached;
      current.role = current.detached ? '' : context().role;
      current.member = current.detached ? '' : context().member;
      dismiss(true);
      labelScope(context());
    }
    if (op === 'history') history(b);
    if (op === 'more') reveal(b, find('.moreAsk'));
    if (op === 'prompt') ask(prompts[index]);
    if (op === 'actions') actions(b, v, index);
    if (op === 'save') {
      if (!current.notes.includes(v)) current.notes.push(v);
      render();
      find('.askSaved').focus({ preventScroll: true });
    }
    if (op === 'drafts') drafts();
    if (op === 'handoff') {
      dismiss(true);
      handoff(v);
    }
  });
  input.oninput = () => {
    current.text = input.value;
    resize();
  };
  input.addEventListener('compositionstart', () => (composing = true));
  input.addEventListener('compositionend', (e) => {
    composing = false;
    committed = e.timeStamp;
  });
  input.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || composing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat && e.timeStamp - committed > 45) input.form.requestSubmit();
  };
  input.form.onsubmit = (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || composing) return;
    input.value = current.text = '';
    resize();
    ask(q);
  };
  document.addEventListener('keydown', (e) => {
    if (modal.open || e.isComposing || e.keyCode === 229 || composing) return;
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyJ') {
      e.preventDefault();
      if (!e.repeat) toggle();
    } else if (visible() && e.key === 'Escape') {
      e.preventDefault();
      if (popup) dismiss(true);
      else close();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!visible() || modal.open) return;
    if (popup && !popup.contains(e.target) && !anchor.contains(e.target)) dismiss();
    if (!pinned && !root.contains(e.target) && !e.target.closest(shortcut)) close(false);
  });
  return { sync, trigger, toggle };
}
