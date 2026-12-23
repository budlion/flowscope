// Keep authority in the existing client. The catalogue and the picker never issue a command.
export function createSetup({ api, openBox, modal, esc, ic, getData, onChecked }) {
  const action = (key, title, cls = '') =>
    `<button type="button" class="ctrl ${cls}" data-setup="${key}">${title}</button>`;
  const list = (items) => `<ul>${items.map((text) => `<li>${esc(text)}</li>`).join('')}</ul>`;
  const statuses = {
    ready: ['checkCircle', '就绪'],
    blocked: ['warn', '需处理'],
    skipped: ['next', '已跳过'],
    disabled: ['lock', '未启用'],
    missing: ['warn', '未找到'],
  };
  function resolveSkipMessage(item, data = getData()) {
    if (!item) return '已跳过在线检查。';
    const msg = typeof item.message === 'string' ? item.message.trim() : '';
    if (item.status === 'skipped' && item.name === 'GitHub Actions') {
      if (msg && msg !== '离线示例或非 Git 发布') return msg;
      if (data.remote) return '仅在主机检查';
      if (data.preview === 'sample') return '离线示例不连接 GitHub';
      if (data.templates?.release?.kind && data.templates.release.kind !== 'git')
        return '当前发布方式不是 Git CI/CD';
      return msg || '已跳过在线检查';
    }
    return msg;
  }
  function check({ name, status, message }) {
    const [icon, title] = Object.hasOwn(statuses, status) ? statuses[status] : statuses.blocked;
    return `<div class="setup-check" data-state="${esc(status)}">
      ${ic(icon, 18)}<div><b>${esc(name)}</b><small>${esc(message)}</small></div><span>${title}</span></div>`;
  }

  function openSetup(afterCheck) {
    const project = getData().project;
    const notifyChecked =
      typeof afterCheck === 'function' ? afterCheck : typeof onChecked === 'function' ? onChecked : null;
    openBox(
      '项目初始化 · 项目默认',
      `<div class="project-setup"><div class="setup-local"></div>
      <div class="setup-remote" hidden></div><div class="setup-status" role="status" tabindex="-1"></div></div>`,
    );
    const view = modal.querySelector('.project-setup');
    const local = view.querySelector('.setup-local');
    const remote = view.querySelector('.setup-remote');
    const status = view.querySelector('.setup-status');
    const alive = () => modal.open && modal.contains(view) && getData().project === project;
    let details,
      approval,
      sending = false;

    function renderLocal(result) {
      const data = getData();
      const checks = (result.checks || []).map((item) => ({
        ...item,
        message: resolveSkipMessage(item, data),
      }));
      const issues = checks.filter((item) => item.status === 'blocked').length;
      const plans = result.workflows || [];
      const skills = result.skills || [];
      const actionsCheck = checks.find((item) => item.name === 'GitHub Actions');
      const skipReason =
        actionsCheck?.status === 'skipped' && actionsCheck.message
          ? actionsCheck.message
          : data.remote
            ? '仅在主机检查'
            : data.preview === 'sample'
              ? '离线示例不连接 GitHub'
              : '当前发布方式不是 Git CI/CD';
      const remoteReason = !result.git
        ? skipReason
        : actionsCheck?.message || '项目需要关联 GitHub 仓库才能在线检查。';
      local.innerHTML = `
        <div class="setup-project">
          <div><h3>${esc(result.project)}</h3><small>${issues ? '项目默认检查 · ' + issues + ' 项需要处理' : '项目默认检查完成'}</small></div>
          ${action('initialize', '重新检查', 'text')}
        </div>
        <div class="setup-list">${checks.map(check).join('')}</div>
        <details><summary>${ic('flow')}项目默认发布工作流<small>${esc(result.git ? result.target || plans.length + ' 个' : '已跳过')}</small>${ic('next', 14)}</summary>
          ${plans.length ? list(plans) : `<p>${esc(result.git ? '当前提交未发现 GitHub Actions 工作流。' : skipReason)}</p>`}
        </details>
        <details><summary>${ic('team')}项目默认角色与技能<small>${skills.length} 个角色</small>${ic('next', 14)}</summary>
          ${skills.map((s) => `<div class="setup-assignment"><b>${esc(s.role)}</b><div>${esc(s.skill)}<small>${esc(s.workers)}</small></div></div>`).join('')}
        </details>`;
      remote.hidden = false;
      remote.innerHTML =
        result.git && result.repo
          ? `<div class="setup-online"><div><h3>GitHub Actions</h3><small>${esc(result.repo)}</small></div>
            ${action('actionsCheck', '在线检查')}</div><small>仅查询仓库状态，启用前会单独确认。</small>`
          : `<h3>GitHub Actions</h3><small>${esc(remoteReason)}</small>`;
    }
    function renderRemote(result, canOffer) {
      if (result.repo !== details.repo) throw Error('仓库已变更，请重新检查本机项目。');
      const changes = result.changes?.filter((item) => typeof item === 'string' && item.trim()) || [];
      if (
        canOffer &&
        result.status === 'disabled' &&
        result.token &&
        changes.length &&
        getData().writable !== false
      )
        approval = result.token;
      remote.innerHTML = `<div class="setup-online"><h3>GitHub Actions</h3>
        ${action('actionsCheck', '重新查询', 'text')}</div>
        ${check({ ...result, name: result.repo })}
        ${
          approval
            ? `<div class="setup-approval">
          <b>将在 ${esc(result.repo)} 应用以下变更</b>${list(changes)}
          <p>启用后，工作流可能自动运行，消耗 GitHub Actions 额度并产生费用。</p>
          <label class="check"><input type="checkbox" name="acceptChanges">我已核对仓库、变更和费用风险</label>
          <button type="button" class="ctrl cta" data-setup="actionsEnable" disabled>确认启用 Actions</button>
        </div>`
            : ''
        }`;
      (remote.querySelector('[name=acceptChanges]') || remote.querySelector('button')).focus();
    }

    async function run(op) {
      if (sending || !alive()) return;
      if (op !== 'initialize' && !(details?.git && details.repo)) return;
      const enable = op === 'actionsEnable';
      if (
        enable &&
        (!approval || !remote.querySelector('[name=acceptChanges]')?.checked || getData().writable === false)
      )
        return;
      const payload = enable ? { op, token: approval } : { op };
      approval = null;
      sending = true;
      if (op === 'initialize') {
        details = null;
        local.replaceChildren();
        remote.hidden = true;
      }
      remote.replaceChildren();
      for (const button of local.querySelectorAll('button')) button.disabled = true;
      status.textContent =
        op === 'initialize'
          ? '正在检查本机项目…'
          : enable
            ? '正在启用并复核 GitHub Actions…'
            : '正在查询 GitHub Actions…';
      status.focus();
      try {
        const result = await api(payload);
        if (!alive()) return;
        status.textContent = '';
        if (op === 'initialize') {
          details = result;
          renderLocal(result);
          local.querySelector('button')?.focus({ preventScroll: true });
          if (notifyChecked) {
            try {
              notifyChecked(result);
            } catch {}
          }
        } else renderRemote(result, !enable);
      } catch (error) {
        if (!alive()) return;
        status.innerHTML =
          `<p role="alert">${esc(error.message)}</p>` +
          action(details ? 'actionsCheck' : 'initialize', details ? '重新在线检查' : '重试');
        status.querySelector('button').focus();
      } finally {
        sending = false;
        for (const button of local.querySelectorAll('button')) button.disabled = false;
      }
    }
    view.addEventListener('change', (event) => {
      if (event.target.name === 'acceptChanges')
        remote.querySelector('[data-setup=actionsEnable]').disabled = !event.target.checked || !approval;
    });
    view.addEventListener('click', (event) => {
      const op = event.target.closest('[data-setup]')?.dataset.setup;
      if (['initialize', 'actionsCheck', 'actionsEnable'].includes(op)) run(op);
    });
    return run('initialize');
  }

  const catalog = () => new Map(Object.entries(getData().skills || {}));
  function reference({ name, url }) {
    let address;
    try {
      address = new URL(url);
    } catch {
      return '';
    }
    if (address.protocol !== 'https:' || address.username || address.password) return '';
    const safe = esc(address.href);
    return `<li><a href="${safe}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>
      <small>${safe}</small></li>`;
  }
  function skillInfo(skill) {
    if (!skill) return '';
    const sources = (skill.sources || []).map(reference).filter(Boolean);
    return `<div class="skill-info">
      <section><h4>职责</h4><p>${esc(skill.definition)}</p></section>
      <section><h4>最佳实践</h4>${list(skill.practices)}</section>
      <section><h4>建议工具</h4><div class="skill-tools">${skill.tools.map((tool) => `<span>${esc(tool)}</span>`).join('')}</div>
        <small>${ic('lock', 13)}实际可用性取决于本机配置，选择技能不会授予权限。</small></section>
      <section><h4>交付物</h4><p>${esc(skill.deliverable)}</p></section>
      ${sources.length ? `<details><summary>参考来源 · ${sources.length}</summary><ul>${sources.join('')}</ul></details>` : ''}
    </div>`;
  }
  const family = (skill) => skill.group || '其他';
  function skillPicker(selected) {
    const skills = catalog();
    const active = skills.has(selected) ? selected : skills.keys().next().value;
    const groups = new Set(Array.from(skills.values(), family));
    return `<div class="skill-picker"><label>角色技能<select name="skill" required>
      ${Array.from(
        groups,
        (group) => `<optgroup label="${esc(group)}">
        ${Array.from(skills, ([id, skill]) => (family(skill) === group ? `<option value="${esc(id)}" ${id === active ? 'selected' : ''}>${esc(skill.name)}</option>` : '')).join('')}
      </optgroup>`,
      ).join('')}
      </select></label>
      <div class="skill-preview" aria-live="polite">${skillInfo(skills.get(active))}</div></div>`;
  }
  function bindSkillPicker(parent) {
    for (const select of parent.querySelectorAll('.skill-picker select[name=skill]')) {
      const preview = select.closest('.skill-picker').querySelector('.skill-preview');
      select.onchange = () => {
        preview.innerHTML = skillInfo(catalog().get(select.value));
      };
    }
  }

  function openLibrary(onPick, onApply) {
    const skills = catalog();
    const groups = new Set(Array.from(skills.values(), family));
    const canWrite = getData().writable !== false;
    const canPick = canWrite && typeof onPick === 'function';
    const canApply = canWrite && typeof onApply === 'function';
    openBox(
      '角色库',
      `<div class="role-library">
      <div class="library-controls">
        <label>${ic('inspect')}<input type="search" aria-label="搜索角色名称" placeholder="搜索角色名称" autofocus></label>
        <select aria-label="按角色分组筛选"><option value="">全部分组</option>
          ${Array.from(groups, (g) => `<option>${esc(g)}</option>`).join('')}</select>
        <button type="button" class="ctrl text library-reset" data-setup="reset" hidden>重置</button>
      </div>
      <div class="library-panes">
        <div class="library-matches" role="group" aria-label="匹配角色"></div>
        <article tabindex="0" aria-label="角色详情"></article>
      </div>
      <div class="library-bottom">
        <div class="library-meta">
          <small role="status"></small>
          <small class="library-overflow" hidden></small>
        </div>
        <div class="library-actions">
          ${canApply ? action('apply', '套用到当前节点', canPick ? '' : 'cta') : ''}
          ${canPick ? action('add', '添加到流程', 'cta') : ''}
          ${!canWrite ? `<small class="library-readonly">${ic('lock', 13)}只读预览</small>` : ''}
        </div>
      </div>
    </div>`,
    );
    const view = modal.querySelector('.role-library');
    const search = view.querySelector('input');
    const group = view.querySelector('select');
    const reset = view.querySelector('.library-reset');
    const matches = view.querySelector('.library-matches');
    const detail = view.querySelector('article');
    const add = view.querySelector('[data-setup=add]');
    const apply = view.querySelector('[data-setup=apply]');
    const status = view.querySelector('[role=status]');
    const overflowHint = view.querySelector('.library-overflow');
    let selected, filtered;

    function syncOverflow(el) {
      const horizontal = el === matches && el.scrollWidth > el.clientWidth + 2;
      const vertical = !horizontal && el.scrollHeight > el.clientHeight + 2;
      if (!horizontal && !vertical) {
        delete el.dataset.axis;
        delete el.dataset.fade;
        return { axis: '', before: false, after: false };
      }
      const axis = horizontal ? 'x' : 'y';
      const before = horizontal ? el.scrollLeft > 2 : el.scrollTop > 2;
      const after = horizontal
        ? el.scrollLeft + el.clientWidth < el.scrollWidth - 2
        : el.scrollTop + el.clientHeight < el.scrollHeight - 2;
      el.dataset.axis = axis;
      el.dataset.fade = before && after ? 'both' : before ? 'start' : after ? 'end' : '';
      return { axis, before, after };
    }
    function updateOverflow() {
      const m = syncOverflow(matches);
      const d = syncOverflow(detail);
      let text = '';
      if (m.axis === 'x' && (m.before || m.after)) {
        text = m.after ? '列表可左右滑动查看更多角色' : '可向左滑回前面角色';
      } else if (m.axis === 'y' && m.after) {
        text = '列表可向下滚动查看更多角色';
      } else if (d.axis === 'y' && d.after) {
        text = '详情可向下滚动查看更多内容';
      }
      overflowHint.textContent = text;
      overflowHint.hidden = !text;
    }
    const scheduleOverflow = () => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateOverflow);
      else updateOverflow();
    };

    function choose(id, focus = false) {
      selected = id;
      const skill = skills.get(id);
      const hasFilter = Boolean(search.value.trim() || group.value);
      for (const button of matches.children) {
        const active = button.value === id;
        button.tabIndex = active ? 0 : -1;
        button.setAttribute('aria-pressed', String(active));
        if (active && focus) button.focus();
      }
      if (add) add.disabled = !skill;
      if (apply) apply.disabled = !skill;
      status.textContent = skill ? filtered.length + ' 个角色 · 已选 ' + skill.name : '没有匹配角色';
      detail.innerHTML = skill
        ? `<small>${esc(family(skill))}</small><h3>${esc(skill.name)}</h3>${skillInfo(skill)}`
        : `<div class="library-empty"><p>没有匹配的角色，试试其他名称或分组。</p>${
            hasFilter ? action('reset', '重置搜索与分组') : ''
          }</div>`;
      detail.scrollTop = 0;
      scheduleOverflow();
    }
    const aliases = {
      apple: '苹果设计师',
      material: '谷歌设计师 安卓设计师',
      fluent: 'microsoft设计师 microsoft designer',
      ios: '苹果手机',
      macos: '苹果电脑',
      qa: '测试人员',
      pm: '产品经理',
    };
    function filter() {
      const term = search.value.trim().toLowerCase();
      reset.hidden = !(term || group.value);
      filtered = Array.from(skills.keys()).filter((id) => {
        const skill = skills.get(id);
        return (
          (!group.value || group.value === family(skill)) &&
          [id, skill.name, aliases[id], skill.definition, ...skill.tools]
            .join(' ')
            .toLowerCase()
            .replace(/\s+/g, '')
            .includes(term.replace(/\s+/g, ''))
        );
      });
      matches.innerHTML = filtered
        .map(
          (id) => `<button type="button" value="${esc(id)}">
        <b>${esc(skills.get(id).name)}</b><small>${esc(family(skills.get(id)))}</small></button>`,
        )
        .join('');
      choose(filtered.includes(selected) ? selected : filtered[0]);
      matches.scrollTop = 0;
      matches.scrollLeft = 0;
      scheduleOverflow();
    }
    function resetFilter() {
      search.value = '';
      group.value = '';
      filter();
      search.focus();
    }
    function commit(callback) {
      if (
        !modal.open ||
        !modal.contains(view) ||
        !filtered.includes(selected) ||
        getData().writable === false
      )
        return;
      if (add) add.disabled = true;
      if (apply) apply.disabled = true;
      modal.close();
      callback(selected);
    }
    search.oninput = filter;
    group.onchange = filter;
    search.onkeydown = (event) => {
      if (!event.isComposing && event.key === 'ArrowDown' && selected) {
        event.preventDefault();
        choose(selected, true);
      }
    };
    matches.addEventListener('scroll', updateOverflow, { passive: true });
    detail.addEventListener('scroll', updateOverflow, { passive: true });
    view.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-setup]');
      if (!trigger) return;
      if (trigger.dataset.setup === 'reset') resetFilter();
      else if (trigger.dataset.setup === 'add' && canPick) commit(onPick);
      else if (trigger.dataset.setup === 'apply' && canApply) commit(onApply);
    });
    matches.onclick = (event) => {
      const button = event.target.closest('button');
      if (button) choose(button.value, true);
    };
    matches.onkeydown = (event) => {
      const i = filtered.indexOf(selected);
      const moves = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: filtered.length - 1 };
      if (!Object.hasOwn(moves, event.key) || event.isComposing) return;
      event.preventDefault();
      choose(filtered[Math.min(filtered.length - 1, Math.max(0, moves[event.key]))], true);
    };
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(updateOverflow);
      observer.observe(matches);
      observer.observe(detail);
      modal.addEventListener('close', () => observer.disconnect(), { once: true });
    }
    filter();
  }
  return { openSetup, skillPicker, bindSkillPicker, openLibrary };
}
