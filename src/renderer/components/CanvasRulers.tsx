function ticks(origin: number, length: number, scale: number) {
  const magnitude = 10 ** Math.floor(Math.log10(64 / scale));
  const step = [1, 2, 5, 10].map(n => n * magnitude).find(n => n * scale >= 64) ?? magnitude * 10;
  const first = Math.ceil(-origin / (step * scale));
  const count = Math.ceil(length / (step * scale)) + 1;
  return Array.from({ length: count }, (_, i) => {
    const value = Number(((first + i) * step).toPrecision(8));
    return { value, position: Math.round(origin + value * scale), width: step * scale };
  });
}

export function CanvasRulers({ view, size }: {
  view: { offsetX: number; offsetY: number; scale: number };
  size: { width: number; height: number };
}) {
  return <div className="studio-rulers" aria-hidden="true">
    <div>{ticks(view.offsetX, size.width, view.scale).map(tick =>
      <span key={tick.value} style={{ left: tick.position, width: tick.width }}>{tick.value}</span>)}</div>
    <div>{ticks(view.offsetY, size.height, view.scale).map(tick =>
      <span key={tick.value} style={{ top: tick.position, height: tick.width }}>{tick.value}</span>)}</div>
    <small>px</small>
  </div>;
}
