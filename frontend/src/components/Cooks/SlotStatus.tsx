import type { ReactNode } from 'react';
import type { CookProbe, Probe, SafetySummary } from '../../types';
import { formatClock, formatDuration, parseServerTime } from '../../utils/format';
import { slotReadyAt } from '../../utils/cooks';

const CONFIDENCE_LABEL = { low: 'low confidence', medium: 'medium confidence', high: 'high confidence' };

interface SlotStatusProps {
  slot: CookProbe;
  name: string;
  probe: Probe | undefined;
  /** live core temp, or null if the probe isn't reporting */
  coreTemp: number | null;
  now: number;
  actions?: ReactNode;
}

/** One probe's progress within a cook: core temp, progress bar, ETA. */
export const SlotStatus = ({ slot, name, probe, coreTemp, now, actions }: SlotStatusProps) => {
  const p = slot.prediction;
  const start = slot.start_temp ?? coreTemp ?? slot.pull_temp;
  const current = coreTemp ?? p?.food_temp ?? start;
  const span = slot.pull_temp - start;
  const progress = span > 0 ? Math.min(1, Math.max(0, (current - start) / span)) : 0;
  const reached = slot.done_at !== null || (coreTemp !== null && coreTemp >= slot.pull_temp);
  const safe = !slot.safety_standard || slot.safe_at !== null;
  const readyAt = slotReadyAt(slot);
  const safety = slot.safety;
  const holdLeft = safety?.seconds_to_safe_at_current ?? null;

  let status: string;
  let tone = 'text-gray-600 dark:text-gray-300';
  if (reached && safe) {
    status = slot.done_at ? `Pull it · reached at ${formatClock(parseServerTime(slot.done_at))}` : 'Pull it';
    tone = 'text-green-600 dark:text-green-400 font-semibold';
  } else if (reached) {
    // Doneness reached but the Salmonella reduction isn't complete yet: keep it hot
    status =
      holdLeft !== null
        ? `Holding for food safety · ~${formatDuration(holdLeft)} more at ${coreTemp?.toFixed(0) ?? '--'}°F`
        : `Holding for food safety · core is below ${safety?.min_lethal_temp ?? '--'}°F, so nothing is counting`;
    tone = 'text-amber-600 dark:text-amber-400 font-semibold';
  } else if (readyAt) {
    const remaining = (readyAt.getTime() - now) / 1000;
    status = `Ready ~${formatClock(readyAt)} · ${remaining > 60 ? `in ${formatDuration(remaining)}` : 'any minute'}${
      p?.confidence ? ` · ${CONFIDENCE_LABEL[p.confidence]}` : ''
    }`;
  } else if (p?.status === 'stalled' || p?.status === 'ambient_too_low') {
    status = p.message;
    tone = 'text-amber-600 dark:text-amber-400';
  } else if (coreTemp === null) {
    status = 'Probe not reporting';
    tone = 'text-amber-600 dark:text-amber-400';
  } else {
    status = p?.message || 'Estimating…';
  }

  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <span className="font-medium text-gray-900 dark:text-white">{name}</span>
          <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
            {probe ? probe.name || probe.mac_address : `Probe ${slot.probe_id}`}
          </span>
        </div>
        <div className="shrink-0 text-right tabular-nums">
          <span className="text-xl font-bold" style={{ color: probe?.color }}>
            {coreTemp !== null ? `${coreTemp.toFixed(1)}°` : '--'}
          </span>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {' '}/ {slot.pull_temp.toFixed(0)}°F
          </span>
        </div>
      </div>
      <div
        className="mt-1.5 h-2 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden"
        role="progressbar"
        aria-label={`${name} progress to pull temperature`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <div
          className={`h-full rounded-full transition-all ${reached ? 'bg-green-500' : 'bg-blue-500'}`}
          style={{ width: `${progress * 100}%` }}
        />
      </div>
      <div className="mt-1 flex items-start justify-between gap-3">
        <div className={`text-xs ${tone}`}>{status}</div>
        {actions && <div className="shrink-0 flex gap-3 text-xs">{actions}</div>}
      </div>
      {safety && <SafetyRow safety={safety} safeAt={slot.safe_at} />}
    </div>
  );
};

/** Salmonella log-reduction progress for one probe. */
export const SafetyRow = ({ safety, safeAt }: { safety: SafetySummary; safeAt: string | null }) => {
  const done = safeAt !== null;
  const danger = safety.danger_zone_seconds > safety.danger_zone_limit_seconds;
  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">Salmonella</span>
        <div
          className="flex-1 h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden"
          role="progressbar"
          aria-label="Salmonella log reduction"
          aria-valuemin={0}
          aria-valuemax={safety.log_target}
          aria-valuenow={safety.log_achieved}
        >
          <div
            className={`h-full rounded-full ${done ? 'bg-green-500' : 'bg-amber-500'}`}
            style={{ width: `${Math.min(100, safety.fraction * 100)}%` }}
          />
        </div>
        <span
          className={`shrink-0 text-xs tabular-nums ${
            done ? 'text-green-600 dark:text-green-400 font-semibold' : 'text-gray-600 dark:text-gray-300'
          }`}
          title={`${safety.label} · ${safety.source}`}
        >
          {done
            ? `✓ ${safety.log_target}-log at ${formatClock(parseServerTime(safeAt))}`
            : `${safety.log_achieved.toFixed(1)} / ${safety.log_target}-log`}
        </span>
      </div>
      {danger && (
        <div className="mt-1 text-xs text-red-600 dark:text-red-400">
          ⚠ Over 6 h between 50 and 130°F while heating ({formatDuration(safety.danger_zone_seconds)}). This exceeds
          the FSIS come-up-time limit.
        </div>
      )}
    </div>
  );
};
