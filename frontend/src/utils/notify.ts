/**
 * Cook notifications beyond the in-page toast: a desktop notification (when
 * permitted; browsers only allow this on https or localhost) and a short chime.
 */

export const requestNotificationPermission = () => {
  try {
    if ('Notification' in window && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
  } catch {
    /* unsupported */
  }
};

export const showDesktopNotification = (title: string, body: string, tag: string) => {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body, tag });
    }
  } catch {
    /* unsupported */
  }
};

let audioCtx: AudioContext | null = null;

/** Play a few beeps; more for "done" than "approaching". */
export const chime = (count: number) => {
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    for (let i = 0; i < count; i++) {
      const start = ctx.currentTime + i * 0.35;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.3, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    }
  } catch {
    /* audio blocked until the user interacts with the page */
  }
};
