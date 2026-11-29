import type { Cook, CookProbe } from '../types';
import { parseServerTime } from './format';

export const cookDurationSeconds = (cook: Cook, now = Date.now()): number =>
  ((cook.ended_at ? parseServerTime(cook.ended_at).getTime() : now) -
    parseServerTime(cook.started_at).getTime()) /
  1000;

/** Time from a probe joining the cook until it reached its pull temp. */
export const timeToPullSeconds = (slot: CookProbe): number | null =>
  slot.done_at
    ? (parseServerTime(slot.done_at).getTime() - parseServerTime(slot.added_at).getTime()) / 1000
    : null;

/** Probes still in the cook (not removed part-way). */
export const currentSlots = (cook: Cook): CookProbe[] => cook.probes.filter((p) => p.removed_at === null);

/** The active cook + slot a probe belongs to, if any. */
export const findActiveSlot = (
  cooks: Cook[],
  probeId: number
): { cook: Cook; slot: CookProbe } | null => {
  for (const cook of cooks) {
    const slot = currentSlots(cook).find((p) => p.probe_id === probeId);
    if (slot) return { cook, slot };
  }
  return null;
};

/** Absolute ready time for a slot's prediction, or null. */
export const slotReadyAt = (slot: CookProbe): Date | null => {
  const p = slot.prediction;
  if (!p || p.status !== 'estimating' || p.eta_seconds == null) return null;
  return new Date(parseServerTime(p.computed_at).getTime() + p.eta_seconds * 1000);
};

/** Short food-safety outcome for a probe, e.g. "✓ 7-log" / "3.1/7-log" / null (not tracked). */
export const safetyOutcome = (slot: CookProbe): { text: string; ok: boolean } | null => {
  const s = slot.safety;
  if (!slot.safety_standard || !s) return null;
  return slot.safe_at
    ? { text: `✓ ${s.log_target}-log`, ok: true }
    : { text: `${s.log_achieved.toFixed(1)}/${s.log_target}-log`, ok: false };
};

export const slotName = (slot: CookProbe, index: number): string => slot.label || `Probe ${index + 1}`;
