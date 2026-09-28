export function animationFrameNavigationIndex(key: string, currentIndex: number, count: number): number | undefined {
  if (!Number.isSafeInteger(count) || count <= 0) return undefined;
  const current = Math.max(0, Math.min(count - 1, currentIndex));
  if (key === 'ArrowLeft') return Math.max(0, current - 1);
  if (key === 'ArrowRight') return Math.min(count - 1, current + 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return undefined;
}
