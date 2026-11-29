import { useEffect, useState } from 'react';

/** Current time, re-rendering every `intervalMs` so countdowns and "ago" labels stay fresh. */
export const useNow = (intervalMs = 1000) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
};
