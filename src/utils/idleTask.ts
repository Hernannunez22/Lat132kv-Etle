export function scheduleIdleTask(fn: () => void, timeoutMs = 350): void {
  if (typeof window === 'undefined') {
    fn();
    return;
  }
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(() => {
      try {
        fn();
      } catch {}
    }, { timeout: timeoutMs });
    return;
  }
  window.setTimeout(() => {
    try {
      fn();
    } catch {}
  }, 0);
}

export function persistLocalStorageJsonAsync(key: string, value: unknown): void {
  scheduleIdleTask(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  });
}
