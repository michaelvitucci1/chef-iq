import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { probeAPI, readingsAPI } from '../services/api';
import { useCookStore, useProbeStore } from '../store';
import { useWebSocket } from '../hooks/useWebSocket';

const ACTIVE_COOK_REFRESH_MS = 10_000;
const PROBE_REFRESH_MS = 30_000;

export interface LayoutContext {
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** App shell: header/nav, live connection, and shared data loading for all pages. */
export const Layout = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const setProbes = useProbeStore((s) => s.setProbes);
  const updateReadings = useProbeStore((s) => s.updateReadings);
  const refreshActiveCooks = useCookStore((s) => s.refreshActiveCooks);
  const { isConnected } = useWebSocket();

  const loadProbes = useCallback(async () => {
    try {
      const response = await probeAPI.getAll();
      setProbes(response.data);
      setError(null);
    } catch (err) {
      console.error('Error loading probes:', err);
      setError('Failed to load probes. Make sure the backend is running.');
    } finally {
      setLoading(false);
    }
  }, [setProbes]);

  // Last known values, so cards aren't blank while waiting for the next broadcast
  const loadLatest = useCallback(async () => {
    try {
      const res = await readingsAPI.getLatest();
      for (const [probeId, readings] of Object.entries(res.data)) {
        updateReadings(Number(probeId), readings);
      }
    } catch (err) {
      console.error('Error loading latest readings:', err);
    }
  }, [updateReadings]);

  useEffect(() => {
    void loadProbes();
    const id = setInterval(loadProbes, PROBE_REFRESH_MS);
    return () => clearInterval(id);
  }, [loadProbes]);

  // Active cooks carry the prediction, which the server recomputes on each request
  useEffect(() => {
    void refreshActiveCooks();
    const id = setInterval(refreshActiveCooks, ACTIVE_COOK_REFRESH_MS);
    return () => clearInterval(id);
  }, [refreshActiveCooks]);

  // On every (re)connect, catch up on anything missed while disconnected
  useEffect(() => {
    if (isConnected) void loadLatest();
  }, [isConnected, loadLatest]);

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `px-3 py-1.5 rounded-md text-sm font-medium ${
      isActive
        ? 'bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-white'
        : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
    }`;

  const context: LayoutContext = { loading, error, reload: loadProbes };

  return (
    <div className="min-h-screen bg-gray-100 dark:bg-gray-900">
      <header className="bg-white dark:bg-gray-800 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-3">
                <img src="/favicon.svg" alt="" className="w-10 h-10 sm:w-12 sm:h-12 shrink-0" />
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">
                    Probe Monitor
                  </h1>
                  <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 hidden sm:block">
                    Real-time temperature monitoring
                  </p>
                </div>
              </div>
              <nav className="flex gap-1">
                <NavLink to="/" end className={navClass}>
                  Live
                </NavLink>
                <NavLink to="/cooks" className={navClass}>
                  Cook history
                </NavLink>
              </nav>
            </div>
            <div className="flex items-center space-x-2">
              <div
                className={`w-3 h-3 rounded-full ${
                  isConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'
                }`}
              />
              <span className="text-sm text-gray-600 dark:text-gray-400">
                {isConnected ? 'Connected' : 'Disconnected'}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Outlet context={context} />
      </main>

      <footer className="mt-12 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
        <p>Probe Monitor v1.2.0</p>
      </footer>
    </div>
  );
};
