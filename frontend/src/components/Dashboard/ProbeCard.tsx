import { useNow } from '../../hooks/useNow';
import type { Probe, CurrentReading } from '../../types';
import { useCookStore, useProbeStore } from '../../store';
import { Link } from 'react-router-dom';
import { findActiveSlot } from '../../utils/cooks';
import {
  LIVE_WINDOW_MS,
  formatAgo,
  formatTemperature,
  parseServerTime,
} from '../../utils/format';

interface ProbeCardProps {
  probe: Probe;
}

export const ProbeCard = ({ probe }: ProbeCardProps) => {
  const currentReadings = useProbeStore((state) => state.currentReadings.get(probe.id));
  // Select the stored array (stable reference) and derive from it; never build new
  // arrays/objects inside a selector or zustand re-renders forever
  const activeCooks = useCookStore((s) => s.activeCooks);
  const membership = findActiveSlot(activeCooks, probe.id);
  const now = useNow();

  const getReading = (sensorType: string): CurrentReading | undefined =>
    currentReadings?.get(sensorType);

  const formatBattery = (value: number | null | undefined): string =>
    value === null || value === undefined ? '--' : `${Math.round(value)}%`;

  const getBatteryColor = (value: number | null | undefined): string => {
    if (value === null || value === undefined) return 'text-gray-400';
    if (value > 50) return 'text-green-500';
    if (value > 20) return 'text-yellow-500';
    return 'text-red-500';
  };

  const coreTemp = getReading('core_temperature');
  const corePosition = getReading('core_position')?.value ?? null;
  const foodTemp = getReading('food_temperature');
  const ambientTemp = getReading('ambient_temperature');
  const battery = getReading('battery_percent');
  const tip1 = getReading('probe_tip_1_temperature');
  const tip2 = getReading('probe_tip_2_temperature');
  const tip3 = getReading('probe_tip_3_temperature');
  const tip4 = getReading('probe_tip_4_temperature');

  // Older data may lack a core estimate; fall back to the probe's own food value
  const mainTemp = coreTemp ?? foodTemp;
  const lastUpdate = mainTemp ? parseServerTime(mainTemp.timestamp) : null;
  const nearestTip = corePosition !== null ? Math.round(corePosition) : null;
  const coreBetweenTips =
    corePosition !== null && Math.abs(corePosition - Math.round(corePosition)) > 0.2;
  const coreWhere =
    corePosition === null
      ? null
      : coreBetweenTips
        ? `between tips ${Math.floor(corePosition)}–${Math.ceil(corePosition)}`
        : `at tip ${nearestTip}`;
  const isLive = lastUpdate !== null && now - lastUpdate.getTime() < LIVE_WINDOW_MS;
  const status = !lastUpdate ? '⚪ Waiting' : isLive ? '🟢 Live' : '🟠 Stale';

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 hover:shadow-xl transition-shadow">
      {/* Header */}
      <div className="flex justify-between items-start mb-4">
        <div className="min-w-0">
          <h3 className="text-xl font-semibold text-gray-900 dark:text-white truncate">
            {probe.name || probe.mac_address}
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">{probe.model}</p>
        </div>
        <div className={`text-sm font-medium ${getBatteryColor(battery?.value)}`}>
          🔋 {formatBattery(battery?.value)}
        </div>
      </div>

      {/* Main Temperature Display */}
      <div className={`mb-6 text-center ${lastUpdate && !isLive ? 'opacity-50' : ''}`}>
        <div className="text-sm text-gray-500 dark:text-gray-400 mb-1">
          {coreTemp ? 'Core temperature' : 'Food temperature'}
        </div>
        <div className="text-5xl font-bold mb-1 tabular-nums" style={{ color: probe.color }}>
          {formatTemperature(mainTemp?.value)}
        </div>
        {coreTemp && coreWhere && (
          <div className="text-xs text-gray-500 dark:text-gray-400">Estimated core {coreWhere}</div>
        )}
      </div>

      {/* Grid of Other Sensors */}
      <div className={`space-y-3 ${lastUpdate && !isLive ? 'opacity-50' : ''}`}>
        {/* Tip sensors, point (tip 1) to handle (tip 4); the one nearest the core is outlined */}
        <div className="grid grid-cols-4 gap-2">
          {[tip1, tip2, tip3, tip4].map((tip, i) => (
            <SensorDisplay
              key={i}
              label={`Tip ${i + 1}`}
              value={formatTemperature(tip?.value)}
              highlight={coreTemp !== undefined && nearestTip === i + 1}
            />
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <SensorDisplay label="Ambient" value={formatTemperature(ambientTemp?.value)} />
          <SensorDisplay label="Probe food" value={formatTemperature(foodTemp?.value)} />
          <SensorDisplay label="Status" value={status} />
        </div>
      </div>

      {/* Footer */}
      <div className="mt-4 flex items-center justify-between text-xs text-gray-400">
        <span>
          {lastUpdate
            ? `Last update ${formatAgo(lastUpdate, now)}${
                isLive ? '' : ` · ${lastUpdate.toLocaleTimeString()}`
              }`
            : 'No readings yet'}
        </span>
      </div>

      {membership && (
        <Link
          to={`/cooks/${membership.cook.id}`}
          className="mt-4 flex items-center justify-between gap-2 rounded-md bg-blue-50 dark:bg-blue-900/30 px-3 py-2 text-sm text-blue-900 dark:text-blue-100 hover:bg-blue-100 dark:hover:bg-blue-900/50"
        >
          <span className="truncate">
            In cook: <strong>{membership.cook.name}</strong>
            {membership.slot.label ? ` · ${membership.slot.label}` : ''}
          </span>
          <span className="shrink-0 tabular-nums">
            <span className="mr-2 inline-flex items-center gap-1 text-red-600 dark:text-red-400">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden />
              Recording
            </span>
            pull {membership.slot.pull_temp.toFixed(0)}°F →
          </span>
        </Link>
      )}
    </div>
  );
};

interface SensorDisplayProps {
  label: string;
  value: string;
  highlight?: boolean;
}

const SensorDisplay = ({ label, value, highlight = false }: SensorDisplayProps) => (
  <div
    className={`text-center p-2 bg-gray-50 dark:bg-gray-700 rounded ${
      highlight ? 'ring-2 ring-offset-0 ring-blue-500 dark:ring-blue-400' : ''
    }`}
  >
    <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">{label}</div>
    <div className="text-sm font-semibold text-gray-900 dark:text-white">{value}</div>
  </div>
);
