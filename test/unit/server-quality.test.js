// The Servers page quality label: which of the current video's qualities a measured speed likely covers.
import test from 'node:test';
import assert from 'node:assert/strict';
import Delivery from '../../src/core/delivery-session.js';
import { constants } from '../../src/core/delivery-policy.js';
import { videoQualities, qualityFit, QUALITY_HEADROOM, serverMeasurements, testBlocker } from '../../src/ui/shared/playback.js';
import { translator } from '../../src/ui/shared/strings.js';
import loadKernel from '../support/kernel-harness.js';
import { qualityName } from '../../src/ui/shared/format.js';

const host = 'upos-sz-mirrorcosov.bilivideo.com';
const file = (id, codecid, bandwidth, height) => ({ id, codecid, bandwidth, height, codecs: codecid === 7 ? 'avc1' : 'hev1',
  baseUrl: `https://${host}/upgcxcode/1/42231991605-1-${id}${codecid}.m4s?sign=private` });
const payload = { data: { dash: {
  video: [file(120, 12, 12e6, 2160), file(80, 7, 3e6, 1080), file(80, 12, 2e6, 1080), file(64, 7, 1.5e6, 720), file(64, 12, 1e6, 720)],
  audio: [{ id: 30280, bandwidth: 320000, baseUrl: `https://${host}/upgcxcode/1/42231991605-1-30280.m4s?sign=private` }] } } };

test('qualities come from the session snapshot: the requested codec, best first, video only', () => {
  const delivery = Delivery.create();
  delivery.collect(payload);
  assert.deepEqual(videoQualities(delivery.snapshot()), [
    { id: 120, height: 2160, bandwidth: 12e6, current: false },
    { id: 80, height: 1080, bandwidth: 3e6, current: false },
    { id: 64, height: 720, bandwidth: 1.5e6, current: false }], 'nothing requested yet: the highest bit rate of each quality');
  delivery.request(payload.data.dash.video[2].baseUrl);
  delivery.request(payload.data.dash.audio[0].baseUrl);
  assert.deepEqual(videoQualities(delivery.snapshot()), [
    { id: 120, height: 2160, bandwidth: 12e6, current: false },
    { id: 80, height: 1080, bandwidth: 2e6, current: true },
    { id: 64, height: 720, bandwidth: 1e6, current: false }], 'HEVC requested: HEVC bit rates, the requested quality is current');
  delivery.request(payload.data.dash.video[1].baseUrl);
  assert.deepEqual(videoQualities(delivery.snapshot()).map(row => [row.id, row.bandwidth, row.current]),
    [[120, 12e6, false], [80, 3e6, true], [64, 1.5e6, false]], 'AVC requested: 4K has no AVC file and keeps its own bit rate');
  assert.deepEqual(videoQualities(null), []);
  assert.deepEqual(videoQualities({ representations: [{ id: 1, kind: 'muxed', bandwidth: 0 }, { id: 2, kind: 'video', bandwidth: 0 }] }), []);
});

test('a speed covers a quality from bit rate × rate × headroom; below the lowest it is likely to stutter', () => {
  const rows = [{ id: 120, bandwidth: 12e6, current: true }, { id: 80, bandwidth: 2e6, current: false }, { id: 64, bandwidth: 1e6, current: false }];
  assert.equal(QUALITY_HEADROOM, 1.5);
  assert.deepEqual(qualityFit(18e6, rows, 1), { quality: rows[0], short: false }, 'exactly 12 × 1.5 Mb/s covers 4K');
  assert.deepEqual(qualityFit(18e6 - 1, rows, 1), { quality: rows[1], short: true }, 'just below: 1080P, short of the 4K being played');
  assert.deepEqual(qualityFit(18e6, rows, 2), { quality: rows[1], short: true }, '2× speed doubles the need');
  assert.deepEqual(qualityFit(9e6, rows, 0.5), { quality: rows[0], short: false }, '0.5× speed halves it');
  assert.deepEqual(qualityFit(18e6, rows, null), { quality: rows[0], short: false }, 'an unknown rate counts as 1×');
  assert.deepEqual(qualityFit(1.5e6, rows, 1), { quality: rows[2], short: true });
  assert.deepEqual(qualityFit(1.5e6 - 1, rows, 1), { quality: null, short: true }, 'below the lowest quality');
  assert.deepEqual(qualityFit(3e6, rows.map(row => ({ ...row, current: false })), 1), { quality: rows[1], short: false }, 'nothing played yet: never short');
  for (const speed of [null, undefined, NaN, -1]) assert.equal(qualityFit(speed, rows, 1), null, 'no measurement stays unknown');
  assert.equal(qualityFit(18e6, [], 1), null, 'no bit rate stays unknown');
});

test('quality names follow Bilibili quality numbers, then the height', () => {
  assert.equal(qualityName({ id: 116 }, 'zh'), '1080P60');
  assert.equal(qualityName({ id: 126 }, 'zh'), '杜比视界');
  assert.equal(qualityName({ id: 126 }, 'en'), 'Dolby Vision');
  assert.equal(qualityName({ id: 999, height: 2160 }, 'en'), '4K');
  assert.equal(qualityName({ id: 999, height: 1440 }, 'en'), '1440P');
  assert.equal(qualityName({ id: 999, height: null }, 'en'), null);
});

test('a server measured only by a speed test shows its newest video sample of the current epoch', () => {
  const sample = (host, bytes, elapsedMs, ok = true) => ({ host, ok, bytes, elapsedMs, firstByteMs: 100 });
  const session = { hosts: [{ host: 'played', goodputBps: 9e6, ttfbMedianMs: 50, measuredAt: 1 }], races: [
    { at: 10, networkEpoch: 1, track: 'video', samples: [sample('tested', 786432, 1000), sample('played', 786432, 100), sample('failed', 0, 500, false)] },
    { at: 20, networkEpoch: 1, track: 'video', samples: [sample('tested', 786432, 500)] },
    { at: 30, networkEpoch: 1, track: 'audio', samples: [sample('audio-only', 65536, 100)] },
    { at: 40, networkEpoch: 0, track: 'video', samples: [sample('old-epoch', 786432, 100)] }] };
  const rows = serverMeasurements(session, 1);
  assert.equal(rows.get('played').goodputBps, 9e6, 'playback measurement wins');
  assert.deepEqual(rows.get('tested'), { host: 'tested', goodputBps: 786432 * 8000 / 500, ttfbMedianMs: 100, measuredAt: 20 });
  for (const host of ['failed', 'audio-only', 'old-epoch']) assert.equal(rows.has(host), false, host);
  assert.equal(serverMeasurements(null, 1).size, 0);
});

test('a disabled speed test names its real reason in both languages', () => {
  const view = extra => ({ config: { enabled: true, selection: 'auto', mode: 'bad-only' }, hidden: false,
    delivery: { status: 'native', canTest: false, nextTestAt: 0 }, ...extra });
  const reasons = extra => ['zh', 'en'].map(lang => testBlocker(view(extra), translator(lang), 1000));
  assert.deepEqual(reasons({}), ['暂时没有可测的片段', 'No segment to test right now']);
  assert.deepEqual(reasons({ hidden: true }), ['切回视频页后可以测速', 'Bring the video tab to the front to test']);
  const limit = ['整个视频换线已满 4 次，不能再测速', 'All 4 whole-video switches used; no more tests'];
  assert.deepEqual(reasons({ delivery: { status: 'native', switchLimitReached: true, canTest: false, nextTestAt: 0 } }), limit);
  assert.deepEqual(reasons({ hidden: true, delivery: { status: 'switched', switchLimitReached: true, canTest: false, nextTestAt: 9000 } }), limit);
  assert.deepEqual(reasons({ delivery: { status: 'compared', canTest: false, nextTestAt: 9000 } }), ['8 秒后可再测', 'Test again in 8 s']);
  assert.deepEqual(reasons({ delivery: { status: 'native', canTest: true, nextTestAt: 0 } }), [null, null]);
});

test('both UIs name the used-up switches from the state the kernel gives them', async () => {
  const media = `https://${host}/upgcxcode/1/42231991605-1-30080.m4s`, backup = media.replace(host, 'upos-sz-mirroraliov.bilivideo.com');
  const h = loadKernel({ session: true, config: { enabled: true, mode: 'bad-only', selection: 'auto' },
    payload: { data: { dash: { video: [{ id: 80, bandwidth: 9e6, baseUrl: media, backupUrl: [backup] }], audio: [] } } },
    fetch: async (url, init) => {
      const [start, end] = init.headers.Range.slice(6).split('-').map(Number);
      return { status: 206, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(end - start + 1) }) }) } };
    } });
  const reasons = view => ['zh', 'en'].map(lang => testBlocker(view, translator(lang), h.now()));
  for (let count = 0; count < constants.MAX_SWITCHES_PER_VIDEO; count++) {
    assert.equal(h.api.getViewState().delivery.switchLimitReached, false);
    const xhr = new h.scope.XMLHttpRequest(); xhr.open('GET', media); xhr.setRequestHeader('Range', `bytes=${count * 1048576}-${(count + 1) * 1048576 - 1}`); xhr.send();
    h.buffer(120); h.advance(4000); xhr.progress(1048576); xhr.complete(1048576);
    assert.equal(h.api.retry(), true); await h.flush();
    h.buffer(120); h.advance(10100);
  }
  assert.equal(h.api.getState().session.switchCount, constants.MAX_SWITCHES_PER_VIDEO);
  const limit = [`整个视频换线已满 ${constants.MAX_SWITCHES_PER_VIDEO} 次，不能再测速`, `All ${constants.MAX_SWITCHES_PER_VIDEO} whole-video switches used; no more tests`];
  assert.deepEqual(reasons(h.api.getViewState()), limit);
  assert.deepEqual(reasons(h.api.getState()), limit);
  h.close();
});
