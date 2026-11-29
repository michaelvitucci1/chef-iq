import { useCallback } from 'react';
import { useProbeStore } from '../store';
import type { Probe } from '../types';
import { LIVE_WINDOW_MS, parseServerTime } from '../utils/format';

export interface ProbeStatus {
  /** most recent packet from the probe, if ever seen */
  lastSeen: Date | null;
  /** reported within LIVE_WINDOW_MS (same rule as the card's Live/Stale badge) */
  reporting: boolean;
}

/**
 * Returns a lookup for whether a probe is currently reporting. Uses the newest of
 * the live WebSocket readings and the probe's last_seen from the API.
 */
export const useProbeStatus = () => {
  const currentReadings = useProbeStore((s) => s.currentReadings);
  return useCallback(
    (probe: Probe, now: number): ProbeStatus => {
      let latest = probe.last_seen ? parseServerTime(probe.last_seen).getTime() : 0;
      for (const r of currentReadings.get(probe.id)?.values() ?? []) {
        latest = Math.max(latest, parseServerTime(r.timestamp).getTime());
      }
      const lastSeen = latest > 0 ? new Date(latest) : null;
      return { lastSeen, reporting: lastSeen !== null && now - latest < LIVE_WINDOW_MS };
    },
    [currentReadings]
  );
};
