// Runs against the disposable sample host. Never call a model or submit a Team command.
const assert = require('node:assert/strict');

module.exports = async function checkAsk(page, url) {
  const errors = [],
    writes = [];
  const get = (s) => page.locator(s).first();
  const panel = get('#team-ask'),
    input = get('#team-ask textarea'),
    main = get('#dock textarea');
  const act = (id) => get('[data-act="' + id + '"]:visible').click();
  const ask = (id) => get('#team-ask [data-ask="' + id + '"]:visible').click();
  const prompt = (j) => get('#team-ask [data-ask=prompt][data-index="' + j + '"]:visible').click();
  const geometry = () =>
    page
      .locator('#canvas,#canvas .rc6g-port,#canvas [data-stage],#canvas [data-member],#canvas [data-edge]')
      .evaluateAll((nodes) =>
        nodes.map((el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height, el.getAttribute('d'), el.getAttribute('aria-pressed')];
        }),
      );
  page.on('request', (r) => {
    if (r.method() === 'POST') writes.push('POST');
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  const capture = async (name) => {
    await page.mouse.move(1, 1);
    await panel.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))),
    );
    const box = await panel.boundingBox(),
      vp = page.viewportSize();
    assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height);
    if (process.env.TEAM_SHOTS)
      await page.screenshot({ path: process.env.TEAM_SHOTS + '/ask-' + name + '.png' });
  };
  await page.goto(url);
  await main.waitFor();
  await act('switch:T-1');
  await main.fill('主对话未发送');
  await get('#canvas [data-stage=design]').click();
  await page.waitForFunction(
    () => document.querySelector('#canvas [data-stage=design]')?.getAttribute('aria-pressed') === 'true',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(400);
  const before = await geometry();
  await act('ask-panel');
  await capture('open');
  assert.equal((await panel.boundingBox()).width, 330);
  assert.deepEqual(await geometry(), before);
  await prompt(0);
  assert((await get('.askAnswers').textContent()).includes('继续上次阅读'));
  await ask('more');
  await prompt(1);
  await page.waitForFunction(
    () =>
      document.querySelector('#lens').getBoundingClientRect().top >=
      document.querySelector('#team-ask').getBoundingClientRect().bottom + 7,
  );
  await capture('latest');
  assert.deepEqual(await geometry(), before);
  await ask('scope');
  await ask('attach');
  assert((await get('.askScope').innerText()).includes('离线示例'));
  await ask('scope');
  await ask('attach');
  assert.equal(await get('.askScope').innerText(), '设计师');
  assert(await get('.askPrevious').isHidden());
  assert(await get('.askTools').isHidden());
  assert((await get('.askAnswers article').innerText()).includes('给出界面层级'));
  await ask('history');
  assert(await get('.askPrevious').isVisible());
  await ask('history');
  await ask('actions');
  await ask('save');
  await ask('drafts');
  await act('close');
  await ask('actions');
  await ask('handoff');
  await act('confirm');
  assert((await get('#fail').innerText()).includes('草稿'));
  await act('close');
  assert.equal(await main.inputValue(), '主对话未发送');
  await input.fill('草稿');
  await input.press('Shift+Enter');
  await input.evaluate((el) => {
    el.dispatchEvent(new CompositionEvent('compositionstart'));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    el.dispatchEvent(new CompositionEvent('compositionend'));
  });
  assert.equal(await input.inputValue(), '草稿\n');
  await ask('pin');
  await act('switch:T-2');
  assert.equal(await input.inputValue(), '');
  await input.fill('验收缺口');
  await input.press('Enter');
  await get('.askAnswers dl').waitFor();
  await act('switch:T-1');
  assert.equal(await input.inputValue(), '草稿\n');
  await ask('pin');
  await input.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await main.fill('');
  await page.keyboard.press('Meta+Shift+j');
  await ask('actions');
  await ask('handoff');
  await act('close');
  assert.equal(await main.inputValue(), '');
  await ask('actions');
  await ask('handoff');
  await act('confirm');
  assert.match(await main.inputValue(), /给出界面层级/);
  await act('theme');
  await act('ask-panel');
  await capture('dark');
  await input.fill('帮我发布');
  await input.press('Enter');
  await ask('actions');
  assert(await get('[data-ask=handoff]').isHidden());
  await page.keyboard.press('Escape');
  assert(await input.isVisible());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: width === 820 ? 580 : 800 });
    await capture('small-' + width);
    await ask('more');
    await prompt(0);
    assert(await get('.askAnswers dl').isVisible());
    await page.mouse.click(3, 3);
    await panel.waitFor({ state: 'hidden' });
    await act('ask-panel');
    await input.waitFor();
  }
  // Exercise the UI with the writable flag removed and with a remote operator.
  for (const remote of [false, true]) {
    await page.route('**/state', async (r) => {
      const response = await r.fetch();
      if (response.status() !== 200) return r.fulfill({ response });
      const json = await response.json();
      delete json.duties;
      await r.fulfill({ response, json: { ...json, remote, writable: remote, allowRun: false } });
    });
    await page.reload();
    await act('ask-panel');
    await prompt(0);
    await ask('actions');
    assert(await get('[data-ask=handoff]').isHidden());
    assert(await get('[data-ask=save]').isVisible());
    await page.unroute('**/state');
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    'PASS floating query, unchanged graph, isolated drafts, confirmation, history, IME, narrow, remote and read-only; no POST',
  );
};
