import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import toast from 'react-hot-toast';
import { apiError, cooksAPI } from '../../services/api';
import { useCookStore, useProbeStore } from '../../store';
import type { Cook, CookProbe, CookProbeCreate, Probe, SafetyStandard } from '../../types';
import { COOK_PRESETS, COOK_TEMPLATES, SAFETY_OPTIONS, presetByKey } from '../../utils/cookPresets';
import { holdSeconds, useSafetyStandards } from '../../hooks/useSafetyStandards';
import { formatDuration } from '../../utils/format';
import { findActiveSlot } from '../../utils/cooks';
import { requestNotificationPermission } from '../../utils/notify';
import { formatAgo } from '../../utils/format';
import { useNow } from '../../hooks/useNow';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { useProbeStatus } from '../../hooks/useProbeStatus';

export type CookEditorMode =
  | { kind: 'new'; probeId?: number }
  | { kind: 'add'; cook: Cook }
  | { kind: 'edit'; cook: Cook; slot: CookProbe };

interface SlotForm {
  key: number;
  probe_id: number | null;
  label: string;
  protein: string;
  target: string;
  carryover: string;
  /** '' = not tracked */
  safety: SafetyStandard | '';
  /** '' = unknown (FSIS 12% column) */
  fat: string;
}

let nextKey = 1;

const slotFromPreset = (presetKey: string, label = '', probe_id: number | null = null): SlotForm => {
  const preset = presetByKey(presetKey) ?? COOK_PRESETS[0];
  return {
    key: nextKey++,
    probe_id,
    label,
    protein: preset.key,
    target: String(preset.target),
    carryover: String(preset.carryover),
    safety: preset.safety ?? '',
    fat: '',
  };
};

const slotError = (s: SlotForm): string | null => {
  if (s.probe_id === null) return 'Choose a probe';
  const t = Number(s.target);
  const c = Number(s.carryover || 0);
  if (s.target === '' || !(t > 32)) return 'Enter a target temperature';
  if (c < 0 || c >= t) return 'Carryover must be smaller than the target';
  return null;
};

const toCreate = (s: SlotForm): CookProbeCreate => ({
  probe_id: s.probe_id!,
  label: s.label.trim() || null,
  protein: s.protein,
  target_temp: Number(s.target),
  carryover: Number(s.carryover || 0),
  safety_standard: s.safety || null,
  fat_pct: s.safety === 'chicken' || s.safety === 'turkey' ? (s.fat ? Number(s.fat) : null) : null,
});

const probeName = (p: Probe) => p.name || p.mac_address;

interface CookEditorModalProps {
  mode: CookEditorMode;
  onClose: () => void;
}

export const CookEditorModal = ({ mode, onClose }: CookEditorModalProps) => {
  const probes = useProbeStore((s) => s.probes);
  const activeCooks = useCookStore((s) => s.activeCooks);
  const upsertCook = useCookStore((s) => s.upsertCook);

  const now = useNow(5000);
  const probeStatus = useProbeStatus();

  // Every probe, with the reason it can't be used right now (null = usable).
  // Usable means reporting and not already in another running cook.
  const probeOptions = useMemo(() => {
    const editingProbe = mode.kind === 'edit' ? mode.slot.probe_id : null;
    return Array.from(probes.values())
      .filter((p) => p.is_active)
      .map((probe) => {
        const busy = probe.id === editingProbe ? null : findActiveSlot(activeCooks, probe.id);
        const { reporting, lastSeen } = probeStatus(probe, now);
        const reason = busy
          ? `in “${busy.cook.name}”`
          : !reporting
            ? `not reporting${lastSeen ? ` · last seen ${formatAgo(lastSeen, now)}` : ''}`
            : null;
        return { probe, reason };
      })
      .sort(
        (a, b) =>
          Number(a.reason !== null) - Number(b.reason !== null) ||
          probeName(a.probe).localeCompare(probeName(b.probe))
      );
  }, [probes, activeCooks, probeStatus, now, mode]);
  const freeProbes = probeOptions.filter((o) => o.reason === null).map((o) => o.probe);
  const unusableReason = (probeId: number | null) =>
    probeId === null ? null : probeOptions.find((o) => o.probe.id === probeId)?.reason ?? null;

  const [template, setTemplate] = useState('steak');
  const [name, setName] = useState(mode.kind === 'new' ? 'Steak' : '');
  const [nameEdited, setNameEdited] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [slots, setSlots] = useState<SlotForm[]>(() => {
    if (mode.kind === 'edit') {
      const s = mode.slot;
      return [
        {
          key: nextKey++,
          probe_id: s.probe_id,
          label: s.label ?? '',
          protein: s.protein ?? 'custom',
          target: String(s.target_temp),
          carryover: String(s.carryover),
          safety: s.safety_standard ?? '',
          fat: s.fat_pct ? String(s.fat_pct) : '',
        },
      ];
    }
    const first = mode.kind === 'new' ? mode.probeId ?? freeProbes[0]?.id ?? null : freeProbes[0]?.id ?? null;
    return [slotFromPreset('steak_medium_rare', '', first)];
  });

  useBodyScrollLock();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  /** Fill slots from a template, assigning free probes in order (keeping a preselected one first). */
  const applyTemplate = (key: string) => {
    const t = COOK_TEMPLATES.find((x) => x.key === key)!;
    setTemplate(key);
    if (!nameEdited) setName(key === 'custom' ? '' : t.label);
    const preferred = mode.kind === 'new' ? mode.probeId : undefined;
    const order = [
      ...freeProbes.filter((p) => p.id === preferred),
      ...freeProbes.filter((p) => p.id !== preferred),
    ];
    setSlots(t.slots.map((s, i) => slotFromPreset(s.preset, s.label, order[i]?.id ?? null)));
  };

  const updateSlot = (key: number, patch: Partial<SlotForm>) =>
    setSlots((all) => all.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  const choosePreset = (key: number, presetKey: string) => {
    const preset = presetByKey(presetKey)!;
    updateSlot(key, {
      protein: presetKey,
      target: String(preset.target),
      carryover: String(preset.carryover),
      safety: preset.safety ?? '',
    });
  };

  const addSlot = () => {
    const used = new Set(slots.map((s) => s.probe_id));
    const next = freeProbes.find((p) => !used.has(p.id));
    const last = slots[slots.length - 1];
    setSlots((all) => [...all, slotFromPreset(last?.protein ?? 'custom', '', next?.id ?? null)]);
  };

  const errors = slots.map((s) => {
    // A probe chosen earlier may have gone quiet (or been taken) since
    const reason = mode.kind !== 'edit' ? unusableReason(s.probe_id) : null;
    return reason ? `That probe is ${reason}. Choose another.` : slotError(s);
  });
  const duplicate = new Set(slots.map((s) => s.probe_id)).size !== slots.length;
  const valid =
    errors.every((e) => e === null) && !duplicate && (mode.kind !== 'new' || name.trim() !== '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    requestNotificationPermission();
    try {
      let cook: Cook;
      if (mode.kind === 'new') {
        cook = (
          await cooksAPI.start({ name: name.trim(), notes: notes.trim() || null, probes: slots.map(toCreate) })
        ).data;
        toast.success(`Started “${cook.name}”`);
      } else if (mode.kind === 'add') {
        cook = (await cooksAPI.addProbe(mode.cook.id, toCreate(slots[0]))).data;
        toast.success('Probe added');
      } else {
        const { label, protein, target_temp, carryover, safety_standard, fat_pct } = toCreate(slots[0]);
        cook = (
          await cooksAPI.updateProbe(mode.cook.id, mode.slot.id, {
            label,
            protein,
            target_temp,
            carryover,
            safety_standard,
            fat_pct,
          })
        ).data;
        toast.success('Targets updated');
      }
      upsertCook(cook);
      onClose();
    } catch (err) {
      toast.error(apiError(err));
    } finally {
      setSaving(false);
    }
  };

  const title =
    mode.kind === 'new' ? 'Start a cook' : mode.kind === 'add' ? `Add a probe · ${mode.cook.name}` : `Edit probe · ${mode.cook.name}`;

  const inputClass =
    'w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500';
  const labelClass = 'block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1';

  const noProbes = mode.kind !== 'edit' && freeProbes.length === 0;
  const notReporting = probeOptions.filter((o) => o.reason?.startsWith('not reporting')).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 sm:p-4 overscroll-contain"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cook-editor-title"
        className="w-full sm:max-w-xl max-h-[92dvh] overflow-y-auto overscroll-contain bg-white dark:bg-gray-800 rounded-t-xl sm:rounded-xl shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-700">
          <h2 id="cook-editor-title" className="text-lg font-semibold text-gray-900 dark:text-white truncate">
            {title}
          </h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-2xl leading-none"
          >
            ×
          </button>
        </div>

        <form onSubmit={submit} className="px-5 py-4 space-y-4">
            {noProbes && (
              <div className="rounded-md bg-amber-50 dark:bg-amber-900/30 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
                No probe is free and reporting right now.
                {notReporting > 0 && ' Take a probe off its dock to wake it up, then choose it below.'}
              </div>
            )}
            {mode.kind === 'new' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass} htmlFor="cook-template">What are you cooking?</label>
                  <select
                    id="cook-template"
                    value={template}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className={inputClass}
                  >
                    {COOK_TEMPLATES.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                        {t.slots.length > 1 ? ` (${t.slots.length} probes)` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="cook-name">Cook name</label>
                  <input
                    id="cook-name"
                    required
                    maxLength={100}
                    value={name}
                    placeholder="e.g. Thanksgiving turkey"
                    onChange={(e) => {
                      setName(e.target.value);
                      setNameEdited(true);
                    }}
                    className={inputClass}
                  />
                </div>
              </div>
            )}

            <div className="space-y-3">
              {slots.map((slot, i) => {
                const preset = presetByKey(slot.protein);
                const t = Number(slot.target);
                const c = Number(slot.carryover || 0);
                const others = new Set(slots.filter((s) => s.key !== slot.key).map((s) => s.probe_id));
                const choices = probeOptions.filter((o) => !others.has(o.probe.id));
                const err = errors[i];
                return (
                  <fieldset
                    key={slot.key}
                    className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <legend className="text-sm font-semibold text-gray-900 dark:text-white">
                        {slots.length > 1 ? `Probe ${i + 1}` : 'Probe'}
                      </legend>
                      {slots.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSlots((all) => all.filter((s) => s.key !== slot.key))}
                          className="text-xs text-red-600 dark:text-red-400 hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelClass} htmlFor={`slot-probe-${slot.key}`}>Probe</label>
                        {mode.kind === 'edit' ? (
                          <div className="py-2 text-sm text-gray-900 dark:text-white">
                            {probes.get(slot.probe_id!) ? probeName(probes.get(slot.probe_id!)!) : `Probe ${slot.probe_id}`}
                          </div>
                        ) : (
                          <select
                            id={`slot-probe-${slot.key}`}
                            value={slot.probe_id ?? ''}
                            onChange={(e) =>
                              updateSlot(slot.key, { probe_id: e.target.value ? Number(e.target.value) : null })
                            }
                            className={inputClass}
                          >
                            <option value="">Choose…</option>
                            {choices.map(({ probe: p, reason }) => (
                              <option
                                key={p.id}
                                value={p.id}
                                // keep a stale current choice selectable so it still displays
                                disabled={reason !== null && p.id !== slot.probe_id}
                              >
                                {reason ? `${probeName(p)} — ${reason}` : probeName(p)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div>
                        <label className={labelClass} htmlFor={`slot-label-${slot.key}`}>Placement (optional)</label>
                        <input
                          id={`slot-label-${slot.key}`}
                          maxLength={50}
                          value={slot.label}
                          placeholder="e.g. Breast"
                          onChange={(e) => updateSlot(slot.key, { label: e.target.value })}
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div>
                      <label className={labelClass} htmlFor={`slot-preset-${slot.key}`}>Doneness</label>
                      <select
                        id={`slot-preset-${slot.key}`}
                        value={slot.protein}
                        onChange={(e) => choosePreset(slot.key, e.target.value)}
                        className={inputClass}
                      >
                        {COOK_PRESETS.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.key === 'custom' ? 'Custom' : `${p.label} — ${p.target}°F`}
                          </option>
                        ))}
                      </select>
                      {preset?.hint && (
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{preset.hint}</p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelClass} htmlFor={`slot-target-${slot.key}`}>Target (after rest) °F</label>
                        <input
                          id={`slot-target-${slot.key}`}
                          type="number"
                          step="any"
                          value={slot.target}
                          onChange={(e) => updateSlot(slot.key, { target: e.target.value })}
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <label className={labelClass} htmlFor={`slot-carry-${slot.key}`}>Carryover °F</label>
                        <input
                          id={`slot-carry-${slot.key}`}
                          type="number"
                          step="any"
                          min={0}
                          value={slot.carryover}
                          onChange={(e) => updateSlot(slot.key, { carryover: e.target.value })}
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className={slot.safety === 'chicken' || slot.safety === 'turkey' ? '' : 'col-span-2'}>
                        <label className={labelClass} htmlFor={`slot-safety-${slot.key}`}>Food safety</label>
                        <select
                          id={`slot-safety-${slot.key}`}
                          value={slot.safety}
                          onChange={(e) => updateSlot(slot.key, { safety: e.target.value as SafetyStandard | '' })}
                          className={inputClass}
                        >
                          {SAFETY_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      {(slot.safety === 'chicken' || slot.safety === 'turkey') && (
                        <div>
                          <label className={labelClass} htmlFor={`slot-fat-${slot.key}`}>Fat content</label>
                          <select
                            id={`slot-fat-${slot.key}`}
                            value={slot.fat}
                            onChange={(e) => updateSlot(slot.key, { fat: e.target.value })}
                            className={inputClass}
                          >
                            <option value="">Unknown (uses 12%)</option>
                            {Array.from({ length: 12 }, (_, n) => n + 1).map((f) => (
                              <option key={f} value={f}>
                                {f}%
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                    {!err && <SafetyHint slot={slot} pull={t - c} />}

                    <div
                      className={`rounded-md px-3 py-2 text-sm ${
                        err
                          ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-100'
                          : 'bg-blue-50 dark:bg-blue-900/30 text-blue-900 dark:text-blue-100'
                      }`}
                    >
                      {err ??
                        (c > 0 ? (
                          <>
                            Pull at <strong>{(t - c).toFixed(0)}°F</strong>, rising about {c}° to {t.toFixed(0)}°F
                            while resting.
                          </>
                        ) : (
                          <>
                            Pull at <strong>{t.toFixed(0)}°F</strong>.
                          </>
                        ))}
                    </div>
                  </fieldset>
                );
              })}
            </div>

            {mode.kind === 'new' && slots.length < freeProbes.length && (
              <button
                type="button"
                onClick={addSlot}
                className="w-full px-4 py-2 text-sm font-medium rounded-md border border-dashed border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700/50"
              >
                + Add another probe
              </button>
            )}

            {mode.kind === 'new' && (
              <div>
                <label className={labelClass} htmlFor="cook-notes">Notes (optional)</label>
                <textarea
                  id="cook-notes"
                  rows={2}
                  value={notes}
                  placeholder="Wood, rub, grill setup…"
                  onChange={(e) => setNotes(e.target.value)}
                  className={inputClass}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={!valid || saving}
              className="w-full px-4 py-2 text-sm font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {saving
                ? 'Saving…'
                : mode.kind === 'new'
                  ? `Start cook${slots.length > 1 ? ` with ${slots.length} probes` : ''}`
                  : mode.kind === 'add'
                    ? 'Add probe'
                    : 'Save'}
            </button>
            {mode.kind === 'new' && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Each probe notifies you 10°F before its pull temperature and when it's ready. You can add or
                remove probes while the cook is running. Food-safety tracking follows the USDA FSIS lethality
                tables using the estimated core temperature. It's a guide, not a guarantee: probe placement,
                calibration and surface handling still matter.
              </p>
            )}
          </form>
      </div>
    </div>
  );
};

/** What the chosen food-safety standard requires at this probe's pull temperature. */
const SafetyHint = ({ slot, pull }: { slot: SlotForm; pull: number }) => {
  const data = useSafetyStandards();
  if (!slot.safety || !data) return null;
  const std = data.standards.find((x) => x.key === slot.safety);
  if (!std) return null;
  const fat = slot.fat ? Number(slot.fat) : null;
  const need = holdSeconds(data, slot.safety, pull, fat);
  const base = 'rounded-md px-3 py-2 text-xs';
  if (need === null) {
    return (
      <div className={`${base} bg-amber-50 dark:bg-amber-900/30 text-amber-900 dark:text-amber-100`}>
        At {pull.toFixed(0)}°F no Salmonella kill is counted (the FSIS table starts at {std.min_temp}°F). This probe
        will only be marked safe if the core goes higher.
      </div>
    );
  }
  return (
    <div className={`${base} bg-gray-50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-200`}>
      {need === 0 ? (
        <>Reaching {pull.toFixed(0)}°F gives {std.log_target}-log Salmonella instantly.</>
      ) : (
        <>
          At {pull.toFixed(0)}°F the core must stay at or above that for{' '}
          <strong>{formatDuration(need)}</strong> to reach {std.log_target}-log Salmonella (resting time counts).
          Heat on the way up counts too, so it's often less.
        </>
      )}
    </div>
  );
};
