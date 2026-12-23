// The default brief never requests a catalogue or sends existing file paths.
export function brief({ api, submit, openBox, esc, ic, flow, remote = false }) {
  const selected = new Map();
  let base;
  const section = (name, icon, title, hint, body) => `
    <details class="brief-${name}">
      <summary>${ic(icon)}${title}<small>${hint}</small>${ic('next', 14)}</summary>
      <div class="brief-panel">${body}</div>
    </details>`;
  openBox(
    '新建需求',
    `<div class="brief">
      <label>想让团队完成什么？
        <textarea name="goal" autofocus required maxlength="3000" rows="3"
          placeholder="例如，为任务看板加上搜索，支持按角色筛选"></textarea>
      </label>
      <div class="brief-options">
        ${section(
          'criteria',
          'checkCircle',
          '验收标准',
          '可选',
          '<textarea name="items" rows="2" aria-label="验收标准，每行一条" placeholder="每行一条，例如，清空搜索后显示全部任务"></textarea>',
        )}
        ${
          remote
            ? '<p>远程需求默认新建文件。若要选择已有源码，请在主机创建。</p>'
            : section(
                'scope',
                'fork',
                '选择已有文件',
                '默认新建',
                `<p>只读取你选中的源码，每个开发节点最多选 10 个文件。未选择的节点会自动新建文件。</p>
          <input type="search" maxlength="180" aria-label="搜索文件" placeholder="搜索文件名" spellcheck="false" autocomplete="off">
          <div class="brief-status"><span role="status"></span><button type="button" hidden>清空选择</button></div>
          <div class="brief-files"></div>`,
              )
        }
      </div>
      <p class="brief-note">${ic('lock', 15)}<span>创建后不会自动执行。仅在开启调用并启动任务后，才会将需求和所选文件内容交给相应的 CLI。</span></p>
    </div>`,
    '创建需求',
    () => {
      const goal = target.value.trim();
      if (!goal) {
        target.focus();
        throw Error('请简要描述想完成的事。');
      }
      const items = criteria();
      if (
        items.length > 24 ||
        items.some((s) => [...s].length > 300) ||
        new Set(items).size !== items.length
      ) {
        acceptance.open = true;
        input.focus();
        throw Error('请填写最多 24 条不同的验收标准，每条不超过 300 字。');
      }
      const picks = { core: [], ui: [] };
      for (const [file, lane] of selected) picks[lane].push(file);
      return submit({ op: 'create', goal, items, ...(selected.size ? { picks, base } : {}), flow });
    },
  );

  const modal = document.querySelector('#modal');
  const root = modal.querySelector('.brief');
  const find = (s) => root.querySelector(s);
  const target = find('[name=goal]');
  const acceptance = find('.brief-criteria');
  const input = find('[name=items]');
  const criteria = () =>
    input.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  target.focus({ preventScroll: true });
  input.addEventListener('input', () => {
    const count = criteria().length;
    find('.brief-criteria small').textContent = count ? count + ' 条' : '可选';
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      modal.querySelector('[data-act="confirm"]').click();
    }
  });

  if (remote) return;
  const scope = find('.brief-scope');
  const search = find('input[type=search]');
  const list = find('.brief-files');
  const status = find('[role=status]');
  const reset = find('.brief-status button');
  let timer,
    serial = 0;

  function reflect() {
    find('.brief-scope small').textContent = selected.size ? '已选 ' + selected.size : '默认新建';
    reset.hidden = !selected.size;
    for (const button of list.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', selected.get(button.dataset.file) === button.dataset.lane);
    }
  }

  function load(delay = 0) {
    clearTimeout(timer);
    const stamp = ++serial;
    if (!scope.open || !modal.open || !root.isConnected) return;
    list.replaceChildren();
    status.textContent = '正在查找…';
    timer = setTimeout(async () => {
      try {
        if (!modal.open || !root.isConnected) return;
        const result = await api({ op: 'catalog', query: search.value.trim() });
        if (serial !== stamp || !modal.open || !root.isConnected) return;
        // A brief may only include files from one commit.
        if (selected.size && base !== result.base) {
          status.textContent = '项目已有新提交，请清空选择后重新选取。';
          return;
        }
        base = result.base;
        status.textContent = !result.files.length
          ? '没有匹配的文件'
          : result.files.length === 60
            ? '显示前 60 项，可继续搜索'
            : result.files.length + ' 个匹配文件';
        // Keep selections accessible even when the search changes.
        const files = new Set([...selected.keys(), ...result.files]);
        list.innerHTML = [...files]
          .map((file) => {
            const path = esc(file);
            return `<div class="brief-file"><span dir="auto">${path}</span>
            <div role="group" aria-label="${path}">
              <button type="button" data-file="${path}" data-lane="core">核心</button>
              <button type="button" data-file="${path}" data-lane="ui">界面</button>
            </div></div>`;
          })
          .join('');
        reflect();
      } catch (error) {
        if (serial === stamp) status.textContent = error.message;
      }
    }, delay);
  }

  scope.addEventListener('toggle', () => load());
  search.addEventListener('input', () => load(200));
  list.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const { file, lane } = button.dataset;
    if (selected.get(file) === lane) selected.delete(file);
    else if ([...selected.values()].filter((v) => v === lane).length >= 10) {
      status.textContent = '每个节点最多选择 10 个文件。';
      return;
    } else selected.set(file, lane);
    status.textContent = selected.size ? '再次点击可取消选择' : '未选文件，将自动新建';
    reflect();
  });
  reset.addEventListener('click', () => {
    selected.clear();
    reflect();
    search.focus();
    load();
  });
  modal.addEventListener(
    'close',
    () => {
      ++serial;
      clearTimeout(timer);
    },
    { once: true },
  );
}
