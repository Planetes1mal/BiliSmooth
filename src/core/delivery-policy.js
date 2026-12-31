const RACE_CHALLENGERS = 2, RACE_SAMPLE_BYTES = 768 * 1024, MIN_MEASURABLE_BYTES = 128 * 1024;
export const constants = Object.freeze({
  DELIVERY_TICK_MS: 250, PLAYBACK_EVIDENCE_MAX_AGE_MS: 1500,
  THROUGHPUT_FAST_HALF_LIFE_MS: 2000, THROUGHPUT_SLOW_HALF_LIFE_MS: 5000,
  THROUGHPUT_SAMPLE_MIN_BYTES: 16 * 1024, THROUGHPUT_TRUST_MIN_BYTES: MIN_MEASURABLE_BYTES,
  CACHED_FIRST_BYTE_MS: 15,
  THROUGHPUT_RECENT_BYTES: 4 * 1024 * 1024, THROUGHPUT_RECENT_MS: 8000,
  STUCK_RANGE_MIN_BYTES: MIN_MEASURABLE_BYTES, STUCK_AUDIO_RANGE_MIN_BYTES: 16 * 1024, STUCK_LOADED_MIN_BYTES: MIN_MEASURABLE_BYTES,
  STUCK_SILENT_MS: 1000, STUCK_BUFFER_SECONDS: 3, COMPLETION_RESERVE_SECONDS: 2,
  STUCK_TRANSFER_MIN_MS: 500, STUCK_REMAINING_MIN_MS: 1000, STUCK_RATE_FACTOR: 1.3,
  SHORTFALL_BUFFER_SECONDS: 30, SHORTFALL_RATE_FACTOR: 1.2,
  ERROR_WINDOW_MS: 30000, ERROR_COUNT: 2,
  NO_RESPONSE_MS: 1990, SAME_VIDEO_SECONDS: 1.5,
  RACE_CHALLENGERS, RACE_SAMPLE_BYTES, RACE_TIMEOUT_MS: 4000,
  RACE_SPEEDUP: 1.5, SYNTHETIC_RETRY_CHECK_MS: 3000,
  RACE_COOLDOWN_MS: 10000, RACE_COOLDOWN_MULTIPLIER: 2, MAX_SWITCHES_PER_VIDEO: 4, RACES_KEPT: 40,
  STALL_TRIGGER_COUNT: 2, STALL_TRIGGER_WINDOW_MS: 60000, SWITCH_VERIFY_MS: 30000,
  PACE_MIN_MEDIA_MS: 1000, LAG_WINDOW: 4, LAG_COUNT: 2,
  HISTORY_INPUT_MAX_ROWS: 64, HISTORY_HALF_LIFE_MS: 3 * 24 * 60 * 60 * 1000, HISTORY_FAILURE_MS: 60 * 60 * 1000,
  HISTORY_MAX_WEIGHT: 3, HISTORY_PLAYBACK_INTERVAL_MS: 60 * 1000,
  START_HISTORY_MAX_AGE_MS: 24 * 60 * 60 * 1000, START_HISTORY_MIN_WEIGHT: 1.5, START_RATE_FACTOR: 2,
  EXPLORATION_SHARE: 1 / 5,
  RETURN_REST_MS: 10000, RETURN_BUFFER_SECONDS: 20
});
export function decide(input) {
  const { kind = 'video', opening = false, idleMs, rangeBytes, transferMs, loadedBytes, goodputBps, remainingMs,
    bufferWallSeconds, recent, requiredBps, now, failedAt } = input;
  const silent = idleMs >= constants.STUCK_SILENT_MS && bufferWallSeconds < constants.STUCK_BUFFER_SECONDS;
  const deliveryStuck = (transferMs >= constants.STUCK_TRANSFER_MIN_MS || loadedBytes >= constants.STUCK_LOADED_MIN_BYTES)
    && goodputBps < requiredBps * constants.STUCK_RATE_FACTOR
    && remainingMs > constants.STUCK_REMAINING_MIN_MS
    && remainingMs > (bufferWallSeconds - constants.COMPLETION_RESERVE_SECONDS) * 1000;
  const minimumBytes = kind === 'audio' ? constants.STUCK_AUDIO_RANGE_MIN_BYTES : constants.STUCK_RANGE_MIN_BYTES;
  if ((opening || rangeBytes >= minimumBytes) && (silent || deliveryStuck)) return 'stuck';
  if (kind === 'audio') return null;
  if ((recent.bytes >= constants.THROUGHPUT_RECENT_BYTES || recent.elapsedMs >= constants.THROUGHPUT_RECENT_MS)
    && recent.goodputBps !== null && recent.goodputBps < requiredBps * constants.SHORTFALL_RATE_FACTOR
    && bufferWallSeconds < constants.SHORTFALL_BUFFER_SECONDS) return 'shortfall';
  if (recent.behind >= constants.LAG_COUNT && bufferWallSeconds < constants.SHORTFALL_BUFFER_SECONDS) return 'lagging';
  if (failedAt.filter(at => now - at <= constants.ERROR_WINDOW_MS).length >= constants.ERROR_COUNT) return 'errors';
  return null;
}
export function behindCount(paces, rate = 1) {
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1;
  return (Array.isArray(paces) ? paces : []).slice(-constants.LAG_WINDOW)
    .filter(pace => pace.mediaMs >= constants.PACE_MIN_MEDIA_MS && pace.elapsedMs * speed > pace.mediaMs).length;
}
export function countedStalls(stalls, { since = 0, now }) {
  return (Array.isArray(stalls) ? stalls : []).filter(stall => Number.isFinite(stall?.at) && stall.at > since
    && now - stall.at <= constants.STALL_TRIGGER_WINDOW_MS
    && (stall.kind === 'buffering' || !(stall.buffer >= constants.STUCK_BUFFER_SECONDS)));
}
export function beatsCurrent(candidate, current) { return candidate * constants.RACE_SPEEDUP <= current; }
