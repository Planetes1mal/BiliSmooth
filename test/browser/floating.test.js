import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '../..');
let browser, floatingSource;
before(async () => {
  browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
  const result = await build({ absWorkingDir: root, entryPoints: ['src/ui/floating/index.js'], bundle: true, format: 'iife', platform: 'browser',
    target: ['chrome120'], write: false, loader: { '.css': 'text', '.svg': 'text' } });
  floatingSource = result.outputFiles[0].text;
});
after(async () => { await browser?.close(); });

const PAGE = '<!doctype html><style>body{margin:0;background:#fff}.bpx-player-container{position:absolute;left:120px;top:90px;width:1100px;height:620px;background:#18191c}.right-container{position:absolute;left:1250px;top:60px;width:380px;height:900px;background:#e3e5e7}#outside{position:absolute;left:400px;top:20px}</style><button id="outside">page</button><div class="bpx-player-container"><div class="bpx-player"><video></video></div></div><aside class="right-container"></aside>';

async function fixture(t, { origin = 'https://www.bilibili.com', path: page = '/video/BV1u2bg6XECo', state = {}, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1680, height: 940 }, ...options });
  await context.route(origin + '/**', route => route.fulfill({ contentType: 'text/html', body: PAGE }));
  const tab = await context.newPage(), errors = [];
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  tab.setDefaultTimeout(5000);
  tab.on('pageerror', error => errors.push(error.message));
  await tab.goto(origin + page);
  for (const file of ['dist/extension/settings.js', 'src/ui/motion-runtime.js']) await tab.addScriptTag({ path: path.join(root, file) });
  await tab.evaluate(extra => {
    const listeners = new Set(), config = BiliSmoothSettings.normalize(extra.config || {});
    const state = { config, media: { present: true, playback: 'playing', frameHealth: { state: 'healthy', ageMs: 25 } }, observedAt: Date.now(), mediaGeneration: 1,
      bufferWallSeconds: 38.4, lastMbps: 38.56, speedObservedAt: Date.now(), actualHost: 'upos-sz-mirrorcosov.bilivideo.com', allowedHosts: BiliSmoothSettings.fixedHosts,
      delivery: { status: 'native', nativeHost: null, activeHost: null, nextTestAt: 0, switchLimitReached: false, canTest: true, comparedHosts: 0 }, settingsSave: { status: 'saved' }, ...extra, config };
    const notify = () => listeners.forEach(fn => fn());
    window.fixture = { state, calls: [], fail: false, notify };
    window.BiliSmoothRuntime = {
      getConfig: () => structuredClone(state.config),
      getViewState: () => ({ ...structuredClone(state), observedAt: Date.now(), speedObservedAt: state.lastMbps === null ? null : Date.now() }),
      setConfig(patch) { fixture.calls.push({ action: 'config', patch: structuredClone(patch) }); state.config = BiliSmoothSettings.normalize({ ...state.config, ...patch }); state.settingsSave = { status: 'pending' }; notify(); },
      applyRoute(host) { fixture.calls.push({ action: 'route', host }); state.config = BiliSmoothSettings.normalize({ ...state.config, enabled: true, selection: 'fixed', pcdnHost: host }); notify(); return true; },
      async flushSettings() { fixture.calls.push({ action: 'flush' }); state.settingsSave = { status: fixture.fail ? 'error' : 'saved' }; notify(); if (fixture.fail) throw Error('storage-write-failed'); },
      retry() { fixture.calls.push({ action: 'retry' }); state.delivery = { ...state.delivery, status: 'testing', canTest: false }; notify(); return true; },
      resetNetwork() { fixture.calls.push({ action: 'reset' }); }, reload() { fixture.calls.push({ action: 'reload' }); return true; },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
    };
    window.addEventListener('message', event => {
      if (event.data?.__bilismoothFloating === 'open-control') { fixture.calls.push({ action: 'open-control' }); window.postMessage({ __bilismoothFloating: 'opened', id: event.data.id, ok: true }, location.origin); }
    });
  }, state);
  await tab.addScriptTag({ content: floatingSource });
  const host = tab.locator('#bilismooth-floating');
  return { page: tab, context, errors, host };
}
const shadow = (page, selector, fn = node => node.textContent) => page.evaluate(([s, f]) => {
  const node = document.querySelector('#bilismooth-floating').shadowRoot.querySelector(s);
  return node && new Function('node', 'return (' + f + ')(node)')(node);
}, [selector, fn.toString()]);
const phase = page => page.evaluate(() => document.querySelector('#bilismooth-floating').dataset.phase);
const mutate = async (page, code) => { await page.evaluate(code); await page.waitForTimeout(80); };
const rect = locator => locator.boundingBox();
async function settles(host, reached) {
  const end = Date.now() + 5000;
  let box = await rect(host);
  while (!(box && reached(box)) && Date.now() < end) { await new Promise(resolve => setTimeout(resolve, 30)); box = await rect(host); }
  return box;
}
const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe('floating control', { concurrency: 8 }, () => {
  test('mounts collapsed on video paths only (also under a language prefix), avoids the player, and walks entry → preview → panel and back', async t => {
    const off = await fixture(t, { path: '/' });
    await off.page.waitForTimeout(200);
    assert.equal(await off.page.locator('#bilismooth-floating').count(), 0, 'no control on the home page');
    for (const prefixed of ['/en/video/BV1u2bg6XECo', '/zh-Hans/video/BV1u2bg6XECo']) {
      const other = await fixture(t, { path: prefixed });
      await other.host.waitFor({ state: 'visible' });
    }

    const { page, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    assert.equal(await phase(page), 'edge');
    const player = await rect(page.locator('.bpx-player-container')), right = await rect(page.locator('.right-container'));
    const placed = await rect(host);
    assert.ok(!overlaps(placed, player) && !overlaps(placed, right), 'first placement avoids the player and the right column');
    await host.hover(); await page.waitForTimeout(300);
    assert.equal(await phase(page), 'preview');
    assert.equal(await shadow(page, '#preview-speed'), '4.82 MB/s');
    assert.equal(await shadow(page, '#preview-buffer'), '38.4 秒');
    await page.mouse.click(5, 900);
    assert.equal(await phase(page), 'edge', 'outside pointer collapses');
    await page.evaluate(() => BiliSmoothFloating.open());
    assert.equal(await phase(page), 'panel');
    await page.keyboard.press('Escape');
    assert.equal(await phase(page), 'preview');
    await page.keyboard.press('Escape');
    assert.equal(await phase(page), 'edge');
  });

  test('a second copy of the playback bundle leaves the first runtime, network hooks and control in place', async t => {
    const context = await browser.newContext({ viewport: { width: 1680, height: 940 } });
    await context.route('https://www.bilibili.com/**', route => route.fulfill({ contentType: 'text/html', body: PAGE }));
    const page = await context.newPage(), errors = [], bundle = { path: path.join(root, 'dist/extension/playback.js') };
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://www.bilibili.com/video/BV1u2bg6XECo');
    await page.addScriptTag(bundle);
    await page.evaluate(() => {
      window.installed = () => ({ runtime: BiliSmoothRuntime, floating: BiliSmoothFloating, fetch: window.fetch, parse: JSON.parse, xhr: XMLHttpRequest,
        open: XMLHttpRequest.prototype.open, send: XMLHttpRequest.prototype.send, pushState: history.pushState });
      window.first = installed();
    });
    await page.addScriptTag(bundle);
    assert.deepEqual(await page.evaluate(() => Object.entries(installed()).filter(([name, value]) => value !== first[name]).map(([name]) => name)), []);
    assert.equal(await page.locator('#bilismooth-floating').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('the Settings switch keeps the control off video pages and mounts it again without a reload', async t => {
    const { page, host } = await fixture(t, { state: { config: { showFloating: false } } });
    await page.waitForTimeout(200);
    assert.equal(await host.count(), 0, 'off: not mounted');
    await mutate(page, () => { fixture.state.config = BiliSmoothSettings.normalize({ ...fixture.state.config, showFloating: true }); fixture.notify(); });
    await host.waitFor({ state: 'visible' });
    await mutate(page, () => { fixture.state.config = BiliSmoothSettings.normalize({ ...fixture.state.config, showFloating: false }); fixture.notify(); });
    assert.equal(await host.count(), 0, 'turned off: unmounted');
    assert.equal(await page.evaluate(() => BiliSmoothFloating.resetPosition()), true, 'Reset position still answers the dashboard');
  });

  test('a header that renders after the first placement sends the collapsed control to a clear corner', async t => {
    const { page, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    const before = await rect(host);
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="bili-header" style="position:fixed;left:0;top:0;width:100%;height:64px;background:#fff"><a href="/upload" style="position:absolute;right:16px;top:12px">upload</a></div>'));
    await page.waitForTimeout(200);
    const header = await rect(page.locator('.bili-header')), after = await rect(host);
    assert.ok(overlaps(before, header), 'the first placement sat where the header renders');
    assert.ok(!overlaps(after, header), 'the control moved off the header');
  });

  test('a page that adds a button on every frame is scanned a few times, not once per frame, and the last button still counts', async t => {
    const { page, context, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    const result = await page.evaluate(async () => {
      const query = document.querySelectorAll; let scans = 0, frames = 0;
      document.querySelectorAll = function (selector) { if (selector.startsWith('a[href]')) scans++; return query.call(this, selector); };
      const box = document.querySelector('#bilismooth-floating').getBoundingClientRect(), end = performance.now() + 900;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        document.body.insertAdjacentHTML('beforeend', '<button style="position:fixed;left:0;top:0;width:8px;height:8px"></button>'); frames++;
      }
      document.body.insertAdjacentHTML('beforeend', `<button id="last" style="position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px"></button>`);
      await new Promise(resolve => setTimeout(resolve, 400));
      return { scans, frames };
    });
    assert.ok(result.frames > 20 && result.scans >= 2 && result.scans <= 9, JSON.stringify(result));
    assert.ok(!overlaps(await rect(host), await rect(page.locator('#last'))), 'the control moved off the last button');
    await context.close();
  });

  test('a class that changes inside the player, as it does while the mouse moves, does not place the control again; one on the player does', async t => {
    const { page, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    const placements = change => page.evaluate(async change => {
      const frame = () => new Promise(requestAnimationFrame), host = document.querySelector('#bilismooth-floating');
      const target = document.querySelector(change), before = Number(host.dataset.layoutRevision);
      for (let i = 0; i < 10; i++) { target.classList.toggle('state-hover'); await frame(); await frame(); }
      return Number(host.dataset.layoutRevision) - before;
    }, change);
    await page.evaluate(() => { const area = document.createElement('div'), video = document.querySelector('video'); area.className = 'bpx-player-video-area'; video.replaceWith(area); area.append(video); });
    await page.setViewportSize({ width: 1600, height: 940 }); await page.waitForTimeout(300);
    assert.equal(await placements('.bpx-player-video-area'), 0);
    assert.ok(await placements('.bpx-player') > 0);
  });

  test('a scroll ends the settling, even when the page returns to the same position', async t => {
    const { page, context, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    await page.evaluate(async () => {
      document.body.insertAdjacentHTML('beforeend', '<div style="height:4000px"></div>');
      const scrolled = () => new Promise(resolve => addEventListener('scroll', resolve, { once: true }));
      let done = scrolled(); scrollTo(0, 200); await done; done = scrolled(); scrollTo(0, 0); await done;
    });
    const before = await rect(host);
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="bili-header" style="position:fixed;left:0;top:0;width:100%;height:64px;background:#fff"></div>'));
    await page.waitForTimeout(400);
    assert.deepEqual(await rect(host), before);
    await context.close();
  });

  test('a change that waits for its scan still counts when a scroll, the pointer, a press, opening the panel or the end of the window comes first', async t => {
    await Promise.all([
      ['scroll', page => page.evaluate(() => scrollTo(0, 150))],
      ['pointer', (page, at) => page.mouse.move(at.x + 20, at.y + 20)],
      ['press', page => page.evaluate(() => document.querySelector('#bilismooth-floating').shadowRoot.querySelector('#entry').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, isPrimary: true, pointerType: 'touch', bubbles: true, composed: true })))],
      ['open', page => page.evaluate(() => BiliSmoothFloating.open())],
      ['end', page => page.evaluate(() => { const now = performance.now.bind(performance); performance.now = () => now() + 5000; })],
      ['scroll to a link', page => page.evaluate(() => scrollTo(0, 150)), true]
    ].map(async ([name, next, stays]) => {
      const { page, context, host } = await fixture(t);
      await host.waitFor({ state: 'visible' });
      const at = await rect(host);
      await page.evaluate(async ({ at, covers }) => {
        const add = style => document.body.insertAdjacentHTML('beforeend', `<button style="${style}"></button>`), frames = async () => { for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame); };
        document.body.insertAdjacentHTML('beforeend', '<div style="height:4000px"></div>');
        add(`position:absolute;left:${at.x}px;top:${at.y + 150}px;width:40px;height:40px`);
        await new Promise(resolve => setTimeout(resolve, 600));
        add('position:fixed;left:0;top:0;width:8px;height:8px'); await frames();
        add(covers ? `position:fixed;left:${at.x}px;top:${at.y}px;width:40px;height:40px` : 'position:fixed;left:0;top:0;width:8px;height:8px'); await frames();
      }, { at, covers: !stays });
      await next(page, at); await page.waitForTimeout(400);
      const now = await rect(host);
      if (stays) assert.deepEqual(now, at, name);
      else assert.ok(!overlaps(now, at), name);
      if (name === 'pointer') assert.equal(await phase(page), 'edge', 'the preview stays closed when the control leaves the pointer');
      await context.close();
    }));
  });

  test('a resize while the page renders judges the corner against the page at its new size', async t => {
    const { page, context, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<button style="position:fixed;right:480px;top:0;width:130px;height:60px"></button>'));
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const add = () => { document.body.insertAdjacentHTML('beforeend', '<button style="position:fixed;left:0;top:0;width:8px;height:8px"></button>'); if (innerWidth > 1200) requestAnimationFrame(add); };
      add();
    });
    await page.setViewportSize({ width: 1200, height: 940 }); await page.waitForTimeout(400);
    const box = await rect(host);
    assert.deepEqual([box.x, box.y], [1152, 8]);
    await context.close();
  });

  test('other Bilibili hosts get no control and no page watchers, and Reset position still answers', async t => {
    const { page, context, host, errors } = await fixture(t, { origin: 'https://live.bilibili.com', path: '/123' });
    assert.equal(await host.count(), 0);
    assert.deepEqual(await page.evaluate(() => ['pushState', 'replaceState'].map(name => Object.hasOwn(history, name))), [false, false]);
    assert.equal(await page.evaluate(() => BiliSmoothFloating.resetPosition()), true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('unknown and blocked values show — and disable testing; Bilibili default turns routing off without a test', async t => {
    const { page, host } = await fixture(t, { state: { lastMbps: null, bufferWallSeconds: null } });
    await host.waitFor({ state: 'visible' });
    await page.evaluate(() => BiliSmoothFloating.open());
    assert.equal(await shadow(page, '#speed'), '—');
    assert.equal(await shadow(page, '#buffer'), '—');
    await mutate(page, () => { fixture.state.availability = { reason: 'region' }; fixture.notify(); });
    assert.equal(await shadow(page, '#panel-state b'), '所在地区无法播放');
    assert.equal(await shadow(page, '#test', node => node.disabled), true);
    assert.equal(await shadow(page, '#server', node => node.disabled), true);
    await mutate(page, () => { delete fixture.state.availability; fixture.state.config = BiliSmoothSettings.normalize({ ...fixture.state.config, enabled: false }); fixture.notify(); });
    assert.equal(await shadow(page, '#server-value'), 'B站默认');
    assert.equal(await shadow(page, '#test', node => node.disabled), true, 'testing needs Automatic');
    assert.equal(await shadow(page, '#panel-state b'), '使用 B站默认线路');
  });

  test('the server menu writes Automatic, Bilibili default and fixed servers through the contract', async t => {
    const { page, host } = await fixture(t, { state: { config: { enabled: false } } });
    await host.waitFor({ state: 'visible' });
    await page.evaluate(() => BiliSmoothFloating.open());
    const pick = async value => {
      await host.locator('#server').click();
      await host.locator(`#server-menu [data-choice="${value}"]`).click();
      await page.waitForTimeout(60);
    };
    await pick('auto');
    await pick('default');
    await pick('upos-sz-mirroraliov.bilivideo.com');
    const calls = await page.evaluate(() => fixture.calls.filter(call => call.action !== 'flush'));
    assert.deepEqual(calls, [
      { action: 'config', patch: { enabled: true, selection: 'auto' } },
      { action: 'config', patch: { enabled: false } },
      { action: 'route', host: 'upos-sz-mirroraliov.bilivideo.com' }
    ]);
    assert.equal(await shadow(page, '#server-value'), '阿里云海外');
  });

  test('test speed, save failure and retry, opening the dashboard', async t => {
    const { page, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    await page.evaluate(() => BiliSmoothFloating.open());
    await host.locator('#test').click(); await page.waitForTimeout(60);
    assert.equal(await shadow(page, '#feedback'), '正在测速…');
    await mutate(page, () => { fixture.state.delivery = { ...fixture.state.delivery, status: 'current-fastest', activeHost: 'upos-sz-mirrorcosov.bilivideo.com' }; fixture.notify(); });
    assert.equal(await shadow(page, '#feedback'), '测速完成，腾讯云海外最快');
    await mutate(page, () => { fixture.state.delivery = { ...fixture.state.delivery, status: 'testing' }; fixture.notify(); });
    await mutate(page, () => { fixture.state.delivery = { ...fixture.state.delivery, status: 'switched', activeHost: 'upos-sz-mirroraliov.bilivideo.com' }; fixture.notify(); });
    assert.equal(await shadow(page, '#feedback'), '测速完成，腾讯云海外最快', 'a later automatic test does not replace the result');
    await mutate(page, () => { fixture.state.mediaGeneration = 2; fixture.notify(); });
    assert.equal(await shadow(page, '#feedback'), '', 'a new video clears the result');
    for (const [status, text] of [['no-result', '没有结果'], ['native', '']]) {
      await mutate(page, () => { fixture.state.delivery = { ...fixture.state.delivery, status: 'native', canTest: true }; fixture.notify(); BiliSmoothFloating.open(); });
      await host.locator('#test').click(); await page.waitForTimeout(60);
      assert.equal(await shadow(page, '#feedback'), '正在测速…');
      await mutate(page, `fixture.state.delivery = { ...fixture.state.delivery, status: '${status}' }; fixture.notify();`);
      assert.equal(await shadow(page, '#feedback'), text, status); assert.equal(await shadow(page, '#feedback', node => node.dataset.tone), '', status);
    }
    await mutate(page, () => { fixture.state.reloadReasons = ['storage-read-failed']; fixture.notify(); });
    assert.equal(await shadow(page, '#feedback'), '设置还没同步，可以在仪表盘重新连接。');
    await mutate(page, () => { fixture.state.reloadReasons = []; fixture.notify(); });
    assert.equal(await shadow(page, '#feedback'), '', 'the read failure clears once settings read again');
    await page.evaluate(() => BiliSmoothFloating.open());
    await page.evaluate(() => { fixture.fail = true; });
    await host.locator('#server').click();
    await host.locator('#server-menu [data-choice="default"]').click(); await page.waitForTimeout(80);
    assert.equal(await shadow(page, '#save-notice', node => node.hidden), false);
    await page.evaluate(() => { fixture.fail = false; });
    await host.locator('#save-notice button').click(); await page.waitForTimeout(80);
    assert.equal(await shadow(page, '#save-notice', node => node.hidden), true);
    await host.locator('[data-action=dashboard]').click(); await page.waitForTimeout(60);
    assert.ok(await page.evaluate(() => fixture.calls.some(call => call.action === 'open-control')));
  });

  test('dragging snaps to an edge and persists; arrows move; Home and the menu reset; full screen hides', async t => {
    const { page, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    const start = await rect(host);
    await page.mouse.move(start.x + 10, start.y + 10); await page.mouse.down();
    await page.mouse.move(400, 300, { steps: 6 }); await page.mouse.move(14, 300, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(500);
    const snapped = await settles(host, box => Math.abs(box.x - 8) <= 1);
    await page.waitForFunction(() => !document.querySelector('#bilismooth-floating').style.transform);
    assert.ok(Math.abs(snapped.x - 8) <= 1, 'snapped to the left edge');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bilismooth.panel.position.v3'))?.snapX);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bilismooth.panel.position.v3')));
    assert.equal(saved.snapX, 'left');
    await page.mouse.move(700, 880); await page.waitForFunction(() => document.querySelector('#bilismooth-floating').dataset.phase === 'edge');
    await host.locator('#entry').focus(); await page.waitForFunction(() => document.querySelector('#bilismooth-floating').shadowRoot.activeElement);
    await page.keyboard.press('Escape'); await page.waitForFunction(() => { const host = document.querySelector('#bilismooth-floating'); return host.dataset.phase === 'edge' && host.shadowRoot.activeElement?.id === 'entry'; });
    await page.keyboard.press('ArrowRight');
    assert.ok((await settles(host, box => box.x > snapped.x)).x > snapped.x, 'arrow key moves');
    await page.keyboard.press('Home');
    const reset = await settles(host, box => box.x > 1000);
    assert.ok(reset.x > 1000, 'Home returns to the default corner');
    await mutate(page, () => document.querySelector('.bpx-player').classList.add('mode-webfullscreen'));
    await page.evaluate(() => BiliSmoothFloating.refresh()); await host.waitFor({ state: 'hidden' });
    await mutate(page, () => document.querySelector('.bpx-player').classList.remove('mode-webfullscreen'));
    await page.evaluate(() => BiliSmoothFloating.refresh()); await host.waitFor({ state: 'visible' });
    assert.equal(await phase(page), 'edge');
  });

  const POSITION_KEY = 'bilismooth.panel.position.v3';
  const stored = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), POSITION_KEY);
  const withStored = (record, width, height) => ({ viewport: { width, height },
    storageState: { cookies: [], origins: [{ origin: 'https://www.bilibili.com', localStorage: [{ name: POSITION_KEY, value: JSON.stringify(record) }] }] } });
  async function gaps(page, host) {
    const box = await rect(host), { width, height } = page.viewportSize();
    return { left: Math.round(box.x), top: Math.round(box.y), right: Math.round(width - box.x - box.width), bottom: Math.round(height - box.y - box.height) };
  }
  async function dragTo(page, host, x, y) {
    const start = await rect(host);
    await page.mouse.move(start.x + 10, start.y + 10); await page.mouse.down();
    await page.mouse.move(400, 300, { steps: 4 }); await page.mouse.move(x + 10, y + 10, { steps: 4 });
  }

  async function choose(page, host, name) {
    await page.evaluate(() => BiliSmoothFloating.open());
    await host.locator('#more').click();
    await host.locator(`[data-corner=${name}]`).click();
    assert.equal(await page.evaluate(() => document.querySelector('#bilismooth-floating').shadowRoot.activeElement?.id), 'more', 'focus returns to the menu button');
  }
  const storedCorner = async page => { const { snapX, snapY } = await stored(page); return [snapX, snapY]; };

  test('web full screen on a bangumi page, where a layer around the player fills the window, hides the control', async t => {
    const { page, host } = await fixture(t, { path: '/bangumi/play/ss28747' });
    await host.waitFor({ state: 'visible' });
    const screen = name => page.evaluate(name => {
      const player = document.querySelector('.bpx-player-container'), layer = player.closest('#layer') || document.createElement('div');
      if (!layer.id) { layer.id = 'layer'; player.replaceWith(layer); layer.append(player); }
      layer.style.cssText = name === 'web' ? 'position:fixed;inset:0' : '';
      player.style.cssText = name === 'web' ? 'position:relative;left:0;top:0;width:100%;height:100%' : '';
      player.dataset.screen = name;
    }, name);
    await screen('web'); await host.waitFor({ state: 'hidden' });
    await screen('normal'); await host.waitFor({ state: 'visible' });
  });

  test('Home, the menu and the dashboard reset store the corner; it follows a resize, holds in another window and is marked in the menu', async t => {
    const open = async () => {
      const opened = await fixture(t);
      await opened.host.waitFor({ state: 'visible' });
      await opened.page.evaluate(() => document.querySelector('.right-container').remove());
      return opened;
    };
    const ways = {
      home: async (page, host) => { await host.locator('#entry').focus(); await page.keyboard.press('Home'); },
      menu: (page, host) => choose(page, host, 'reset'),
      dashboard: page => page.evaluate(() => BiliSmoothFloating.resetPosition())
    };
    await Promise.all(Object.entries(ways).map(async ([name, reset]) => {
      const { page, host } = await open();
      await choose(page, host, 'topRight');
      assert.deepEqual(await storedCorner(page), ['right', 'top']);
      await page.mouse.click(5, 900);
      await reset(page, host);
      assert.deepEqual(await storedCorner(page), ['right', 'bottom'], name);
      for (const [width, height] of [[1680, 940], [2400, 1300], [1000, 700]]) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(120);
        const { right, bottom } = await gaps(page, host);
        assert.deepEqual({ right, bottom }, { right: 8, bottom: 8 }, `${name} at ${width}x${height}`);
      }
    }));
    const { page, context, host, errors } = await open();
    await choose(page, host, 'topRight');
    await host.locator('#more').click();
    assert.deepEqual(await page.evaluate(() => [...document.querySelector('#bilismooth-floating').shadowRoot.querySelectorAll('[data-corner][aria-current=true]')].map(node => node.dataset.corner)), ['topRight']);
    const record = await stored(page);
    assert.deepEqual(errors, []);
    await context.close();
    const other = await fixture(t, withStored(record, 2400, 1300));
    await other.host.waitFor({ state: 'visible' });
    const { right, top } = await gaps(other.page, other.host);
    assert.deepEqual({ right, top }, { right: 8, top: 8 });
    await other.context.close();
  });

  test('a chosen corner comes back after a reload where the control was, whatever the page shows there', async t => {
    const clear = page => page.evaluate(() => document.querySelector('.right-container').remove());
    await Promise.all([['bottomRight', true, { right: 8, bottom: 8 }], ['bottomRight', false, { left: 8, bottom: 8 }], ['topRight', true, { right: 8, top: 8 }]].map(async ([name, clearFirst, expected]) => {
      const { page, context, host } = await fixture(t);
      await host.waitFor({ state: 'visible' });
      if (clearFirst) await clear(page);
      await choose(page, host, name);
      const record = await stored(page);
      await context.close();
      const later = await fixture(t, withStored(record, 1680, 940));
      await later.host.waitFor({ state: 'visible' });
      await later.page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="bili-header" style="position:fixed;left:0;top:0;width:100%;height:64px"></div>'));
      await later.page.waitForTimeout(200);
      const actual = await gaps(later.page, later.host);
      assert.deepEqual(Object.fromEntries(Object.keys(expected).map(side => [side, actual[side]])), expected, `${name}, ${clearFirst ? 'clear' : 'covered'}`);
      await later.context.close();
    }));
  });

  test('Reset position stores the corner by name while the control is not mounted', async t => {
    const { page, context } = await fixture(t, { ...withStored({ xSide: 'left', ySide: 'top', x: 300, y: 300, snapX: null, snapY: null }, 1680, 940), state: { config: { showFloating: false } } });
    await page.evaluate(() => BiliSmoothFloating.resetPosition());
    assert.deepEqual(await stored(page), { anchor: 'bottomRight' });
    await context.close();
  });

  test('positions stored by 2.8.x and 3.0.0 still load', async t => {
    for (const [record, expected] of [
      [{ anchor: 'topLeft' }, { left: 8, top: 8 }],
      [{ xSide: 'right', ySide: 'bottom', x: 1672, y: 932, snapX: null, snapY: null }, { right: 728, bottom: 368 }],
      [{ xSide: 'right', ySide: 'top', x: 1672, y: 500, snapX: 'right', snapY: null }, { right: 8, top: 500 }]
    ]) {
      const { page, context, host } = await fixture(t, withStored(record, 2400, 1300));
      await host.waitFor({ state: 'visible' });
      const actual = await gaps(page, host);
      assert.deepEqual(Object.fromEntries(Object.keys(expected).map(side => [side, actual[side]])), expected);
      assert.deepEqual(await stored(page), record, 'loading does not rewrite the record');
      await context.close();
    }
  });

  test('a relayout, opening the panel or collapsing it during the snap still ends at the edge', async t => {
    await Promise.all([[() => document.querySelector('#outside').classList.add('changed')], [() => BiliSmoothFloating.open()],
      [() => { fixture.state.mediaGeneration = 2; fixture.notify(); }, true]].map(async ([disturb, panel]) => {
      const { page, context, host } = await fixture(t);
      await host.waitFor({ state: 'visible' });
      if (panel) { await page.evaluate(() => BiliSmoothFloating.open()); await page.waitForTimeout(500); }
      await dragTo(page, host, 28, 300);
      await page.evaluate(code => document.addEventListener('pointerup', () => setTimeout(new Function('(' + code + ')()'), 40), { once: true }), disturb.toString());
      await page.mouse.up(); await page.waitForTimeout(500);
      assert.equal((await gaps(page, host)).left, 8, disturb.toString());
      assert.equal((await stored(page)).snapX, 'left');
      await context.close();
    }));
  });

  test('a click on the control during the snap still ends at the edge', async t => {
    const { page, context, host } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    await dragTo(page, host, 28, 300);
    await page.mouse.up(); await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(500);
    assert.equal(await phase(page), 'panel');
    assert.equal((await gaps(page, host)).left, 8);
    await page.setViewportSize({ width: 1500, height: 900 }); await page.waitForTimeout(120);
    assert.equal((await gaps(page, host)).left, 8);
    await context.close();
  });

  test('turning the control off during a drag leaves it collapsed and working when it mounts again', async t => {
    const { page, context, host, errors } = await fixture(t);
    await host.waitFor({ state: 'visible' });
    const show = value => mutate(page, `fixture.state.config = BiliSmoothSettings.normalize({ ...fixture.state.config, showFloating: ${value} }); fixture.notify();`);
    await page.evaluate(() => BiliSmoothFloating.open()); await page.waitForTimeout(500);
    await dragTo(page, host, 500, 200);
    await show(false);
    assert.equal(await host.count(), 0);
    await page.mouse.up(); await page.mouse.move(1400, 930);
    await show(true);
    await host.waitFor({ state: 'visible' });
    const surfaces = () => page.evaluate(() => { const { dataset, shadowRoot } = document.querySelector('#bilismooth-floating'); return [dataset.phase, dataset.dragging, ...['entry', 'preview', 'panel'].filter(id => !shadowRoot.getElementById(id).hidden)]; });
    assert.deepEqual(await surfaces(), ['edge', 'false', 'entry']);
    await host.locator('#entry').focus(); await page.waitForTimeout(60);
    assert.equal(await phase(page), 'preview', 'keyboard focus opens the preview');
    await page.evaluate(() => document.querySelector('#outside').focus()); await page.waitForTimeout(400);
    assert.equal(await phase(page), 'edge', 'the preview retracts once focus leaves');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('theme, accent, language and reduced motion follow the settings; a new video collapses the panel', async t => {
    const { page, host } = await fixture(t, { reducedMotion: 'reduce', colorScheme: 'dark', state: { config: { lang: 'en', accent: 'teal' } } });
    await host.waitFor({ state: 'visible' });
    const data = () => page.evaluate(() => ({ ...document.querySelector('#bilismooth-floating').dataset, lang: document.querySelector('#bilismooth-floating').lang }));
    assert.deepEqual([(await data()).theme, (await data()).accent, (await data()).lang, (await data()).motion], ['dark', 'teal', 'en', 'off']);
    await page.evaluate(() => BiliSmoothFloating.open());
    assert.equal(await shadow(page, '[data-action=dashboard]'), 'Dashboard');
    await mutate(page, () => { fixture.state.mediaGeneration = 2; fixture.notify(); });
    assert.equal(await phase(page), 'edge');
  });
});
