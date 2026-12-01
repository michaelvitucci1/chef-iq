import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiError, cooksAPI } from '../../services/api';
import { useCookStore, useProbeStore } from '../../store';
import type { Cook, CookProbe } from '../../types';
import { proteinLabel } from '../../utils/cookPresets';
import { formatClock, formatDateTime, formatDuration, parseServerTime } from '../../utils/format';
import { cookDurationSeconds, slotName, timeToPullSeconds } from '../../utils/cooks';
import { HistoryChart } from '../Dashboard/HistoryChart';
import { SafetyRow } from './SlotStatus';
import { CookEditorModal } from './CookEditorModal';
import type { CookEditorMode } from './CookEditorModal';

export const CookDetail = () => {
  const { id } = useParams();
  const cookId = Number(id);
  const navigate = useNavigate();
  const probes = useProbeStore((s) => s.probes);
  const upsertCook = useCookStore((s) => s.upsertCook);
  const removeCook = useCookStore((s) => s.removeCook);
  const activeCooks = useCookStore((s) => s.activeCooks);
  const [cook, setCook] = useState<Cook | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [notes, setNotes] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [editor, setEditor] = useState<CookEditorMode | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await cooksAPI.get(cookId);
      setCook(res.data);
      return res.data;
    } catch {
      setNotFound(true);
      return null;
    }
  }, [cookId]);

  useEffect(() => {
    load().then((c) => c && setNotes(c.notes ?? ''));
  }, [load]);

  const active = cook?.ended_at === null;

  // Keep a running cook's stats current
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [active, load]);

  // Pick up changes made from the editor (stored in the active-cooks store)
  const storeVersion = activeCooks.find((c) => c.id === cookId);
  useEffect(() => {
    if (storeVersion) setCook(storeVersion);
  }, [storeVersion]);

  if (notFound) {
    return (
      <p className="text-gray-600 dark:text-gray-400">
        Cook not found. <Link to="/cooks" className="text-blue-600 hover:underline">Back to history</Link>
      </p>
    );
  }
  if (!cook) return <p className="text-gray-500 dark:text-gray-400">Loading…</p>;

  const notesChanged = notes !== (cook.notes ?? '');

  const saveNotes = async () => {
    setSavingNotes(true);
    try {
      const res = await cooksAPI.update(cook.id, { notes: notes.trim() || null });
      setCook(res.data);
      setNotes(res.data.notes ?? '');
      if (res.data.ended_at === null) upsertCook(res.data);
      toast.success('Notes saved');
    } catch (err) {
      toast.error(apiError(err));
    } finally {
      setSavingNotes(false);
    }
  };

  const stop = async () => {
    if (!window.confirm(`Stop “${cook.name}”?`)) return;
    try {
      const res = await cooksAPI.stop(cook.id);
      removeCook(cook.id);
      setCook(res.data);
    } catch (err) {
      toast.error(apiError(err));
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete “${cook.name}” from your history? The temperature readings are kept.`)) return;
    try {
      await cooksAPI.delete(cook.id);
      removeCook(cook.id);
      toast.success('Cook deleted');
      navigate('/cooks');
    } catch (err) {
      toast.error(apiError(err));
    }
  };

  const removeSlot = async (slot: CookProbe, name: string) => {
    if (!window.confirm(`Remove ${name} from “${cook.name}”?`)) return;
    try {
      const res = await cooksAPI.removeProbe(cook.id, slot.id);
      setCook(res.data);
      upsertCook(res.data);
    } catch (err) {
      toast.error(apiError(err));
    }
  };

  const fmtTemp = (v: number | null) => (v !== null ? `${v.toFixed(1)}°F` : '—');
  const liveSlots = cook.probes.filter((p) => p.removed_at === null).length;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/cooks" className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
          ← Cook history
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">{cook.name}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {formatDateTime(parseServerTime(cook.started_at))} · {formatDuration(cookDurationSeconds(cook))}
              {active ? ' so far · in progress' : ''} · {cook.probes.length} probe
              {cook.probes.length === 1 ? '' : 's'}
            </p>
          </div>
          <div className="flex gap-2">
            {active && (
              <>
                <button
                  onClick={() => setEditor({ kind: 'add', cook })}
                  className="px-3 py-1.5 rounded-md text-sm font-medium bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600"
                >
                  + Add probe
                </button>
                <button
                  onClick={stop}
                  className="px-3 py-1.5 rounded-md text-sm font-medium bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50"
                >
                  ■ Stop cook
                </button>
              </>
            )}
            <a
              href={cooksAPI.exportUrl(cook.id)}
              download
              title="Download every reading from this cook as a JSON file"
              className="px-3 py-1.5 rounded-md text-sm font-medium bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600"
            >
              Export data
            </a>
            <button
              onClick={remove}
              className="px-3 py-1.5 rounded-md text-sm font-medium text-gray-600 dark:text-gray-300 hover:text-red-600 dark:hover:text-red-400"
            >
              Delete
            </button>
          </div>
        </div>
      </div>

      {cook.probes.map((slot, i) => {
        const name = slotName(slot, i);
        const probe = probes.get(slot.probe_id);
        const toPull = timeToPullSeconds(slot);
        const slotActive = active && slot.removed_at === null;
        return (
          <section key={slot.id} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                {name}
                <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">
                  {probe ? probe.name || probe.mac_address : `Probe ${slot.probe_id}`} · {proteinLabel(slot.protein)}
                  {slot.removed_at && ` · removed at ${formatClock(parseServerTime(slot.removed_at))}`}
                </span>
              </h3>
              {slotActive && (
                <div className="flex gap-3 text-sm">
                  <button
                    onClick={() => setEditor({ kind: 'edit', cook, slot })}
                    className="text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Edit targets
                  </button>
                  {liveSlots > 1 && (
                    <button
                      onClick={() => removeSlot(slot, name)}
                      className="text-red-600 dark:text-red-400 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatTile label="Pull / target" value={`${slot.pull_temp.toFixed(0)}° / ${slot.target_temp.toFixed(0)}°F`} />
              <StatTile label="Time to pull temp" value={toPull !== null ? formatDuration(toPull) : 'Not reached'} />
              <StatTile label="Starting core" value={fmtTemp(slot.start_temp)} />
              <StatTile label="Peak core" value={fmtTemp(slot.peak_temp)} />
              <StatTile label={slotActive ? 'Current core' : 'Final core'} value={fmtTemp(slot.final_temp)} />
              <StatTile label="Avg cooking temp" value={fmtTemp(slot.avg_ambient_temp)} />
              <StatTile label="Carryover allowed" value={`${slot.carryover.toFixed(0)}°F`} />
              <StatTile
                label="Joined cook"
                value={formatClock(parseServerTime(slot.added_at))}
              />
            </div>
            {slot.safety && (
              <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-gray-900 dark:text-white">Food safety · {slot.safety.label}</span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {slot.safety.source}
                    {slot.safety_standard !== 'meat' && ` · ${slot.fat_pct ? `${slot.fat_pct}% fat` : 'unknown fat (12% column)'}`}
                  </span>
                </div>
                <SafetyRow safety={slot.safety} safeAt={slot.safe_at} />
                <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Time at 50–130°F while heating: {formatDuration(slot.safety.danger_zone_seconds)} (FSIS limit 6 h)
                </div>
              </div>
            )}
            {probe ? (
              <HistoryChart
                probe={probe}
                slot={slot}
                mode="cook"
                finished={!slotActive}
                title={`${name} chart`}
              />
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">Probe data unavailable.</p>
            )}
          </section>
        );
      })}

      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-4 sm:p-6">
        <label htmlFor="cook-detail-notes" className="block text-lg font-semibold text-gray-900 dark:text-white mb-2">
          Notes
        </label>
        <textarea
          id="cook-detail-notes"
          rows={4}
          value={notes}
          placeholder="How did it turn out? Wood, rub, timing, what to change next time…"
          onChange={(e) => setNotes(e.target.value)}
          className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <div className="mt-2 flex justify-end">
          <button
            onClick={saveNotes}
            disabled={!notesChanged || savingNotes}
            className="px-4 py-2 text-sm font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {savingNotes ? 'Saving…' : 'Save notes'}
          </button>
        </div>
      </div>

      {editor && <CookEditorModal mode={editor} onClose={() => setEditor(null)} />}
    </div>
  );
};

const StatTile = ({ label, value }: { label: string; value: string }) => (
  <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
    <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
    <div className="mt-1 text-lg font-semibold text-gray-900 dark:text-white tabular-nums">{value}</div>
  </div>
);
