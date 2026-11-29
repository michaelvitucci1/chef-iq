import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useCookStore, useProbeStore } from '../../store';
import type { LayoutContext } from '../Layout';
import { ProbeCard } from './ProbeCard';
import { HistoryChart } from './HistoryChart';
import { ActiveCookCard } from '../Cooks/ActiveCookCard';
import { CookEditorModal } from '../Cooks/CookEditorModal';
import type { CookEditorMode } from '../Cooks/CookEditorModal';
import { findActiveSlot } from '../../utils/cooks';
import { useNow } from '../../hooks/useNow';
import { useProbeStatus } from '../../hooks/useProbeStatus';
import { formatAgo } from '../../utils/format';
import type { Probe } from '../../types';

/** Live view: running cooks on top, then one row per probe (card + chart). */
export const Dashboard = () => {
  const { loading, error, reload } = useOutletContext<LayoutContext>();
  const probes = useProbeStore((s) => s.probes);
  const activeCooks = useCookStore((s) => s.activeCooks);
  const [editor, setEditor] = useState<CookEditorMode | null>(null);
  const [showOffline, setShowOffline] = useState(false);
  const now = useNow();
  const probeStatus = useProbeStatus();

  const activeProbes = Array.from(probes.values()).filter((p) => p.is_active);

  if (loading) {
    return (
      <div className="text-center py-24">
        <div className="text-4xl mb-4">⏳</div>
        <div className="text-xl text-gray-600 dark:text-gray-400">Loading probes...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center max-w-md mx-auto py-24">
        <div className="text-4xl mb-4">⚠️</div>
        <div className="text-xl text-red-600 dark:text-red-400 mb-2">Error</div>
        <div className="text-gray-600 dark:text-gray-400">{error}</div>
        <button
          onClick={reload}
          className="mt-4 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  if (activeProbes.length === 0) {
    return (
      <div className="text-center py-12">
        <div className="text-6xl mb-4">🔍</div>
        <h2 className="text-2xl font-semibold text-gray-900 dark:text-white mb-2">No Probes Found</h2>
        <p className="text-gray-600 dark:text-gray-400 mb-4">
          Make sure your Chef iQ probes are powered on and within range.
        </p>
        <p className="text-sm text-gray-500 dark:text-gray-500">
          Take probes off their dock to wake them up. They should appear here within a few seconds.
        </p>
      </div>
    );
  }

  // Reporting probes first (by name), then quiet ones (most recently seen first)
  const withStatus = activeProbes.map((probe) => ({ probe, ...probeStatus(probe, now) }));
  const byName = (a: Probe, b: Probe) => (a.name || a.mac_address).localeCompare(b.name || b.mac_address);
  const reporting = withStatus.filter((p) => p.reporting).sort((a, b) => byName(a.probe, b.probe));
  const offline = withStatus
    .filter((p) => !p.reporting)
    .sort((a, b) => (b.lastSeen?.getTime() ?? 0) - (a.lastSeen?.getTime() ?? 0));

  const renderProbe = (probe: Probe) => {
    const membership = findActiveSlot(activeCooks, probe.id);
    return (
      <div key={probe.id} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <ProbeCard probe={probe} />
        <div className="lg:col-span-2 min-w-0">
          {membership ? (
            <HistoryChart probe={probe} slot={membership.slot} />
          ) : (
            // Readings are only saved while a probe is in a cook
            <div className="h-full min-h-[8rem] flex flex-col items-center justify-center rounded-lg border border-dashed border-gray-300 dark:border-gray-700 px-6 py-8 text-center">
              <div className="text-sm font-medium text-gray-700 dark:text-gray-200">Not recording</div>
              <p className="mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">
                Temperatures are saved and charted only while a probe is in a cook. Add this probe to a cook to
                start recording.
              </p>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900 dark:text-white">
            Cooks{activeCooks.length > 0 ? ` (${activeCooks.length})` : ''}
          </h2>
          <button
            onClick={() => setEditor({ kind: 'new' })}
            className="px-3 py-1.5 rounded-md text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            ▶ New cook
          </button>
        </div>
        {activeCooks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-700 px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
            No cook running. Start one and add as many probes as you need, each with its own target.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {activeCooks.map((cook) => (
              <ActiveCookCard key={cook.id} cook={cook} now={now} onEdit={setEditor} />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-gray-900 dark:text-white">
          Probes ({reporting.length} reporting)
        </h2>
        {reporting.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-700 px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
            No probes are reporting right now. Take a probe off its dock to wake it up.
          </div>
        ) : (
          <div className="space-y-6">{reporting.map(({ probe }) => renderProbe(probe))}</div>
        )}

        {offline.length > 0 && (
          <div className="mt-8">
            <button
              onClick={() => setShowOffline((v) => !v)}
              aria-expanded={showOffline}
              className="flex w-full items-center justify-between rounded-lg bg-white dark:bg-gray-800 px-4 py-3 text-left shadow hover:bg-gray-50 dark:hover:bg-gray-700/50"
            >
              <span className="font-medium text-gray-900 dark:text-white">
                Not reporting ({offline.length})
              </span>
              <span className="flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400">
                <span className="hidden sm:inline truncate">
                  {offline
                    .map(({ probe, lastSeen }) =>
                      `${probe.name || probe.mac_address} · ${lastSeen ? formatAgo(lastSeen, now) : 'never'}`
                    )
                    .join(', ')}
                </span>
                <span aria-hidden className={`transition-transform ${showOffline ? 'rotate-180' : ''}`}>
                  ▾
                </span>
              </span>
            </button>
            {/* Rendered only when open, so hidden charts don't keep polling */}
            {showOffline && (
              <div className="mt-6 space-y-6">{offline.map(({ probe }) => renderProbe(probe))}</div>
            )}
          </div>
        )}
      </section>

      {editor && <CookEditorModal mode={editor} onClose={() => setEditor(null)} />}
    </>
  );
};
