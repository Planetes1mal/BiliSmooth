import { constants as C } from '../core/delivery-policy.js';

export function createReturnPath({ document, config, delivery, ledger, router, playbackEvidence, interceptor, hostOf, now, wallNow, log }) {
  const rests = new Map();
  let trial = null;
  const speedOf = (cid, host) => ledger.measurementFor(cid, host)?.completeBps;
  function noteFailure(host, at) {
    const last = rests.get(host);
    if (at < last?.until) return;
    const ms = last ? last.ms * 2 : C.RETURN_REST_MS;
    rests.set(host, { ms, until: at + ms });
  }
  function fasterHost(raw, current) {
    const { cid } = delivery.current(), speed = speedOf(cid, current), known = host => speedOf(cid, host) ?? (rests.has(host) ? Infinity : 0);
    if (!speed) return null;
    return delivery.candidates(raw).filter(host => host !== current && !(wallNow() < rests.get(host)?.until) && known(host) >= speed * C.RACE_SPEEDUP
      && (speedOf(cid, host) || delivery.issuedHosts(raw).includes(host))).sort((a, b) => known(b) - known(a))[0] || null;
  }
  function onFragmentComplete(key, host, cached) { if (trial?.key === key) { trial.done = host === trial.host && !cached; trial.over = !trial.done; } }
  function settle(session) {
    const { cid, host, from, raw, range, epoch, done, over, at } = trial, row = ledger.retained(cid);
    if (!done && !over && wallNow() - at < C.RETURN_REST_MS) return;
    trial = null;
    if (!done || epoch !== ledger.epoch() || session.cid !== cid || fasterHost(raw, from) !== host) return;
    const change = { at: wallNow(), fromHost: from, toHost: host, scope: 'video', range };
    session.activeHost = host; session.activeEpoch = epoch; row.switchCount++;
    row.switches.push(change); log('switch', { ...change, reason: 'return' });
  }
  function route(raw, { range = '' } = {}) {
    const session = delivery.current(), evidence = playbackEvidence(), key = ledger.fragmentKey(raw, range);
    if (!session || config().selection !== 'auto' || !config().stallRecovery || document?.hidden) return null;
    if (trial) settle(session);
    const representation = delivery.get(raw), row = ledger.retained(session.cid);
    if (trial || !key || representation.cid !== session.cid || representation.kind !== 'video' || row.fragments.has(key)
      || row.switchCount >= C.MAX_SWITCHES_PER_VIDEO || !(evidence?.buffer / evidence?.rate >= C.RETURN_BUFFER_SECONDS)) return null;
    const from = hostOf(router.planRoute(raw, { range }).url), host = fasterHost(raw, from);
    if (!host) return null;
    session.activeHost = from; session.activeEpoch = ledger.epoch(); ledger.fragmentState(row, key).host = from;
    trial = { cid: session.cid, key, host, from, raw, range, at: wallNow(), epoch: ledger.epoch() };
    log('route', { source: 'segment', reason: 'return-trial', fromHost: from, toHost: host });
    return delivery.addressForHost(raw, host);
  }
  function watch(request, key, rangeBytes) {
    if (trial?.key !== key || trial.host !== request.host) return false;
    const silent = now() - request.lastByteAt >= C.STUCK_SILENT_MS;
    if (silent) ledger.noteHostFailure(request, request.host);
    else if (now() - request.startedAt < 2 * rangeBytes * 8000 / speedOf(trial.cid, trial.from)) return true;
    else noteFailure(request.host, wallNow());
    return interceptor().syntheticTimeout(request.id);
  }
  return { route, watch, noteFailure, fasterHost, onFragmentComplete, reset() { rests.clear(); trial = null; } };
}
