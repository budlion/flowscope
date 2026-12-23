const examples = [
  ['plus', '创建需求，支持深色模式并开始执行'],
  ['group', '给界面开发配置 iOS 开发者，用 Claude 和 Antigravity 并行'],
  ['inspect', '查看测试进度'],
  ['team', '在发布前加一位安全审查员，负责检查依赖'],
  ['checkCircle', '初始化项目'],
  ['wait', '暂停自动执行'],
  ['chat', '@设计师 以后优先用系统控件'],
];
const engines = { claude: 'Claude Code', agy: 'Antigravity' };
const operations = { create: '确认创建', auto: '确认调整', assign: '确认配置', run: '确认启动' };
const microphone = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
  <rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4"/>
</svg>`;

export function createCommand({
  api,
  openBox,
  modal,
  esc,
  ic,
  getData,
  getTask,
  submit,
  focus,
  openSetup,
  openLibrary,
  roleDraft,
  ask,
  titles,
}) {
  function available() {
    const { remote, preview, execute, remaining, available, writable } = getData();
    if (remote || preview === 'sample' || !execute || !(remaining > 0) || writable === false) return [];
    return Object.keys(engines).filter((tool) => available?.includes(tool));
  }

  // Native WebKit can call this after a trusted click when the system menu
  // is unavailable. Resolve the active sheet each time, never a previous draft.
  window.teamDictationHelp = () => {
    const hint = modal.querySelector('.command-dictation');
    if (!modal.open || !hint) return;
    hint.textContent = '请使用系统听写快捷键。Mac 可在「系统设置 → 键盘 → 听写」中查看或设置。';
  };

  function openCommand(k, dictate = false) {
    const project = getData().project;
    const taskId = getTask()?.id ?? null;
    const step = Object.hasOwn(titles, k) ? k : 'lead';
    const tools = available();
    openBox(
      '快捷对话',
      `<div class="command-window">
      <div class="command-editor">
        <textarea name="command" autofocus rows="2" aria-label="给超级节点的指令"
          placeholder="告诉超级节点，你想完成什么？"></textarea>
        <button type="button" data-team-dictate aria-label="开始系统听写" title="开始系统听写">${microphone}</button>
      </div>
      <small class="command-dictation" role="status"></small>
      <div class="command-bar">
        <small>${ic('nodes', 15)}<span>${esc(titles[step])} · 本机解析</span></small>
        <button type="button" class="ctrl cta" data-command="preview" aria-keyshortcuts="Meta+Enter Control+Enter" disabled>
          预览<kbd>⌘ ↵</kbd>
        </button>
      </div>
      <div class="command-result" role="status" tabindex="-1"></div>
      <details class="command-model">
        <summary>${ic('wave', 16)}用模型解析一次${ic('next', 14)}</summary>
        ${
          tools.length
            ? `<small>发送本条指令、角色名与技能名称，消耗 1 次调用。变更仍需确认。</small>
        <div class="command-engines">
          ${tools
            .map(
              (tool) => `<button type="button" class="ctrl" data-engine="${tool}" disabled>
            ${engines[tool]} · 1 次</button>`,
            )
            .join('')}
        </div>`
            : '<small>请在本机项目开启工具调用并保留可用额度。示例和远程工作台仅支持规则解析。</small>'
        }
      </details>
      <div class="command-examples">
        <h4>试试这样说</h4>
        ${examples
          .map(
            ([icon, text], i) => `<button type="button" data-example="${i}">${ic(icon, 16)}
          <span>${esc(text)}</span>${ic('next', 14)}</button>`,
          )
          .join('')}
      </div>
    </div>`,
    );
    const view = modal.querySelector('.command-window');
    const input = view.querySelector('textarea');
    const mic = view.querySelector('[data-team-dictate]');
    const hint = view.querySelector('.command-dictation');
    const result = view.querySelector('.command-result');
    const models = view.querySelector('.command-model');
    const current = () => modal.open && modal.contains(view);
    const sameTask = () => getData().project === project && (getTask()?.id ?? null) === taskId;
    let busy = false,
      pending = null;

    function reflect() {
      for (const button of view.querySelectorAll('button')) {
        button.disabled =
          busy || ((button.dataset.engine || button.dataset.command === 'preview') && !input.value.trim());
      }
      input.readOnly = busy;
      view.setAttribute('aria-busy', String(busy));
    }
    function notice(text, error = false) {
      pending = null;
      result.classList.toggle('command-error', error);
      result.textContent = text;
    }
    function listen() {
      input.focus();
      hint.textContent = '';
      try {
        const bridge = window.webkit?.messageHandlers?.teamDictate;
        if (typeof bridge?.postMessage === 'function') bridge.postMessage('start');
        else window.teamDictationHelp?.();
      } catch {
        window.teamDictationHelp?.();
      }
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
      if (!text || busy || !current()) return;
      if (Array.from(text).length > 1200) return notice('指令最多 1200 字，请精简后再试。', true);
      if (!sameTask()) return notice('当前项目或需求已切换，请重新打开快捷对话。', true);
      if (tool && !available().includes(tool)) return notice('该模型不可用，请改用本机预览。', true);
      busy = true;
      reflect();
      notice(tool ? '正在用 ' + engines[tool] + ' 解析…' : '正在本机解析…');
      let navigating = false;
      try {
        const reply = await api({ op: 'intent', text, step, id: taskId, ...(tool ? { tool } : {}) });
        if (!current() || input.value.trim() !== text) return;
        if (!sameTask()) throw Error('当前项目或需求已切换，请重新预览。');
        const target = reply.step;
        const known = typeof target === 'string' && Object.hasOwn(titles, target);
        const hasText = typeof reply.text === 'string' && reply.text.trim();
        if (
          reply.action === 'apply' &&
          valid(reply.body) &&
          typeof reply.summary === 'string' &&
          reply.summary.trim()
        ) {
          pending = { body: reply.body, text };
          models.open = false;
          result.innerHTML = `<h4>${tool ? engines[tool] : '本机解析'} · 请确认以下变更</h4><p>${esc(reply.summary)}</p>
            <div class="command-confirm">
              <button type="button" class="ctrl" data-command="edit">继续修改</button>
              <button type="button" class="ctrl cta" data-command="apply">${operations[reply.body.op]}</button>
            </div>`;
          result.focus({ preventScroll: true });
          result.scrollIntoView({ block: 'nearest' });
          return;
        }
        let navigate;
        if (reply.action === 'show' && known) navigate = () => focus(target);
        if (reply.action === 'init') navigate = openSetup;
        if (reply.action === 'library') navigate = openLibrary;
        if (reply.action === 'role' && hasText) navigate = () => roleDraft(reply.text, reply.skill);
        if (reply.action === 'ask' && known && hasText) navigate = () => ask(target, reply.text);
        if (!navigate) throw Error(reply.summary || '无法识别这条指令。请参考示例修改后再试。');
        navigating = true;
        modal.close();
        await navigate();
      } catch (error) {
        if (navigating && !modal.open && modal.contains(view)) modal.showModal();
        if (current()) {
          notice(error.message || '解析失败，请稍后重试。', true);
          input.focus({ preventScroll: true });
        }
      } finally {
        busy = false;
        reflect();
      }
    }
    async function apply() {
      if (busy || !current() || !pending) return;
      const { body, text } = pending;
      if (!sameTask() || text !== input.value.trim() || !valid(body))
        return notice('内容已变化，请重新预览。', true);
      busy = true;
      notice('正在提交已确认的变更…');
      reflect();
      const close = modal.querySelector('[data-act=close]');
      const hold = (event) => event.preventDefault();
      if (close) close.disabled = true;
      modal.addEventListener('cancel', hold);
      try {
        await submit(body);
        if (current()) modal.close();
      } catch (error) {
        if (!modal.open && modal.contains(view)) modal.showModal();
        if (current()) notice(error.message || '提交失败，请先核对状态再重新预览。', true);
      } finally {
        modal.removeEventListener('cancel', hold);
        if (close) close.disabled = false;
        busy = false;
        reflect();
      }
    }
    input.oninput = () => {
      notice('');
      reflect();
    };
    input.onkeydown = (event) => {
      if (event.isComposing || event.repeat || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey))
        return;
      event.preventDefault();
      preview();
    };
    view.onclick = (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled || busy) return;
      if (button === mic) return listen();
      const { example, command, engine } = button.dataset;
      if (example != null) {
        input.value = examples[Number(example)][1];
        input.oninput();
        input.focus();
        return;
      }
      if (command === 'edit') {
        notice('');
        input.focus();
      } else if (command === 'apply') apply();
      else if (command === 'preview' || engine) preview(engine);
    };
    reflect();
    if (dictate) listen();
  }
  return { openCommand };
}
