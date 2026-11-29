import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiError, cooksAPI } from '../../services/api';
import { useCookStore, useProbeStore } from '../../store';
import type { Cook, CookProbe } from '../../types';
import { formatClock, formatDuration, parseServerTime } from '../../utils/format';
import { useLiveCore } from '../../hooks/useLiveCore';
import { cookDurationSeconds, currentSlots, slotName, slotReadyAt } from '../../utils/cooks';
import type { CookEditorMode } from './CookEditorModal';
import { SlotStatus } from './SlotStatus';

interface ActiveCookCardProps {
  cook: Cook;
  now: number;
  onEdit: (mode: CookEditorMode) => void;
}

export const ActiveCookCard = ({ cook, now, onEdit }: ActiveCookCardProps) => {
  const probes = useProbeStore((s) => s.probes);
  const upsertCook = useCookStore((s) => s.upsertCook);
  const removeCook = useCookStore((s) => s.removeCook);
  const liveCore = useLiveCore();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const slots = currentSlots(cook);
  const nameOf = (slot: CookProbe) => slotName(slot, cook.probes.indexOf(slot));

  // Overall: ready when every probe is at its pull temp; ETA is the slowest probe's
  const pending = slots.filter((s) => {
    const core = liveCore(s.probe_id, now);
    const reached = s.done_at !== null || (core !== null && core >= s.pull_temp);
    const safe = !s.safety_standard || s.safe_at !== null;
    return !(reached && safe);
  });
  const etas = pending.map(slotReadyAt);
  let headline: string;
  let tone = 'text-gray-900 dark:text-white';
  if (pending.length === 0) {
    headline = slots.length > 1 ? 'Everything is ready' : 'Ready to pull';
    tone = 'text-green-600 dark:text-green-400';
  } else if (etas.every((d) => d !== null)) {
    const latest = new Date(Math.max(...etas.map((d) => d!.getTime())));
    headline = `Ready ~${formatClock(latest)}`;
  } else if (pending.length < slots.length) {
    headline = `Waiting on ${pending.map(nameOf).join(', ')}`;
  } else {
    headline = 'Estimating…';
    tone = 'text-gray-500 dark:text-gray-400';
  }

  const stop = async () => {
    if (!window.confirm(`Stop “${cook.name}”? It will be saved to your cook history.`)) return;
    setBusy(true);
    try {
      const res = await cooksAPI.stop(cook.id);
      removeCook(cook.id);
      toast.success(`Saved “${res.data.name}” (${formatDuration(cookDurationSeconds(res.data))})`);
      navigate(`/cooks/${res.data.id}`);
    } catch (err) {
      toast.error(apiError(err));
      setBusy(false);
    }
  };

  const removeSlot = async (slot: CookProbe) => {
    if (!window.confirm(`Remove ${nameOf(slot)} from “${cook.name}”?`)) return;
    try {
      upsertCook((await cooksAPI.removeProbe(cook.id, slot.id)).data);
    } catch (err) {
      toast.error(apiError(err));
    }
  };

  const linkClass = 'text-blue-600 dark:text-blue-400 hover:underline';

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to={`/cooks/${cook.id}`}
            className="text-lg font-semibold text-gray-900 dark:text-white hover:underline"
          >
            {cook.name}
          </Link>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            Started {formatClock(parseServerTime(cook.started_at))} · {formatDuration(cookDurationSeconds(cook, now))}{' '}
            elapsed · {slots.length} probe{slots.length === 1 ? '' : 's'}
          </div>
        </div>
        <div className={`text-xl font-bold ${tone}`}>{headline}</div>
      </div>

      <div className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
        {slots.map((slot) => (
          <SlotStatus
            key={slot.id}
            slot={slot}
            name={nameOf(slot)}
            probe={probes.get(slot.probe_id)}
            coreTemp={liveCore(slot.probe_id, now)}
            now={now}
            actions={
              <>
                <button onClick={() => onEdit({ kind: 'edit', cook, slot })} className={linkClass}>
                  Edit
                </button>
                {slots.length > 1 && (
                  <button onClick={() => removeSlot(slot)} className="text-red-600 dark:text-red-400 hover:underline">
                    Remove
                  </button>
                )}
              </>
            }
          />
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          onClick={() => onEdit({ kind: 'add', cook })}
          className="px-3 py-1.5 rounded-md text-xs font-medium bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600"
        >
          + Add probe
        </button>
        <button
          onClick={stop}
          disabled={busy}
          className="px-3 py-1.5 rounded-md text-xs font-medium bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 disabled:opacity-50"
        >
          {busy ? 'Stopping…' : '■ Stop cook'}
        </button>
      </div>
    </div>
  );
};
