import { useEffect, useState } from 'react';
import { useProbeStore, useCookStore } from '../store';
import type { ReadingUpdateMessage, CookEventMessage } from '../types';
import { chime, showDesktopNotification } from '../utils/notify';
import toast from 'react-hot-toast';

// Same origin by default (see services/api.ts); wss when the page is served over https
const WS_URL =
  import.meta.env.VITE_WS_URL ??
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;

export const useWebSocket = () => {
  const [isConnected, setIsConnected] = useState(false);
  const updateReading = useProbeStore((state) => state.updateReading);
  const addProbe = useProbeStore((state) => state.addProbe);
  const refreshActiveCooks = useCookStore((state) => state.refreshActiveCooks);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let pingInterval: ReturnType<typeof setTimeout> | null = null;
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(`${WS_URL}/ws/live`);

        ws.onopen = () => {
          setIsConnected(true);
          console.log('WebSocket connected');

          // Start ping/pong keepalive
          pingInterval = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send('ping');
            }
          }, 30000);
        };

        ws.onmessage = (event) => {
          // Keepalive reply is plain text, not JSON
          if (event.data === 'pong') return;

          try {
            const message = JSON.parse(event.data);

            switch (message.type) {
              case 'reading_update':
                handleReadingUpdate(message as ReadingUpdateMessage);
                break;

              case 'cook_event':
                handleCookEvent(message as CookEventMessage);
                break;

              case 'probe_discovered':
                handleProbeDiscovered(message);
                break;

              default:
                console.log('Unknown message type:', message.type);
            }
          } catch (error) {
            console.error('Error parsing WebSocket message:', error);
          }
        };

        ws.onclose = () => {
          setIsConnected(false);
          console.log('WebSocket disconnected');

          // Clear ping interval
          if (pingInterval) {
            clearInterval(pingInterval);
          }

          // Don't reconnect if the component unmounted
          if (disposed) return;

          // Attempt to reconnect after 3 seconds
          reconnectTimeout = setTimeout(() => {
            console.log('Attempting to reconnect...');
            connect();
          }, 3000);
        };

        ws.onerror = (error) => {
          console.error('WebSocket error:', error);
        };
      } catch (error) {
        console.error('Error creating WebSocket:', error);
      }
    };

    const handleReadingUpdate = (message: ReadingUpdateMessage) => {
      message.readings.forEach((reading) => {
        updateReading(message.probe_id, reading.sensor, {
          value: reading.value,
          timestamp: message.timestamp,
        });
      });
    };

    const handleCookEvent = (message: CookEventMessage) => {
      const done = message.event === 'done';
      // One toast per probe slot + event; "done", "holding" and "warning" stay until dismissed
      const id = `cook-${message.cook_probe_id}-${message.event}`;
      const titles = {
        done: 'Pull it!',
        holding: 'Hold for food safety',
        safe: 'Food-safety target reached',
        approaching: 'Almost there',
        warning: 'Food-safety warning',
      } as const;
      if (done) {
        toast.success(message.message, { id, duration: Infinity, icon: '🍖' });
      } else if (message.event === 'holding') {
        toast(message.message, { id, duration: Infinity, icon: '🛡️' });
      } else if (message.event === 'warning') {
        toast.error(message.message, { id, duration: Infinity });
      } else if (message.event === 'safe') {
        toast.success(message.message, { id, duration: 15000, icon: '🛡️' });
      } else {
        toast(message.message, { id, duration: 15000, icon: '⏳' });
      }
      showDesktopNotification(titles[message.event], message.message, id);
      // A probe that was holding is now done: clear its hold reminder
      if (done) toast.dismiss(`cook-${message.cook_probe_id}-holding`);

      if (message.all_done) {
        const allId = `cook-${message.cook_id}-all-done`;
        toast.success(`${message.name.split(' · ')[0]}: every probe is done and safe to pull`, {
          id: allId,
          duration: Infinity,
          icon: '✅',
        });
      }
      chime(message.all_done ? 6 : done || message.event === 'warning' ? 4 : 2);
      void refreshActiveCooks();
    };

    const handleProbeDiscovered = (message: any) => {
      toast.success(`New probe discovered: ${message.mac_address}`, {
        duration: 4000,
        position: 'top-right',
      });

      // Optionally refresh probe list
      // This would trigger a re-fetch from the API
    };

    connect();

    // Cleanup on unmount
    return () => {
      disposed = true;
      if (pingInterval) {
        clearInterval(pingInterval);
      }
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
      }
      if (ws) {
        if (ws.readyState === WebSocket.CONNECTING) {
          // Closing a still-connecting socket logs a browser warning
          // (common under React StrictMode); close it once it opens instead.
          const pending = ws;
          pending.onopen = () => pending.close();
          pending.onmessage = null;
          pending.onerror = null;
        } else {
          ws.close();
        }
      }
    };
  }, [updateReading, addProbe, refreshActiveCooks]);

  return { isConnected };
};
