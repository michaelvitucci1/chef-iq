import axios from 'axios';
import type {
  Probe,
  Reading,
  Cook,
  CookCreate,
  CookProbeCreate,
  CookProbeUpdate,
  CookUpdate,
  HistoryResponse,
  SafetyStandardsResponse,
  LatestReadings,
} from '../types';

// Same origin by default: nginx (production) or the Vite proxy (dev) forwards /api to the backend.
// Set VITE_API_URL only to talk to a backend on a different host.
const API_URL = import.meta.env.VITE_API_URL ?? '';

const api = axios.create({
  baseURL: `${API_URL}/api/v1`,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Probe API
export const probeAPI = {
  getAll: () => api.get<Probe[]>('/probes'),
  getById: (id: number) => api.get<Probe>(`/probes/${id}`),
  update: (id: number, data: Partial<Probe>) =>
    api.patch<Probe>(`/probes/${id}`, data),
  delete: (id: number) => api.delete(`/probes/${id}`),
};

// Readings API
export const readingsAPI = {
  get: (params: {
    probe_id: number;
    sensor_type?: string;
    start_time?: string;
    end_time?: string;
    limit?: number;
  }) => api.get<Reading[]>('/readings', { params }),

  getLatest: (probe_id?: number) =>
    api.get<LatestReadings>('/readings/latest', { params: probe_id ? { probe_id } : {} }),

  getHistory: (params: {
    probe_id: number;
    hours: number;
    sensors: string[];
    max_points?: number;
    cook_probe_id?: number;
  }) =>
    api.get<HistoryResponse>('/readings/history', {
      params: { ...params, sensors: params.sensors.join(',') },
    }),

  getStats: (params: {
    probe_id: number;
    sensor_type: string;
    hours?: number;
  }) => api.get('/readings/stats', { params }),
};

// Cooks API
export const cooksAPI = {
  list: (params: { probe_id?: number; limit?: number } = {}) =>
    api.get<Cook[]>('/cooks', { params }),
  active: () => api.get<Cook[]>('/cooks/active'),
  get: (id: number) => api.get<Cook>(`/cooks/${id}`),
  start: (data: CookCreate) => api.post<Cook>('/cooks', data),
  stop: (id: number) => api.post<Cook>(`/cooks/${id}/stop`),
  update: (id: number, data: CookUpdate) => api.patch<Cook>(`/cooks/${id}`, data),
  delete: (id: number) => api.delete(`/cooks/${id}`),
  addProbe: (id: number, data: CookProbeCreate) => api.post<Cook>(`/cooks/${id}/probes`, data),
  updateProbe: (id: number, cookProbeId: number, data: CookProbeUpdate) =>
    api.patch<Cook>(`/cooks/${id}/probes/${cookProbeId}`, data),
  removeProbe: (id: number, cookProbeId: number) =>
    api.delete<Cook>(`/cooks/${id}/probes/${cookProbeId}`),
  /** Link that downloads every reading of the cook as JSON. */
  exportUrl: (id: number) => `${API_URL}/api/v1/cooks/${id}/export`,
};

// Food-safety reference tables
export const safetyAPI = {
  standards: () => api.get<SafetyStandardsResponse>('/safety/standards'),
};

/** FastAPI error detail, or a generic message. */
export const apiError = (e: unknown): string => {
  const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : 'Request failed';
};

export default api;
