const engines = { claude: 'Claude Code', agy: 'Antigravity' };
const limit = 160;
const size = (text) => Array.from(text).length;

// Strip conversational scaffolding, retaining conditions, exceptions and negation.
function localDraft(text) {
  return text
    .trim()
    .replace(/^(?:请记住|请记录|请注意|记住这一点|我的纠正)[，,：:]\s*/, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
}

export function createLearning({ api, openBox, modal, esc, ic, getData, getTask, refresh, titles }) {
  const records = (k) => (getData().learning || []).filter((entry) => entry.role === k);
  const writable = () => !getData().remote && getData().writable === true;
  const toolReady = (tool) => {
    const data = getData();
    return (
      Object.hasOwn(engines, tool) &&
      data.execute &&
      data.remaining > 0 &&
      data.preview !== 'sample' &&
      data.available?.includes(tool)
    );
  };
  const when = (stamp) =>
    new Date(stamp * 1000).toLocaleString('zh-CN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  function learningRow(k) {
    const all = records(k);
    const pending = all.filter((x) => x.status === 'pending').length;
    const summary = [pending && pending + ' 待复核', all.length - pending && all.length - pending + ' 已采用']
      .filter(Boolean)
      .join(' · ');
    return `<button type="button" class="learning-row" data-act="learning:${esc(k)}">
      ${ic('memory', 16)}角色经验<small>${summary || (writable() ? '补充经验' : '暂无记录')}</small>${ic('next', 13)}
    </button>`;
  }

  function openLearning(k, optionalText = '') {
    const project = getData().project;
    const source = getTask()?.id || '@team';
    openBox(
      (titles[k] || '当前角色') + ' · 角色经验',
      `<div class="role-learning">
      <div class="learning-content"></div><div class="learning-feedback" tabindex="-1" role="status"></div>
    </div>`,
    );
    const pane = modal.querySelector('.role-learning');
    const body = pane.querySelector('.learning-content');
    const feedback = pane.querySelector('.learning-feedback');
    const alive = () => modal.open && modal.contains(pane) && project === getData().project;
    let busy = false;
    const button = (op, text, cls = '') =>
      `<button type="button" data-learn="${op}" class="ctrl ${cls}">${text}</button>`;
    function entry(item, latest) {
      const pending = item.status === 'pending';
      const source = item.source === '@team' ? '团队工作台' : item.source;
      return `<section class="learning-entry" data-entry="${esc(item.id)}">
        <div class="learning-source"><span>${esc(source)}</span><time>${esc(when(item.created))}</time></div>
        <p>${esc(item.text)}</p>
        ${
          writable()
            ? `<div class="learning-actions">
          ${button('delete', '删除', 'text')}
          ${item === latest ? button('draft', '重新提炼', 'text') : ''}
          ${pending ? button('approve', '确认采用') : ''}
        </div>`
            : ''
        }
      </section>`;
    }
    function syncEngine() {
      const summary = body.querySelector('.learning-engine-name');
      if (!summary) return;
      const engine = getData().engines?.[k] || '';
      summary.textContent = engines[engine] || '仅本机';
      for (const control of body.querySelectorAll('[data-learn^="engine-"]')) {
        const tool = control.dataset.learn.slice(7);
        control.setAttribute('aria-pressed', String(tool === engine));
        control.disabled = !!tool && tool !== engine && !toolReady(tool);
      }
    }
    function draw(message = '') {
      const items = records(k).sort((a, b) => b.created - a.created);
      const pending = items.filter((x) => x.status === 'pending');
      const approved = items.filter((x) => x.status === 'approved');
      const engine = getData().engines?.[k] || '';
      const choices = Object.keys(engines).filter((tool) => toolReady(tool) || tool === engine);
      body.innerHTML = `
        <div class="learning-intro">
          <small>${ic('lock', 14)}${writable() ? '确认后只用于此项目中该角色的后续请求。' : '只读预览，经验由本机项目管理。'}</small>
          ${writable() ? button('new', '补充经验') : ''}
        </div>
        ${
          writable()
            ? `<details class="learning-sidecar">
          <summary>自动提炼方式<span class="learning-engine-name"></span></summary>
          <p>本机从单个角色的代问和返工意见中提取纠正，需复核后才生效。派工时采用该角色最近五条已确认经验。</p>
          ${
            choices.length
              ? `<small>仅本次会话。选择模型后，新纠正会交给它提炼，每次消耗一次调用。忙碌或失败时保留本机提取。切换不会撤回已发出的请求。</small>
          <div class="learning-engines" role="group" aria-label="自动提炼方式">
            ${button('engine-', '仅本机')}
            ${choices.map((tool) => button('engine-' + tool, engines[tool])).join('')}
          </div><small class="learning-engine-status" role="status"></small>`
              : '<small>项目开启调用后可选模型辅助。</small>'
          }
        </details>`
            : ''
        }
        ${
          pending.length
            ? `<h4>待复核 · ${pending.length}</h4>
          <div class="learning-group">${pending.map((x) => entry(x, pending[0])).join('')}</div>`
            : ''
        }
        ${
          approved.length
            ? `<h4>已采用 · ${approved.length}</h4>
          <div class="learning-group">${approved.map((x) => entry(x)).join('')}</div>`
            : ''
        }
        ${!items.length ? '<p>还没有角色经验。可以记录这个角色下次需要遵循的具体做法。</p>' : ''}`;
      syncEngine();
      feedback.textContent = message;
    }
    function draft(item) {
      body.innerHTML = `
        <h3>重新提炼</h3>
        <div class="learning-original"><small>仅使用这条待复核经验</small><p>${esc(item.text)}</p></div>
        <label>提炼方式<select name="refineTool">
          <option value="local">本机规则 · 不调用模型</option>
          ${Object.entries(engines)
            .map(
              ([tool, name]) =>
                `<option value="${tool}" ${toolReady(tool) ? '' : 'disabled'}>${name} · ${toolReady(tool) ? '1 次调用' : '当前不可用'}</option>`,
            )
            .join('')}
        </select></label>
        <small class="learning-billing"></small>
        <div class="learning-actions" data-entry="${esc(item.id)}">
          ${button('back', '取消')}${button('preview', '预览提炼结果', 'cta')}
        </div>`;
      const select = body.querySelector('select');
      select.onchange = () => {
        const name = engines[select.value];
        body.querySelector('.learning-billing').textContent = name
          ? '点击预览将把上述一条经验发送给 ' + name + '，消耗 1 次调用。不会读取其他会话。'
          : '仅整理称谓和空白。预览后可继续编辑。';
      };
      select.onchange();
      select.focus();
    }
    function edit(text = '', refined = false) {
      body.innerHTML = `
        <label>${refined ? '提炼结果' : '补充经验'}<textarea name="experience" rows="5" autofocus
          placeholder="例如，调整导航后，在窄窗口验证主操作是否仍然可见。">${esc(text)}</textarea></label>
        <div class="learning-source"><span>${refined ? '另存为待复核经验，原记录保留。' : '先保存为待复核经验，确认采用后才生效。'}</span>
          <output aria-live="polite"></output></div>
        <div class="learning-actions">${button('back', '取消')}${button('save', '保存待复核', 'cta')}</div>`;
      const field = body.querySelector('textarea');
      field.oninput = () => {
        const count = size(field.value.trim());
        body.querySelector('output').textContent = count + ' / ' + limit;
        field.setAttribute('aria-invalid', String(count > limit));
        body.querySelector('[data-learn=save]').disabled = !count || count > limit;
      };
      field.oninput();
      field.focus();
    }

    async function request(payload) {
      if (!writable() || !alive()) return;
      const engineStatus = payload.op === 'learnEngine' && body.querySelector('.learning-engine-status');
      const controls = [...body.querySelectorAll('button:enabled,textarea,select')];
      busy = true;
      for (const control of controls) control.disabled = true;
      (engineStatus || feedback).textContent = payload.op === 'learnModel' ? '正在提炼…' : '正在保存…';
      let accepted = false;
      try {
        const result = await api({ ...payload, request: crypto.randomUUID() });
        accepted = true;
        if (getData().project !== project) return;
        await refresh(true);
        if (!alive()) return;
        if (!writable()) return draw('当前仅可查看。');
        if (engineStatus) {
          engineStatus.textContent = '已更新自动提炼方式。';
          return;
        }
        feedback.textContent = '';
        if (payload.op === 'learnModel') {
          if (!result?.text?.trim()) {
            feedback.textContent = '没有可预览的提炼结果，请改用本机规则。';
            return;
          }
          edit(result.text, true);
        } else {
          draw(
            payload.op === 'learn'
              ? '已保存，等待复核。'
              : payload.action === 'approve'
                ? '已采用，将用于后续请求。'
                : '已删除，历史记录保持不变。',
          );
          feedback.focus();
        }
      } catch (error) {
        if (!alive()) return;
        if (accepted) {
          body.replaceChildren();
          feedback.textContent = '操作已完成，但列表刷新失败。请稍后重新打开角色经验，避免重复提交。';
        } else if (engineStatus) {
          engineStatus.textContent = error.message || '操作失败，请稍后重试。';
          return;
        } else feedback.textContent = error.message || '操作失败，请稍后重试。';
        feedback.focus();
      } finally {
        busy = false;
        for (const control of controls) control.disabled = false;
        if (alive() && engineStatus && body.contains(engineStatus)) {
          syncEngine();
          const active = modal.ownerDocument.activeElement;
          if (!modal.contains(active) || active === modal)
            body.querySelector('.learning-engines [aria-pressed="true"]')?.focus({ preventScroll: true });
        }
      }
    }

    pane.addEventListener('click', (event) => {
      const target = event.target.closest('[data-learn]');
      if (!target || !alive() || busy || !writable()) return;
      feedback.textContent = '';
      const op = target.dataset.learn;
      if (op.startsWith('engine-')) {
        if (target.getAttribute('aria-pressed') === 'true') return;
        return request({ op: 'learnEngine', role: k, tool: op.slice(7) });
      }
      if (op === 'new') return edit();
      if (op === 'back') {
        draw();
        body.querySelector('button')?.focus();
        return;
      }
      if (op === 'save') {
        const text = body.querySelector('textarea').value.trim();
        if (!text || size(text) > limit) return;
        return request({ op: 'learn', role: k, text, source });
      }
      const key = target.closest('[data-entry]')?.dataset.entry;
      const item = records(k).find((x) => x.id === key);
      if (!item) return draw('记录有变化，请核对后重试。');
      if (op === 'delete') {
        const row = target.closest('.learning-actions');
        row.innerHTML = `<small>删除后不影响历史记录。</small>${button('back', '取消')}${button('remove', '确认删除')}`;
        row.querySelector('button').focus();
        return;
      }
      if (op === 'remove') return request({ op: 'learnReview', key, action: 'delete' });
      if (item.status !== 'pending') return draw('这条经验已采用。');
      if (op === 'approve') return request({ op: 'learnReview', key, action: 'approve' });
      if (op === 'draft') return draft(item);
      if (op === 'preview') {
        const tool = body.querySelector('select').value;
        if (tool === 'local') return edit(localDraft(item.text), true);
        if (!toolReady(tool)) {
          feedback.textContent = '工具或调用额度不可用，请改用本机规则。';
          return;
        }
        return request({ op: 'learnModel', key, tool });
      }
    });
    const initial = typeof optionalText === 'string' ? optionalText.trim() : '';
    if (initial && writable()) edit(initial);
    else draw();
  }
  return { openLearning, learningRow };
}
