import test from 'node:test';
import assert from 'node:assert/strict';
import loadKernel from '../support/kernel-harness.js';
import settings from '../../src/core/settings.js';
import * as core from '../../src/core/routing-policy.js';
import Kernel from '../../src/page/playback-kernel.js';
const A = settings.candidatePool[0], B = settings.candidatePool[1];
const media = (host = A) => `https://${host}/upgcxcode/1/video.m4s?sign=PRIVATE`;
const peer = media('upos-sz-302ppio.bilivideo.com');
const payload = (base = peer) => ({ data: { dash: { video: [{ id: 120, baseUrl: base, backupUrl: [] }] } } });
const harness = (options = {}) => loadKernel({ ...options, now: 100000 });

test('all playback globals preserve native backups while preparing shared media', () => {
  const h = harness();
  for (const name of ['__playinfo__', '__INITIAL_STATE__', '__NEPTUNE_IS_MY_WAIFU__']) {
    h.scope[name] = payload();
    assert.equal(h.scope[name].data.dash.video[0].baseUrl, media());
    assert.equal(h.scope[name].data.dash.video[0].backupUrl.length, 0);
  }
  const parsed = h.scope.JSON.parse(JSON.stringify(payload()));
  assert.equal(parsed.data.dash.video[0].baseUrl, media());
  const observed = h.events.find(event => event.type === 'payload');
  assert.equal(observed.original.data.dash.video[0].baseUrl, peer);
  assert.equal(observed.prepared.data.dash.video[0].baseUrl, media());
  assert.ok(!JSON.stringify(h.kernel.getState()).includes('PRIVATE'));
});

test('a page state without media addresses is handed back as it is and never counts as a delivered manifest', () => {
  const h = harness({ session: true }), state = { videoData: { title: 'MCDN and bilivideo', part: 'clip.mp4', pic: 'https://i0.hdslb.com/bfs/a.jpg' } };
  h.scope.__INITIAL_STATE__ = state;
  assert.equal(h.scope.__INITIAL_STATE__, state);
  assert.equal(h.api.getState().startup.firstPlayinfoAt, null);
  h.api.setConfig({ selection: 'fixed' });
  assert.equal(h.api.getViewState().needReload, false);
  h.scope.__INITIAL_STATE__ = payload();
  assert.equal(h.scope.__INITIAL_STATE__.data.dash.video[0].baseUrl, media());
  assert.notEqual(h.api.getState().startup.firstPlayinfoAt, null);
});

test('a page global counts as a manifest for every address form that routing treats as media', () => {
  const numeric = '203.0.113.9:8443', other = 'edge.example.com:4483', resource = '/v1/resource/123-1-30080.m4s?sign=x';
  const track = baseUrl => ({ data: { dash: { video: [{ id: 80, bandwidth: 1000, baseUrl, backupUrl: [] }] } } });
  const address = value => value.data.dash.video[0].baseUrl;
  for (const [raw, expected] of [[`https://${numeric}${resource}`, `https://${A}${resource}`], [`https://${other}${resource}`, `https://${A}${resource}`],
    [`http://${numeric}/x/123-1-30080.MP4`, `https://${A}/x/123-1-30080.MP4`], [`//${numeric}/live-bvc/1/x`, `//${numeric}/live-bvc/1/x`],
    [`https://${other}/a.m\t4s`, `https://${A}/a.m4s`], ['https://media.example/a.m3u8', 'https://media.example/a.m3u8']]) {
    for (const name of ['__playinfo__', '__INITIAL_STATE__', '__NEPTUNE_IS_MY_WAIFU__']) {
      const h = harness({ session: true }); h.scope[name] = track(raw);
      assert.equal(address(h.scope[name]), expected); assert.notEqual(h.api.getState().startup.firstPlayinfoAt, null, raw);
      h.api.setConfig({ selection: 'fixed' }); assert.equal(h.api.getViewState().needReload, true, raw);
    }
  }
  const h = harness({ session: true }), ordinary = { host: 'https://live.example.com', extra: '' };
  h.scope.__NEPTUNE_IS_MY_WAIFU__ = { data: { url_info: [{ host: `https://${numeric}`, extra: '' }, ordinary] } };
  assert.deepEqual(h.scope.__NEPTUNE_IS_MY_WAIFU__.data.url_info, [ordinary]);
  assert.notEqual(h.api.getState().startup.firstPlayinfoAt, null);
});

test('analytics URLs embedding media retain native arguments and cannot replace the last media host or recovery source', async () => {
  const response = new Response('ok', { headers: { 'content-type': 'application/octet-stream' } });
  response.clone = () => { throw new Error('native analytics response must remain untouched'); };
  const h = harness({ fetch: () => response });
  const mediaXhr = new h.scope.XMLHttpRequest(); mediaXhr.open('GET', media()); mediaXhr.send();
  const analytics = 'https://data.bilibili.com/log/web?media=' + encodeURIComponent(media()) + '&path=/upgcxcode/1';
  const controller = new AbortController();
  const request = new Request(analytics, { method: 'POST', body: 'original body', credentials: 'include', headers: { 'X-Event': 'original' }, signal: controller.signal });
  const init = { cache: 'no-store', keepalive: true };
  assert.equal(await h.scope.fetch(request, init), response);
  assert.equal(h.calls[0].input, request); assert.equal(h.calls[0].init, init);
  const xhr = new h.scope.XMLHttpRequest(); xhr.open('POST', analytics, false, 'name', 'password'); xhr.setRequestHeader('X-Event', 'original'); xhr.send('unchanged');
  assert.deepEqual(xhr.openArgs, ['POST', analytics, false, 'name', 'password']);
  assert.equal(xhr.body, 'unchanged'); assert.equal(xhr.headers['X-Event'], 'original');
  xhr.finish({ ok: true });
  assert.equal(h.kernel.getState().lastMediaHost, A);
  assert.equal(h.events.filter(event => ['request', 'transfer', 'progress'].includes(event.type)).length, 1);
  assert.equal(h.kernel.retry(), false, 'unidentified media cannot create comparison traffic');
  assert.equal(h.kernel.rewriteUrl(media()), media());
});

test('media observation preserves PCDN, scheduler, MCDN proxy, IP, Akamai and live request coverage without changing routing', () => {
  const mcdn = 'https://xy1x2x3x4xy.mcdn.bilivideo.cn:486/v1/resource/token?sign=PRIVATE';
  const proxy = 'https://proxy-tf-all-ws.bilivideo.com/?url=' + encodeURIComponent(mcdn);
  const urls = [peer, media('edge.mountaintoys.cn'), media('edge.nexusedgeio.com'), media('edge.ahdohpiechei.com'),
    media('edge.szbdyd.com') + '&xy_usource=' + B, mcdn, proxy, media('192.0.2.10:8443'),
    'https://192.0.2.11/video.mp4', 'https://[2001:db8::1]/video.mp4',
    media('upos-hz-mirrorakam.akamaized.net'), 'https://live.bilivideo.com/live-bvc/live.flv?sign=PRIVATE'];
  for (const raw of urls) {
    const h = harness();
    const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', raw); xhr.send();
    assert.equal(xhr.openArgs[1], core.createPolicy(h.kernel.getConfig()).route(raw).url, raw);
    const observed = h.events.filter(event => event.type === 'request'); assert.equal(observed.length, 1, raw);
    assert.equal(observed[0].originalUrl, raw); assert.equal(observed[0].url, xhr.openArgs[1]);
    assert.equal(h.kernel.getState().lastMediaHost, new URL(xhr.openArgs[1]).hostname);
  }
});

test('media fetch remains a native response while Request options and Range survive routing', async () => {
  const response = new Response('media bytes', { headers: { 'content-type': 'video/mp4' } });
  response.clone = () => { throw new Error('must not clone media'); };
  const h = harness({ fetch: () => response });
  const caller = new AbortController();
  const input = new Request(peer, { credentials: 'include', headers: { Range: 'bytes=0-99' }, signal: caller.signal });
  const received = await h.scope.fetch(input, { credentials: 'omit', headers: { Range: 'bytes=100-199' } });
  assert.equal(received, response); assert.equal(received.bodyUsed, false);
  assert.equal(h.calls[0].input.url, media()); assert.equal(h.calls[0].input.credentials, 'omit');
  assert.equal(h.calls[0].input.headers.get('range'), 'bytes=100-199');
  caller.abort(); assert.equal(h.calls[0].input.signal.aborted, true);
  assert.equal(await received.text(), 'media bytes');
});

test('unchanged native metadata responses retain their body and headers', async () => {
  const original = new Response(JSON.stringify(payload(media())), { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', etag: 'stale' } });
  Object.defineProperty(original, 'url', { value: 'https://api.bilibili.com/x/player/wbi/playurl' });
  const h = harness({ config: { selection: 'fixed' }, fetch: () => original });
  h.kernel.setConfig({ selection: 'auto' });
  const result = await h.scope.fetch(original.url);
  assert.equal(result, original); assert.equal(result.url, original.url); assert.equal(result.headers.get('etag'), 'stale');
  assert.equal((await result.json()).data.dash.video[0].backupUrl.length, 0);
});

test('one network reset is one log event with its reason', () => {
  const h = harness({ session: true });
  h.api.resetNetwork(); h.scope.emit('online');
  assert.deepEqual(h.api.getDiagnostics().events.filter(row => row.type === 'network-reset').map(row => row.reason), ['manual', 'online']);
});

test('XHR prepares JSON before existing consumer listeners and preserves JSON reader rules', () => {
  for (const responseType of ['', 'json']) {
    const h = harness(); const xhr = new h.scope.XMLHttpRequest(); let value;
    xhr.addEventListener('load', () => { value = responseType === 'json' ? xhr.response : JSON.parse(xhr.responseText); });
    xhr.open('GET', 'https://api.bilibili.com/x/player/playurl', true); xhr.responseType = responseType; xhr.send(); xhr.finish(payload());
    assert.equal(value.data.dash.video[0].baseUrl, media());
    if (responseType === 'json') assert.throws(() => xhr.responseText, { name: 'InvalidStateError' });
  }
});

test('Dolby and FLAC retain metadata and native audio alternatives', () => {
  for (const flacAsArray of [false, true]) {
    const h = harness();
    const special = { data: { dash: {
      dolby: { type: 1, audio: [{ id: 30250, codecs: 'ec-3', bandwidth: 448000, baseUrl: peer, backupUrl: [media(B)] }] },
      flac: { display: true, audio: { id: 30251, codecs: 'fLaC', bandwidth: 1411200, base_url: peer } }
    } } };
    if (flacAsArray) special.data.dash.flac.audio = [special.data.dash.flac.audio];
    const prepared = h.scope.JSON.parse(JSON.stringify(special));
    const dolby = prepared.data.dash.dolby.audio[0];
    const flac = flacAsArray ? prepared.data.dash.flac.audio[0] : prepared.data.dash.flac.audio;
    assert.equal(dolby.baseUrl, media()); assert.equal(flac.base_url, media());
    assert.deepEqual(dolby.backupUrl, [media(B)]);
    assert.equal(flac.backup_url, undefined);
    assert.equal(dolby.codecs, 'ec-3'); assert.equal(dolby.bandwidth, 448000);
    assert.equal(flac.codecs, 'fLaC'); assert.equal(flac.bandwidth, 1411200);
    assert.equal(prepared.data.dash.dolby.type, 1); assert.equal(prepared.data.dash.flac.display, true);
    assert.equal(h.events.find(event => event.type === 'payload').original.data.dash.dolby.audio[0].baseUrl, peer);
  }
});

test('nested native video_info preserves missing backup fields in automatic and fixed modes', async () => {
  const special = { data: { video_info: { dash: {
    dolby: { audio: [{ baseUrl: media() }] }, flac: { audio: { base_url: media() } }
  }, durl: [{ url: media() }] } } };
  for (const selection of ['auto', 'fixed']) {
    const original = new Response(JSON.stringify(special), { headers: { 'content-type': 'application/json' } });
    const h = harness({ config: { selection }, fetch: () => original });
    const response = await h.scope.fetch('https://api.bilibili.com/x/player/wbi/playurl');
    const prepared = await response.json(), info = prepared.data.video_info;
    assert.equal(response, original);
    assert.equal(info.dash.dolby.audio[0].backupUrl, undefined);
    assert.equal(info.dash.flac.audio.backup_url, undefined);
    assert.equal(info.durl[0].backup_url, undefined);
  }
});

test('network reset aborts a race and late winners cannot change the next native request', async () => {
  const pending = [], issued = `https://${A}/upgcxcode/1/42231991605-1-30080.m4s`;
  const h = harness({ fetch: (address, init) => new Promise(resolve => pending.push({ address, init, resolve })) });
  h.scope.__playinfo__ = { dash: { video: [{ id: 80, bandwidth: 9000000, baseUrl: issued, backupUrl: [] }] } };
  assert.equal(h.calls.length, 0);
  const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', issued); xhr.setRequestHeader('Range', 'bytes=0-1048575'); xhr.send();
  await h.advance(1000); assert.equal(h.kernel.testRoutes(), true); const before = h.calls.length;
  h.kernel.resetNetwork(); await h.flush();
  assert.ok(pending.every(item => item.init.signal.aborted)); assert.equal(h.calls.length, before);
  for (const item of pending) item.resolve({ status: 206, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(786432) }) }) } });
  await h.flush(); const next = h.request(issued);
  assert.equal(new URL(next.url).hostname, A);
});

test('disable stops future routing and guards report reload requirements', () => {
  const h = harness();
  h.kernel.setConfig({ enabled: false }); const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', peer);
  assert.equal(xhr.openArgs[1], peer); assert.equal(h.kernel.getState().needReload, true);
  h.kernel.setConfig({ p2pGuard: true }); assert.equal(h.scope.PCDNLoader, undefined);
  const guarded = harness({ config: { p2pGuard: true } });
  assert.equal(typeof guarded.scope.PCDNLoader, 'function');
  assert.throws(() => new guarded.scope.RTCPeerConnection(), { name: 'NotAllowedError' });
  guarded.kernel.setConfig({ p2pGuard: false }); assert.equal(guarded.kernel.getState().needReload, true);
});

test('measured races preserve issued signatures, bound Range bytes and route on the first complete winner', async () => {
  const akamai = 'upos-hz-mirrorakam.akamaized.net', bytes = 768 * 1024;
  const issued = `https://${A}/upgcxcode/1/42231991605-1-30080.m4s?sign=UPOS%2Bprivate`;
  const alternate = issued.replace(A, akamai).replace('UPOS', 'AKAMAI');
  for (const [name, range, loaded, finished, duration, firstStatus, runner, switched, previousGoodput, completesDuringRace] of [
    ['remaining fragment', 'bytes=4096-2101247', 131072, false, 1000, 206, true, true],
    ['next fragment', 'bytes=0-131071', 131072, true, 1000, 206, true, true],
    ['zero-byte hang after healthy fragments', 'bytes=1024-33791', 0, false, 1000, 206, false, true, true],
    ['current host stays faster', 'bytes=0-2097151', 1048576, false, 100, 206, true, false],
    ['ignored Range is not a winner', 'bytes=0-1048575', 0, false, 1000, 200, true, true],
    ['current completes before the winner', 'bytes=0-1048575', 0, false, 1000, 206, true, false, false, true]
  ]) {
    const pending = [], store = new Map();
    store.set('bilismooth.delivery-history.v2.' + Intl.DateTimeFormat().resolvedOptions().timeZone + '|en-US', JSON.stringify({ version: 1,
      rows: [...settings.candidatePool, akamai].map(host => ({ host, meanBps: host === akamai ? 30000000 : host === B ? 20000000 : 1000000,
        weight: 1, measuredAt: 100000, failedAt: 0 })) }));
    const h = harness({ store, globals: { Math: Object.assign(Object.create(Math), { random: () => 0.9 }) },
      fetch: (url, init) => new Promise(resolve => pending.push({ url, init, resolve })) });
    h.scope.__playinfo__ = { dash: { video: [{ id: 120, bandwidth: 9000000, baseUrl: issued, backupUrl: [alternate] }] } };
    assert.equal(pending.length, 0, 'loading the manifest starts no probes');
    if (previousGoodput) {
      const healthy = new h.scope.XMLHttpRequest(); healthy.open('GET', issued); healthy.setRequestHeader('Range', 'bytes=0-131071'); healthy.send();
      await h.advance(20); healthy.progress(131072); healthy.complete(131072);
    }
    const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', issued); xhr.setRequestHeader('Range', range); xhr.send();
    let aborts = 0; xhr.addEventListener('abort', () => aborts++);
    await h.advance(duration); if (loaded) xhr.progress(loaded); if (finished) xhr.complete(loaded);
    assert.equal(h.kernel.testRoutes(), true, name); assert.equal(pending.length, 2, name);
    const [start, end] = range.slice(6).split('-').map(Number), offset = finished ? end + 1 : start + loaded;
    const expectedBytes = finished ? bytes : Math.min(bytes, end - offset + 1), wantedRange = `bytes=${offset}-${offset + expectedBytes - 1}`;
    assert.equal(pending[0].url, alternate, name);
    assert.equal(pending[1].url, issued.replace(A, B), name);
    for (const item of pending) {
      assert.deepEqual(item.init.headers, { Range: wantedRange }, name);
      assert.equal(item.init.credentials, 'omit'); assert.equal(item.init.mode, 'cors'); assert.equal(item.init.cache, wantedRange === range ? 'reload' : 'no-store', name);
    }
    const response = status => ({ status, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(expectedBytes) }) }) } });
    if (completesDuringRace) { await h.advance(100); xhr.progress(end - start + 1); xhr.complete(end - start + 1); }
    await h.advance(200); pending[0].resolve(response(firstStatus)); await h.flush();
    const early = h.kernel.getState().session;
    assert.equal(early.racing, true, name);
    assert.equal(h.kernel.rewriteUrl(issued), firstStatus === 206 && switched ? alternate : issued, name);
    assert.equal(h.kernel.getConfig().pcdnHost, A, name); assert.equal(aborts, 0, name);
    assert.equal(xhr.url, issued, 'the race does not end or replace the native request in flight');
    if (runner) { await h.advance(100); pending[1].resolve(response(206)); await h.flush(); }
    else await h.advance(3800);
    const final = h.kernel.getState().session, result = final.lastRace;
    assert.equal(final.racing, false, name); assert.equal(result.switched, switched, name);
    if (completesDuringRace) assert.equal(result.verdict, 'current-fastest', name);
    assert.equal(result.winner, firstStatus === 206 ? akamai : B, name);
    assert.equal(result.runnerUp, runner && firstStatus === 206 ? B : null, name);
    assert.ok(result.samples.reduce((sum, item) => sum + item.bytes, 0) <= 2 * bytes, name);
    assert.ok(result.samples.every(item => item.bytes <= bytes && item.elapsedMs <= 4000), name);
    assert.equal(h.kernel.rewriteUrl(issued), switched ? firstStatus === 206 ? alternate : issued.replace(A, B) : issued, name);
    assert.doesNotMatch(JSON.stringify(final), /UPOS|AKAMAI|private|https?:|sign=/);
  }
});

test('measured routing retains healthy fragments, bounds switching and preserves native retry paths', async () => {
  const C = settings.candidatePool[2], D = settings.candidatePool[3], cid = '42231991605';
  const url = (host = A, id = '30080', video = cid) => `https://${host}/upgcxcode/1/${video}-1-${id}.m4s?sign=PRIVATE`;
  const range = index => `bytes=${index * 1048576}-${(index + 1) * 1048576 - 1}`;
  const manifest = (video = cid) => ({ dash: { video: ['30080', '30112'].map(id => ({ id: Number(id), bandwidth: 9000000,
    baseUrl: url(A, id, video), backupUrl: [B, C, D].map(host => url(host, id, video)) })),
    audio: [{ id: 30280, bandwidth: 128000, baseUrl: url(A, '30280', video), backupUrl: [B, C, D].map(host => url(host, '30280', video)) }] } });
  for (const scenario of ['cooldown', 'no-switch cooldown', 'four-switch limit', 'healthy fragment', 'video retry', 'audio retry', 'missing runner-up', 'near-two-second abort']) {
    const pending = [], store = new Map();
    store.set('bilismooth.delivery-history.v2.' + Intl.DateTimeFormat().resolvedOptions().timeZone + '|en-US', JSON.stringify({ version: 1,
      rows: settings.candidatePool.map(host => ({ host, meanBps: host === B ? 40000000 : host === C ? 30000000 : host === D ? 20000000 : 1000000,
        weight: 1, measuredAt: 100000, failedAt: 0 })) }));
    const h = harness({ store, globals: { Math: Object.assign(Object.create(Math), { random: () => 0.9 }) },
      fetch: (address, init) => new Promise(resolve => pending.push({ address, init, resolve })) });
    h.scope.__playinfo__ = manifest();
    const open = (address = url(), requestedRange = range(0)) => {
      const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', address); xhr.setRequestHeader('Range', requestedRange); xhr.send(); return xhr;
    };
    const routed = (host, requestedRange, id = '30080', expected = host) => {
      const xhr = open(url(host, id), requestedRange); assert.equal(new URL(xhr.url).hostname, expected, scenario); xhr.cancel();
    };
    const compare = async (trigger = 'manual', hasRunner = true) => {
      const before = pending.length; assert.equal(h.kernel.testRoutes({ trigger }), true, scenario);
      assert.equal(pending.length - before, 2, scenario);
      const response = (item, status) => { const [start, end] = item.init.headers.Range.slice(6).split('-').map(Number);
        return { status, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(end - start + 1) }) }) } }; };
      await h.advance(200); pending[before].resolve(response(pending[before], 206)); await h.flush();
      await h.advance(100); pending[before + 1].resolve(response(pending[before + 1], hasRunner ? 206 : 503)); await h.flush();
      return new URL(pending[before].address).hostname;
    };
    const blocked = trigger => { const before = pending.length; assert.equal(h.kernel.testRoutes({ trigger }), false, scenario); assert.equal(pending.length, before, scenario); };
    if (scenario === 'cooldown' || scenario === 'no-switch cooldown') {
      const xhr = open(url(), 'bytes=0-2097151');
      await h.advance(scenario === 'cooldown' ? 1000 : 100); if (scenario === 'no-switch cooldown') xhr.progress(1048576);
      const winner = await compare(); routed(A, range(10), '30080', scenario === 'cooldown' ? winner : A);
      await h.advance(9899); blocked('manual'); await h.advance(1);
      xhr.cancel(); const next = open(url(), 'bytes=3145728-5242879');
      if (scenario === 'no-switch cooldown') { await h.advance(100); next.progress(1048576); }
      await compare('errors'); await h.advance(19899); blocked('errors'); await h.advance(1); await compare('errors');
      await h.advance(9900); blocked('errors'); await compare('manual');
    } else if (scenario === 'four-switch limit') {
      for (let index = 0; index < 4; index++) {
        const xhr = open(url(), range(index)); await h.advance(index ? 10000 : 1000);
        const winner = await compare(); routed(A, range(index + 10), '30080', winner); xhr.cancel();
      }
      await h.advance(80000); blocked('manual'); blocked('errors');
      h.scope.__playinfo__ = manifest('42242147914'); h.video.emit('emptied'); open(url(A, '30080', '42242147914')); await h.advance(1000); await compare();
      h.scope.__playinfo__ = manifest(); h.video.emit('emptied'); open(url()); await h.advance(1000); blocked('manual');
    } else if (scenario === 'healthy fragment') {
      const healthy = open(); await h.advance(20); healthy.progress(131072); healthy.complete(131072);
      const hanging = open(url(), range(1)); await h.advance(1000); const winner = await compare('stuck');
      routed(A, range(1), '30080', winner); routed(winner, range(2), '30080', A); routed(winner, range(1), '30112', A); hanging.cancel();
      await h.advance(10000); open(url(winner), range(3)); await h.advance(1000); const nextWinner = await compare('stuck');
      routed(A, range(4), '30080', nextWinner);
    } else {
      const xhr = open(); await h.advance(1000); const winner = await compare('manual', scenario !== 'missing runner-up'); xhr.cancel();
      const id = scenario === 'audio retry' ? '30280' : '30080', failed = open(url(A, id), range(5));
      assert.equal(new URL(failed.url).hostname, winner, scenario);
      if (scenario === 'near-two-second abort') { await h.advance(1998.9); failed.cancel(); } else failed.expire();
      const retry = open(url(D, id), range(5)); assert.equal(new URL(retry.url).hostname, scenario === 'missing runner-up' ? D : C, scenario);
      if (scenario !== 'missing runner-up') {
        retry.expire(); routed(D, range(5), id, D);
      }
    }
  }
});

test('a fixed server carries ordinary requests and hands a failed Range, then the video, back to the issued servers', async () => {
  const C = settings.candidatePool[2], akamai = 'upos-hz-mirrorakam.akamaized.net', cid = '42231991605';
  const url = (host = A, id = '30080', video = cid) => `https://${host}/upgcxcode/1/${video}-1-${id}.m4s?sign=${host === akamai ? 'AKAMAI' : 'UPOS'}`;
  const range = index => `bytes=${index * 1048576}-${(index + 1) * 1048576 - 1}`;
  const manifest = () => ({ dash: { video: [{ id: 80, bandwidth: 4000000, baseUrl: url(akamai), backupUrl: [url(A)] }],
    audio: [{ id: 30280, bandwidth: 128000, baseUrl: url(A, '30280'), backupUrl: [url(C, '30280')] }] } });
  const start = (config = {}) => {
    const h = harness({ config: { selection: 'fixed', pcdnHost: B, ...config } });
    h.scope.__playinfo__ = manifest();
    h.open = (address, requestedRange) => {
      const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', address); xhr.setRequestHeader('Range', requestedRange); xhr.send(); return xhr;
    };
    h.host = (address, requestedRange) => { const xhr = h.open(address, requestedRange); xhr.cancel(); return new URL(xhr.url).hostname; };
    h.reports = () => h.events.filter(event => event.type === 'fixed-unavailable').map(event => event.host);
    return h;
  };

  const h = start();
  assert.deepEqual(JSON.parse(JSON.stringify(h.scope.__playinfo__)), manifest(), 'the player keeps the issued addresses and their order');
  assert.equal(h.open(url(akamai), range(0)).url, url(A).replace(A, B), 'an Akamai address uses the signature issued for UPOS');
  assert.equal(h.host(url(A), range(0)), B);
  assert.equal(h.host(url(A, '30280'), 'bytes=0-999'), B, 'audio');
  assert.equal(h.host(url(A, '30080', '999'), range(0)), B, 'a video whose playinfo was not seen');
  assert.equal(h.kernel.getState().session.startHost, null);
  h.kernel.setConfig({ pcdnHost: C });
  assert.equal(h.host(url(A), range(1)), C, 'another choice applies to the next request');
  h.kernel.setConfig({ selection: 'auto' });
  assert.equal(h.host(url(A), range(2)), A);
  h.kernel.setConfig({ selection: 'fixed', enabled: false });
  assert.equal(h.host(url(A), range(3)), A);

  const failing = start();
  failing.open(url(A), range(0)).expire();
  assert.equal(failing.host(url(A), range(0)), A, 'the failed Range is retried on the issued server');
  assert.equal(failing.host(url(A), range(1)), B, 'one failure keeps the choice');
  assert.deepEqual(failing.reports(), []);
  failing.open(url(A), range(1)).complete(0, 503);
  for (const [address, requestedRange] of [[url(A), range(2)], [url(A), range(3)], [url(A, '30280'), 'bytes=0-999']])
    assert.equal(failing.host(address, requestedRange), A, 'a second failure returns the whole video');
  assert.deepEqual(failing.reports(), [B], 'reported once');
  assert.equal(failing.calls.length, 0, 'no speed test runs');
  failing.kernel.setConfig({ theme: 'dark' });
  assert.equal(failing.host(url(A), range(4)), A, 'an unrelated setting does not retry the server');
  failing.kernel.setConfig({ selection: 'auto' }); failing.kernel.setConfig({ selection: 'fixed' });
  assert.equal(failing.host(url(A), range(0)), B, 'choosing the server again retries it');
  failing.open(url(A), range(5)).expire(); failing.open(url(A), range(6)).expire();
  assert.equal(failing.host(url(A), range(7)), A);
  assert.deepEqual(failing.reports(), [B, B]);
  failing.kernel.resetNetwork();
  assert.equal(failing.host(url(A), range(7)), B, 'Clear speed data retries it');
});

test('recorded burst-and-stall fragments constrain the current host race estimate', async () => {
  const akamai = 'upos-hz-mirrorakam.akamaized.net', pending = [];
  const issued = media(akamai).replace('video.m4s', '42573040983-1-30112.m4s');
  const h = harness({ fetch: (url, init) => new Promise(resolve => pending.push({ url, init, resolve })) });
  h.scope.__playinfo__ = { dash: { video: [{ id: 112, bandwidth: 3898599, baseUrl: issued, backupUrl: [issued.replace(akamai, A)] }] } };
  let offset = 0;
  for (const [bytes, elapsed, complete] of [[2763619, 886, true], [1276174, 1278.9, true], [952787, 2253.9, true],
    [239394, 5002.6, false], [755784, 5276.4, false], [961646, 5275.9, false], [1338478, 5276.1, false], [3649985, 2741, true]]) {
    const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', issued); xhr.setRequestHeader('Range', `bytes=${offset}-${offset + 4194303}`); xhr.send();
    await h.advance(elapsed); xhr.progress(bytes); if (complete) xhr.complete(bytes); else xhr.expire(bytes);
    offset += 4194304;
  }
  const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', issued); xhr.setRequestHeader('Range', 'bytes=127298111-130175184'); xhr.send();
  await h.advance(1679.5); xhr.progress(1806801);
  assert.equal(h.kernel.testRoutes({ trigger: 'errors' }), true);
  const measured = h.kernel.getState().session;
  assert.ok(Math.abs(measured.hosts[0].recentBps - 4977822.903543) < 0.01);
  assert.ok(Math.abs(measured.lastRace.currentMs - 1263.897114) < 0.01);
  await h.advance(1881.5); xhr.progress(2000000);
  pending[0].resolve({ status: 206, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(786432) }) }) } });
  await h.flush();
  assert.equal(h.kernel.getState().session.lastRace.verdict, 'current-fastest');
});

test('automatic playback starts on a trusted history host without probing and returns to the issued addresses after it fails', async () => {
  const U = 'cn-jxnc-cmcc-bcache-06.bilivideo.com', C = settings.candidatePool[2], cid = '42231991605';
  const url = (host, id = '30080') => `https://${host}/upgcxcode/1/${cid}-1-${id}.m4s?sign=PRIVATE`;
  const key = 'bilismooth.delivery-history.v2.' + Intl.DateTimeFormat().resolvedOptions().timeZone + '|en-US';
  const trusted = host => ({ host, meanBps: 40000000, weight: 2, measuredAt: 99000, failedAt: 0 }), issued = { ...trusted(A), meanBps: 10000000 };
  const manifest = () => ({ dash: { video: [{ id: 80, bandwidth: 4000000, baseUrl: url(A), backupUrl: [url(B)] }],
    audio: [{ id: 30280, bandwidth: 128000, baseUrl: url(A, '30280'), backupUrl: [url(B, '30280')] }] } });
  const random = { Math: Object.assign(Object.create(Math), { random: () => 0.9 }) };
  for (const [name, config, rows, expected] of [
    ['user server', { customHosts: [U] }, [issued, trusted(U), { ...trusted(B), meanBps: 20000000 }], U],
    ['built-in server', {}, [issued, trusted(C)], C],
    ['issued host never measured', {}, [trusted(C)], A],
    ['switch off', { customHosts: [U], startOnBest: false }, [issued, trusted(U)], A],
    ['server no longer listed', {}, [issued, trusted(U)], A],
    ['one sample only', { customHosts: [U] }, [issued, { ...trusted(U), weight: 1 }], A]
  ]) {
    const pending = [], store = new Map([[key, JSON.stringify({ version: 1, rows })]]);
    const h = harness({ config, store, globals: random, fetch: (address, init) => new Promise(resolve => pending.push({ address, init, resolve })) });
    const open = (raw, range) => { const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', raw); if (range) xhr.setRequestHeader('Range', range); xhr.send(); return xhr; };
    h.scope.__playinfo__ = manifest();
    assert.equal(new URL(open(url(A, '30280'), 'bytes=0-999').url).hostname, A, name + ': audio before the first video request');
    const first = open(url(A), 'bytes=0-1048575');
    assert.equal(new URL(first.url).hostname, expected, name);
    assert.equal(new URL(open(url(A, '30280'), 'bytes=1000-1999').url).hostname, expected, name + ': audio follows');
    assert.equal(h.calls.length, 0, name + ': no probe');
    assert.equal(h.kernel.getState().session.startHost, expected === A ? null : expected, name);
    if (expected !== A) {
      assert.equal(h.events.filter(event => event.type === 'route').at(-1).reason, 'history-start', name);
      first.expire();
      assert.equal(new URL(open(url(B), 'bytes=0-1048575').url).hostname, B, name + ': the retry takes the native backup');
      assert.equal(new URL(open(url(A), 'bytes=1048576-2097151').url).hostname, A, name + ': later requests return to the issued host');
      const saved = JSON.parse(store.get(key)).rows.find(row => row.host === expected);
      assert.ok(saved.failedAt > 0, name + ': the failure is remembered');
    }
  }
  const pending = [], h = harness({ config: { customHosts: [U] }, globals: random, fetch: (address, init) => new Promise(resolve => pending.push({ address, init, resolve })) });
  h.scope.__playinfo__ = manifest();
  const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', url(A)); xhr.setRequestHeader('Range', 'bytes=0-1048575'); xhr.send();
  assert.equal(new URL(xhr.url).hostname, A, 'no history: the issued host');
  await h.advance(1000); assert.equal(h.kernel.testRoutes(), true);
  assert.deepEqual(pending.map(item => item.address), [url(B), url(U)], 'the issued backup and the user server are compared');
 assert.equal(pending[0].init.credentials, 'omit');
});

test('ordinary fragments rate the requested host, so a start never leaves a fast issued host for a slower tested one', async () => {
  const HW = 'upos-sz-mirrorhw.bilivideo.com', N = 'upos-sz-mirrorcosov.bilivideo.com', cid = '42231991605', base = 1800000000000; let visits = 0;
  const url = (host, id = '30080') => `https://${host}/upgcxcode/1/${cid}-1-${id}.m4s?sign=PRIVATE`;
  const key = 'bilismooth.delivery-history.v2.' + Intl.DateTimeFormat().resolvedOptions().timeZone + '|en-US';
  const tested = (host, mbps) => ({ host, meanBps: mbps * 1e6, weight: 2, measuredAt: base - 3600000, failedAt: 0 });
  const rows = store => JSON.parse(store.get(key) || '{"rows":[]}').rows, rate = (store, host) => rows(store).find(row => row.host === host)?.meanBps / 1e6;
  const page = (store, issued, extra = {}) => {
    const h = loadKernel({ store, now: base + 600000 * visits++, ...extra });
    h.scope.__playinfo__ = { dash: { video: [{ id: 80, bandwidth: 2000000, baseUrl: url(issued), backupUrl: [] }], audio: [{ id: 30280, bandwidth: 128000, baseUrl: url(issued, '30280'), backupUrl: [] }] } };
    return h;
  };
  const fetchRange = async (h, address, { firstByteMs, bodyMs, serial = 0, bytes = 1048576, responseHost, hidden = false }) => {
    const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', address); xhr.setRequestHeader('Range', `bytes=${serial * bytes}-${(serial + 1) * bytes - 1}`); xhr.send();
    const host = new URL(xhr.url).hostname; if (responseHost) xhr.responseURL = xhr.url.replace(host, responseHost);
    h.document.hidden = hidden; await h.advance(firstByteMs); xhr.progress(1); await h.advance(bodyMs); xhr.complete(bytes); h.document.hidden = false; return host;
  };
  const store = new Map([[key, JSON.stringify({ version: 1, rows: [tested(HW, 8.5)] })]]);
  for (let visit = 0; visit < 3; visit++) {
    const h = page(store, N); assert.equal(await fetchRange(h, url(N), { firstByteMs: 70, bodyMs: 100 }), N, 'the issued host is kept, measured or not');
    assert.equal(h.kernel.getState().session.startHost, null); assert.equal(h.calls.length, 0);
  }
  assert.ok(rate(store, N) > 40, 'three visits measured the issued host');
  assert.equal(await fetchRange(page(store, HW), url(HW), { firstByteMs: 70, bodyMs: 100 }), N, 'a video issued on the slow host starts on the fast one');
  const moved = new Map([[key, JSON.stringify({ version: 1, rows: [tested(HW, 60), tested(N, 5)] })]]), h = page(moved, N);
  for (let serial = 0; serial < 3; serial++) {
    assert.equal(await fetchRange(h, url(N), { serial, firstByteMs: 600, bodyMs: 1400, responseHost: 'zz12.example.bilivideo.com' }), HW); await h.advance(60000);
  }
  assert.ok(rate(moved, HW) < 30, 'a wrong start corrects itself: the host is rated under the address requested, not the one it redirects to');
  assert.deepEqual(rows(moved).map(row => row.host).sort(), [N, HW].sort());
  const again = new Map(), repeated = page(again, N);
  for (const bodyMs of [100, 1, 1]) { await fetchRange(repeated, url(N), { firstByteMs: 70, bodyMs }); await repeated.advance(60000); }
  assert.equal(rows(again)[0].weight, 1, 'a Range asked for again may come from the cache and is not measured twice');
  for (const [name, extra, address, sample] of [['audio', {}, url(N, '30280'), {}], ['hidden page', {}, url(N), { hidden: true }],
    ['Bilibili default', { config: { enabled: false } }, url(N), {}], ['fixed server', { config: { selection: 'fixed', pcdnHost: HW } }, url(N), {}]]) {
    const empty = new Map(); await fetchRange(page(empty, N, extra), address, { firstByteMs: 70, bodyMs: 100, ...sample }); assert.deepEqual(rows(empty), [], name);
  }
});

test('a Range the browser answers from its cache measures no server, whether an earlier visit or a comparison put it there', async () => {
  const HW = 'upos-sz-mirrorhw.bilivideo.com', N = 'upos-sz-mirrorcosov.bilivideo.com', cid = '42231991605', size = 1048576, base = 1800000000000;
  const url = host => `https://${host}/upgcxcode/1/${cid}-1-30080.m4s?sign=PRIVATE`, key = 'bilismooth.delivery-history.v2.' + Intl.DateTimeFormat().resolvedOptions().timeZone + '|en-US';
  const page = saved => {
    const pending = [], store = new Map([[key, JSON.stringify({ version: 1, rows: saved })]]);
    const h = loadKernel({ store, now: base, globals: { Math: Object.assign(Object.create(Math), { random: () => 0.9 }) }, fetch: (address, init) => new Promise(resolve => pending.push({ address, init, resolve })) });
    h.scope.__playinfo__ = { dash: { video: [{ id: 80, bandwidth: 2000000, baseUrl: url(N), backupUrl: [] }] } };
    const speed = host => (JSON.parse(store.get(key)).rows.find(row => row.host === host)?.meanBps || 0) / 1e6, measured = () => h.kernel.getState().session.hosts.map(row => row.host);
    const send = (start, length) => { const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', url(N)); xhr.setRequestHeader('Range', `bytes=${start}-${start + length - 1}`); xhr.send(); return xhr; };
    const play = async (serial, firstByteMs, bodyMs, length = size) => {
      const xhr = send(serial * size, length);
      await h.advance(firstByteMs); xhr.progress(1); await h.advance(bodyMs); xhr.complete(length); return new URL(xhr.url).hostname;
    };
    return { h, pending, speed, measured, send, play };
  };
  const tested = (host, mbps) => ({ host, meanBps: mbps * 1e6, weight: 1, measuredAt: base - 3600000, failedAt: 0 });
  const again = page([tested(N, 4), tested(HW, 8)]);
  for (let serial = 0; serial < 3; serial++) await again.play(serial, 11, 1);
  assert.deepEqual([again.speed(N), again.measured()], [4, []], 'a reloaded page replays Ranges in a few milliseconds');
  assert.equal(again.h.kernel.testRoutes(), true); assert.equal(Math.round(again.h.kernel.getState().session.lastRace.currentMs), 1573, 'the comparison uses the speed known for the current server');
  const raced = page([tested(HW, 20), tested('upos-sz-mirrorali.bilivideo.com', 1)]), { h, pending } = raced;
  const small = size / 2;
  assert.equal(await raced.play(0, 500, 4000), N); raced.send(size, small); await h.advance(1200); assert.equal(h.kernel.testRoutes(), true);
  assert.equal(pending[0].init.headers.Range, `bytes=${size}-${size + small - 1}`, 'the comparison covers the whole small Range');
  await h.advance(400); pending.find(item => item.address === url(HW)).resolve({ status: 206, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(small) }) }) } }); await h.flush();
  await h.advance(60000); const known = raced.speed(HW);
  assert.equal(await raced.play(1, 160, 40, small), HW); assert.deepEqual([raced.speed(HW), raced.measured()], [known, [N]], 'the compared Range came from the cache even when the browser asked the server first');
  assert.equal(await raced.play(2, 160, 840), HW); assert.notEqual(raced.speed(HW), known); assert.deepEqual(raced.measured(), [N, HW], 'the next Range is measured again');
});
