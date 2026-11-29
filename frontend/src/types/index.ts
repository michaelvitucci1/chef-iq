export interface Probe {
  id: number;
  mac_address: string;
  name: string | null;
  model: string;
  color: string;
  is_active: boolean;
  first_seen: string;
  last_seen: string;
}

export interface Reading {
  id: number;
  probe_id: number;
  sensor_type: string;
  value: number | null;
  timestamp: string;
}

export interface CurrentReading {
  value: number | null;
  timestamp: string;
}

export interface WebSocketMessage {
  type: 'reading_update' | 'cook_event' | 'probe_discovered' | 'probe_offline';
  [key: string]: any;
}

export interface ReadingUpdateMessage extends WebSocketMessage {
  type: 'reading_update';
  probe_id: number;
  mac_address: string;
  readings: Array<{ sensor: string; value: number | null }>;
  timestamp: string;
}

/** probe_id -> sensor_type -> latest reading */
export type LatestReadings = Record<string, Record<string, CurrentReading>>;

export interface HistoryPoint {
  t: number; // epoch ms (bucket start)
  [sensor: string]: number;
}

export interface HistoryResponse {
  bucket_seconds: number;
  points: HistoryPoint[];
}

export interface Prediction {
  status: 'collecting' | 'estimating' | 'stalled' | 'ambient_too_low' | 'done';
  message: string;
  eta_seconds: number | null;
  confidence: 'low' | 'medium' | 'high' | null;
  rate_per_min: number | null;
  food_temp: number | null;
  ambient_temp: number | null;
  computed_at: string;
}

export type SafetyStandard = 'meat' | 'chicken' | 'turkey';

export interface SafetySummary {
  standard: SafetyStandard;
  label: string;
  source: string;
  log_target: number;
  log_achieved: number;
  fraction: number;
  fat_pct_used: number;
  min_lethal_temp: number;
  /** hold time still needed at the current core temp; null = current temp kills nothing */
  seconds_to_safe_at_current: number | null;
  danger_zone_seconds: number;
  danger_zone_limit_seconds: number;
}

export interface SafetyStandardInfo {
  key: SafetyStandard;
  label: string;
  log_target: number;
  source: string;
  min_temp: number;
  by_fat: boolean;
  /** whole °F -> dwell seconds (poultry: array by fat 1..12%) */
  table: Record<string, number | number[]>;
}

export interface SafetyStandardsResponse {
  standards: SafetyStandardInfo[];
  unknown_fat_pct: number;
  danger_zone_limit_seconds: number;
  source: string;
}

export interface CookProbe {
  id: number;
  cook_id: number;
  probe_id: number;
  label: string | null;
  protein: string | null;
  target_temp: number;
  carryover: number;
  pull_temp: number;
  added_at: string;
  removed_at: string | null;
  done_at: string | null;
  start_temp: number | null;
  final_temp: number | null;
  peak_temp: number | null;
  avg_ambient_temp: number | null;
  prediction: Prediction | null;
  safety_standard: SafetyStandard | null;
  fat_pct: number | null;
  safe_at: string | null;
  danger_zone_seconds: number | null;
  safety: SafetySummary | null;
  /** pull temp reached and (no safety standard, or its log reduction reached) */
  ready: boolean;
}

export interface Cook {
  id: number;
  name: string;
  notes: string | null;
  started_at: string;
  ended_at: string | null;
  probes: CookProbe[];
}

export interface CookProbeCreate {
  probe_id: number;
  label: string | null;
  protein: string | null;
  target_temp: number;
  carryover: number;
  safety_standard: SafetyStandard | null;
  fat_pct: number | null;
}

export type CookProbeUpdate = Partial<Omit<CookProbeCreate, 'probe_id'>>;

export interface CookCreate {
  name: string;
  notes: string | null;
  probes: CookProbeCreate[];
}

export type CookUpdate = Partial<Pick<CookCreate, 'name' | 'notes'>>;

export interface CookEventMessage extends WebSocketMessage {
  type: 'cook_event';
  event: 'approaching' | 'holding' | 'safe' | 'done' | 'warning';
  cook_id: number;
  cook_probe_id: number;
  probe_id: number;
  name: string;
  core_temp: number;
  pull_temp: number;
  all_done: boolean;
  message: string;
  timestamp: string;
}
