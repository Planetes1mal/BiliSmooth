import { constants } from '../../core/delivery-policy.js';
import { finite } from './format.js';

export function projectPlayback(view, connected = true, now = Date.now()) {
  if (!connected || !view) return 'disconnected';
  if (view.availability) return 'blocked';
  const media = view.media || {};
  if (!media.present) return 'waiting';
  if (media.errorCode) return 'error';
  if (media.playback === 'ended') return 'ended';
  if (media.playback === 'seeking') return 'seeking';
  if (media.playback === 'paused') return 'paused';
  if (media.playback === 'buffering') return 'buffering';
  if (media.playback === 'frozen' || media.frameHealth?.state === 'frozen') return 'frozen';
  if (media.playback !== 'playing') return 'waiting';
  const observedAt = view.observedAt, health = media.frameHealth || {};
  const fresh = finite(observedAt) && now >= observedAt - 1000 && now - observedAt <= 3000;
  return health.state === 'healthy' && fresh && !view.hidden && (!finite(health.ageMs) || health.ageMs <= Math.min(3000, health.thresholdMs || 3000)) ? 'smooth' : 'playing';
}

export const routingActive = config => !!config && config.enabled !== false;

export function serverChoice(config) {
  if (!routingActive(config)) return 'default';
  return config.selection === 'fixed' ? config.pcdnHost : 'auto';
}
export function choicePatch(choice) {
  if (choice === 'default') return { enabled: false };
  return choice === 'auto' ? { enabled: true, selection: 'auto' } : { enabled: true, selection: 'fixed', pcdnHost: choice };
}

export function statusKeys(view, state) {
  const reason = view?.availability?.reason;
  if (reason) return { tone: 'error', title: reason, detail: reason + 'Detail' };
  const tone = { smooth: 'ok', playing: 'ok', buffering: 'warn', frozen: 'error', error: 'error' }[state] || 'idle';
  if (!routingActive(view?.config) && ['smooth', 'playing'].includes(state)) return { tone: 'idle', title: 'defaultOn', detail: null };
  return { tone, title: state === 'disconnected' ? 'waiting' : state, detail: null };
}

export function testResult(view, t, name) {
  const delivery = view?.delivery;
  if (!delivery || delivery.status === 'native') return null;
  if (delivery.status === 'testing') return { key: 'testing', text: t('testing') };
  if (delivery.status === 'no-result') return { key: 'none', text: t('outcomeNone') };
  const host = name(delivery.activeHost || view.actualHost || view.requestedHost) || '—';
  if (delivery.status === 'switched') return { key: 'switched', text: t('resultSwitched', { host }) };
  if (delivery.status === 'current-fastest') return { key: 'fastest', text: t('resultFastest', { host }) };
  return { key: 'kept', text: t('resultKept', { host }) };
}

export function testBlocker(view, t, now = Date.now()) {
  const delivery = view?.delivery;
  if (view?.availability) return t(statusKeys(view, 'blocked').detail);
  if (serverChoice(view?.config) !== 'auto') return t('testAutoOnly');
  if (delivery?.status === 'testing') return t('testing');
  if (delivery?.switchLimitReached) return t('testSwitchLimit');
  if (view?.hidden) return t('testHidden');
  const wait = Math.ceil(((delivery?.nextTestAt || 0) - now) / 1000);
  if (wait > 0) return t('cooldown', { n: wait });
  return delivery?.canTest ? null : t('testUnavailable');
}

export const QUALITY_HEADROOM = 1.5;

export function videoQualities(session) {
  const files = (Array.isArray(session?.representations) ? session.representations : [])
    .filter(rep => rep?.kind === 'video' && finite(rep.id) && finite(rep.bandwidth) && rep.bandwidth > 0);
  const codec = files.find(rep => rep.requested)?.codecId ?? null, rows = new Map();
  for (const rep of files) {
    const known = rows.get(rep.id), same = codec !== null && rep.codecId === codec;
    if (!known || same && !known.same || same === known.same && rep.bandwidth > known.bandwidth) rows.set(rep.id, { rep, same });
  }
  return [...rows.values()].map(({ rep }) => ({ id: rep.id, height: finite(rep.height) && rep.height > 0 ? rep.height : null,
    bandwidth: rep.bandwidth, current: files.some(file => file.requested && file.id === rep.id) })).sort((a, b) => b.id - a.id);
}

export function qualityFit(goodputBps, qualities, rate) {
  if (!finite(goodputBps) || goodputBps < 0 || !Array.isArray(qualities) || !qualities.length) return null;
  const need = (finite(rate) && rate > 0 ? rate : 1) * QUALITY_HEADROOM, covers = row => goodputBps >= row.bandwidth * need;
  const quality = qualities.find(covers) || null, current = qualities.find(row => row.current);
  return { quality, short: !quality || !!current && !covers(current) };
}

export function serverMeasurements(session, networkEpoch) {
  const rows = new Map((Array.isArray(session?.hosts) ? session.hosts : []).filter(row => row?.host).map(row => [row.host, row]));
  const tested = new Map();
  for (const race of Array.isArray(session?.races) ? session.races : []) {
    if (race?.track === 'audio' || !finite(race?.at) || finite(networkEpoch) && finite(race.networkEpoch) && race.networkEpoch !== networkEpoch) continue;
    for (const sample of Array.isArray(race.samples) ? race.samples : []) {
      if (!sample?.ok || !sample.host || rows.has(sample.host) || !(sample.bytes >= constants.THROUGHPUT_TRUST_MIN_BYTES) || !finite(sample.elapsedMs) || sample.elapsedMs <= 0) continue;
      if (tested.get(sample.host)?.measuredAt >= race.at) continue;
      tested.set(sample.host, { host: sample.host, goodputBps: sample.bytes * 8000 / sample.elapsedMs,
        ttfbMedianMs: finite(sample.firstByteMs) ? sample.firstByteMs : null, measuredAt: race.at });
    }
  }
  for (const [host, row] of tested) rows.set(host, row);
  return rows;
}
