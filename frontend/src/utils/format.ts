/** Backend timestamps are UTC; older ones lack a "Z" and would be read as local time. */
export const parseServerTime = (ts: string): Date =>
  new Date(/[zZ]|[+-]\d\d:\d\d$/.test(ts) ? ts : `${ts}Z`);

/** A probe counts as live if it reported within this window. */
export const LIVE_WINDOW_MS = 30_000;

export const formatTemperature = (value: number | null | undefined): string =>
  value === null || value === undefined ? '--' : `${value.toFixed(1)}°F`;

export const formatAgo = (date: Date, now: number = Date.now()): string => {
  const s = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
};

export const SENSOR_LABELS: Record<string, string> = {
  core_temperature: 'Core',
  log_reduction: 'Salmonella log',
  food_temperature: 'Probe food',
  ambient_temperature: 'Ambient',
  probe_tip_1_temperature: 'Tip 1',
  probe_tip_2_temperature: 'Tip 2',
  probe_tip_3_temperature: 'Tip 3',
  probe_tip_4_temperature: 'Tip 4',
};

export const sensorLabel = (sensor: string): string =>
  SENSOR_LABELS[sensor] ?? sensor.replace(/_/g, ' ');

/** 1h 12m / 12m / 45s */
export const formatDuration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
};

export const formatClock = (date: Date): string =>
  date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export const formatDateTime = (date: Date): string =>
  date.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
