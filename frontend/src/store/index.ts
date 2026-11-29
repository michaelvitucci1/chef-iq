import { create } from 'zustand';
import type { Probe, CurrentReading, Cook } from '../types';
import { cooksAPI } from '../services/api';

interface ProbeStore {
  probes: Map<number, Probe>;
  currentReadings: Map<number, Map<string, CurrentReading>>;
  selectedProbeId: number | null;

  // Actions
  setProbes: (probes: Probe[]) => void;
  updateProbe: (probe: Probe) => void;
  addProbe: (probe: Probe) => void;
  updateReading: (probeId: number, sensor: string, reading: CurrentReading) => void;
  updateReadings: (probeId: number, readings: Record<string, CurrentReading>) => void;
  selectProbe: (probeId: number | null) => void;
}

interface CookStore {
  /** running cooks, oldest first */
  activeCooks: Cook[];
  setActiveCooks: (cooks: Cook[]) => void;
  /** insert or replace a cook; drops it if it has ended */
  upsertCook: (cook: Cook) => void;
  removeCook: (cookId: number) => void;
  refreshActiveCooks: () => Promise<void>;
}

export const useProbeStore = create<ProbeStore>((set) => ({
  probes: new Map(),
  currentReadings: new Map(),
  selectedProbeId: null,

  setProbes: (probes) =>
    set({
      probes: new Map(probes.map((p) => [p.id, p])),
    }),

  updateProbe: (probe) =>
    set((state) => {
      const newProbes = new Map(state.probes);
      newProbes.set(probe.id, probe);
      return { probes: newProbes };
    }),

  addProbe: (probe) =>
    set((state) => {
      const newProbes = new Map(state.probes);
      newProbes.set(probe.id, probe);
      return { probes: newProbes };
    }),

  updateReading: (probeId, sensor, reading) =>
    set((state) => {
      const newReadings = new Map(state.currentReadings);
      const probeReadings = newReadings.get(probeId) || new Map();
      probeReadings.set(sensor, reading);
      newReadings.set(probeId, new Map(probeReadings));
      return { currentReadings: newReadings };
    }),

  updateReadings: (probeId, readings) =>
    set((state) => {
      const newReadings = new Map(state.currentReadings);
      const probeReadings = new Map(newReadings.get(probeId) || []);
      for (const [sensor, reading] of Object.entries(readings)) {
        const existing = probeReadings.get(sensor);
        // never let an older snapshot overwrite a newer live value
        if (!existing || existing.timestamp <= reading.timestamp) {
          probeReadings.set(sensor, reading);
        }
      }
      newReadings.set(probeId, probeReadings);
      return { currentReadings: newReadings };
    }),

  selectProbe: (probeId) => set({ selectedProbeId: probeId }),
}));

export const useCookStore = create<CookStore>((set) => ({
  activeCooks: [],

  setActiveCooks: (cooks) => set({ activeCooks: cooks }),

  upsertCook: (cook) =>
    set((state) => {
      const others = state.activeCooks.filter((c) => c.id !== cook.id);
      if (cook.ended_at !== null) return { activeCooks: others };
      const exists = others.length !== state.activeCooks.length;
      return {
        activeCooks: exists
          ? state.activeCooks.map((c) => (c.id === cook.id ? cook : c))
          : [...state.activeCooks, cook],
      };
    }),

  removeCook: (cookId) =>
    set((state) => ({ activeCooks: state.activeCooks.filter((c) => c.id !== cookId) })),

  refreshActiveCooks: async () => {
    try {
      const res = await cooksAPI.active();
      set({ activeCooks: res.data });
    } catch (err) {
      console.error('Error loading active cooks:', err);
    }
  },
}));
