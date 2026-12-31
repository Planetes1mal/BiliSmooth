import { constants as C, beatsCurrent } from '../core/delivery-policy.js';
import { race } from './network-probe.js';

export function createRaceCoordinator({ root, document, now, wallNow, nativeFetch, config, active, delivery, ledger, history, fasterHost, saveHistory, log, interceptor, watchedVideo }) {
  let measuredRace = null;
  const failedOther = (row, host, key) => row.failures.some(failure => failure.host === host && failure.stuckKey !== key);
  function worthRestart(request, key) {
    const row = ledger.retained(request.cid), { sample, carries } = row.winner;
    if (request.representationKind === 'audio' || carries || delivery.issuedHosts(request.originalUrl).includes(sample.host) || failedOther(row, request.host, key)) return true;
    const [start, end] = request.range.slice(6).split('-').map(Number);
    return now() - request.silentSince >= sample.firstByteMs + (end - start + 1) * (sample.elapsedMs - sample.firstByteMs) / sample.bytes;
  }
  function stop() {
    const round = measuredRace; measuredRace = null; round?.controller.abort();
    if (!round || round.record.verdict) return;
    const { row, record, key, raced, stallsHandledAt } = round;
    record.verdict = 'cancelled'; row.nextTestAt = wallNow() + C.RACE_COOLDOWN_MS;
    if (!raced) row.raced.delete(key);
    if (record.networkEpoch === ledger.epoch()) row.stallsHandledAt = stallsHandledAt;
  }
  function stopIfOtherVideo() { if (measuredRace && measuredRace.cid !== delivery.current()?.cid) stop(); }
  function onFragmentComplete(key, host) { if (measuredRace?.key === key) measuredRace.completedHost ||= host; }
  function testRoutes({ request: selectedRequest, trigger = 'manual', stalled = false } = {}) {
    const session = delivery.current();
    if (!active() || config().selection !== 'auto' || document?.hidden || measuredRace || !session || typeof nativeFetch !== 'function') return false;
    const row = ledger.retained(session.cid), at = wallNow(), epoch = ledger.epoch();
    if (row.switchCount >= C.MAX_SWITCHES_PER_VIDEO || at < row.nextTestAt || trigger !== 'manual' && !stalled && at < row.nextAutomaticAt) return false;
    const request = selectedRequest || ledger.raceableRequest(session);
    if (!request || request.hiddenOverlap) return false;
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.range);
    if (!match) return false;
    const start = request.completedAt ? Number(match[2]) + 1 : Number(match[1]) + request.bytes;
    const end = request.completedAt ? start + C.RACE_SAMPLE_BYTES - 1 : Math.min(Number(match[2]), start + C.RACE_SAMPLE_BYTES - 1);
    if (start > end) return false;
    const currentHost = request.host, candidates = delivery.candidates(request.originalUrl).filter(host => host !== currentHost);
    const waiting = stalled || ['stuck', 'errors'].includes(trigger);
    const picked = history.challengers(candidates, config().customHosts, delivery.issuedHosts(request.originalUrl), !waiting), faster = fasterHost(request.originalUrl, currentHost);
    const targets = [...new Set([...faster ? [faster] : [], ...picked])].slice(0, C.RACE_CHALLENGERS).map(host => ({ host, url: delivery.addressForHost(request.originalUrl, host) }));
    if (!targets.length) return false;
    const measured = ledger.measurementFor(session.cid, currentHost);
    const sustained = measured?.goodputBps ? Math.min(measured.goodputBps, measured.recentBps) : 0;
    const key = ledger.fragmentKey(request.originalUrl, request.range);
    row.failures = row.failures.filter(failure => at - failure.at <= C.ERROR_WINDOW_MS);
    const player = watchedVideo(), requiredBps = (delivery.get(request.originalUrl)?.bandwidth || 0) * (player?.playbackRate || 1);
    const audio = request.representationKind === 'audio';
    const unrated = trigger === 'stuck' && !audio && match[2] - match[1] + 1 < C.STUCK_RANGE_MIN_BYTES;
    const failedBefore = failedOther(row, currentHost, key);
    const keepHost = audio || trigger === 'stuck' && !stalled && !failedBefore && requiredBps > 0 && sustained >= requiredBps * C.SHORTFALL_RATE_FACTOR;
    if (trigger === 'stuck' && !audio && !request.deliveryFailureRecorded) {
      row.failures = row.failures.filter(failure => failure.host !== currentHost || failure.stuckKey !== key);
      ledger.noteHostFailure(request, currentHost); row.failures.at(-1).stuckKey = key;
    }
    const startedAt = now(), startedBytes = request.bytes, silent = () => !request.completedAt && now() - request.lastByteAt >= C.STUCK_SILENT_MS;
    const measurable = request.completedAt || request.bytes >= C.STUCK_LOADED_MIN_BYTES || now() - (request.firstByteAt ?? Infinity) >= C.STUCK_TRANSFER_MIN_MS;
    const currentRate = silent() ? 0 : !measurable && trigger !== 'errors' && sustained || request.bytes * 8000 / ((request.completedAt || now()) - request.startedAt) || (request.completedAt ? sustained : 0);
    const rate = Math.min(currentRate, measured?.recentBps ?? Infinity);
    const currentBps = request.cached ? Math.min(rate, history.averageBps(currentHost) || Infinity) : rate;
    const currentMs = currentBps > 0 ? (end - start + 1) * 8000 / currentBps : Infinity;
    const record = { at, networkEpoch: epoch, currentHost, requestId: request.id, track: audio ? 'audio' : 'video', trigger, stalled, range: `bytes=${start}-${end}`, contenders: targets.map(target => target.host),
      currentMs: Number.isFinite(currentMs) ? currentMs : null, verdict: null, winner: null, runnerUp: null, samples: [], switched: false };
    row.races.push(record); if (row.races.length > C.RACES_KEPT) row.races.shift();
    session.lastRace = record;
    function decided() {
      row.automaticDelayMs = !stalled && row.automaticDelayMs ? row.automaticDelayMs * C.RACE_COOLDOWN_MULTIPLIER : C.RACE_COOLDOWN_MS;
      row.nextTestAt = wallNow() + C.RACE_COOLDOWN_MS; row.nextAutomaticAt = wallNow() + row.automaticDelayMs;
    }
    const sampledNext = !!request.completedAt, pastEnd = (sample, received) => sampledNext && (sample.status === 416 || sample.error === 'incomplete-range')
      && sample.bytes === received && received <= end - start;
    function finishesFirst(sample) {
      const total = Number(match[2]) - Number(match[1]) + 1, rate = (request.bytes - startedBytes) / (now() - startedAt);
      return trigger === 'stuck' && rate > 0 && now() - request.lastByteAt < C.STUCK_TRANSFER_MIN_MS
        && (total - request.bytes) / rate <= sample.firstByteMs + total * (sample.elapsedMs - sample.firstByteMs) / sample.bytes;
    }
    const carries = sample => !unrated && sample.bytes * 8000 >= requiredBps * C.STUCK_RATE_FACTOR * (sample.elapsedMs - sample.firstByteMs);
    const round = { cid: session.cid, key, row, record, raced: row.raced.has(key), stallsHandledAt: row.stallsHandledAt, completedHost: null, controller: new root.AbortController() }; measuredRace = round;
    log('race', { reason: 'started', id: request.id, host: currentHost });
    race({ scope: root, now, fetch: nativeFetch, signal: round.controller.signal, range: { start, end }, targets, reuse: record.range === request.range,
      onWinner(sample) {
        if (measuredRace !== round) return;
        record.winner = sample.host; record.samples = [sample]; row.winner = { sample, carries: carries(sample) };
        const quiet = !(currentMs < Infinity) || silent();
        if (round.completedHost && round.completedHost !== sample.host || finishesFirst(sample)) { record.verdict = 'current-fastest'; decided(); }
        else if (quiet ? trigger !== 'stuck' || worthRestart(request, key) : beatsCurrent(sample.elapsedMs, currentMs)) {
          const previousHost = session.activeEpoch === epoch && session.activeHost || currentHost;
          const scope = keepHost || (quiet || unrated) && !failedBefore && !carries(sample) || previousHost === sample.host ? 'fragment' : 'video';
          const fragment = ledger.fragmentState(row, key); fragment.host = sample.host; fragment.failedHosts.delete(sample.host);
          if (scope === 'fragment') {
            if (!audio && (!session.activeHost || session.activeEpoch !== epoch)) session.activeHost = keepHost ? currentHost : null;
            record.verdict = 'fragment';
          } else {
            session.activeHost = sample.host; row.switchCount++; record.switched = true; record.verdict = 'switched';
          }
          if (!audio) session.activeEpoch = epoch;
          const change = { at: wallNow(), fromHost: currentHost, toHost: sample.host, scope, range: request.range };
          row.switches.push(change); log('switch', { ...change, id: request.id, reason: trigger });
          decided();
          const attempt = [...ledger.mediaRequests.values()].reverse().find(item => item.host !== sample.host
            && ledger.fragmentKey(item.originalUrl, item.range) === key) || request;
          interceptor().syntheticTimeout(attempt.id);
        } else { record.verdict = sample.elapsedMs >= currentMs ? 'current-fastest' : 'below-margin'; decided(); }
      }
    }).then(result => {
      if (measuredRace !== round) return;
      const received = Math.max(...result.samples.map(sample => sample.bytes));
      measuredRace = null; history.recordRace(result.samples.filter(sample => audio || unrated ? !sample.ok : !pastEnd(sample, received))); saveHistory(); record.samples = result.samples; record.runnerUp = result.runnerUp?.host || null; row.runnerUp = result.runnerUp && carries(result.runnerUp) ? record.runnerUp : null;
      if (!record.winner) { record.verdict = 'no-completion'; decided(); row.raced.delete(key); }
      log('race', { reason: 'finished', id: request.id, host: record.winner || currentHost, bytes: result.totalBytes });
    }).catch(() => { if (measuredRace === round) stop(); });
    return true;
  }
  function followWinner(request, key) {
    const last = delivery.current().lastRace, row = ledger.retained(request.cid), audio = request.representationKind === 'audio';
    const beaten = last?.currentHost === request.host && ['switched', 'fragment'].includes(last.verdict);
    if (!last?.winner || !beaten && now() - request.lastByteAt < C.STUCK_SILENT_MS || last.networkEpoch !== ledger.epoch()
      || wallNow() >= row.nextTestAt || !worthRestart(request, key)) return false;
    const fragment = ledger.fragmentState(row, key), host = last.winner;
    if (request.host === host || fragment.host === host || fragment.failedHosts.has(host) || !delivery.addressForHost(request.originalUrl, host)) return false;
    fragment.host = host;
    if (!audio) ledger.noteHostFailure(request, request.host);
    log('switch', { fromHost: request.host, toHost: host, scope: 'fragment', id: request.id, reason: 'stuck' });
    interceptor().syntheticTimeout(request.id); return true;
  }
  function leaveDeadHost(request, trigger) {
    const session = delivery.current();
    if (ledger.retained(session.cid).switchCount < C.MAX_SWITCHES_PER_VIDEO || request.representationKind !== 'video'
      || session.activeEpoch !== ledger.epoch() || session.activeHost !== request.host) return;
    session.activeHost = null; log('route', { source: 'segment', reason: 'switch-limit', fromHost: request.host });
    if (trigger === 'stuck') interceptor().syntheticTimeout(request.id);
  }
  return { testRoutes, followWinner, leaveDeadHost, stop, stopIfOtherVideo, onFragmentComplete, racing: () => !!measuredRace, racingVideo: () => measuredRace?.cid ?? null };
}
