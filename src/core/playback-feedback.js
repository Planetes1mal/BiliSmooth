import { constants as C } from './delivery-policy.js';
import settings from './settings.js';

function validHost(host) {
  return typeof host === 'string' && host.length <= 253 && /^[a-z0-9.-]+$/.test(host)
    && (settings.isCdnHost(host) || /^upos-[a-z0-9-]+\.akamaized\.net$/.test(host));
}
export function createHistory({ now = Date.now, random = Math.random, initial } = {}) {
  const rows = new Map(), played = new Map();
  const mainland = new Set(settings.candidatePool.filter(host => !/ov\./.test(host)));
  const validTime = (value, at) => Number.isSafeInteger(value) && value > 0 && value <= at;
  function load(saved) {
    const loadedAt = now(); rows.clear();
    if (saved?.version === 1 && Array.isArray(saved.rows)) for (const row of saved.rows.slice(0, C.HISTORY_INPUT_MAX_ROWS)) {
      if (!row || !validHost(row.host) || rows.has(row.host)) continue;
      const measured = Number.isFinite(row.meanBps) && row.meanBps > 0
        && Number.isFinite(row.weight) && row.weight > 0 && validTime(row.measuredAt, loadedAt);
      const failedAt = validTime(row.failedAt, loadedAt) ? row.failedAt : 0;
      if (measured || failedAt) rows.set(row.host, { host: row.host, meanBps: measured ? row.meanBps : null,
        weight: measured ? row.weight : 0, measuredAt: measured ? row.measuredAt : 0, failedAt });
    }
  }
  load(initial);
  function entry(host) {
    let row = rows.get(host);
    if (!row) { row = { host, meanBps: null, weight: 0, measuredAt: 0, failedAt: 0 }; rows.set(host, row); }
    return row;
  }
  function recordFailure(host, at = now()) {
    if (!validHost(host)) return false;
    const row = entry(host); row.failedAt = Math.max(row.failedAt, at); return true;
  }
  function recordSpeed(host, bps, at) {
    const row = entry(host), weight = Math.min(C.HISTORY_MAX_WEIGHT, row.weight * 2 ** (-(at - row.measuredAt) / C.HISTORY_HALF_LIFE_MS));
    row.meanBps = ((row.meanBps || 0) * weight + bps) / (weight + 1);
    row.weight = weight + 1; row.measuredAt = at;
  }
  function recordPlayback({ host, bytes, firstByteMs, elapsedMs }) {
    if (!validHost(host) || !(bytes >= C.THROUGHPUT_SAMPLE_MIN_BYTES) || !(elapsedMs > 0)) return false;
    const at = now(), sum = played.get(host) || { bytes: 0, waitMs: 0, bodyMs: 0, count: 0, recordedAt: 0 };
    sum.bytes += bytes; sum.waitMs += firstByteMs; sum.bodyMs += elapsedMs - firstByteMs; sum.count++; played.set(host, sum);
    if (sum.bytes < C.RACE_SAMPLE_BYTES || at - sum.recordedAt < C.HISTORY_PLAYBACK_INTERVAL_MS) return false;
    recordSpeed(host, C.RACE_SAMPLE_BYTES * 8000 / (sum.waitMs / sum.count + sum.bodyMs * C.RACE_SAMPLE_BYTES / sum.bytes), at);
    played.set(host, { bytes: 0, waitMs: 0, bodyMs: 0, count: 0, recordedAt: at });
    return true;
  }
  function recordRace(results) {
    const at = now();
    for (const sample of results) {
      if (sample.ok) recordSpeed(sample.host, sample.bytes * 8000 / sample.elapsedMs, at);
      else if (['http', 'network', 'timeout', 'incomplete-range'].includes(sample.error)) recordFailure(sample.host, at);
    }
  }
  function challengers(candidates, favored = [], issued = [], explore = true) {
    const at = now(), failed = host => { const row = rows.get(host); return row?.failedAt > 0 && at - row.failedAt < C.HISTORY_FAILURE_MS; };
    const available = [...new Set(candidates)], measured = available.filter(host => !failed(host))
      .map(host => rows.get(host)?.meanBps).filter(value => value > 0).sort((a, b) => a - b);
    const unknown = measured.length ? measured[Math.floor((measured.length - 1) / 2)] : 0;
    const score = host => rows.get(host)?.meanBps ?? (issued.includes(host) ? Infinity : unknown);
    available.sort((a, b) => Number(failed(a)) - Number(failed(b)) || score(b) - score(a)
      || Number(favored.includes(b)) - Number(favored.includes(a)) || Number(mainland.has(b)) - Number(mainland.has(a)));
    const picked = [];
    while (available.length && picked.length < C.RACE_CHALLENGERS) {
      const sameTier = available.filter(host => failed(host) === failed(available[0])).length;
      const index = explore && sameTier > 1 && random() < C.EXPLORATION_SHARE ? 1 + Math.floor(random() * (sameTier - 1)) : 0;
      picked.push(available.splice(index, 1)[0]);
    }
    return picked;
  }
  function startHost(candidates, { current, requiredBps }) {
    const at = now(), withinDay = time => at - time <= C.START_HISTORY_MAX_AGE_MS, recent = row => row?.meanBps > 0 && withinDay(row.measuredAt);
    const trusted = row => recent(row) && row.weight >= C.START_HISTORY_MIN_WEIGHT && row.failedAt < row.measuredAt;
    const best = [...new Set(candidates)].map(host => rows.get(host)).filter(trusted).sort((a, b) => b.meanBps - a.meanBps)[0];
    if (!best || best.host === current || !(requiredBps > 0) || best.meanBps < requiredBps * C.START_RATE_FACTOR) return null;
    const issued = rows.get(current);
    return (recent(issued) ? best.meanBps >= issued.meanBps * C.RACE_SPEEDUP : withinDay(issued?.failedAt)) ? best.host : null;
  }
  return { load, recordRace, recordPlayback, recordFailure, challengers, startHost,
    averageBps: host => rows.get(host)?.meanBps || 0,
    snapshot: () => ({ version: 1, rows: [...rows.values()].map(row => ({ ...row })) }), clear: () => { rows.clear(); played.clear(); } };
}
const feedback = Object.freeze({ createHistory });
export default feedback;
