import { useCallback, useEffect, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { readingsAPI } from '../../services/api';
import type { CookProbe, HistoryPoint, Probe } from '../../types';
import { sensorLabel } from '../../utils/format';

const RANGES = [
  { label: '15m', hours: 0.25 },
  { label: '1h', hours: 1 },
  { label: '4h', hours: 4 },
  { label: '12h', hours: 12 },
  { label: '24h', hours: 24 },
];

const SENSORS = [
  'core_temperature',
  'food_temperature',
  'ambient_temperature',
  'probe_tip_1_temperature',
  'probe_tip_2_temperature',
  'probe_tip_3_temperature',
  'probe_tip_4_temperature',
];

// Core uses the probe's own colour; the rest are fixed
const SENSOR_COLORS: Record<string, string> = {
  food_temperature: '#94a3b8',
  ambient_temperature: '#f97316',
  probe_tip_1_temperature: '#a855f7',
  probe_tip_2_temperature: '#14b8a6',
  probe_tip_3_temperature: '#eab308',
  probe_tip_4_temperature: '#ec4899',
};

const LOG = 'log_reduction';
const LOG_COLOR = '#22c55e';

const REFRESH_MS = 15_000;

interface HistoryChartProps {
  probe: Probe;
  /** This probe's slot in a cook: its pull/target lines are drawn */
  slot?: CookProbe;
  /** 'live': rolling window with a range picker. 'cook': the slot's time in its cook. */
  mode?: 'live' | 'cook';
  /** in 'cook' mode: the slot is finished (cook stopped or probe removed), so no refresh */
  finished?: boolean;
  title?: string;
}

export const HistoryChart = ({
  probe,
  slot,
  mode = 'live',
  finished = false,
  title = 'Temperature history',
}: HistoryChartProps) => {
  const cookProbeId = mode === 'cook' ? slot?.id : undefined;
  const cookEnded = cookProbeId !== undefined && finished;
  // Food-safety progress is charted on its own axis when the probe has a standard
  const logTarget = slot?.safety_standard
    ? (slot.safety?.log_target ?? (slot.safety_standard === 'meat' ? 6.5 : 7))
    : null;
  const [hours, setHours] = useState(1);
  const [visible, setVisible] = useState<string[]>(() => [
    'core_temperature',
    'ambient_temperature',
    ...(logTarget !== null ? [LOG] : []),
  ]);
  const shown = logTarget !== null ? visible : visible.filter((s) => s !== LOG);
  const showLog = shown.includes(LOG);
  const [points, setPoints] = useState<HistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // A string key keeps the fetch from re-running on every render (shown is a new array each time)
  const sensorsKey = shown.join(',');

  const load = useCallback(async () => {
    try {
      const res = await readingsAPI.getHistory({
        probe_id: probe.id,
        hours,
        sensors: sensorsKey.split(','),
        ...(cookProbeId !== undefined ? { cook_probe_id: cookProbeId } : {}),
      });
      setPoints(res.data.points);
      setError(false);
    } catch (e) {
      console.error('Error loading history:', e);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [probe.id, hours, sensorsKey, cookProbeId]);

  useEffect(() => {
    load();
    if (cookEnded) return; // a finished cook's data doesn't change
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, cookEnded]);

  const toggleSensor = (sensor: string) =>
    setVisible((v) =>
      v.includes(sensor) ? (v.length > 1 ? v.filter((s) => s !== sensor) : v) : [...v, sensor]
    );

  const colorFor = (sensor: string) =>
    sensor === 'core_temperature' ? probe.color : sensor === LOG ? LOG_COLOR : SENSOR_COLORS[sensor];

  // Pull (and target, if carryover) lines for the cook, when core is shown
  const thresholds =
    slot && visible.includes('core_temperature')
      ? [
          { key: 'pull', value: slot.pull_temp, label: `Pull ${slot.pull_temp.toFixed(0)}°` },
          ...(slot.carryover > 0
            ? [{ key: 'target', value: slot.target_temp, label: `Target ${slot.target_temp.toFixed(0)}°` }]
            : []),
        ]
      : [];

  // Tick format by span of data shown
  const spanHours = points.length > 1 ? (points[points.length - 1].t - points[0].t) / 3.6e6 : hours;

  const formatTick = (t: number) =>
    new Date(t).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      ...(spanHours <= 0.25 ? { second: '2-digit' } : {}),
    });

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-4 sm:p-6 flex flex-col min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
        {mode === 'live' && (
          <div className="flex rounded-md bg-gray-100 dark:bg-gray-700 p-0.5">
            {RANGES.map((r) => (
              <button
                key={r.label}
                onClick={() => setHours(r.hours)}
                className={`px-2.5 py-1 text-xs font-medium rounded ${
                  hours === r.hours
                    ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {[...SENSORS, ...(logTarget !== null ? [LOG] : [])].map((sensor) => {
          const on = visible.includes(sensor);
          return (
            <button
              key={sensor}
              onClick={() => toggleSensor(sensor)}
              aria-pressed={on}
              className={`flex items-center gap-1.5 px-2 py-0.5 text-xs rounded-full border ${
                on
                  ? 'border-gray-300 dark:border-gray-500 text-gray-900 dark:text-white'
                  : 'border-transparent text-gray-400 dark:text-gray-500'
              }`}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: on ? colorFor(sensor) : 'currentColor' }}
              />
              {sensorLabel(sensor)}
            </button>
          );
        })}
      </div>

      <div className="h-64 sm:h-72 text-gray-500 dark:text-gray-400">
        {loading && points.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm">Loading…</div>
        ) : error && points.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm text-red-500">
            Couldn't load history.
          </div>
        ) : points.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm">
            No readings in this time range.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 5, right: showLog ? 0 : 10, bottom: 0, left: -10 }}>
              <CartesianGrid stroke="currentColor" strokeOpacity={0.15} vertical={false} />
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                tickFormatter={formatTick}
                stroke="currentColor"
                fontSize={12}
                minTickGap={40}
              />
              <YAxis
                yAxisId="temp"
                stroke="currentColor"
                fontSize={12}
                unit="°"
                domain={['auto', 'auto']}
                allowDecimals={false}
              />
              {showLog && (
                <YAxis
                  yAxisId="log"
                  orientation="right"
                  stroke={LOG_COLOR}
                  fontSize={12}
                  domain={[0, logTarget ?? 7]}
                  ticks={[0, 2, 4, 6, logTarget ?? 7].filter((v, i, a) => a.indexOf(v) === i)}
                  width={36}
                />
              )}
              <Tooltip
                labelFormatter={(t) => new Date(Number(t)).toLocaleTimeString()}
                formatter={(value, name) => [
                  name === sensorLabel(LOG)
                    ? `${Number(value).toFixed(1)} / ${logTarget}-log`
                    : `${Number(value).toFixed(1)}°F`,
                  name,
                ]}
                contentStyle={{
                  backgroundColor: 'rgb(31 41 55)',
                  border: 'none',
                  borderRadius: 6,
                  color: '#fff',
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {thresholds.map((th) => (
                <ReferenceLine
                  key={th.key}
                  yAxisId="temp"
                  y={th.value}
                  stroke={th.key === 'pull' ? probe.color : 'currentColor'}
                  strokeDasharray="4 4"
                  label={{
                    value: th.label,
                    position: 'insideTopRight',
                    fill: 'currentColor',
                    fontSize: 11,
                  }}
                />
              ))}
              {shown.map((sensor) => (
                <Line
                  key={sensor}
                  yAxisId={sensor === LOG ? 'log' : 'temp'}
                  type="monotone"
                  dataKey={sensor}
                  name={sensorLabel(sensor)}
                  stroke={colorFor(sensor)}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
};
