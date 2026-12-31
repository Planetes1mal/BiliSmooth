import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { pagePool } from '../support/pages.js';

const root = path.resolve(import.meta.dirname, '../..');
const dist = path.join(root, 'dist/extension');
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const origin = 'http://bilismooth-dashboard.test';
const [cos, ali, hw] = ['upos-sz-mirrorcosov', 'upos-sz-mirroraliov', 'upos-tf-all-hw'].map(name => name + '.bilivideo.com');
const config = { enabled: true, selection: 'auto', pcdnHost: cos, mcdnStrategy: 'proxy-all', portHeuristic: true, stallRecovery: true,
  p2pGuard: false, lang: 'zh', accent: 'blue', theme: 'light', floatingEntryType: 'icon' };
const playing = { present: true, playback: 'playing', frameHealth: { state: 'healthy', ageMs: 16 } };
const state = { status: 'smooth', startupReady: true, hidden: false, availability: null, settingsSave: { status: 'saved' }, needReload: false, reloadReasons: [],
  media: playing, rate: 1, buffer: 30, bufferWallSeconds: 30, actualHost: cos, requestedHost: cos, lastMbps: 40, allowedHosts: [cos, ali, hw],
  delivery: { status: 'native', canTest: true, nextTestAt: 0 }, startup: { playinfoToFirstFrameMs: 900 }, counters: { stalls: 0, recoveries: 0 },
  session: { hosts: [{ host: cos, goodputBps: 40e6, ttfbMedianMs: 120, measuredAt: null }], races: [], switches: [],
    representations: [{ id: 80, kind: 'video', bandwidth: 2e6, height: 1080, codecs: 'hev1', codecId: 12, requested: true, issuedHosts: [cos] }] }, speedSamples: [], events: [] };

const pool = pagePool();
before(() => pool.launch());
after(() => pool.close());

function install({ version, state, config, tabs }) {
  const clone = value => JSON.parse(JSON.stringify(value));
  const fx = window.fx = { calls: [], reloads: [], config: { ...config }, state, failConfig: false, version, tabs };
  const reply = () => {
    const now = Date.now(), fresh = state.lastMbps === null ? {} : { speedObservedAt: now, lastTransferAt: now };
    return { ok: true, result: { ...clone(state), ...fresh, version: fx.version, observedAt: now, sampledAt: now, config: clone(fx.config) } };
  };
  const noop = { addListener() {} };
  window.chrome = {
    runtime: { id: 'fixture', getManifest: () => ({ version }), onMessage: { addListener: fn => { fx.receive = fn; } },
      async sendMessage(message) {
        fx.calls.push(clone(message));
        if (message.action === 'patch') { await fx.hold; Object.assign(fx.config, message.patch); }
        return { ok: true, result: clone(fx.config) };
      } },
    tabs: { async query() { return clone(fx.tabs); }, async get(id) { return clone(fx.tabs.find(tab => tab.id === id)); }, async getCurrent() { return { id: 9 }; }, async update(id) { return { id, windowId: 1 }; },
      async reload(id) { fx.reloads.push(id); },
      async sendMessage(tabId, message) {
        fx.calls.push({ tabId, ...clone(message) });
        if (fx.silent) return undefined;
        if (fx.tabs.find(tab => tab.id === tabId)?.unreachable) throw Error('Could not establish connection. Receiving end does not exist.');
        if (fx.tabs.find(tab => tab.id === tabId)?.frozen) await new Promise(() => {});
        await fx.tabHold;
        if (['config', 'applyRoute', 'reload'].includes(message.action) && fx.failConfig) return { ok: false, error: 'settings-save-failed' };
        if (message.action === 'config') Object.assign(fx.config, message.patch);
        if (message.action === 'applyRoute') Object.assign(fx.config, { enabled: true, selection: 'fixed', pcdnHost: message.patch.host });
        return reply();
      }, onRemoved: noop, onUpdated: noop, onCreated: noop },
    windows: { async update() {} },
    storage: { local: { async get() { return { bilismoothMotion: true }; }, async set() {} }, onChanged: noop }
  };
}

async function open(t, { overrides = {}, settings = {}, tabs, hash = 'overview', colorScheme = 'light', reducedMotion = 'reduce', prepare, clock = 0, expect = 'connected' } = {}) {
  const fixture = { version, state: { ...state, ...overrides }, config: { ...config, ...settings },
    tabs: tabs ?? [{ id: 41, windowId: 1, active: false, title: 'Fixture video', url: 'https://www.bilibili.com/video/BV1fixture/' }] };
  const boot = `<script>localStorage.clear(); sessionStorage.clear(); ${prepare ? `(${prepare})();` : ''} (${install})(${JSON.stringify(fixture)});</script>`;
  const page = await pool.take(t, { viewport: { width: 1280, height: 800 }, colorScheme, reducedMotion, reuse: !clock, async serve(route) {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = path.join(dist, decodeURIComponent(url.pathname)), body = await fs.readFile(file);
    const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)];
    return route.fulfill({ body: type === 'text/html' ? body.toString().replace('<head>', () => '<head>' + boot) : body, contentType: type });
  } });
  if (clock) await page.clock.install();
  await page.goto(`${origin}/control/index.html${tabs?.length === 0 ? '' : '?tab=41'}#${hash}`);
  if (clock) { await page.waitForFunction(() => fx.calls.some(call => call.action === 'state')); await page.clock.runFor(clock); }
  await page.waitForFunction(status => window.BiliSmoothView?.status() === status, expect);
  return page;
}
const sent = (page, ...actions) => page.evaluate(actions => fx.calls.filter(call => actions.includes(call.action)).map(({ action, patch, channel }) => ({ action, patch, channel })), actions);
async function waitSent(page, count, ...actions) {
  await page.waitForFunction(([count, actions]) => fx.calls.filter(call => actions.includes(call.action)).length >= count, [count, actions]);
  return sent(page, ...actions);
}

describe('dashboard', { concurrency: 6 }, () => {
  test('server choices send the documented patch or command', async t => {
    const page = await open(t, { hash: 'routes' });
    await page.locator('label.ropt[data-choice="default"]').click();
    await page.locator('label.ropt[data-choice="auto"]').click();
    await page.locator(`label.ropt[data-choice="${hw}"]`).click();
    const calls = await waitSent(page, 3, 'config', 'applyRoute');
    assert.deepEqual(calls.map(({ action, patch }) => ({ action, patch })), [
      { action: 'config', patch: { enabled: false } },
      { action: 'config', patch: { enabled: true, selection: 'auto' } },
      { action: 'applyRoute', patch: { host: hw } }]);
    await page.locator(`label.ropt[data-choice="auto"]`).click();
    const bcache = 'cn-jxnc-cmcc-bcache-06.bilivideo.com', box = page.getByRole('textbox', { name: '自定义线路' });
    await box.fill('upos-sz-mirrorali.bilivideo.com:8082');
    await page.getByRole('button', { name: '添加' }).click();
    await page.locator('#custom-error').waitFor();
    assert.equal((await waitSent(page, 4, 'config', 'applyRoute')).length, 4);
    await box.fill('CN-JXNC-CMCC-BCACHE-06.bilivideo.com');
    await page.getByRole('button', { name: '添加' }).click();
    const added = (await waitSent(page, 5, 'config', 'applyRoute')).at(-1);
    assert.deepEqual({ action: added.action, patch: added.patch }, { action: 'config', patch: { customHosts: [bcache] } });
    await page.locator(`label.ropt[data-choice="${bcache}"]`).click();
    assert.deepEqual((await waitSent(page, 2, 'applyRoute')).at(-1).patch, { host: bcache });
    await page.getByRole('button', { name: '删除cn-jxnc-cmcc-bcache-06' }).click();
    assert.deepEqual((await waitSent(page, 7, 'config', 'applyRoute')).at(-1).patch, { customHosts: [], selection: 'auto', pcdnHost: cos });
    await page.locator(`label.ropt[data-choice="${bcache}"]`).waitFor({ state: 'detached' });
    assert.equal((await sent(page, 'applyRoute')).length, 2, 'removing does not choose the row');
    await page.locator('.nav a[data-page="overview"]').click();
    await page.locator('.quick select').selectOption(ali);
    assert.deepEqual((await waitSent(page, 3, 'applyRoute')).at(-1).patch, { host: ali });
  });

  test('unknown values read as — and untested servers stay untested', async t => {
    const page = await open(t, { overrides: { lastMbps: null, buffer: null, bufferWallSeconds: null, actualHost: null, session: null, counters: {}, startup: {} } });
    assert.deepEqual((await page.locator('.kpi strong').allTextContents()).map(value => value.trim()), ['—', '—', '—', '—']);
    assert.equal((await page.locator('#live-speed').textContent()).trim(), '—');
    await page.locator('.nav a[data-page="routes"]').click();
    assert.deepEqual(await page.locator('.hostrows .speed').allTextContents(), Array(8).fill('未测速'));
    assert.deepEqual(await page.locator('.hostrows .ttfb').allTextContents(), Array(8).fill('—'));
    assert.deepEqual(await page.locator('.hostrows .fit').allTextContents(), Array(8).fill('—'));
    await page.locator('.nav a[data-page="logs"]').click();
    assert.deepEqual((await page.locator('.stats strong').allTextContents()).map(value => value.trim()), ['—', '—', '—']);
  });

  test('each measured server names the best quality of this video its speed likely covers', async t => {
    const video = (id, bandwidth, requested = false) => ({ id, kind: 'video', bandwidth, height: 0, codecId: 12, requested });
    const session = { races: [], switches: [], representations: [video(120, 12e6), video(80, 2e6, true), video(64, 1e6)],
      hosts: [{ host: cos, goodputBps: 18e6 }, { host: ali, goodputBps: 3e6 - 1 }, { host: hw, goodputBps: 1e6 }] };
    const labels = page => page.locator('.hostrows .fit').evaluateAll(nodes => nodes.slice(0, 3).map(node => [node.textContent, node.classList.contains('warn')]));
    const normal = await open(t, { hash: 'routes', overrides: { session } });
    assert.deepEqual(await labels(normal), [['预计够 4K', false], ['预计够 720P', true], ['可能卡顿', true]]);
    const fast = await open(t, { hash: 'routes', overrides: { session, rate: 2 }, settings: { lang: 'en' } });
    assert.deepEqual(await labels(fast), [['Up to 1080P', false], ['May stutter', true], ['May stutter', true]]);
  });

  test('a test that was stopped or that no server finished reads No result without a check mark', async t => {
    const race = verdict => ({ at: Date.now() - 600000, currentHost: cos, contenders: [ali, hw], verdict, samples: [] });
    const page = await open(t, { hash: 'routes', settings: { lang: 'en' }, overrides: { delivery: { ...state.delivery, status: 'no-result' },
      session: { ...state.session, races: [race('cancelled'), race('no-completion')] } } });
    assert.deepEqual(await page.locator('.records .out').allTextContents(), ['No result', 'No result']);
    for (const id of ['routes', 'overview']) {
      await page.locator(`.nav a[data-page="${id}"]`).click();
      const result = page.locator('.result:visible');
      assert.equal(await result.textContent(), 'No result', id); assert.equal(await result.locator('svg').count(), 0, id);
    }
  });

  test('theme, accent and language apply at once and are saved', async t => {
    const page = await open(t, { hash: 'settings', colorScheme: 'dark', settings: { theme: 'system' } });
    const root = page.locator('html');
    assert.equal(await root.getAttribute('data-theme'), 'dark', 'system follows the color scheme');
    await page.getByRole('radio', { name: '浅色' }).check();
    assert.equal(await root.getAttribute('data-theme'), 'light');
    await page.getByRole('radio', { name: '粉' }).check();
    assert.equal(await root.getAttribute('data-accent'), 'pink');
    await page.getByRole('radio', { name: 'English' }).check();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    assert.equal(await page.locator('.nav a[data-page="routes"]').textContent(), 'Servers');
    assert.deepEqual((await waitSent(page, 3, 'config')).map(call => call.patch), [{ theme: 'light' }, { accent: 'pink' }, { lang: 'en' }]);
  });

  test('starting on the fastest tested server saves at once and applies with Automatic only', async t => {
    const page = await open(t, { hash: 'settings' }), name = '开播时用测得最快的线路';
    assert.equal(await page.getByRole('switch', { name }).isChecked(), true, 'on for a record saved before the switch existed');
    await page.getByRole('switch', { name }).click();
    assert.deepEqual((await waitSent(page, 1, 'config')).map(call => call.patch), [{ startOnBest: false }]);
    const fixed = await open(t, { hash: 'settings', settings: { selection: 'fixed', pcdnHost: hw } });
    assert.equal(await fixed.locator('.line').filter({ has: fixed.getByRole('switch', { name }) }).getAttribute('class'), 'line off');
  });

  test('the floating control switch saves, dims the rest of its card and survives Restore defaults', async t => {
    const page = await open(t, { hash: 'settings' });
    const shown = page.getByRole('switch', { name: '在视频页显示浮窗' });
    assert.equal(await shown.isChecked(), true);
    await shown.click();
    assert.deepEqual((await waitSent(page, 1, 'config')).map(call => call.patch), [{ showFloating: false }]);
    await page.locator('.etiles.off').waitFor();
    await page.getByRole('button', { name: '恢复默认设置' }).click();
    await page.locator('dialog[open] button[value=ok]').click();
    assert.equal((await waitSent(page, 2, 'config')).at(-1).patch.showFloating, false);
  });

  test('a failed save is shown, rolled back and retried', async t => {
    const page = await open(t, { hash: 'settings' });
    const ports = page.getByRole('switch', { name: '识别带端口的地址' });
    await page.evaluate(() => { fx.failConfig = true; });
    await ports.click();
    const notice = page.locator('#notice');
    await notice.getByText('设置没有保存').waitFor();
    await page.waitForFunction(() => document.querySelector('input[data-t-label="ports"]').checked, null);
    await page.evaluate(() => { fx.failConfig = false; });
    await notice.getByRole('button', { name: '重试' }).click();
    await notice.waitFor({ state: 'hidden' });
    assert.equal(await ports.isChecked(), false);
    assert.deepEqual((await sent(page, 'config')).map(call => call.patch), [{ portHeuristic: false }, { portHeuristic: false }]);
  });

  test('a background save that ends after the tab answers again keeps the tab state', async t => {
    const page = await open(t, { hash: 'settings' });
    await page.evaluate(() => { fx.silent = true; return BiliSmoothLive.refresh(true); });
    await page.waitForFunction(() => BiliSmoothView.status() === 'no-response');
    await page.evaluate(() => {
      fx.silent = false; fx.tabHold = new Promise(resolve => { fx.answer = resolve; }); fx.hold = new Promise(resolve => { fx.release = resolve; });
      BiliSmoothLive.refresh(true);
    });
    await page.waitForTimeout(100);
    await page.getByRole('radio', { name: '深色' }).check();
    await page.evaluate(() => { fx.tabHold = null; fx.answer(); });
    await page.waitForFunction(() => BiliSmoothView.status() === 'connected');
    await page.evaluate(() => fx.release());
    await page.waitForFunction(() => fx.config.theme === 'dark');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => typeof BiliSmoothView.getSnapshot()?.media), 'object', 'the snapshot is still the tab state');
  });

  test('opening the Log page shows the existing rows at once and fades in only a new record', async t => {
    const now = Date.now(), row = seq => ({ seq, at: now - 60000 + seq * 1000, type: 'race', reason: 'started', host: cos });
    const page = await open(t, { hash: 'logs', reducedMotion: 'no-preference', overrides: { events: Array.from({ length: 30 }, (_, seq) => row(seq)) },
      prepare: () => { const animate = Element.prototype.animate; window.faded = new Set();
        Element.prototype.animate = function (...args) { if (this.matches('.loglist [role=listitem], .loglist .ent')) faded.add(this); return animate.apply(this, args); }; } });
    await page.waitForFunction(() => document.querySelectorAll('.loglist .ent').length === 30);
    assert.equal(await page.evaluate(() => faded.size), 0, 'rows that were already there');
    await page.evaluate(next => fx.state.events.push(next), row(31));
    await page.waitForFunction(() => document.querySelectorAll('.loglist .ent').length === 31);
    assert.equal(await page.evaluate(() => faded.size), 1, 'the new record');
  });

  test('custom hosts, blocked videos and the entry preview read as in the floating control', async t => {
    const custom = 'upos-sz-mirrorcustom.bilivideo.com';
    const page = await open(t, { hash: 'routes', settings: { selection: 'auto', pcdnHost: custom } });
    await page.locator(`label.ropt[data-choice="${custom}"]`).waitFor();
    const own = Array.from({ length: 8 }, (_, index) => `upos-sz-mirror${index}x.bilivideo.com`);
    const full = await open(t, { hash: 'routes', settings: { customHosts: own } });
    assert.equal(await full.locator('.hostrows .remove:not([hidden])').count(), 8);
    await full.getByRole('textbox', { name: '自定义线路' }).fill('cn-hk-eq-bcache-01.bilivideo.com');
    await full.getByRole('button', { name: '添加' }).click();
    assert.equal((await full.locator('#custom-error').textContent()).trim(), '最多添加 8 条自定义线路。');
    assert.equal((await sent(full, 'config')).length, 0);
    const blocked = await open(t, { hash: 'routes', overrides: { availability: { reason: 'region' } } });
    assert.equal(await blocked.locator('.radios').evaluate(node => node.inert), true);
    const off = await open(t, { hash: 'settings', settings: { enabled: false } });
    assert.equal(await off.locator('.etile .entry').first().getAttribute('data-tone'), 'idle');
    const waiting = await open(t, { hash: 'settings', overrides: { media: { present: false, playback: 'idle' } } });
    assert.deepEqual(await waiting.locator('.etile .entry').allTextContents(), ['', '—秒', '—MB/s', '—MB/s—秒']);
  });

  test('a reload whose save fails says the video was not reloaded', async t => {
    const page = await open(t, { overrides: { needReload: true, reloadReasons: ['playinfo-config'] } });
    await page.evaluate(() => { fx.failConfig = true; });
    await page.locator('#notice').getByRole('button', { name: '刷新视频页' }).click();
    await page.getByText('设置没有确认保存，视频页没有刷新。').waitFor();
  });

  test('an outdated tab asks for a reload; without a tab settings go to the background', async t => {
    const stale = await open(t);
    await stale.evaluate(() => { fx.version = '0.0.0'; });
    await stale.evaluate(() => BiliSmoothLive.refresh(true));
    await stale.locator('#notice').getByText('需要刷新视频页').waitFor();
    await stale.locator('#notice').getByRole('button', { name: '刷新视频页' }).click();
    assert.deepEqual(await stale.evaluate(() => fx.reloads), [41]);

    const empty = await open(t, { tabs: [], hash: 'settings', expect: 'no-tab' });
    await empty.locator('#notice').getByText('没有打开的 B站视频').waitFor();
    await empty.getByRole('radio', { name: '深色' }).check();
    const [patch] = await waitSent(empty, 1, 'patch');
    assert.deepEqual(patch, { action: 'patch', patch: { theme: 'dark' }, channel: 'bilismooth-settings' });
  });

  test('only a loaded tab that never answered is asked to reload after an install or update', async t => {
    const tab = { id: 41, windowId: 1, active: false, title: 'Fixture video', url: 'https://www.bilibili.com/video/BV1fixture/', unreachable: true };
    const page = await open(t, { tabs: [{ ...tab, status: 'loading' }], expect: 'no-response' }), notice = page.locator('#notice');
    await notice.getByText('视频页没有响应').waitFor();
    await page.evaluate(() => { fx.tabs[0].status = 'complete'; return BiliSmoothLive.refresh(true); });
    await notice.getByText('安装或更新扩展后，刷新视频页才能连接。').waitFor();
    await notice.getByRole('button', { name: '刷新视频页' }).click();
    assert.deepEqual(await page.evaluate(() => fx.reloads), [41]);
    await page.evaluate(() => BiliSmoothLive.refresh(true));
    assert.equal(await page.evaluate(() => BiliSmoothView.status()), 'connecting', 'a requested reload is under way');
    await page.evaluate(() => { fx.tabs[0].unreachable = false; return BiliSmoothLive.refresh(true); });
    assert.equal(await page.evaluate(() => BiliSmoothView.status()), 'connected');
    await page.evaluate(() => { fx.tabs[0].unreachable = true; return BiliSmoothLive.refresh(true); });
    assert.equal(await page.evaluate(() => BiliSmoothView.status()), 'no-response', 'this build already answered in that tab');
    const english = await open(t, { tabs: [{ ...tab, status: 'complete' }], settings: { lang: 'en' }, expect: 'stale' });
    await english.locator('#notice').getByText('After BiliSmooth is installed or updated, reload the tab to connect.').waitFor();
  });

  test('the sidebar speed chart hides without samples', async t => {
    const speedSamples = Array.from({ length: 10 }, (_, index) => ({ at: Date.now() - (10 - index) * 1000, mbps: 40 }));
    const page = await open(t, { overrides: { speedSamples } }), chart = page.locator('#live-chart');
    await chart.waitFor();
    await page.evaluate(() => { fx.tabs = []; return BiliSmoothLive.refresh(true); });
    await page.waitForFunction(() => BiliSmoothView.status() === 'no-tab');
    await chart.waitFor({ state: 'hidden' });
  });

  test('a disabled speed test says why, also beside an earlier result', async t => {
    const page = await open(t, { hash: 'routes', overrides: { hidden: true, delivery: { status: 'native', canTest: false, nextTestAt: 0 } } });
    await page.getByText('切回视频页后可以测速').waitFor();
    const used = await open(t, { hash: 'routes', overrides: { delivery: { status: 'switched', activeHost: hw, switchLimitReached: true, canTest: false, nextTestAt: 0 } } });
    for (const name of ['routes', 'overview']) {
      await used.locator(`.nav a[data-page="${name}"]`).click();
      const button = used.locator(`.page[data-page="${name}"]`).getByRole('button', { name: '测速', exact: true });
      assert.equal(await button.isDisabled(), true);
      assert.equal(await button.getAttribute('title'), '整个视频换线已满 4 次，不能再测速');
    }
  });

  test('diagnostics download as a file; clearing the log waits for confirmation', async t => {
    const page = await open(t, { hash: 'logs' });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出诊断' }).click();
    assert.match((await download).suggestedFilename(), /^bilismooth-diagnostics-\d{4}-\d\d-\d\dT[\d-]+Z\.json$/);
    await page.locator('.logtools').getByRole('button', { name: '清空' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: '取消' }).click();
    assert.equal((await sent(page, 'clearEvents')).length, 0);
    await page.locator('.logtools').getByRole('button', { name: '清空' }).click();
    await page.locator('dialog[open] button[value=ok]').click();
    await waitSent(page, 1, 'clearEvents');
  });

  test('the speed chart slides only while the speed changes', async t => {
    const page = await open(t, { reducedMotion: 'no-preference', clock: 1, prepare: () => { const animate = Element.prototype.animate; window.slides = 0;
      Element.prototype.animate = function (...args) { if (this.localName === 'g') slides++; return animate.apply(this, args); }; } });
    const slides = async level => {
      const poll = () => page.evaluate(level => { fx.state.speedSamples = Array.from({ length: 60 }, (_, i) => ({ at: Date.now() - (59 - i) * 1000, mbps: level ? 5 : 5 + i % 7 })); return window.slides; }, level);
      for (let i = 0; i < 2; i++) { await poll(); await page.clock.runFor(1300); }
      const before = await poll();
      for (let i = 0; i < 2; i++) { await page.clock.runFor(1300); await poll(); }
      return await poll() - before;
    };
    assert.equal(await slides(true), 0, 'a flat line');
    assert.ok(await slides(false) > 0, 'a changing line');
  });

  test('a reloaded video tab connects when its page asks for the settings, not at the next poll', async t => {
    const page = await open(t, { tabs: [{ id: 41, windowId: 1, title: 'Fixture video', url: 'https://www.bilibili.com/video/BV1fixture/', status: 'loading', unreachable: true }], expect: 'no-response' });
    const waited = await page.evaluate(async () => {
      const polls = () => fx.calls.filter(call => call.action === 'state').length, count = polls();
      while (polls() === count) await new Promise(resolve => setTimeout(resolve, 5));
      await new Promise(resolve => setTimeout(resolve, 50));
      fx.tabs[0].unreachable = false; const asked = performance.now(), message = { channel: 'bilismooth-settings', action: 'read' };
      fx.receive(message, { id: 'fixture', tab: { id: 42 } }, () => {}); await new Promise(resolve => setTimeout(resolve, 100));
      const other = BiliSmoothView.status();
      fx.receive(message, { id: 'fixture', tab: { id: 41 } }, () => {});
      while (BiliSmoothView.status() !== 'connected') await new Promise(resolve => setTimeout(resolve, 5));
      return { other, ms: performance.now() - asked };
    });
    assert.equal(waited.other, 'no-response', 'another tab does not trigger it');
    assert.ok(waited.ms < 700, `connected after ${Math.round(waited.ms)} ms`);
  });

  test('a video tab that never answers is reported instead of connecting without end', async t => {
    await open(t, { tabs: [{ id: 41, windowId: 1, title: 'Fixture video', url: 'https://www.bilibili.com/video/BV1fixture/', frozen: true }], clock: 3000, expect: 'no-response' });
  });
});
