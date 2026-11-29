import { useProbeStore } from '../store';
import { LIVE_WINDOW_MS, parseServerTime } from '../utils/format';

/** Returns a lookup for a probe's live core temp (null if stale or missing). */
export const useLiveCore = () => {
  const currentReadings = useProbeStore((s) => s.currentReadings);
  return (probeId: number, now: number): number | null => {
    const r = currentReadings.get(probeId);
    const reading = r?.get('core_temperature') ?? r?.get('food_temperature');
    if (!reading || reading.value === null) return null;
    return now - parseServerTime(reading.timestamp).getTime() < LIVE_WINDOW_MS ? reading.value : null;
  };
};
