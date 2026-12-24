// Run from repo root with node tests/team-composer.cjs [chrome-path].
// Uses only the disposable, offline Team host and Playwright's private browser context.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

// Measure the first paint without scrolling members into view.
async function assertInspector(page, count) {
  const view = await page.locator('#lens').evaluate((lens) => {
    const bounds = lens.getBoundingClientRect();
    const sizes = (selector) => [...lens.querySelectorAll(selector)].map((el) => getComputedStyle(el).fontSize);
    const typography = new Set();
    for (const el of lens.querySelectorAll('*')) {
      if (el.getClientRects().length && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()))
        typography.add(getComputedStyle(el).fontSize);
    }
    const clipped = [...lens.querySelectorAll('.person b, .person small')].filter((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !el.contains(hit) || r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1;
    });
    return {
      typography: [...typography].sort(),
      title: sizes('.node-title h2'),
      names: sizes('.person b'),
      statuses: sizes('.person .member-state'),
      clipped: clipped.length,
      overflow: lens.scrollWidth - lens.clientWidth,
    };
  });
  assert.deepEqual(view.typography, ['12px', '13px']);
  assert.deepEqual(view.title, ['13px']);
  assert.deepEqual(view.names, Array(count).fill('13px'));
  assert.deepEqual(view.statuses, Array(count).fill('12px'));
  assert.equal(view.clipped, 0);
  assert(view.overflow <= 1);
}

function memberMenu(page, key) {
  return page.locator('#lens .member-info[data-person="' + key + '"] details[data-member-key]');
}

async function assertMenusClosed(page) {
  const menus = page.locator('#lens .member-info details[data-member-key]');
  assert((await menus.count()) > 0);
  assert.equal(await menus.evaluateAll((rows) => rows.some((row) => row.open)), false);
  assert.equal(await menus.locator('.member-actions button:visible').count(), 0);
}

async function assertMemberMenu(menu, running = false) {
  await menu.locator('.member-actions').waitFor();
  const { key, logo, text } = await menu.evaluate((el) => {
    const row = el.closest('.member-info');
    const icon = row.querySelector('.person > svg use');
    return { key: row.dataset.person, logo: icon?.getAttribute('href'), text: row.innerText };
  });
  assert.equal(logo, '#r6-' + key.split('.')[1]);
  assert.doesNotMatch(text, /Claude|Antigravity|Codex/i);
  assert.equal(await menu.locator('.member-actions button').count(), 2);
  for (const action of ['rename', 'duty']) {
    const button = menu.locator('.member-actions button[data-act="' + action + ':' + key + '"]');
    assert(await button.locator('svg').isVisible());
    assert.equal((await button.textContent()).trim(), '');
    for (const attr of ['title', 'aria-label']) assert((await button.getAttribute(attr))?.trim());
  }
  const meta = menu.locator('.member-meta');
  assert.equal(await meta.count(), running ? 1 : 0);
  if (running) assert.match(await meta.innerText(), /^r1\s*·\s*\d{2}:\d{2}$/);
  const layout = await menu.evaluate((el) => {
    const lens = el.closest('#lens');
    const panel = el.querySelector('.member-actions');
    const rects = [...el.querySelectorAll('.member-actions button, .member-meta')]
      .map((item) => item.getBoundingClientRect()).sort((a, b) => a.left - b.left);
    const centers = rects.map((r) => r.top + r.height / 2);
    const bounds = lens.getBoundingClientRect();
    return {
      aligned: Math.max(...centers) - Math.min(...centers) <= 1,
      separate: rects.every((r, i) => !i || rects[i - 1].right <= r.left + 1),
      fits: rects.every((r) => r.left >= bounds.left - 1 && r.right <= bounds.right + 1),
      overflow: [lens, el, panel].some((node) => node.scrollWidth > node.clientWidth + 1),
    };
  });
  assert.deepEqual(layout, { aligned: true, separate: true, fits: true, overflow: false });
}

async function assertTaskNavigation(page) {
  const rail = page.locator('#rail');
  const selected = rail.locator('.ticket[aria-pressed=true]');
  assert.doesNotMatch(await rail.innerText(), /工作法|·\s*r\d/);
  assert.match(await page.locator('#top .title small').innerText(), /已完成 2\s*\/\s*11 步/);
  assert.match(await selected.getAttribute('aria-label'), /待你评审.*T-1/);
  assert.equal(await selected.innerText(), '继续上次阅读');
  assert((await rail.boundingBox()).width <= 180);
  assert((await selected.boundingBox()).height <= 34);
  const tip = page.locator('.ticket-tip');
  await page.mouse.move(0, 0);
  await selected.hover();
  await tip.waitFor();
  assert.match(await tip.innerText(), /待你评审/);
  assert.match(await tip.innerText(), /T-1.*r1/);
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });
  await page.mouse.move(0, 0);
  await selected.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await tip.waitFor();
  await rail.locator('.tickets').dispatchEvent('scroll');
  assert(await tip.isVisible());
  await selected.press('Tab');
  await tip.waitFor({ state: 'hidden' });
  assert((await rail.locator('.railfoot').boundingBox()).height <= 48);
  for (const action of ['initialize', 'library']) {
    const icon = rail.locator('[data-act="' + action + '"]');
    assert(await icon.isVisible());
    assert(await icon.getAttribute('aria-label'));
  }
  const seats = rail.locator('.resource summary');
  await seats.press('Enter');
  assert(await rail.locator('.resource .row').first().isVisible());
  await seats.press('Enter');
  const recipe = page.locator('[data-act="tab:recipe"]');
  assert.equal(await recipe.count(), 1);
  await recipe.click();
  await page.locator('#rule').waitFor();
  await page.locator('[data-act="tab:graph"]').click();
  const original = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#top [data-act=tasks]').click();
  const picker = page.locator('dialog[open]');
  assert.equal(await picker.locator('.ticket-meta').count(), 2);
  assert((await picker.locator('.ticket').first().boundingBox()).height >= 44);
  assert.match(await picker.innerText(), /待你评审/);
  assert.equal(await picker.locator('.resource[open]').count(), 0);
  await picker.locator('.resource summary').click();
  assert(await picker.locator('.resource .row').first().isVisible());
  await page.keyboard.press('Escape');
  await page.setViewportSize(original);
  console.log('PASS compact task icons, hover and keyboard hints, touch picker and review order');
}

async function assertQuietInspector(page) {
  const lens = page.locator('#lens');
  const press = async (selector, open) => {
    const details = lens.locator(selector);
    await details.locator(':scope > summary').press('Enter');
    assert.equal(await details.evaluate((el) => el.open), open);
  };
  await page.locator('#canvas [data-stage=design]').first().click();
  await lens.locator('.delivery').waitFor({ timeout: 12000 });
  await assertInspector(page, 1);
  for (const selector of ['.member-info details', '.delivery', '.node-settings'])
    assert.equal(await lens.locator(selector).evaluate((el) => el.open), false);
  assert((await lens.boundingBox()).height <= 175);
  const controls = lens.locator('[data-act=auto], .parent-link');
  assert.equal(await controls.count(), 2);
  for (const button of await controls.all()) assert(await button.isHidden());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await press('.delivery', true);
  const animation = (selector) => lens.locator(selector).evaluate((el) => getComputedStyle(el).animationName);
  const nextPaint = () =>
    page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await nextPaint();
  assert.equal(await animation('.delivery .details'), 'lens-reveal');
  // The same node can be rendered again by a refresh or by changing the panel width.
  for (let i = 0; i < 2; i++) {
    await lens.locator('[data-act=expand]').click();
    await nextPaint();
    assert(await lens.locator('.delivery .details').isVisible());
    assert.equal(await animation('.delivery .details'), 'none');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await press('.delivery', false);
  await press('.node-settings', true);
  await lens.locator('.node-options').waitFor();
  await nextPaint();
  assert.equal(await animation('.node-options'), 'none');
  for (const button of await controls.all()) assert(await button.isVisible());
  await lens.locator('.node-settings > summary').press('Escape');
  assert.equal(await lens.locator('.node-settings[open]').count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert((await lens.boundingBox()).height <= 175);
  console.log('PASS compact delivery, member-first inspector and secondary controls by keyboard');
}

async function check(page) {
  const errors = [],
    calls = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url().endsWith('/command') && r.method() === 'POST') calls.push(r.postDataJSON());
  });
  const count = (op) => calls.filter((p) => p.op === op).length;
  const get = (selector) => page.locator(selector).first();
  const command = get('#dock textarea');
  const control = (id) => get('[data-command="' + id + '"]');
  const member = (key) => get('#canvas [data-member="' + key + '"]');
  const act = (op) => get('[data-act="' + op + '"]:visible').click();
  const enter = async (line) => {
    await command.fill(line);
    await command.press('Enter');
  };
  const capture = async (name) => {
    await page.waitForFunction(() => !document.querySelector('#flash.open'));
    await page.evaluate(() =>
      Promise.all(
        document
          .querySelector('#dock')
          .getAnimations({ subtree: true })
          .map((a) => a.finished.catch(() => {})),
      ),
    );
    if (process.env.TEAM_SHOTS) await page.screenshot({ path: process.env.TEAM_SHOTS + '/' + name + '.png' });
  };
  const apply = async () => {
    await control('apply').click();
    await page.waitForFunction(() => document.querySelector('#dock textarea').value === '');
  };
  const expectRoster = async () => {
    const roster = await page
      .locator('#canvas [data-member]')
      .evaluateAll((buttons) => buttons.map((b) => b.dataset.member));
    const links = await page
      .locator('path[data-contact]')
      .evaluateAll((paths) => paths.map((p) => p.dataset.contact));
    assert.equal(roster.length, new Set(roster).size);
    assert.deepEqual(new Set(links), new Set(roster.map((s) => s.split('.')[0]).filter((k) => k !== 'lead')));
    for (const id of ['lead', 'pm', 'impact', 'art', 'approve', 'release', 'review'])
      assert(
        roster.some((k) => k.startsWith(id + '.')),
        id,
      );
  };
  await command.waitFor();
  await expectRoster();
  await act('switch:T-1');
  await assertQuietInspector(page);
  await assertTaskNavigation(page);
  await enter('创建需求，优化搜索结果');
  await control('apply').waitFor();
  assert.equal(count('create'), 0);
  await apply();
  await enter('@产品经理 改用 Claude 和 Antigravity 并行');
  await control('apply').waitFor();
  assert.equal(count('ask'), 0);
  assert.equal(count('assign'), 0);
  assert((await get('.confirm-summary').textContent()).includes('并行'));
  await apply();
  await member('pm.agy').waitFor();
  await expectRoster();
  assert.equal(count('assign'), 1);
  console.log('PASS all roles linked, creation and assignment confirmed separately');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await get('#canvas [data-stage=pm]').click();
  await page.setViewportSize({ width: 820, height: 580 });
  await act('ask-panel');
  await get('#team-ask [data-ask=prompt]').click();
  await get('#team-ask [data-ask=pin]').click();
  await page.waitForFunction(() => {
    const ask = document.querySelector('#team-ask').getBoundingClientRect();
    return ask.height > 200 && document.querySelector('#lens').getBoundingClientRect().top >= ask.bottom + 7;
  });
  await assertInspector(page, 2);
  await get('#team-ask [data-ask=close]').click();
  await page.setViewportSize({ width: 1460, height: 958 });
  const settings = get('#lens .node-settings summary');
  const template = get('#lens [data-act="template:pm"]');
  assert(await template.isHidden());
  await settings.press('Enter');
  assert(await template.isVisible());
  assert(await get('#lens [data-act="learning:pm"]').isVisible());
  await settings.press('Enter');
  const profile = memberMenu(page, 'pm.agy').locator('summary');
  const second = memberMenu(page, 'pm.claude').locator('summary');
  await assertMenusClosed(page);
  await profile.press('Enter');
  await assertMemberMenu(memberMenu(page, 'pm.agy'));
  for (const action of ['rename', 'duty']) {
    await page.keyboard.press('Tab');
    const button = memberMenu(page, 'pm.agy').locator('[data-act="' + action + ':pm.agy"]');
    assert(await button.evaluate((el) => el.matches(':focus')));
  }
  await page.keyboard.press('Escape');
  await assertMenusClosed(page);
  assert(await profile.evaluate((el) => el.matches(':focus')));
  await profile.press('Enter');
  await second.click();
  await memberMenu(page, 'pm.claude').locator('.member-actions').waitFor();
  assert.equal(await page.locator('#lens details[data-member-key][open]').count(), 1);
  await profile.click();
  await memberMenu(page, 'pm.agy').locator('.member-actions').waitFor();
  assert.equal(await page.locator('#lens details[data-member-key][open]').count(), 1);
  await page.locator('#lens .node-title h2').click();
  await assertMenusClosed(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  console.log('PASS pinned inspector typography, parallel members and keyboard disclosures');

  await member('pm.agy').click();
  await get('.member-info[data-person="pm.agy"][aria-current=true]').waitFor();
  await assertMenusClosed(page);
  await profile.click();
  await act('rename:pm.agy');
  await get('[name=alias]').fill('IvyQA');
  await act('confirm');
  await page
    .getByRole('button', { name: /产品经理 · @IvyQA/ })
    .first()
    .waitFor();
  await member('pm.claude').click();
  await get('.member-info[data-person="pm.claude"][aria-current=true]').waitFor();
  await assertMenusClosed(page);
  await member('pm.agy').click();
  await get('.member-info[data-person="pm.agy"][aria-current=true]').waitFor();
  await assertMenusClosed(page);
  assert(await member('pm.agy').evaluate((el) => el.classList.contains('rc6g-mentioned')));
  assert(!(await member('pm.claude').evaluate((el) => el.classList.contains('rc6g-mentioned'))));
  await profile.press('Enter');
  await act('duty:pm.agy');
  await get('[name=duty]').fill('梳理键盘路径');
  await act('confirm');
  await memberMenu(page, 'pm.agy')
    .locator('[data-act="duty:pm.agy"][title*="梳理键盘路径"]')
    .waitFor({ state: 'attached' });
  await enter('把 @IvyQA 的职责设为 检查全键盘操作与焦点顺序');
  await control('apply').waitFor();
  assert.equal(count('duty'), 1);
  assert((await get('.confirm-summary').textContent()).includes('梳理键盘路径'));
  await capture('duties');
  await apply();
  assert.equal(count('duty'), 2);
  for (const attr of ['title', 'aria-label']) {
    const duty = (key) => memberMenu(page, key).locator('[data-act="duty:' + key + '"]').getAttribute(attr);
    assert.match(await duty('pm.agy'), /检查全键盘操作与焦点顺序/);
    assert.match(await duty('pm.claude'), /自定义职责/);
  }
  await act('switch:T-1');
  await act('switch:T-3');
  await member('pm.agy').click();
  assert((await member('pm.agy').getAttribute('title')).includes('焦点顺序'));
  console.log('PASS individual focus, editor, old and new responsibilities, retained on task switch');
  for (const [phrase, title] of [
    ['配置 UI 节点', '界面开发成员'],
    ['配置设计师节点', '设计师成员'],
  ]) {
    await enter(phrase);
    await get('#modal [name=agents]').waitFor();
    assert.equal(await get('#modalTitle').textContent(), title);
    await act('close');
  }
  assert.equal(count('ask'), 0);
  await command.fill('＠Iv');
  await get('#addressees .target').waitFor();
  await command.press('Enter');
  assert.equal(await command.inputValue(), '@IvyQA ');
  await command.press('Shift+Enter');
  assert((await command.inputValue()).includes('\n'));
  await command.fill('@IvyQA 你能看看首页吗？');
  await command.evaluate((node) => {
    node.dispatchEvent(new CompositionEvent('compositionstart'));
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    node.dispatchEvent(new CompositionEvent('compositionend'));
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
  });
  assert.equal(count('ask'), 0);
  await command.press('Enter');
  await page.waitForFunction(() => document.querySelector('.recent-answer').textContent.includes('模拟回复'));
  assert.deepEqual(
    calls.filter((p) => p.op === 'ask').map((p) => p.members),
    [['pm.agy']],
  );
  await enter('帮我问问设计师首页的层级是否清楚');
  await page.waitForFunction(() => document.querySelector('#dock textarea').value === '');
  assert.deepEqual(
    calls.filter((p) => p.op === 'ask').map((p) => p.members),
    [['pm.agy'], ['design.agy']],
  );
  await enter('@UnknownQA 想请教一下');
  assert((await command.inputValue()).includes('UnknownQA'));
  assert.equal(count('ask'), 2);
  console.log(
    'PASS picker, IME, repeat, shift newline, Enter sends once, spoken addressee and unknown member',
  );
  await page.waitForFunction(() => !document.querySelector('#flash.open'));
  await command.fill('@设计师 请给出空状态方案');
  await page.mouse.move(5, 5);
  await get('path[data-contact="design"].rc6g-direct').waitFor({ state: 'attached' });
  await capture('team');
  const reduced = async (reduce) => {
    await page.emulateMedia({ reducedMotion: reduce ? 'reduce' : 'no-preference' });
    await command.fill('');
    const animation = await command.evaluate((el) => {
      el.value = '@';
      el.dispatchEvent(new Event('input'));
      return document
        .querySelector('#addressees .target')
        .getAnimations()
        .map((a) => a.animationName);
    });
    assert.equal(animation.includes('target-in'), !reduce);
    await command.press('ArrowDown');
    assert.equal(await command.getAttribute('aria-activedescendant'), 'to-1');
    await command.press('Escape');
    assert(!(await get('#addressees').isVisible()));
  };
  await reduced(false);
  await reduced(true);
  await command.fill('@产品经理');
  await command.press('Enter');
  await command.press('Escape');
  await act('theme');
  await page.setViewportSize({ width: 900, height: 650 });
  await command.fill('@产品经理 请分别列出两条建议');
  await capture('team-dark');
  await expectRoster();
  assert.deepEqual(errors, []);
  console.log('PASS @ route, animated and reduced motion, narrow dark appearance');
}

// Replay only local demo data. No calls are scheduled and stop is never confirmed.
async function checkRestoredDelivery(page, url) {
  page.setDefaultTimeout(12000);
  const source = [
    '# 需求说明', '', '## 产品目标', '', '- **可离线阅读**', '- 继续阅读',
    '', '| 名称 | 状态 |', '| --- | --- |', '| 章节 | 同步 |', '',
    '~~~js', 'const value = "' + 'x'.repeat(200) + '";', '~~~', '',
    '<img src="bad" onerror="alert(1)">', '', '[链接](javascript:alert) ![图片](https://example.invalid/x)',
  ].join('\n');
  await page.addInitScript(() => {
    window.relayCombRestoredView = { id: 'T-1', tab: 'graph', selected: 'pm', person: 'pm.claude' };
    window.views = [];
    window.webkit = { messageHandlers: { teamView: { postMessage: (view) => window.views.push(view) } } };
  });
  let commands = 0;
  await page.route('**/command', (route) => {
    commands++;
    return route.abort();
  });
  await page.route('**/state', async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const json = await response.json();
    json.preview = 'project';
    const task = json.tasks.find((t) => t.id === 'T-1');
    task.done.pm.text = source;
    task.auto = false;
    task.resumeAuto = true;
    await route.fulfill({ response, json });
  });
  await page.goto(url);
  const lens = page.locator('#lens');
  await lens.locator('.member-info[data-person="pm.claude"][aria-current=true]').waitFor();
  await assertMenusClosed(page);
  assert.deepEqual(await page.evaluate(() => window.views), [
    { id: 'T-1', tab: 'graph', selected: 'pm', person: 'pm.claude' },
  ]);
  await lens.getByText('恢复自动领取', { exact: true }).waitFor();
  await page.locator('#top').getByText('调用已开启', { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /额度|可用 \d+ 次|undefined 次/);
  const section = lens.locator('.delivery');
  await section.locator('summary').click();
  const summary = memberMenu(page, 'pm.claude').locator('summary');
  await summary.press('Enter');
  await assertMemberMenu(memberMenu(page, 'pm.claude'));
  await page.keyboard.press('Escape');
  await assertMenusClosed(page);
  assert(await summary.evaluate((el) => el.matches(':focus')));
  assert(await section.evaluate((el) => el.open));
  assert.equal(await section.locator('h1').innerText(), '需求说明');
  assert.equal(await section.locator('h2').innerText(), '产品目标');
  assert.equal(await section.locator('li strong').innerText(), '可离线阅读');
  assert.equal(await section.locator('table tbody tr').count(), 1);
  assert.equal(await section.locator('pre code').count(), 1);
  assert.equal(await section.locator('a,img,script').count(), 0);
  assert.ok(await lens.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await section.locator('.delivery-source').focus();
  await page.keyboard.press('Enter');
  assert.equal(await section.locator('.delivery-raw').textContent(), source);
  await section.locator('.delivery-source').click();
  await section.locator('h1').waitFor();
  await page.locator('#canvas [data-stage=design]').first().click();
  const view = await page.evaluate(() => window.views.at(-1));
  assert.equal(view.selected, 'design');
  assert.equal(commands, 0);
  await page.close();
  console.log('PASS project and member restore, no dispatch, Markdown, untrusted HTML, code and original text');
}

async function checkRunControls(page, url) {
  await page.addInitScript(() => { window.relayCombRestoredView = {}; });
  page.setDefaultTimeout(12000);
  const lens = page.locator('#lens');
  let mode;
  await page.route('**/state', async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const json = await response.json();
    const task = json.tasks.find((t) => t.id === 'T-1');
    const run = json.runs.find((r) => r.task === task?.id && r.stage === 'design' && r.rev === task.rev);
    if (task?.done.design && run) {
      if (mode === 'prior') {
        task.done.design.revision = task.rev;
        task.rev++;
      } else {
        delete task.done.design;
        task.ready = ['design'];
        run.status = mode === 'guest' ? 'running' : mode;
        if (mode === 'guest') Object.assign(json, { writable: false, remote: true, allowRun: false });
        if (mode === 'failed') {
          Object.assign(json, { preview: 'project', execute: false });
          task.problems.design = '输出格式、文件范围或签收不符';
        }
      }
    }
    await route.fulfill({ response, json });
  });
  for (mode of ['running', 'paused', 'unknown', 'guest', 'prior', 'failed']) {
    await page.goto('about:blank');
    await page.goto(url);
    await page.locator('[data-act="switch:T-1"]:visible').first().click();
    await page.locator('#canvas [data-stage=design]').first().click();
    const button = (action) => lens.locator('[data-act^="' + action + ':"]');
    if (mode === 'running') {
      await lens.locator('.member-info .run-stop').waitFor();
      assert.equal(await button('stop').count(), 1);
      assert.match(
        await page.locator('#rail .ticket[aria-pressed=true]').getAttribute('aria-label'),
        /设计师 · 执行中/,
      );
      const profile = memberMenu(page, 'design.agy');
      const summary = profile.locator('summary');
      await assertMenusClosed(page);
      await summary.click();
      await assertMemberMenu(profile, true);
      await summary.click();
      await assertMenusClosed(page);
      await button('stop').click();
      await page.locator('dialog[open]').getByText('停止这次工作？').waitFor();
      await page.keyboard.press('Escape');
    } else if (mode === 'guest') {
      await lens.locator('.member-state').filter({ hasText: '执行中' }).waitFor();
      for (const action of ['chat', 'stop', 'rename', 'duty', 'setup'])
        assert.equal(await button(action).count(), 0);
      assert.equal(await lens.locator('.member-info .member-actions button').count(), 0);
    } else if (mode === 'failed') {
      await lens.getByText('旧版未记录原因。开启调用后可重试。').waitFor();
      assert.equal(await lens.locator('.info').count(), 1);
      assert.equal(await button('run').count(), 0);
      await assertMenusClosed(page);
    } else if (mode === 'prior') {
      await lens.locator('.delivery summary small').filter({ hasText: '沿用 r1' }).waitFor();
    } else await button(mode === 'paused' ? 'resume' : 'reconcile').waitFor();
    if (!['running', 'guest'].includes(mode)) assert.equal(await lens.locator('.member-meta').count(), 0);
  }
  console.log('PASS inline stop confirmation, recovery controls, viewer restrictions and prior delivery notice');
}


async function main() {
  const browser = await chromium.launch({ executablePath: process.argv[2] });
  const service = spawn('python3', ['-IB', 'src/fs_team_preview.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: service.stdout });
  try {
    const [url] = await Promise.race([
      once(lines, 'line'),
      once(service, 'exit').then(() => {
        throw Error('sample host stopped');
      }),
    ]);
    assert(/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]+$/.test(url));
    const page = await browser.newPage({ viewport: { width: 1460, height: 958 }, colorScheme: 'light' });
    const side = await browser.newPage({ viewport: { width: 1300, height: 800 }, colorScheme: 'light' });
    await require('./team-ask.cjs')(side, url);
    await checkRestoredDelivery(await browser.newPage({ reducedMotion: 'reduce' }), url);
    await checkRunControls(await browser.newPage({ reducedMotion: 'reduce' }), url);
    await side.close();
    await page.goto(url);
    await check(page);
  } finally {
    lines.close();
    service.stdin.end();
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
