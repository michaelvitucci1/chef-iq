import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cooksAPI } from '../../services/api';
import type { Cook } from '../../types';
import { formatDateTime, formatDuration, parseServerTime } from '../../utils/format';
import { cookDurationSeconds, safetyOutcome, slotName, timeToPullSeconds } from '../../utils/cooks';

export const CookHistory = () => {
  const [cooks, setCooks] = useState<Cook[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    cooksAPI
      .list({ limit: 200 })
      .then((res) => setCooks(res.data))
      .catch((err) => {
        console.error('Error loading cooks:', err);
        setError(true);
      });
  }, []);

  if (error) return <p className="text-red-600 dark:text-red-400">Couldn't load cook history.</p>;
  if (!cooks) return <p className="text-gray-500 dark:text-gray-400">Loading cook history…</p>;

  return (
    <>
      <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-6">Cook history ({cooks.length})</h2>

      {cooks.length === 0 ? (
        <div className="text-center py-12 text-gray-600 dark:text-gray-400">
          <div className="text-5xl mb-4">🍖</div>
          No cooks yet. Start one from the Live page.
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg overflow-hidden">
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {cooks.map((cook) => {
              const active = cook.ended_at === null;
              return (
                <li key={cook.id}>
                  <Link
                    to={`/cooks/${cook.id}`}
                    className="flex flex-wrap sm:flex-nowrap items-start gap-x-6 gap-y-2 px-4 sm:px-6 py-4 hover:bg-gray-50 dark:hover:bg-gray-700/50"
                  >
                    <div className="flex-1 min-w-[12rem]">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-gray-900 dark:text-white">{cook.name}</span>
                        {active && (
                          <span className="px-2 py-0.5 text-xs rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300">
                            In progress
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400">
                        {formatDateTime(parseServerTime(cook.started_at))} · {formatDuration(cookDurationSeconds(cook))}
                      </div>
                    </div>
                    {/* one compact line per probe */}
                    <div className="w-full sm:w-auto space-y-0.5 text-xs text-gray-600 dark:text-gray-300 tabular-nums">
                      {cook.probes.map((slot, i) => {
                        const toPull = timeToPullSeconds(slot);
                        return (
                          <div key={slot.id} className="flex gap-3 sm:justify-end">
                            <span className="font-medium text-gray-900 dark:text-white">{slotName(slot, i)}</span>
                            <span>pull {slot.pull_temp.toFixed(0)}°</span>
                            <span>peak {slot.peak_temp !== null ? `${slot.peak_temp.toFixed(0)}°` : '—'}</span>
                            <span>{toPull !== null ? `reached in ${formatDuration(toPull)}` : 'not reached'}</span>
                            {safetyOutcome(slot) && (
                              <span
                                className={
                                  safetyOutcome(slot)!.ok
                                    ? 'text-green-600 dark:text-green-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }
                              >
                                {safetyOutcome(slot)!.text}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
};
