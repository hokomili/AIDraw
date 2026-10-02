import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as tileAnimation from '../../src/common/tile-animation';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effect = '';
const visit = (node: ts.Node) => {
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('const nextBoundaryMs =')) effect = node.arguments[0].getText(parsed);
  ts.forEachChild(node, visit);
};
visit(parsed);
if (!effect) throw Error('Missing actual map animation clock effect');
const compiled = ts.transpileModule(`(${effect})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

describe('map animation sampling cost per source refresh', () => {
  it.each([64, 4096])('reads %d frame durations once across repeated ticks', (frameCount) => {
    let reads = 0, now = 0, elapsed = -1, nextTimer = 1;
    const animation = Array.from({ length: frameCount }, (_, tileId) => ({ tileId, get durationMs() { reads++; return 20; } }));
    const timers = new Map<number, { due: number; callback: () => void }>();
    const setup = runInNewContext(compiled, {
      ...tileAnimation, document: { id: 'document' }, tilemap: { id: 'map' }, mapTileAnimations: [animation],
      tileAnimationClockRef: { current: undefined }, MIN_TILE_ANIMATION_TICK_MS: 16, MAX_BROWSER_TIMEOUT_MS: 2_147_483_647,
      setTileAnimationTimeMs: (value: number) => { elapsed = value; },
      window: { performance: { now: () => now }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
        setTimeout: (callback: () => void, delay: number) => { const id = nextTimer++; timers.set(id, { callback, due: now + delay }); return id; },
        clearTimeout: (id: number) => timers.delete(id) },
    });
    const cleanup = setup();
    try {
      for (const time of [20, 40, 60, 80]) {
        expect(timers.size).toBe(1); const [id, timer] = [...timers][0];
        expect(timer.due).toBe(time); now = time; timers.delete(id); timer.callback(); expect(elapsed).toBe(time);
      }
      expect([...timers.values()][0].due).toBe(100);
      expect(reads, JSON.stringify({ frameCount, reads, elapsed, nextDeadline: 100 })).toBeLessThanOrEqual(frameCount);
    } finally { cleanup(); }
    expect(timers.size).toBe(0);
  });
});
