import test from 'node:test';
import assert from 'node:assert/strict';
import load from '../support/kernel-harness.js';
import settings from '../../src/core/settings.js';
import { create as createDeliverySession } from '../../src/core/delivery-session.js';
import * as policy from '../../src/core/routing-policy.js';
import * as probe from '../../src/page/network-probe.js';
const A = 'upos-sz-mirrorcosov.bilivideo.com', B = 'upos-sz-mirroraliov.bilivideo.com';
const C = 'upos-tf-all-tx.bilivideo.com';
const media = host => `https://${host}/upgcxcode/21/video.m4s?token=PRIVATE`;
const peer = media('upos-sz-302ppio.bilivideo.com');
const payload = () => ({ data: { dash: { video: [{ id: 120, baseUrl: peer, backupUrl: [] }] } } });
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

test('settings v4 is the single default authority and cannot be replaced by an unvalidated route pool', () => {
  assert.deepEqual(Object.keys(policy).sort(), ['addressForHost', 'createPolicy']);
  const config = settings.normalize({ pcdnHost: 'attacker.test', candidatePool: ['attacker.test'], maxDepth: 9000 });
  assert.equal(config.schemaVersion, 5);
  assert.equal(config.pcdnHost, A);
  assert.deepEqual(config.candidatePool, settings.candidatePool);
  assert.equal(config.candidatePool.length, 8);
  const gone = 'upos-sz-mirrorhwov.bilivideo.com', choice = value => { const { selection, pcdnHost } = settings.normalize({ selection: 'fixed', pcdnHost: gone, ...value }); return [selection, pcdnHost]; };
  assert.deepEqual(choice(), ['auto', A], 'a built-in server that no longer exists gives way to Automatic');
  assert.deepEqual(choice({ customHosts: [gone] }), ['fixed', gone], 'the user may still add it');
  assert.equal(config.maxDepth, 20);
});

test('a media file is recognized by its path, whatever its query or fragment holds', () => {
  const file = `https://${A}/upgcxcode/21/123-1-30080.m4s`, delivery = createDeliverySession();
  delivery.collect({ data: { dash: { video: [{ id: 80, baseUrl: file + '?token=1', backupUrl: [] }] } } });
  for (const tail of ['', '?token=2', '?next=/upgcxcode/9/456-1-30080.m4s', '#part/2', '#a?b/c', '?a#b/c']) assert.equal(delivery.get(file + tail)?.cid, '123', tail);
  for (const other of ['data:application/wasm;base64,AGFz/bQEA', `https://${A}/?file=/123-1-30080.m4s`, '']) assert.equal(delivery.get(other), null, other);
});

test('addresses are kept for the last eight videos and the playing one; a new manifest brings an older video back', () => {
  const delivery = createDeliverySession(), file = cid => `https://${A}/upgcxcode/21/${cid}-1-30080.m4s?token=1`;
  const collect = cid => delivery.collect({ data: { dash: { video: [{ id: 80, baseUrl: file(cid), backupUrl: [] }] } } });
  collect(100); delivery.play('100'); for (let cid = 101; cid <= 112; cid++) collect(cid);
  assert.ok(delivery.get(file(100)), 'the playing video'); assert.ok(delivery.get(file(105)) && delivery.get(file(112)), 'recent videos');
  assert.equal(delivery.get(file(104)), null, 'an older video'); const session = delivery.session('104');
  collect(104); assert.ok(delivery.get(file(104))); assert.equal(delivery.session('104'), session, 'its record stays');
});

test('user servers accept UPOS and bcache hosts only, never shared ones, and stay a short saved list', () => {
  const bcache = 'cn-jxnc-cmcc-bcache-06.bilivideo.com', describe = policy.createPolicy().describe;
  for (const host of [bcache, 'CN-HK-EQ-BCACHE-01.bilivideo.cn', 'upos-sz-mirrorcos.bilivideo.net', 'https://upos-sz-mirrorcustom.bilivideo.com/']) {
    assert.equal(settings.isCdnHost(host), true, host);
    const clean = settings.patch({ pcdnHost: host }).pcdnHost, facts = describe(media(clean));
    assert.equal(facts.distribution && !facts.shared && !facts.relaySource, true, host);
  }
  for (const host of ['upos-sz-302ppio.bilivideo.com', 'upos-sz-mirror14b.bilivideo.com', 'cn-jxnc-cmcc-bcache-06.mcdn.bilivideo.cn',
    'cn-jxnc-cmcc-bcache-06.bilivideo.com:8082', 'cn-jxnc-cmcc-bcache-06.bilivideo.com/path', 'cn-jxnc-cmcc-bcache-06.akamaized.net',
    'cn-jxnc-cmcc-bcache-06.example.com', 'cn-jxnc-cmcc-01-06.bilivideo.com', 'xy1x2x3x4xy.mcdn.bilivideo.cn', 'upos-hz-mirrorakam.akamaized.net',
    'node.mountaintoys.cn', '192.0.2.1', 'cn-1.2.3-bcache-06.bilivideo.com'])
    assert.equal(settings.isCdnHost(host), false, host);
  const many = Array.from({ length: 12 }, (_, index) => `upos-sz-mirror${index}x.bilivideo.com`);
  const config = settings.normalize({ customHosts: [' ' + bcache.toUpperCase(), bcache, A, 'upos-sz-302ppio.bilivideo.com', 42, ...many] });
  assert.deepEqual(config.customHosts, [bcache, ...many.slice(0, settings.customHostsMax - 1)]);
  assert.equal(config.customHosts.length, 8);
  assert.deepEqual(settings.normalize({}).customHosts, []); assert.equal(settings.normalize({}).startOnBest, true);
  assert.equal(settings.normalize({ startOnBest: false }).startOnBest, false);
  assert.equal(settings.normalize({ selection: 'fixed', pcdnHost: bcache }).pcdnHost, bcache);
  assert.equal(settings.normalize({ selection: 'fixed', pcdnHost: 'upos-sz-302ppio.bilivideo.com' }).selection, 'auto');
});

test('restricted routing replaces shared delivery addresses while preserving healthy, live and analytics URLs', () => {
  const route = policy.createPolicy({ selection: 'fixed', pcdnHost: B }).route;
  for (const host of ['upos-sz-302ppio.bilivideo.com', 'upos-sz-mirror14b.bilivideo.com',
    'node.mountaintoys.cn', 'node.nexusedgeio.com', 'node.ahdohpiechei.com', '192.0.2.1:8443', '[2001:db8::1]']) {
    assert.equal(route(media(host)).url, media(B), host);
  }
  const analytics = 'https://data.bilibili.com/log?media=' + encodeURIComponent(peer);
  for (const url of [media(A), media('upos-hz-mirrorakam.akamaized.net'), analytics,
    'https://node.mcdn.bilivideo.cn:443/live-bvc/1/live.flv?os=mcdn']) {
    assert.equal(route(url).url, url);
  }
  assert.equal(route(new URL(peer)).url, media(B));
  assert.equal(route('//node.mountaintoys.cn/upgcxcode/21/video.m4s?token=PRIVATE').url, media(B));
});

test('compatibility relay all, resource-format-only and direct modes retain their distinct wire behavior', () => {
  const resource = 'https://node.mcdn.bilivideo.cn:486/v1/resource/video.m4s?sign=x';
  const ordinary = 'https://node.mcdn.bilivideo.cn:486/upgcxcode/21/video.m4s?token=PRIVATE';
  const relay = url => 'https://proxy-tf-all-ws.bilivideo.com/?url=' + encodeURIComponent(url);
  const all = policy.createPolicy({ mcdnStrategy: 'proxy-all' });
  assert.equal(all.route(resource).url, relay(resource));
  assert.equal(all.route(ordinary).url, relay(ordinary));
  assert.equal(all.route(relay(resource)).url, relay(resource), 'do not wrap an existing relay twice');
  const format = policy.createPolicy({ mcdnStrategy: 'proxy-v1' });
  assert.equal(format.route(resource).url, relay(resource));
  assert.equal(format.route(ordinary).url, media(A));
  assert.equal(policy.createPolicy({ mcdnStrategy: 'replace' }).route(resource).url,
    'https://' + A + '/v1/resource/video.m4s?sign=x');
});

test('scheduler sources and alternate ports have independent switches; ordinary addresses stay', () => {
  const scheduled = media('node.szbdyd.com') + '&xy_usource=' + B;
  assert.equal(policy.createPolicy({}).route(scheduled).url, media(B) + '&xy_usource=' + B);
  const unusual = media(A + ':8443');
  assert.equal(policy.createPolicy({ pcdnHost: B }).route(unusual).url, media(B));
  assert.equal(policy.createPolicy({ pcdnHost: B, portHeuristic: false }).route(unusual).url, unusual);
  for (const raw of [media(A), media('upos-hz-mirrorakam.akamaized.net')]) for (const selection of ['auto', 'fixed'])
    assert.equal(policy.createPolicy({ selection, pcdnHost: B }).route(raw).url, raw, 'the policy leaves ordinary addresses to the router');
  for (const config of [{ enabled: false }, { mode: 'off' }]) assert.equal(policy.createPolicy(config).route(peer).url, peer);
});

test('delivery rendering preserves signed resource spelling and encodes the relay envelope once', () => {
  const source = 'http://name:pass@192.0.2.2:8443/upgcxcode/a%2Fb.m4s?sig=a%2Bb%20c&empty=#';
  assert.equal(policy.addressForHost(source, B), 'https://name:pass@' + B + '/upgcxcode/a%2Fb.m4s?sig=a%2Bb%20c&empty=#');
  assert.equal(policy.addressForHost('https://old.test/video.m4s?', B + ':443'), 'https://' + B + '/video.m4s?');
  assert.throws(() => policy.addressForHost(source, 'other.test/path'));
  const raw = 'https://node.mcdn.bilivideo.cn/v1/resource/a.m4s?sig=a%2Bb%20c';
  const resolved = policy.createPolicy({ mcdnStrategy: 'proxy-all' }).route(raw).url;
  assert.equal(new URL(resolved).searchParams.get('url'), raw);
  assert.equal(policy.createPolicy({}).route(resolved).url, resolved);
});

test('overlapping address facts admit independent intents with an authoritative source preference', () => {
  const raw = media('node.szbdyd.com') + '&os=mcdn&xy_usource=' + C;
  const configured = policy.createPolicy({ selection: 'fixed', pcdnHost: B });
  assert.equal(configured.describe(raw).shared, true);
  assert.equal(configured.describe(raw).scheduler, true);
  assert.equal(new URL(configured.route(raw).url).hostname, C);
  assert.equal(configured.route(raw).reason, 'scheduler-source');
});

test('manifest preparation preserves quality metadata, input objects and mixed address field conventions', () => {
  const input = { result: { video_info: { quality: 120, accept_quality: [120, 116, 80], dash: {
    video: [{ id: 120, width: 3840, height: 2160, codecs: 'hev1.2.4.L153', baseUrl: peer, base_url: peer, backupUrl: [], backup_url: [] }],
    audio: [{ id: 30280, base_url: peer }], dolby: { type: 1, audio: [{ id: 30250, codecs: 'ec-3', baseUrl: peer }] },
    flac: { display: true, audio: { id: 30251, codecs: 'fLaC', base_url: peer } }
  }, durl: [{ order: 1, length: 3000, url: peer.replace('m4s', 'mp4'), backup_url: [] }] } } };
  const before = JSON.stringify(input);
  const result = policy.createPolicy({}).prepare(input);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(input), before);
  const info = result.value.result.video_info, video = info.dash.video[0];
  assert.equal(video.baseUrl, media(A)); assert.equal(video.base_url, media(A));
  assert.deepEqual(video.backupUrl, []);
  assert.deepEqual(video.backup_url, video.backupUrl);
  assert.deepEqual(info.accept_quality, [120, 116, 80]);
  assert.equal(info.quality, 120); assert.equal(video.id, 120); assert.equal(video.width, 3840);
  assert.equal(video.height, 2160); assert.equal(video.codecs, 'hev1.2.4.L153');
  for (const entry of [info.dash.audio[0], info.dash.flac.audio]) assert.equal(entry.backup_url, undefined);
  assert.equal(info.dash.dolby.audio[0].backupUrl, undefined);
  assert.equal(info.dash.dolby.audio[0].codecs, 'ec-3'); assert.equal(info.dash.flac.audio.codecs, 'fLaC');
  assert.equal(info.durl[0].length, 3000);
  assert.deepEqual(info.durl[0].backup_url, []);
});

test('native alternatives retain their exact order and fixed-selection behavior', () => {
  const input = { data: { dash: { video: [{ baseUrl: media(A), backupUrl: [media(B), 'https://cdn.example/video.m4s'] }] } } };
  const prepared = policy.createPolicy({}).prepare(input).value;
  assert.deepEqual(prepared.data.dash.video[0].backupUrl, [media(B), 'https://cdn.example/video.m4s']);
  assert.equal(policy.createPolicy({ selection: 'fixed' }).prepare(input).value, input);
  const disabled = policy.createPolicy({ enabled: false }).prepare(payload());
  assert.equal(disabled.changed, false); assert.equal(disabled.value.data.dash.video[0].baseUrl, peer);
});

test('live manifests can remove shared alternatives only when another usable address survives', () => {
  const slow = { host: 'https://node.mcdn.bilivideo.cn:486', extra: '?os=mcdn' };
  const healthy = { host: 'https://d1--cn-gotcha208.bilivideo.com', extra: '?token=PRIVATE' };
  const prepare = entries => policy.createPolicy({}).prepare({ data: { base_url: '/live-bvc/123/live.flv', url_info: entries } });
  assert.deepEqual(prepare([slow, healthy]).value.data.url_info, [healthy]);
  assert.deepEqual(prepare([slow]).value.data.url_info, [slow]);
  assert.deepEqual(prepare([slow, { ...slow }]).value.data.url_info, [slow, slow]);
  assert.equal(prepare([slow, healthy]).value.data.base_url, '/live-bvc/123/live.flv');
});

test('unrelated JSON is untouched and changed cyclic objects retain their graph without prototype mutation', () => {
  const arbitrary = { count: 3, name: 'ordinary' };
  assert.equal(policy.createPolicy({}).prepare(arbitrary).value, arbitrary);
  const input = JSON.parse('{"__proto__":{"baseUrl":"' + peer + '"}}'); input.self = input;
  const result = policy.createPolicy({}).prepare(input).value;
  assert.notEqual(result, input); assert.equal(result.self, result);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.equal(result.__proto__.baseUrl, media(A)); assert.equal(input.__proto__.baseUrl, peer);
});

test('preparation never copies or edits a payload it leaves alone, and changed payloads keep unrelated text', () => {
  const frozen = value => { for (const child of Object.values(value)) if (child && typeof child === 'object') frozen(child); return Object.freeze(value); };
  let reads = 0;
  const nested = levels => levels ? { child: nested(levels - 1) } : { get title() { reads++; return 'read'; } };
  for (const [config, levels] of [[{}, 25], [{ enabled: false }, 0]]) {
    const state = frozen({ videoData: { title: 'mp4 or m4s?', desc: 'line one\nline two', pic: 'https://i0.hdslb.com/bfs/a.jpg' }, sections: [nested(levels)] });
    reads = 0; const result = policy.createPolicy(config).prepare(state);
    assert.equal(result.value, state); assert.equal(result.changed, false); assert.deepEqual(result.rewrites, []);
    assert.equal(reads, 0, 'a copy would read every property');
  }
  const input = frozen({ title: 'mp4 or m4s?', ...payload() }), result = policy.createPolicy({}).prepare(input);
  assert.equal(result.value.title, 'mp4 or m4s?'); assert.equal(result.value.data.dash.video[0].baseUrl, media(A));
  assert.equal(input.data.dash.video[0].baseUrl, peer); assert.equal(result.rewrites.length, 1);
});

test('addresses split by tabs or line breaks and escaped sharing markers are still recognized', () => {
  const plan = policy.createPolicy({});
  assert.equal(plan.prepare({ url: peer.replace('.m4s', '.m\t4s').replace('/upgcxcode/', '/up\ngcxcode/') }).changed, true);
  for (const query of ['os=mcdn', 'OS=McDn', 'os=%6dcdn', '%6fs=mcdn']) assert.equal(plan.describe(media(B) + '&' + query).shared, true, query);
  for (const query of ['os=cos', 'x=mcdn', 'a=%2C']) assert.equal(plan.describe(media(B) + '&' + query).shared, false, query);
});

test('existing and later playback globals plus JSON revivers use the same independent preparation contract', () => {
  for (const name of ['__playinfo__', '__INITIAL_STATE__', '__NEPTUNE_IS_MY_WAIFU__']) {
    const h = load({ config: { selection: 'fixed' }, globals: { [name]: payload() } });
    assert.equal(h.scope[name].data.dash.video[0].baseUrl, media(A));
    h.scope[name] = payload(); assert.equal(h.scope[name].data.dash.video[0].baseUrl, media(A));
  }
  const h = load({ config: { selection: 'fixed' } });
  const parsed = h.scope.JSON.parse(JSON.stringify(payload()), (key, value) => key === 'id' ? 999 : value);
  assert.equal(parsed.data.dash.video[0].id, 999); assert.equal(parsed.data.dash.video[0].baseUrl, media(A));
});

test('binary fetch string, URL and Request inputs retain native bodies and request options', async () => {
  for (const kind of ['string', 'url', 'request']) {
    const response = new Response('BINARY', { headers: { 'content-type': 'video/mp4' } });
    response.clone = () => { throw Error('A media response must never be cloned'); };
    const h = load({ config: { selection: 'fixed' }, fetch: () => response });
    const controller = new AbortController();
    const input = kind === 'string' ? peer : kind === 'url' ? new URL(peer) :
      new Request(peer, { headers: { Range: 'bytes=10-20' }, credentials: 'omit', signal: controller.signal });
    const result = await h.scope.fetch(input, { cache: 'no-store' });
    assert.equal(result, response); assert.equal(response.bodyUsed, false);
    const call = h.calls.at(-1), effective = new Request(call.input, call.init);
    assert.equal(effective.url, media(A)); assert.equal(effective.cache, 'no-store');
    if (kind === 'request') { assert.equal(effective.headers.get('range'), 'bytes=10-20'); assert.equal(effective.credentials, 'omit'); controller.abort(); assert.equal(effective.signal.aborted, true); }
    assert.equal(await result.text(), 'BINARY');
  }
});

test('transformed metadata responses keep native clone and independent body consumption semantics', async () => {
  const source = new Response(JSON.stringify(payload()), { status: 202, statusText: 'Accepted', headers: { 'content-type': 'application/json', etag: 'old', 'content-length': '1', 'x-server': 'unchanged' } });
  Object.defineProperties(source, { url: { value: 'https://api.bilibili.com/x/player/playurl' }, redirected: { value: true }, type: { value: 'cors' } });
  const h = load({ config: { selection: 'fixed' }, fetch: () => source });
  const result = await h.scope.fetch(source.url), copy = result.clone(), secondCopy = copy.clone();
  for (const response of [result, copy, secondCopy]) {
    assert.equal(response instanceof Response, true); assert.equal(response.url, source.url); assert.equal(response.status, 202);
    assert.equal(response.statusText, 'Accepted'); assert.equal(response.redirected, true); assert.equal(response.type, 'cors');
    assert.equal(response.headers.get('x-server'), 'unchanged'); assert.equal(response.headers.has('etag'), false); assert.equal(response.headers.has('content-length'), false);
    assert.equal((await response.json()).data.dash.video[0].baseUrl, media(A));
    assert.throws(() => response.clone(), TypeError);
  }
});

test('reused XHR objects cannot leak the previous transformed body', () => {
  const h = load({ config: { selection: 'fixed' } });
  const address = 'https://api.bilibili.com/x/player/playurl';
  const xhr = h.xhr(address, { text: JSON.stringify(payload()), complete: true });
  assert.equal(JSON.parse(xhr.responseText).data.dash.video[0].baseUrl, media(A));
  xhr.open('GET', address); xhr.send(); xhr.status = 200; xhr.text = '{"data":{"unrelated":true}}'; xhr.readyState = 4;
  xhr.emit('load'); xhr.emit('loadend', { loaded: xhr.text.length });
  assert.deepEqual(JSON.parse(xhr.responseText), { data: { unrelated: true } });
});

test('synchronous XHR reuse retains the completed body evidence before native fields reset', () => {
  for (const event of ['readystatechange', 'load']) {
    const h = load();
    const xhr = new h.scope.XMLHttpRequest();
    xhr.addEventListener(event, () => { if (xhr.readyState === 4) { xhr.open('GET', media(B)); xhr.send(); } });
    xhr.open('GET', peer); xhr.send(); xhr.status = 200; xhr.responseURL = media(A);
    xhr.emit('progress', { loaded: 256 }); xhr.readyState = 4; xhr.emit(event);
    const completed = h.events.filter(value => value.type === 'transfer' && value.outcome === 'complete');
    assert.equal(completed.length, 1, event);
    assert.equal(completed[0].id, h.events.find(value => value.type === 'request').id);
    assert.equal(completed[0].bytes, 256); assert.equal(completed[0].responseUrl, media(A));
    assert.equal(completed[0].complete, true); assert.equal(xhr.url, media(B));
  }
});

test('lightweight kernel flags expose reload and current delivery state without session records', () => {
  const h = load();
  assert.equal(h.api.getFlags().needReload, false);
  assert.deepEqual(Object.keys(h.api.getFlags()).sort(), ['delivery', 'needReload']);
  assert.equal(h.api.getFlags().delivery.canTest, false);
  assert.equal(h.api.getFlags().delivery.races, undefined);
  h.api.setConfig({ enabled: false });
  assert.equal(h.api.getFlags().needReload, true);
  assert.equal(h.api.getFlags().needReload, h.api.getState().needReload);
  const changed = h.api.getFlags(); changed.needReload = false;
  assert.equal(h.api.getFlags().needReload, true);
});

test('protected capability slots remain inert when a later page publisher assigns SDKs or peer constructors', () => {
  let initialized = 0;
  const h = load({ config: { p2pGuard: true } });
  for (const name of ['PCDNLoader', 'BPP2PSDK', 'SeederSDK']) {
    const gate = h.scope[name];
    h.scope[name] = function Publisher() { initialized++; };
    assert.equal(h.scope[name], gate);
    const instance = new h.scope[name]();
    assert.equal(instance instanceof gate, true);
    assert.equal(instance.on('ready', () => initialized++), undefined);
  }
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
    const gate = h.scope[name]; h.scope[name] = function Publisher() { initialized++; };
    assert.equal(h.scope[name], gate); assert.throws(() => new h.scope[name](), { name: 'NotAllowedError' });
  }
  assert.equal(initialized, 0);
});

test('startup removes legacy ranking and feedback keys without probing or adopting their target', async () => {
  for (const age of [5 * 3600000, 6 * 3600000 + 1, 'corrupt']) {
    const rank = 'bilismooth.routing.rank.v3.America/New_York|en-US', unreleased = rank.replace('.v3.', '.v4.'), old = 'biliSmooth.playback-feedback.v1.America/New_York|en-US';
    const store = new Map([[rank, JSON.stringify({ ranking: [C], at: age === 'corrupt' ? 'bad-time' : 1800000000000 - age })], [unreleased, '{}'],
      [old, JSON.stringify({ version: 1, rows: [{ host: A, stableAt: 0, timeouts: [1799999999000] }] })], ['unrelated', 'retained']]);
    const h = load({ store, fetch: () => { throw Error('startup must not probe'); } });
    h.scope.__playinfo__ = payload(); await h.flush();
    assert.equal(h.calls.length, 0); assert.equal(h.config().pcdnHost, A);
    assert.deepEqual([rank, unreleased, old].filter(key => store.has(key)), []); assert.equal(store.get('unrelated'), 'retained');
    store.set(rank, 'new unrelated observation'); h.scope.__playinfo__ = payload(); await h.flush();
    assert.equal(store.has(rank), true, 'legacy cleanup runs at startup only');
  }
});

test('race cancellation settles even when fetch or body ignores abort and cannot report a winner', async () => {
  for (const stage of ['fetch', 'body']) {
    const timers = new Map(), controller = new AbortController(), winners = [];
    let calls = 0, late;
    const scope = { AbortController, performance: { now: () => 100 }, setTimeout: fn => { timers.set(1, fn); return 1; }, clearTimeout: id => timers.delete(id) };
    const stuck = new Promise(resolve => { late = resolve; });
    const request = probe.race({ scope, now: () => 100, targets: [{host:A,url:media(A)}], range: {start: 0, end: 99}, signal: controller.signal, onWinner: sample => winners.push(sample),
      fetch: () => { calls++; return stage === 'fetch' ? stuck : { status: 206, body: { getReader: () => ({ read: () => stuck }) } }; } });
    await flush(); controller.abort();
    const result = await request;
    assert.equal(calls, 1); assert.equal(result.samples[0].ok, false); assert.equal(result.samples[0].error, 'cancelled');
    assert.equal(result.totalBytes, 0); assert.equal(winners.length, 0); assert.equal(timers.size, 0);
    late(stage === 'fetch' ? { ok: true, status: 200 } : { value: new Uint8Array(100), done: false }); await flush();
    assert.equal(winners.length, 0); assert.equal(result.totalBytes, 0);
  }
});
