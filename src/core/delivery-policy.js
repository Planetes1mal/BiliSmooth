// Pure decisions for measured media delivery; every threshold lives here.
// Changing a race limit also changes the privacy policy and store text, which quote these numbers.
const RACE_CHALLENGERS = 2, RACE_SAMPLE_BYTES = 768 * 1024, MIN_MEASURABLE_BYTES = 128 * 1024;
export const constants = Object.freeze({
  DELIVERY_TICK_MS: 250, PLAYBACK_EVIDENCE_MAX_AGE_MS: 1500,
  THROUGHPUT_FAST_HALF_LIFE_MS: 2000, THROUGHPUT_SLOW_HALF_LIFE_MS: 5000,
  THROUGHPUT_SAMPLE_MIN_BYTES: 16 * 1024, THROUGHPUT_TRUST_MIN_BYTES: MIN_MEASURABLE_BYTES,
  THROUGHPUT_RECENT_BYTES: 4 * 1024 * 1024, THROUGHPUT_RECENT_MS: 8000,
  STUCK_RANGE_MIN_BYTES: MIN_MEASURABLE_BYTES, STUCK_AUDIO_RANGE_MIN_BYTES: 16 * 1024, STUCK_LOADED_MIN_BYTES: MIN_MEASURABLE_BYTES,
  STUCK_FIRST_BYTE_MS: 1000, STUCK_BUFFER_SECONDS: 3, COMPLETION_RESERVE_SECONDS: 2,
  STUCK_TRANSFER_MIN_MS: 500, STUCK_REMAINING_MIN_MS: 1000, STUCK_RATE_FACTOR: 1.3,
  SHORTFALL_BUFFER_SECONDS: 30, SHORTFALL_RATE_FACTOR: 1.2,
  ERROR_WINDOW_MS: 30000, ERROR_COUNT: 2,
  NO_RESPONSE_MS: 1990,
  RACE_CHALLENGERS, RACE_SAMPLE_BYTES, RACE_TIMEOUT_MS: 4000, RACE_MAX_BYTES: RACE_CHALLENGERS * RACE_SAMPLE_BYTES,
  RACE_SPEEDUP: 1.5, SYNTHETIC_TIMEOUTS_PER_RANGE: 1, SYNTHETIC_RETRY_CHECK_MS: 3000,
  RACE_COOLDOWN_MS: 10000, RACE_COOLDOWN_MULTIPLIER: 2, MAX_SWITCHES_PER_VIDEO: 4,
  // Real stalls: two counted stalls within a minute start a race. A stall within 30 s after a whole-video switch
  // marks the new host failed and starts the next race at once.
  STALL_TRIGGER_COUNT: 2, STALL_TRIGGER_WINDOW_MS: 60000, SWITCH_VERIFY_MS: 30000,
  // Pace: a completed fragment of at least PACE_MIN_MEDIA_MS of video that took longer to download than to play is
  // behind; LAG_COUNT behind among the last LAG_WINDOW fragments of the current host is 'lagging'.
  PACE_MIN_MEDIA_MS: 1000, LAG_WINDOW: 4, LAG_COUNT: 2,
  HISTORY_INPUT_MAX_ROWS: 64, HISTORY_HALF_LIFE_MS: 3 * 24 * 60 * 60 * 1000, HISTORY_FAILURE_MS: 60 * 60 * 1000,
  // Starting a video on a host from regional history: measured within a day, at least two race samples,
  // no failure within a day, at least twice the video's bitrate, and RACE_SPEEDUP over the issued host when it was measured.
  START_HISTORY_MAX_AGE_MS: 24 * 60 * 60 * 1000, START_HISTORY_MIN_WEIGHT: 1.5, START_FAILURE_MS: 24 * 60 * 60 * 1000, START_RATE_FACTOR: 2,
  EXPLORATION_SHARE: 1 / 5
});
// Why a media request should trigger a race: 'stuck', 'shortfall', 'lagging', 'errors' or null. Audio Ranges
// are one small segment each and only video is measured or counts failures, so audio can only be stuck.
export function decide(input) {
  const { kind = 'video', requestAgeMs, firstByteMs, rangeBytes, transferMs, loadedBytes, goodputBps, remainingMs,
    bufferWallSeconds, recent, requiredBps, now, failedAt } = input;
  const firstByteStuck = firstByteMs === null && requestAgeMs >= constants.STUCK_FIRST_BYTE_MS
    && bufferWallSeconds < constants.STUCK_BUFFER_SECONDS;
  const deliveryStuck = (transferMs >= constants.STUCK_TRANSFER_MIN_MS || loadedBytes >= constants.STUCK_LOADED_MIN_BYTES)
    && goodputBps !== null && goodputBps < requiredBps * constants.STUCK_RATE_FACTOR
    && remainingMs !== null && remainingMs > constants.STUCK_REMAINING_MIN_MS
    && remainingMs > (bufferWallSeconds - constants.COMPLETION_RESERVE_SECONDS) * 1000;
  const minimumBytes = kind === 'audio' ? constants.STUCK_AUDIO_RANGE_MIN_BYTES : constants.STUCK_RANGE_MIN_BYTES;
  if (rangeBytes >= minimumBytes && (firstByteStuck || deliveryStuck)) return 'stuck';
  if (kind === 'audio') return null;
  if ((recent.bytes >= constants.THROUGHPUT_RECENT_BYTES || recent.elapsedMs >= constants.THROUGHPUT_RECENT_MS)
    && recent.goodputBps !== null && recent.goodputBps < requiredBps * constants.SHORTFALL_RATE_FACTOR
    && bufferWallSeconds < constants.SHORTFALL_BUFFER_SECONDS) return 'shortfall';
  // An average can hide a host that keeps falling behind now and then; count the fragments that did.
  if ((recent.behind || 0) >= constants.LAG_COUNT && bufferWallSeconds < constants.SHORTFALL_BUFFER_SECONDS) return 'lagging';
  if (failedAt.filter(at => now - at <= constants.ERROR_WINDOW_MS).length >= constants.ERROR_COUNT) return 'errors';
  return null;
}
// How many of the last LAG_WINDOW paced fragments ({ mediaMs, elapsedMs }) took longer to download than to play.
export function behindCount(paces, rate = 1) {
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1;
  return (Array.isArray(paces) ? paces : []).slice(-constants.LAG_WINDOW)
    .filter(pace => pace.mediaMs >= constants.PACE_MIN_MEDIA_MS && pace.elapsedMs * speed > pace.mediaMs).length;
}
// The stalls ({ at, kind, buffer, host }) that count toward a race: buffering, or a frozen picture with almost nothing
// buffered (a frozen picture over a full buffer is decoding, not delivery), after `since` and within the window.
export function countedStalls(stalls, { since = 0, now }) {
  return (Array.isArray(stalls) ? stalls : []).filter(stall => Number.isFinite(stall?.at) && stall.at > since
    && now - stall.at <= constants.STALL_TRIGGER_WINDOW_MS
    && (stall.kind === 'buffering' || !(stall.buffer >= constants.STUCK_BUFFER_SECONDS)));
}
// Both durations refer to the same byte count. Only completed contenders enter.
export function beatsCurrent(candidate, current) { return candidate * constants.RACE_SPEEDUP <= current; }
const deliveryPolicy = Object.freeze({ constants, decide, beatsCurrent, behindCount, countedStalls });
export default deliveryPolicy;
