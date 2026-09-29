/** Spread visible thumbnail work across animation frames; keep only the newest job per canvas. */
export function createThumbnailRenderQueue(
  requestFrame: (callback: () => void) => number = (callback) => requestAnimationFrame(callback),
  cancelFrame: (id: number) => void = (id) => cancelAnimationFrame(id),
) {
  const jobs = new Map<object, { draw: () => void }>();
  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined || jobs.size === 0) return;
    frame = requestFrame(() => {
      frame = undefined;
      const entry = jobs.entries().next().value;
      if (!entry) return;
      const [key, job] = entry; jobs.delete(key);
      try { job.draw(); } finally { schedule(); }
    });
  };
  return {
    enqueue(key: object, draw: () => void) {
      const job = { draw }; jobs.set(key, job); schedule();
      return () => {
        if (jobs.get(key) === job) jobs.delete(key);
        if (jobs.size === 0 && frame !== undefined) { cancelFrame(frame); frame = undefined; }
      };
    },
  };
}
