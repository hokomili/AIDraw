export function animationTimeLabel(timeMs: number): string {
  const milliseconds = Math.round(timeMs);
  return `${(milliseconds / 1_000).toFixed(milliseconds % 10 === 0 ? 2 : 3)}s`;
}
