import test from 'node:test';
import assert from 'node:assert/strict';
import loadKernel from '../support/kernel-harness.js';
import sharedEmitter from '../support/emitter.cjs';
const A = 'upos-sz-mirroraliov.bilivideo.com', B = 'upos-sz-mirrorcosov.bilivideo.com', C = 'upos-sz-mirrorhwov.bilivideo.com';
const media = (host = A, cid = '42231991605') => `https://${host}/upgcxcode/1/${cid}-1-30080.m4s`;
const audio = (host = C, cid = '42231991605') => `https://${host}/upgcxcode/1/${cid}-1-30232.m4s`;
const payload = (cid = '42231991605', fps = '60') => ({ data: { dash: { video: [{ id: 120, bandwidth: 9000000,
  baseUrl: media(A, cid), backupUrl: [media(B, cid)], width: 3840, height: 2160, frame_rate: fps }],
  audio: [{ id: 30232, bandwidth: 132000, baseUrl: audio(C, cid), backupUrl: [audio(B, cid)] }] } } });
const preparing = { paused: true, seeking: true, readyState: 1, currentTime: 139 };
function harness({ initial = {}, config = {}, fps = '60', rvfc = false, random = 0.9 } = {}) {
  const pending = [], h = loadKernel({ session: true, now: 1788836240000, video: initial, rvfc,
    config: { enabled: true, selection: 'auto', stallRecovery: true, ...config }, payload: payload('42231991605', fps),
    globals: { ProgressEvent: class extends Event {}, Math: Object.assign(Object.create(Math), { random: () => random }) },
    fetch: (url, init) => new Promise(resolve => pending.push({ url, init, resolve })) });
  h.pending = pending;
  h.request = (raw = media(), range = 'bytes=0-1048575', timeout) => {
    const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', raw); xhr.setRequestHeader('Range', range);
    if (timeout) { xhr.ontimeout = timeout; xhr.onloadend = () => {}; }
    xhr.send(); return xhr;
  };
  h.deliver = async item => {
    const [start, end] = item.init.headers.Range.slice(6).split('-').map(Number);
    item.resolve({ status: 206, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(end - start + 1) }) }) } });
    await h.flush();
  };
  return h;
}

test('a video that shows one frame every two seconds is not taken for a frozen picture', () => {
  const h = harness({ fps: '0.5' }); h.advance(2000, { frames: true });
  h.buffer(0); h.video.emit('waiting'); h.advance(2500, { frames: true });
  assert.equal(h.api.getState().media.frameHealth.state, 'healthy'); h.close();
});

test('a race tries a random server only while the viewer is not waiting', () => {
  const hosts = h => h.pending.map(item => new URL(item.url).hostname), best = [B, 'upos-sz-mirrorali.bilivideo.com'];
  const stuck = harness({ initial: preparing, random: 0 }); stuck.buffer(0); stuck.video.emit('loadedmetadata'); stuck.video.emit('seeking');
  stuck.request(); stuck.advance(1500, { move: false }); assert.deepEqual(hosts(stuck), best); stuck.close();
  const manual = harness({ random: 0 }); manual.buffer(30); manual.request(); assert.equal(manual.kernel.testRoutes(), true); assert.notDeepEqual(hosts(manual), best); manual.close();
});

test('measured requests retry safely, disable unconfirmed synthetic timeouts and detect shortfall on send', async () => {
  for (const scenario of ['player retries', 'player does not retry', 'shortfall on send', 'player retried before the winner', 'player retry completed before the winner']) {
    const retries = scenario === 'player retries';
    const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    assert.equal(h.pending.length, 0, 'startup metadata does not probe the candidate pool');
    if (scenario === 'shortfall on send') {
      h.buffer(20);
      for (let index = 0; index < 4; index++) {
        const xhr = h.request(media(), `bytes=${index * 65536}-${(index + 1) * 65536 - 1}`);
        h.advance(2000, { move: false }); xhr.progress(65536); xhr.complete(65536);
      }
      assert.equal(h.pending.length, 0);
      h.request(media(), 'bytes=262144-327679');
      assert.equal(h.pending.length, 2, 'the next real send compares measured shortfall without waiting for a timer');
      h.close(); continue;
    }
    if (scenario.startsWith('player retr')) {
      let third; const first = h.request(media(), 'bytes=0-1048575', () => {});
      h.advance(1000, { move: false }); await h.flush(); assert.equal(h.pending.length, 2);
      h.advance(1000, { move: false }); first.cancel();
      const retry = h.request(media(B), 'bytes=0-1048575', () => { third = h.request(media(B)); });
      if (scenario === 'player retry completed before the winner') {
        h.advance(100, { move: false }); retry.progress(1048576); retry.complete(1048576);
        h.advance(100, { move: false }); await h.deliver(h.pending.find(item => new URL(item.url).hostname !== B));
        const session = h.kernel.getState().session;
        assert.equal(session.lastRace.verdict, 'current-fastest'); assert.equal(session.switchCount, 0);
        assert.equal(new URL(h.request(media(B), 'bytes=1048576-2097151').url).hostname, B);
        h.close(); continue;
      }
      const other = h.pending.find(item => new URL(item.url).hostname !== B); h.advance(200, { move: false }); await h.deliver(other);
      assert.ok(third, 'the in-flight retry of the raced Range is moved to the winner');
      assert.equal(new URL(third.url).hostname, new URL(other.url).hostname);
      h.close(); continue;
    }
    let retry, delivered = 0;
    h.request(media(), 'bytes=0-1048575', () => { delivered++; if (retries) retry = h.request(); });
    h.advance(1000, { move: false }); await h.flush(); assert.equal(h.pending.length, 2);
    h.advance(200, { move: false }); await h.deliver(h.pending[0]); assert.equal(delivered, 1);
    if (retries) {
      assert.equal(new URL(retry.url).hostname, new URL(h.pending[0].url).hostname);
      assert.notEqual(new URL(retry.url).hostname, A);
    }
    h.advance(100, { move: false }); await h.deliver(h.pending[1]);
    h.advance(2900, { move: false }); await h.flush();
    assert.equal(h.kernel.getState().session.syntheticTimeouts.enabled, retries);
    if (retries) {
      const before = h.pending.length; h.advance(30000, { move: false }); await h.flush();
      assert.equal(h.pending.length, before, 'automatic comparison of this representation and Range occurs once');
    } else {
      h.advance(10000, { move: false });
      const later = h.request(media(), 'bytes=1048576-2097151', () => { delivered++; });
      h.advance(1250, { move: false }); await h.flush(); assert.equal(h.pending.length, 4);
      h.advance(200, { move: false }); await h.deliver(h.pending[2]); await h.deliver(h.pending[3]);
      assert.equal(delivered, 1); assert.equal(later.readyState, 1);
      assert.equal(h.kernel.getState().session.syntheticTimeouts.enabled, false);
    }
    h.close();
  }
});

test('a body that falls silent late is moved after a second, one that comes back or only started late is kept', async () => {
  const whole = 1048576, most = Math.floor(whole * 0.9);
  for (const scenario of ['stays silent', 'comes back', 'late first byte']) {
    const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    let retry; const xhr = h.request(media(), undefined, () => { retry = h.request(); });
    h.advance(scenario === 'late first byte' ? 900 : 100, { move: false }); xhr.progress(scenario === 'late first byte' ? 131072 : most);
    if (scenario === 'late first byte') { h.advance(100, { move: false }); xhr.progress(786432); h.advance(100, { move: false }); assert.equal(h.pending.length, 0, scenario); h.close(); continue; }
    h.advance(900, { move: false }); assert.equal(h.pending.length, 0, scenario + ': not before a second of silence');
    h.advance(250, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, scenario);
    h.advance(300, { move: false }); if (scenario === 'comes back') xhr.progress(whole - 1000);
    await h.deliver(h.pending[0]);
    assert.equal(!!retry, scenario === 'stays silent', scenario);
    assert.equal(h.kernel.getState().session.lastRace.verdict, retry ? 'switched' : 'current-fastest', scenario); h.close();
  }
});

test('a win over a silent server moves the whole video only to a server fast enough for it, or when the silent one fails again', async () => {
  for (const [bodyMs, repeated, scope] of [[300, false, 'video'], [1500, false, 'fragment'], [1500, true, 'video'], [3900, false, null]]) {
    const h = harness({ initial: preparing }), name = `${bodyMs} ms, repeated ${repeated}`; h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    if (repeated) h.request(media(), 'bytes=1048576-2097151').expire();
    let retry; h.request(media(), undefined, () => { retry = h.request(); }); h.advance(1000, { move: false }); await h.flush();
    let rest; const parts = [Promise.resolve({ done: false, value: new Uint8Array(1) }), new Promise(resolve => { rest = () => resolve({ done: false, value: new Uint8Array(786431) }); })];
    const other = h.pending.find(item => new URL(item.url).hostname !== B), winner = new URL(other.url).hostname; assert.equal(new URL(h.pending[0].url).hostname, B, 'the issued backup is compared too');
    other.resolve({ status: 206, body: { getReader: () => ({ read: () => parts.shift() }) } }); await h.flush();
    h.advance(bodyMs, { move: false }); rest(); await h.flush();
    if (!scope) {
      assert.equal(retry, undefined, 'a slow server is no better than waiting a little longer'); h.advance(500, { move: false });
      assert.equal(new URL(retry.url).hostname, winner, 'the Range moves once it has been silent for as long as the slow server needs'); h.close(); continue;
    }
    const { session } = h.kernel.getState();
    assert.equal(session.switches[0].scope, scope, name); assert.equal(new URL(retry.url).hostname, winner, name);
    assert.equal(new URL(h.request(media(B), 'bytes=2097152-3145727').url).hostname, scope === 'video' ? winner : B, name + ': otherwise the address the player asks for'); h.close();
  }
});

test('an opening video whose first Range stays silent is moved although the audio is already buffered', async () => {
  for (const paused of [false, true]) for (const [name, range, readyState, buffered, sample] of [
    ['start of the file', 'bytes=0-1007', 0, 20, 'bytes=0-1007'], ['index', 'bytes=1008-5119', 1, 0, 'bytes=1008-5119'],
    ['start and pictures in one Range', 'bytes=0-1048575', 0, 20, 'bytes=0-786431'], ['first pictures', 'bytes=5120-1053695', 1, 0, 'bytes=5120-791551']]) {
    const h = harness({ initial: { paused, readyState, currentTime: 0 } }), text = `${name}, paused ${paused}`, small = sample === range; let retry;
    h.buffer(0); const sound = h.request(audio(), 'bytes=1729-67208'); h.advance(100, { move: false }); sound.progress(65480); sound.complete(65480); h.buffer(buffered);
    h.request(media(), range, () => { retry = h.request(media(), range); });
    h.advance(900, { move: false }); await h.flush(); assert.equal(h.pending.length, 0, text + ': not before a second of silence');
    h.advance(350, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, text);
    assert.ok(h.pending.every(item => item.init.headers.Range === sample && item.init.cache === (small ? 'reload' : 'no-store')), text);
    h.advance(200, { move: false }); await h.deliver(h.pending[0]); await h.deliver(h.pending[1]);
    const winner = new URL(h.pending[0].url).hostname; assert.equal(new URL(retry.url).hostname, winner, text); retry.progress(1048576); retry.complete(1048576);
    assert.equal(h.kernel.getState().session.switches[0].scope, small ? 'fragment' : 'video', text + ': a few kilobytes prove no speed');
    const history = JSON.parse([...h.store].find(([key]) => key.startsWith('bilismooth.delivery-history.v2.'))[1]).rows;
    assert.equal(history.some(row => row.meanBps), !small, text + ': and rate no server');
    let moved; const later = 'bytes=1053696-2102271', next = h.request(media(), later, () => { moved = h.request(media(), later); });
    h.advance(1250, { move: false }); assert.equal(new URL((small ? moved : next).url).hostname, winner, text + ': the next silent Range follows the winner');
    assert.equal(h.pending.length, 2, text + ': one comparison'); h.close();
  }
});

test('an opening video that only starts slowly keeps its server and its request', async () => {
  for (const firstByteMs of [900, 1100, 2000, 3000]) {
    const h = harness({ initial: { paused: false, readyState: 0, currentTime: 0 } }), text = `${firstByteMs} ms`; let retried = false; h.buffer(20);
    const xhr = h.request(media(), 'bytes=0-1007', () => { retried = true; });
    h.advance(firstByteMs, { move: false }); await h.flush(); assert.equal(h.pending.length, firstByteMs < 1000 ? 0 : 2, text);
    xhr.progress(1008); xhr.complete(1008); for (const item of h.pending) await h.deliver(item);
    const { session } = h.kernel.getState();
    assert.equal(retried, false, text); assert.equal(session.switchCount, 0, text); assert.equal(session.lastRace?.verdict ?? 'current-fastest', 'current-fastest', text);
    assert.equal(new URL(h.request(media(), 'bytes=1008-5119').url).hostname, A, text); h.close();
  }
});

test('a comparison without a working answer leaves the Range open for the next one', async () => {
  const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
  h.request(media(), undefined, () => {}); h.advance(1000, { move: false }); await h.flush(); h.pending[0].resolve({ status: 403 }); h.pending[1].resolve({ status: 403 }); await h.flush();
  assert.equal(h.kernel.getState().session.lastRace.verdict, 'no-completion');
  h.advance(9750, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, 'the gap holds'); h.advance(500, { move: false }); await h.flush();
  assert.equal(h.pending.length, 4); assert.ok(h.pending.slice(2).every(item => !h.pending.slice(0, 2).some(first => first.url === item.url)), 'other servers are compared'); h.close();
});

test('a request just sent is judged by what its host measured, not as a silent one', async () => {
  const h = harness(); h.advance(3000, { frames: true }); h.buffer(20);
  for (let i = 0; i < 4; i++) { const xhr = h.request(media(), `bytes=${i * 1048576}-${(i + 1) * 1048576 - 1}`); h.advance(1000, { frames: true }); xhr.progress(1048576); xhr.complete(1048576); h.buffer(20); }
  h.request(media(), 'bytes=4194304-5242879'); assert.equal(h.kernel.getState().session.lastRace.trigger, 'shortfall');
  h.advance(740, { frames: true }); await h.deliver(h.pending[0]);
  assert.equal(h.kernel.getState().session.lastRace.verdict, 'below-margin', '750 ms for a sample is no gain over 750 ms measured'); h.close();
});

test('two fragments that take longer to arrive than to play start a comparison before the average shows a shortfall', () => {
  for (const [elapsedMs, trigger] of [[1200, 'lagging'], [1000, undefined]]) {
    const h = harness(); h.advance(3000, { frames: true });
    for (let i = 0; i < 2; i++) { h.buffer(20); const xhr = h.request(media(), `bytes=${i * 1200000}-${(i + 1) * 1200000 - 1}`); h.advance(elapsedMs, { frames: true }); xhr.progress(1200000); xhr.complete(1200000); }
    h.buffer(20); h.request(media(), 'bytes=2400000-3599999');
    assert.equal(h.kernel.getState().session.lastRace?.trigger, trigger, `${elapsedMs} ms for 1067 ms of video`); h.close();
  }
});

test('a video that left a faster server tries it with one ordinary Range from a full buffer and follows it only when it is fast again', async () => {
  for (const scenario of ['fast again', 'still silent', 'slower now', 'from the cache', 'low buffer']) {
    const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking'); let at = 0, retry;
    const next = (buffer = 40) => { h.buffer(buffer); const range = `bytes=${at * 1048576}-${++at * 1048576 - 1}`; return h.request(media(), range, () => { retry = h.request(media(), range); }); };
    const finish = (xhr, ms) => { h.advance(ms, { move: false }); xhr.progress(1048576); xhr.complete(1048576); return new URL(xhr.url).hostname; };
    next(0); h.advance(1000, { move: false }); await h.flush(); h.advance(200, { move: false }); await h.deliver(h.pending[0]); await h.deliver(h.pending[1]); finish(retry, 500);
    for (let i = 0; i < 4; i++) assert.equal(finish(next(), 1000), B, 'the silent server rests');
    h.advance(6000, { move: false }); const trial = next(scenario === 'low buffer' ? 15 : 40), races = h.pending.length;
    assert.equal(new URL(trial.url).hostname, scenario === 'low buffer' ? B : A, scenario);
    if (scenario === 'low buffer') {
      assert.equal(races, 4, 'the slower server falls short'); assert.ok(h.pending.slice(2).some(item => new URL(item.url).hostname === A), 'with little buffer the faster server joins the next comparison'); h.close(); continue;
    }
    if (scenario === 'from the cache') {
      finish(trial, 5); assert.equal(new URL(next().url).hostname, A, 'the next Range tries the server again');
      assert.equal(h.kernel.getState().session.switchCount, 1, 'a Range from the cache says nothing about its server'); h.close(); continue;
    }
    if (scenario === 'still silent') { retry = null; h.advance(1250, { move: false }); assert.equal(new URL(retry.url).hostname, B, 'the Range goes back after a second of silence'); finish(retry, 500); }
    else finish(trial, scenario === 'fast again' ? 300 : 900);
    assert.equal(finish(next(), 500), scenario === 'fast again' ? A : B, scenario); h.advance(9000, { move: false });
    assert.equal(finish(next(), 500), scenario === 'fast again' ? A : B, scenario + ', ten seconds later'); assert.equal(h.pending.length, races, 'no comparison');
    assert.equal(h.kernel.getState().session.switchCount, scenario === 'fast again' ? 2 : 1); h.close();
  }
});

test('after four switches a dead server is left for the address the player asks for', async () => {
  const h = harness(); h.advance(3000, { frames: true }); let retry, serial = 0;
  const next = raw => { const range = `bytes=${serial * 1048576}-${++serial * 1048576 - 1}`; return h.request(raw, range, () => { retry = h.request(raw, range); }); };
  for (let i = 0; i < 4; i++) {
    h.buffer(60); const xhr = next(media()); h.advance(3000, { frames: true }); xhr.progress(1048576); xhr.complete(1048576);
    assert.equal(h.api.retry(), true); await h.flush(); h.advance(100, { frames: true }); await h.deliver(h.pending.at(-1)); await h.deliver(h.pending.at(-2)); h.advance(10000, { frames: true });
  }
  const dead = h.kernel.getState().session; assert.equal(dead.switchCount, 4); retry = null;
  h.buffer(1); const hung = next(media(B)); assert.equal(new URL(hung.url).hostname, dead.activeHost); h.advance(1250, { move: false }); await h.flush();
  assert.equal(h.pending.length, 8, 'no fifth switch'); assert.equal(new URL(retry.url).hostname, B); assert.equal(new URL(next(media(B)).url).hostname, B); h.close();
});

test('a stuck audio Range is compared and retried once on the winner without moving the video', async () => {
  for (const scenario of ['stuck audio', 'audio header', 'buffered audio']) {
    const h = harness({ initial: preparing }); h.buffer(scenario === 'buffered audio' ? 20 : 0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    const range = scenario === 'audio header' ? 'bytes=0-836' : 'bytes=1729-67208';
    let retry; h.request(audio(), range, () => { retry = h.request(audio(), range); });
    h.advance(1000, { move: false }); await h.flush();
    if (scenario !== 'stuck audio') { assert.equal(h.pending.length, 0, scenario); h.close(); continue; }
    assert.equal(h.pending.length, 2, 'one comparison of the stuck audio Range');
    assert.ok(h.pending.every(item => item.init.headers.Range === range));
    h.advance(200, { move: false }); await h.deliver(h.pending[0]);
    assert.equal(new URL(retry.url).hostname, new URL(h.pending[0].url).hostname, 'the player retry moves to the winner');
    const session = h.kernel.getState().session;
    assert.equal(session.lastRace.track, 'audio'); assert.equal(session.lastRace.verdict, 'fragment'); assert.equal(session.switchCount, 0);
    assert.equal(new URL(h.request(media(), 'bytes=0-1048575').url).hostname, A, 'video keeps its host');
    assert.equal(new URL(h.request(audio(), 'bytes=67209-126000').url).hostname, C, 'later audio Ranges keep their host');
    h.advance(30000, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, 'the Range is compared once');
    const history = [...h.store].find(([key]) => key.startsWith('bilismooth.delivery-history.v2.'));
    assert.ok(JSON.parse(history[1]).rows.every(row => !row.meanBps), 'an audio sample never rates a host');
    h.close();
  }
});

test('audio and video silent on one host are both moved by one comparison, whichever went silent first', async () => {
  for (const first of ['together', 'audio first', 'video still arriving']) {
    const h = harness({ initial: preparing }), moved = {}; h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    const sound = 'bytes=1729-67208', get = (raw, range, name) => h.request(raw, range, () => { moved[name] = h.request(raw, range); });
    const picture = get(media(), undefined, 'video'); get(audio(A), sound, 'audio');
    h.advance(100, { move: false }); if (first === 'audio first') { h.advance(500, { move: false }); picture.progress(700000); }
    if (first === 'video still arriving') { for (let i = 1; i < 10; i++) { h.advance(100, { move: false }); picture.progress(i * 100000); } assert.equal(h.pending.length, 2, first); assert.equal(h.kernel.getState().session.lastRace.track, 'audio'); h.close(); continue; }
    h.advance(1750, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, first); assert.equal(h.kernel.getState().session.lastRace.track, 'video', first);
    h.advance(200, { move: false }); await h.deliver(h.pending[0]); h.advance(250, { move: false }); await h.flush();
    const winner = new URL(h.pending[0].url).hostname;
    assert.deepEqual([moved.video, moved.audio].map(xhr => xhr && new URL(xhr.url).hostname), [winner, winner], first);
    assert.equal(h.pending.length, 2, first + ': no second comparison'); assert.equal(h.kernel.getState().session.switchCount, 1); h.close();
  }
});

test('a retry the player sends inside its timeout callback confirms the synthetic timeout', async () => {
  const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
  let retry; h.request(media(), 'bytes=0-1048575', () => { retry = h.request(); });
  h.advance(1000, { move: false }); await h.flush(); await h.deliver(h.pending[0]);
  assert.ok(retry, 'the timeout callback ran and retried synchronously');
  const before = h.kernel.getState().session.syntheticTimeouts;
  h.advance(3500, { move: false }); await h.flush();
  const { enabled, pending } = h.kernel.getState().session.syntheticTimeouts;
  assert.deepEqual([before.pending, enabled, pending], [false, true, false]); h.close();
});

test('a request rerouted at send keeps the headers set before it, including Range', () => {
  const h = harness({ config: { mode: 'force', selection: 'fixed', pcdnHost: B } });
  const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', media());
  xhr.setRequestHeader('Range', 'bytes=0-1048575'); xhr.setRequestHeader('X-Player', 'kept'); xhr.send();
  assert.equal(new URL(xhr.url).hostname, B, 'the request was reopened on the fixed host');
  assert.deepEqual(xhr.headers, { Range: 'bytes=0-1048575', 'X-Player': 'kept' }); h.close();
});

test('a slow server that redirects is judged by the host that was asked, and the answering host is only shown', () => {
  const h = harness(); h.advance(3000, { frames: true });
  for (let i = 0; i < 4; i++) {
    h.buffer(20); const xhr = h.request(media(), `bytes=${i * 1048576}-${(i + 1) * 1048576 - 1}`);
    xhr.responseURL = media('zz12s1.bilivideo.com'); h.advance(2500, { frames: true }); xhr.progress(1048576); xhr.complete(1048576);
  }
  h.buffer(20); h.request(media(), 'bytes=4194304-5242879');
  const { session } = h.kernel.getState();
  assert.equal(h.pending.length, 2, 'the slow server is compared'); assert.equal(session.lastRace.currentHost, A);
  assert.deepEqual(session.hosts.map(row => row.host), [A]); assert.equal(h.api.getViewState().actualHost, 'zz12s1.bilivideo.com'); h.close();
});

test('the first request of a replaced player still starts a race when it gets stuck', async () => {
  const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
  h.replacePlayer(sharedEmitter({ ...h.video, isConnected: true }, { event: true, targetOnly: false }));
  h.request(); h.advance(2000, { move: false }); await h.flush();
  assert.equal(h.pending.length, 2); h.close();
});

test('startup automatic comparison respects user pause, visibility and configuration boundaries', async () => {
  for (const [name, config, mutate] of [
    ['explicit user pause', {}, h => h.video.emit('pause')],
    ['hidden document', {}, h => { h.document.hidden = true; h.document.emit('visibilitychange'); }],
    ['fixed selection', { selection: 'fixed', pcdnHost: B }, () => {}],
    ['disabled extension', { enabled: false }, () => {}],
    ['disabled automatic recovery', { stallRecovery: false }, () => {}]
  ]) {
    const h = harness({ initial: preparing, config }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    const xhr = h.request(); mutate(h); h.advance(2500, { move: false }); await h.flush();
    assert.equal(h.pending.length, 0, name); assert.equal(new URL(xhr.url).hostname, config.selection === 'fixed' ? B : A, name); h.close();
  }
});

test('after playback starts, paused, hidden and stale observations cannot trigger comparisons', async () => {
  for (const [name, mutate] of [
    ['user pause', h => { h.video.paused = true; h.video.emit('pause'); }],
    ['hidden document', h => { h.document.hidden = true; h.document.emit('visibilitychange'); }],
    ['old observation', h => { h.stopObservations(); h.advance(2000, { move: false }); }]
  ]) {
    const h = harness({ rvfc: true }); h.advance(2000, { frames: true }); h.buffer(0); mutate(h);
    h.request(); h.advance(2500, { move: false }); await h.flush();
    assert.equal(h.pending.length, 0, name); h.close();
  }
});

test('a seek that waits for a silent Range is rescued, a Range from before the seek is not and quick seeks start nothing', async () => {
  for (const scenario of ['requested after the seek', 'requested before the seek', 'seek after seek']) {
    const h = harness({ rvfc: true }); h.advance(2000, { frames: true }); let retry;
    const seek = () => { h.video.seeking = true; h.video.emit('seeking'); h.buffer(0); }, get = () => h.request(media(), undefined, () => { retry = h.request(); });
    if (scenario === 'requested before the seek') { get(); h.advance(500, { move: false }); seek(); }
    else for (let i = 0; i < (scenario === 'seek after seek' ? 5 : 1); i++) { if (i) h.advance(800, { move: false }); seek(); get().cancel(); get(); }
    h.advance(scenario === 'seek after seek' ? 800 : 1250, { move: false }); await h.flush();
    assert.equal(h.pending.length, scenario === 'requested after the seek' ? 2 : 0, scenario);
    if (h.pending.length) { await h.deliver(h.pending[0]); assert.equal(new URL(retry.url).hostname, new URL(h.pending[0].url).hostname); assert.equal(h.api.getState().counters.stalls, 0, 'a seek is still no stall'); }
    h.close();
  }
});

test('a seek whose Range goes to the last winner leaves it too when it stays silent', async () => {
  const h = harness({ rvfc: true }); h.buffer(40); h.advance(3000, { frames: true }); let retry;
  const range = 'bytes=8388608-9437183', first = h.request(); h.advance(300, { frames: true }); first.progress(1048576); first.complete(1048576);
  assert.equal(h.api.retry(), true); h.advance(600, { frames: true }); await h.deliver(h.pending[0]); await h.deliver(h.pending[1]);
  const [winner, runnerUp] = h.pending.map(item => new URL(item.url).hostname); assert.equal(h.kernel.getState().session.lastRace.verdict, 'current-fastest');
  h.video.seeking = true; h.video.emit('seeking'); h.buffer(0);
  h.request(media(), range, () => { retry = h.request(media(), range); }); h.advance(1250, { move: false }); assert.equal(new URL(retry.url).hostname, winner);
  h.advance(2050, { move: false }); retry.cancel();
  assert.equal(new URL(h.request(media(), range).url).hostname, runnerUp, 'no byte in two seconds is a failure, seeking or not'); assert.equal(h.pending.length, 2, 'the gap between comparisons holds'); h.close();
});

test('late old requests and race results cannot move a new network, player or video session', async () => {
  for (const cause of ['network reset', 'player replacement', 'new video']) {
    const h = harness({ initial: preparing }); h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
    const xhr = h.request(); h.advance(1000, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, cause);
    if (cause === 'network reset') h.api.resetNetwork();
    else if (cause === 'player replacement') { h.replacePlayer(sharedEmitter({ ...h.video, isConnected: true })); h.api.getState(); }
    else { h.scope.__playinfo__ = payload('42242147914'); h.video.emit('emptied'); }
    h.advance(250, { move: false }); await h.flush();
    assert.ok(h.pending.every(item => item.init.signal.aborted), cause);
    for (const item of h.pending) await h.deliver(item);
    xhr.expire(); const next = h.request(media(A, cause === 'new video' ? '42242147914' : '42231991605'));
    assert.equal(new URL(next.url).hostname, A, cause); h.close();
  }
});

test('recorded partial abort joins the prior failure without counting seek or replaced-media cancellation', async () => {
  for (const cause of ['startup', 'playing', 'seek', 'pause', 'emptied', 'player replacement', 'network reset', 'short abort']) {
    const h = harness({ initial: cause === 'startup' ? preparing : {}, rvfc: true });
    if (cause !== 'startup') h.advance(1000, { frames: true });
    h.buffer(40);
    const first = h.request(); h.advance(2051.1, { frames: cause !== 'startup', move: false }); first.cancel();
    const partial = h.request(media(), 'bytes=1048576-2097151');
    h.advance(cause === 'short abort' ? 59.4 : 3587.3, { frames: cause !== 'startup', move: false });
    partial.progress(cause === 'short abort' ? 3620 : 457449);
    h.advance(cause === 'short abort' ? 18.8 : 462.6, { frames: cause !== 'startup', move: false });
    if (cause === 'seek') { h.video.seeking = true; h.video.emit('seeking'); }
    if (cause === 'pause') { h.video.paused = true; h.video.emit('pause'); }
    if (cause === 'emptied') h.video.emit('emptied');
    if (cause === 'player replacement') { h.replacePlayer(sharedEmitter({ ...h.video })); h.api.getState(); }
    if (cause === 'network reset') h.api.resetNetwork();
    partial.cancel();
    h.video.seeking = false; h.video.paused = false;
    h.request(media(), 'bytes=2097152-3145727');
    assert.equal(h.pending.length, ['startup', 'playing'].includes(cause) ? 2 : 0, cause);
    if (h.pending.length) assert.equal(h.kernel.getState().session.lastRace.trigger, 'errors', cause);
    h.close();
  }
});

test('stalls count only as delivery evidence, and fragments that fall behind make a lagging host', async () => {
  const { constants: P, decide, behindCount, countedStalls } = await import('../../src/core/delivery-policy.js');
  const now = 100000, stall = (at, kind = 'buffering', buffer = 0) => ({ at, kind, buffer, host: A });
  assert.equal(countedStalls([stall(now - 1000), stall(now - 2000, 'frozen', 0.5)], { since: 0, now }).length, 2);
  assert.equal(countedStalls([stall(now - 1000, 'frozen', 8)], { since: 0, now }).length, 0, 'a frozen picture over a full buffer is decoding');
  assert.equal(countedStalls([stall(now - P.STALL_TRIGGER_WINDOW_MS - 1)], { since: 0, now }).length, 0, 'outside the window');
  assert.equal(countedStalls([stall(now - 1000)], { since: now - 500, now }).length, 0, 'already answered');
  const pace = (mediaMs, elapsedMs) => ({ mediaMs, elapsedMs });
  assert.equal(behindCount([pace(2000, 2500), pace(2000, 1000), pace(2000, 2100), pace(500, 2000)]), 2, 'short fragments do not count');
  assert.equal(behindCount([pace(2000, 1200), pace(2000, 1100)], 2), 2, 'twice the playback rate needs twice the pace');
  const input = { idleMs: 0, rangeBytes: 0, transferMs: 0, loadedBytes: 0, goodputBps: null, remainingMs: null,
    requiredBps: 3e6, now, failedAt: [], recent: { bytes: 0, elapsedMs: 0, goodputBps: null, behind: P.LAG_COUNT } };
  assert.equal(decide({ ...input, bufferWallSeconds: 12 }), 'lagging');
  assert.equal(decide({ ...input, bufferWallSeconds: P.SHORTFALL_BUFFER_SECONDS }), null, 'a full buffer can absorb it');
  assert.equal(decide({ ...input, bufferWallSeconds: 12, recent: { ...input.recent, behind: P.LAG_COUNT - 1 } }), null);
});

test('repeated stalls start a race through the back-off, a win moves the whole video, and a stall right after marks the new host failed', async () => {
  const h = harness(); h.buffer(120); h.advance(3000, { frames: true });
  const stallStart = () => { h.video.readyState = 2; h.video.emit('waiting'); h.advance(1100, { move: false }); };
  const stallEnd = () => { h.video.readyState = 4; h.video.emit('playing'); h.advance(3100, { frames: true }); };
  const stall = () => { stallStart(); stallEnd(); };
  const done = h.request(media(), 'bytes=0-1048575'); h.advance(4000, { frames: true }); done.progress(1048576); done.complete(1048576);
  for (let i = 0; i < 2; i++) { assert.equal(h.api.retry(), true); h.advance(4100, { frames: true }); await h.flush(); if (!i) h.advance(10100, { frames: true }); }
  assert.equal(h.pending.length, 4);
  h.advance(10100, { frames: true }); await h.flush(); assert.equal(h.pending.length, 4, 'nothing automatic while playing well');
  stall(); await h.flush(); assert.equal(h.pending.length, 4, 'one stall is not enough');
  stallStart(); await h.flush(); assert.equal(h.pending.length, 6, 'the second stall within a minute starts a race before the back-off ends');
  await h.deliver(h.pending[4]); stallEnd();
  let session = h.kernel.getState().session; const winner = new URL(h.pending[4].url).hostname;
  assert.equal(session.lastRace.trigger, 'stalls'); assert.equal(session.lastRace.stalled, true);
  assert.equal(session.switches.at(-1).scope, 'video', 'a win after real stalls moves the whole video');
  assert.equal(session.nextAutomaticAt, session.nextTestAt, 'a race that answered stalls resets the back-off');
  const next = h.request(media(), 'bytes=1048576-2097151');
  assert.equal(new URL(next.url).hostname, winner);
  h.advance(300, { frames: true }); next.progress(1048576); next.complete(1048576);
  stall(); await h.flush();
  assert.ok(h.api.getState().events.some(row => row.type === 'switch-stalled' && row.host === winner), 'the stall on the new host is reported');
  const history = JSON.parse([...h.store].find(([key]) => key.startsWith('bilismooth.delivery-history.v2.'))[1]);
  assert.ok(history.rows.some(row => row.host === winner && row.failedAt > 0), 'the new host is recorded as failed');
  h.advance(10000, { frames: true }); await h.flush();
  assert.equal(h.pending.length, 8, 'and the next race starts as soon as the minimum gap allows');
  session = h.kernel.getState().session; assert.equal(session.lastRace.trigger, 'stalls');
  h.close();
});

const historyRows = h => { const entry = [...h.store].find(([key]) => key.startsWith('bilismooth.delivery-history.v2.')); return entry ? JSON.parse(entry[1]).rows : []; };
const rejected = h => { for (const item of h.pending) item.resolve({ status: 403 }); };

test('a race stopped before a winner ends as cancelled, keeps the 10 s gap and never reads as a finished test', async () => {
  const { testResult } = await import('../../src/ui/shared/playback.js');
  const { translator } = await import('../../src/ui/shared/strings.js');
  const words = h => ['zh', 'en'].map(lang => testResult(h.api.getViewState(), translator(lang), host => host)?.text);
  for (const [cause, stop] of [
    ['pause', h => h.video.emit('pause')],
    ['seeking', h => h.video.emit('seeking')],
    ['hidden', h => { h.document.hidden = true; h.document.emit('visibilitychange'); h.document.hidden = false; }]
  ]) {
    const h = harness(); h.buffer(120); h.video.emit('playing'); h.advance(3000, { frames: true });
    h.request(); assert.equal(h.api.retry(), true, cause); h.advance(200, { frames: true }); stop(h); await h.flush();
    let { session } = h.kernel.getState(); const stoppedAt = h.now();
    assert.equal(session.racing, false, cause); assert.equal(session.lastRace.verdict, 'cancelled', cause);
    assert.equal(session.nextTestAt, stoppedAt + 10000, cause); assert.equal(session.nextAutomaticAt, 0, cause);
    assert.equal(h.api.getViewState().delivery.status, 'no-result', cause); assert.deepEqual(words(h), ['没有结果', 'No result'], cause);
    h.advance(5000, { frames: true }); stop(h); h.request(media(), 'bytes=1048576-2097151');
    assert.equal(h.api.retry(), false, cause); assert.equal(h.kernel.getState().session.nextTestAt, stoppedAt + 10000, 'a later stop does not extend the gap');
    h.advance(5000, { frames: true }); assert.equal(h.api.retry(), true, cause);
    rejected(h); await h.flush(); ({ session } = h.kernel.getState());
    assert.equal(session.lastRace.verdict, 'no-completion', cause); assert.deepEqual(words(h), ['没有结果', 'No result'], cause); h.close();
  }
});

test('a stopped automatic race leaves its Range and its stalls open, so a stuck segment is compared once the gap ends', async () => {
  const stuck = harness(); stuck.buffer(120); stuck.advance(3000, { frames: true }); stuck.buffer(1);
  stuck.request(); stuck.advance(1250, { move: false }); await stuck.flush(); assert.equal(stuck.pending.length, 2);
  stuck.video.paused = true; stuck.video.emit('pause'); stuck.advance(500, { move: false }); stuck.video.paused = false; stuck.video.emit('playing');
  stuck.advance(9000, { move: false }); await stuck.flush(); assert.equal(stuck.pending.length, 2, 'the gap holds');
  stuck.advance(1000, { move: false }); await stuck.flush(); assert.equal(stuck.pending.length, 4, 'the same Range is compared again');
  assert.equal(stuck.kernel.getState().session.lastRace.trigger, 'stuck'); stuck.close();

  const h = harness(); h.buffer(120); h.advance(3000, { frames: true });
  const stall = () => { h.video.readyState = 2; h.video.emit('waiting'); h.advance(1100, { move: false }); h.video.readyState = 4; h.video.emit('playing'); };
  const done = h.request(media(), 'bytes=0-1048575'); h.advance(4000, { frames: true }); done.progress(1048576); done.complete(1048576);
  stall(); h.advance(3100, { frames: true }); stall(); await h.flush(); assert.equal(h.pending.length, 2);
  h.video.emit('seeking'); h.advance(9500, { frames: true }); await h.flush(); assert.equal(h.pending.length, 2, 'the gap holds');
  h.advance(750, { frames: true }); await h.flush(); assert.equal(h.pending.length, 4, 'the unanswered stalls start a race');
  assert.equal(h.kernel.getState().session.lastRace.trigger, 'stalls'); h.close();
});

const play = (h, from, count, elapsedMs = 300) => { for (let i = from; i < from + count; i++) {
  const xhr = h.request(media(), `bytes=${i * 1048576}-${(i + 1) * 1048576 - 1}`); h.advance(elapsedMs, { frames: true }); xhr.progress(1048576); xhr.complete(1048576);
} };
const stallOnce = h => { h.video.readyState = 2; h.video.emit('waiting'); h.advance(1100, { move: false }); h.video.readyState = 4; h.video.emit('playing'); };
const smooth = async (h, from) => { for (let i = 0; i < 15; i++) { play(h, from + i, 1); h.advance(700, { frames: true }); await h.flush(); } };

test('a repeated race of one stuck Range moves only that Range, a second stuck Range moves the video', async () => {
  const R = 'bytes=4194304-5242879', other = 'bytes=8388608-9437183';
  for (const [name, range, seek, scope] of [['pause', R, false, 'fragment'], ['seek back', R, true, 'fragment'], ['another Range', other, true, 'video']]) {
    const h = harness(); h.buffer(120); h.video.emit('playing'); h.advance(3000, { frames: true }); play(h, 0, 4); h.buffer(1);
    const first = h.request(media(), R, () => {}); h.advance(1250, { move: false }); await h.flush(); assert.equal(h.pending.length, 2, name);
    if (seek) { h.video.seeking = true; h.video.emit('seeking'); first.cancel(); h.video.seeking = false; h.video.emit('seeked'); h.request(media(), range, () => {}); }
    else { h.video.emit('pause'); h.video.emit('playing'); }
    h.advance(10250, { move: false }); await h.flush(); assert.equal(h.pending.length, 4, name);
    await h.deliver(h.pending[2]); await h.deliver(h.pending[3]);
    const { session } = h.kernel.getState(); assert.equal(session.lastRace.trigger, 'stuck', name); assert.equal(session.lastRace.stalled, false, name);
    assert.deepEqual(session.switches.map(change => change.scope), [scope], name); assert.equal(session.switchCount, scope === 'video' ? 1 : 0, name);
    assert.equal(new URL(h.request(media(), 'bytes=5242880-6291455').url).hostname === A, scope === 'fragment', name);
    if (scope === 'fragment') { h.buffer(120); await smooth(h, 10); assert.equal(h.pending.length, 4, `${name}, the Range counts as one failure`); }
    h.close();
  }
});

test('after a network reset, cleared data or a reconnect no race starts from earlier stalls or an earlier switch', async () => {
  for (const [name, reset] of [['reset', h => h.api.resetNetwork()], ['clear data', h => h.api.clearData()], ['online', h => h.scope.emit('online')]])
    for (const evidence of ['race running', 'race just finished', 'switched host']) {
      const h = harness(), label = `${name}, ${evidence}`; h.buffer(120); h.video.emit('playing'); h.advance(3000, { frames: true });
      if (evidence === 'race just finished') { play(h, 0, 4); assert.equal(h.api.retry(), true); rejected(h); await h.flush(); }
      else play(h, 0, 1, 4000);
      stallOnce(h); h.advance(3100, { frames: true }); stallOnce(h); await h.flush(); assert.equal(h.pending.length, 2, label);
      if (evidence === 'switched host') { await h.deliver(h.pending[0]); await h.deliver(h.pending[1]); h.advance(3100, { frames: true }); play(h, 1, 2); assert.equal(h.kernel.getState().session.switchCount, 1); }
      reset(h); await h.flush(); assert.equal(historyRows(h).length > 0, name === 'online', `${label}: only the user clears the learned speeds`); h.advance(500, { frames: true }); if (evidence === 'switched host') stallOnce(h);
      await smooth(h, 5); assert.equal(h.pending.length, 2, label); h.close();
    }
});

test('a stall on the host just switched to starts no race once it is more than a minute old', async () => {
  for (const [pauseMs, races] of [[20000, 3], [61000, 2]]) {
    const h = harness(); h.buffer(120); h.advance(3000, { frames: true }); play(h, 0, 1, 4000);
    stallOnce(h); h.advance(3100, { frames: true }); stallOnce(h); await h.flush(); await h.deliver(h.pending[0]); await h.deliver(h.pending[1]);
    h.advance(3100, { frames: true }); play(h, 1, 1); stallOnce(h); h.advance(6500, { frames: true }); await h.flush(); assert.equal(h.pending.length, 4);
    h.video.paused = true; h.video.emit('pause'); h.advance(pauseMs, { move: false }); h.video.paused = false; h.video.emit('playing');
    await smooth(h, 5); assert.equal(h.kernel.getState().session.races.length, races, `${pauseMs} ms`); h.close();
  }
});

test('a sample past the end of the file is not a host failure unless another server or a requested Range shows that the file goes on', async () => {
  const body = (bytes, open) => { let sent = false; return { status: 206, body: { getReader: () => ({ read: async () => sent ? open ? new Promise(() => {}) : { done: true }
    : (sent = true, { done: false, value: new Uint8Array(bytes) }) }) } }; };
  const answers = { 416: () => ({ status: 416 }), 403: () => ({ status: 403 }), short: () => body(1000), longer: () => body(2000), whole: () => body(786432),
    oversized: () => body(1048576), hanging: () => body(300000, true) };
  for (const [first, second, completed, failed] of [
    ['416', '416', true, []], ['short', 'short', true, []], ['416', '416', false, [0, 1]], ['short', 'short', false, [0, 1]],
    ['416', 'whole', true, [0]], ['short', 'whole', true, [0]], ['416', 'short', true, [0]], ['short', 'longer', true, [0]],
    ['416', 'hanging', true, [0, 1]], ['416', '403', true, [1]], ['oversized', 'oversized', true, [0, 1]]
  ]) {
    const h = harness(), name = `${first}, ${second}, completed ${completed}`; h.buffer(120); h.advance(3000, { frames: true });
    const xhr = h.request(); h.advance(200, { frames: true }); if (completed) { xhr.progress(1048576); xhr.complete(1048576); }
    assert.equal(h.api.retry(), true); h.pending[0].resolve(answers[first]()); h.pending[1].resolve(answers[second]()); await h.flush();
    h.advance(4100, { frames: true }); await h.flush(); assert.equal(h.kernel.getState().session.racing, false, name);
    const hosts = h.pending.map(item => new URL(item.url).hostname);
    assert.deepEqual(historyRows(h).filter(row => row.failedAt > 0).map(row => hosts.indexOf(row.host)).sort(), failed, name); h.close();
  }
});

test('an exception in the player timeout callback is reported like the browser does and the race still ends', async () => {
  const h = harness({ initial: preparing }), reported = [], failure = Error('player bug'); let ended = 0;
  h.scope.reportError = error => reported.push(error);
  h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
  const xhr = h.request(media(), 'bytes=0-1048575', () => { throw failure; }); xhr.onloadend = () => { ended++; };
  h.advance(1000, { move: false }); await h.flush(); h.advance(200, { move: false }); await h.deliver(h.pending[0]); await h.deliver(h.pending[1]);
  const { session } = h.kernel.getState();
  assert.deepEqual(reported, [failure]); assert.equal(ended, 1); assert.equal(session.racing, false); assert.equal(session.lastRace.verdict, 'switched');
  assert.equal(historyRows(h).filter(row => row.measuredAt > 0).length, 2, 'both samples are kept'); h.close();
});

test('an internal error while a winner is applied does not leave the race locked', async () => {
  const h = harness({ initial: preparing }); h.scope.ProgressEvent = class { constructor() { throw Error('no event'); } };
  h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking'); h.request(media(), 'bytes=0-1048575', () => {});
  h.advance(1000, { move: false }); await h.flush(); h.advance(200, { move: false }); await h.deliver(h.pending[0]); await h.deliver(h.pending[1]);
  assert.equal(h.kernel.getState().session.racing, false); h.close();
});

test('a player retry on an unlisted media host confirms the synthetic timeout without throwing from send', async () => {
  const h = harness({ initial: preparing }); let error = null, retry;
  h.buffer(0); h.video.emit('loadedmetadata'); h.video.emit('seeking');
  h.request(media(), 'bytes=0-1048575', () => { try { retry = h.request(media('upos-new.example-cdn.com')); } catch (caught) { error = caught; } });
  h.advance(1000, { move: false }); await h.flush(); h.advance(200, { move: false }); await h.deliver(h.pending[0]);
  assert.equal(error, null); assert.equal(retry.sent, true);
  h.advance(4000, { move: false }); await h.flush();
  const { events, enabled } = h.kernel.getState().session.syntheticTimeouts;
  assert.deepEqual(events.map(row => row.phase), ['triggered', 'retried']); assert.equal(events[1].retryId, null); assert.equal(enabled, true); h.close();
});

const next = '42242147914', card = '42253000001', first = 'bytes=0-1048575';
const lasting = (cid, seconds) => ({ data: { ...payload(cid).data, timelength: seconds * 1000 } });
const racedCids = h => h.pending.map(item => /(\d+)-1-/.exec(item.url)[1]);
const playing = () => { const h = harness(); h.buffer(120); h.video.emit('playing'); h.advance(3000, { frames: true }); play(h, 0, 2); h.buffer(1); return h; };

test('another video on the page never takes the playing video out of recovery, its race or its figures', async () => {
  for (const [name, when, other] of [
    ['manifest during the hang', 500, h => h.scope.JSON.parse(JSON.stringify(payload(card)))],
    ['manifest and Ranges during the hang', 500, h => { h.scope.__playinfo__ = payload(card); h.request(media(B, card), first); h.request(audio(B, card), first); }],
    ['manifest and Ranges during the race', 1200, h => { h.scope.__playinfo__ = payload(card); h.request(media(B, card), first); }]
  ]) {
    const h = playing(); let moved = 0; h.request(media(), 'bytes=8388608-9437183', () => { moved++; });
    h.advance(when, { move: false }); other(h); h.advance(1250 - when, { move: false }); await h.flush();
    assert.deepEqual(racedCids(h), ['42231991605', '42231991605'], name); await h.deliver(h.pending[0]);
    const state = h.api.getState(); assert.equal(moved, 1, name); assert.equal(state.session.cid, '42231991605', name); assert.equal(state.requestedHost, A, name); h.close();
  }
  const h = playing(); h.buffer(120); h.scope.__playinfo__ = payload(card); const before = h.api.getState();
  const preview = h.request(media(B, card), first); h.advance(300, { frames: true }); preview.progress(1048576); preview.complete(1048576);
  const left = h.request(media(B, card), 'bytes=1048576-2097151'); h.advance(2500, { frames: true }); left.progress(65536); left.cancel();
  const after = h.api.getState(); assert.equal(after.actualHost, A); assert.deepEqual(after.counters, before.counters); assert.ok(historyRows(h).every(row => !row.failedAt)); h.close();
});

test('the video the watched player really changes to takes over at once, its first Range included', async () => {
  const change = { emptied: h => h.video.emit('emptied'), 'new element': h => h.replacePlayer(sharedEmitter({ ...h.video })) };
  for (const [how, apply] of Object.entries(change)) for (const order of ['request after the change', 'request before the change', 'preloaded, then a request after the change', 'another card loads as well']) {
    const h = playing(), name = `${how}, ${order}`; h.scope.__playinfo__ = payload(next); h.request(media(), 'bytes=8388608-9437183');
    if (order.startsWith('preloaded')) { const early = h.request(media(A, next), first); h.advance(200, { frames: true }); early.progress(1048576); early.complete(1048576); }
    if (order.startsWith('another')) { h.scope.__playinfo__ = payload(card); h.request(media(B, card), first); }
    if (order === 'request before the change') h.request(media(A, next), 'bytes=1048576-2097151');
    apply(h); h.buffer(0); if (order !== 'request before the change') h.request(media(A, next), 'bytes=1048576-2097151');
    h.advance(1250, { move: false }); await h.flush();
    assert.deepEqual(racedCids(h), [next, next], name); assert.equal(h.api.getState().session.cid, next, name); h.close();
  }
});

test('a card that asks first after a change gives way to the video that lasts as long as the player says', async () => {
  const h = playing(); h.scope.__playinfo__ = lasting(card, 95); h.scope.__playinfo__ = lasting(next, 240);
  h.video.emit('emptied'); h.buffer(0); h.request(media(B, card), first); h.request(media(A, next), first); assert.equal(h.api.getState().session.cid, card);
  h.video.duration = 239.6; h.advance(1250, { move: false }); await h.flush();
  assert.deepEqual(racedCids(h), [next, next]); assert.equal(h.api.getState().session.cid, next); h.close();
});

test('after the quality changes every Range is judged by the bitrate of its own file, in any order of qualities and codecs', async () => {
  const file = (id, codec) => `https://${A}/upgcxcode/1/42231991605-1-${id + codec}.m4s`, rates = { 30120: 15000000, 30032: 800000 };
  const manifest = { data: { dash: { video: Object.entries(rates).flatMap(([id, bandwidth]) => [[7, 0], [12, 1000], [13, 2000]].map(([codecid, codec]) =>
    ({ id: Number(id) - 30000, codecid, bandwidth, baseUrl: file(Number(id), codec), backupUrl: [file(Number(id), codec).replace(A, B)] }))) } } };
  const high = 30120, low = 30032;
  for (const [name, order, races] of [['lowered', [high, high, high, high, low, low], false], ['codecs mixed', [high, high, high, low, 31032, 32032, low], false],
    ['a late high-quality Range between low ones', [low, low, low, high, low, low], false], ['raised', [low, low, low, low, low, high], true]]) {
    const h = harness(); h.scope.__playinfo__ = manifest; h.video.emit('playing'); h.buffer(60); h.advance(3000, { frames: true });
    order.forEach((id, index) => {
      if (index === order.length - 1) h.buffer(20);
      const xhr = h.request(file(id, 0), `bytes=${index}000000-${index}999999`);
      if (index < order.length - 1) { h.advance(800, { frames: true }); xhr.progress(1000000); xhr.complete(1000000); }
    });
    await h.flush(); assert.equal(h.pending.length > 0, races, name); assert.equal(h.kernel.getState().session.requiredBps, rates[order.at(-1)] ?? 800000, name); h.close();
  }
});
