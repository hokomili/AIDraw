import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { cycledPaletteIndex } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(); let effect = ''; let dependencies = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('window.setInterval')) {
    effect = node.arguments[0].getText(parsed); dependencies = node.arguments[1].getText(parsed);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return value; })()`, context);
}
function fixture() {
  let time = 0; let nextTimer = 1; let offset = 0;
  const timers = new Map<number, { callback(): void; due: number; step: number }>();
  const context: Record<string, any> = {
    document: { id: 'document', palette: Array.from({ length: 8 }, (_, i) => i) }, paletteCycling: true,
    activePaletteCycle: { id: 'water', name: 'Water', fromIndex: 2, toIndex: 4, direction: 'forward', stepMs: 100 },
    setPaletteOffset: vi.fn((update) => { offset = update(offset); }),
    window: { setInterval: vi.fn((callback: () => void, step: number) => { const id = nextTimer++; timers.set(id, { callback, step, due: time + step }); return id; }), clearInterval: vi.fn((id: number) => timers.delete(id)) },
  };
  let previous: unknown[] | undefined; let cleanup: (() => void) | undefined;
  const render = () => {
    for (const name of ['paletteCycleLength', 'paletteCycleStepMs']) if (declarations.has(name)) context[name] = evaluate(declarations.get(name)!, context);
    const next = evaluate(dependencies, context) as unknown[];
    if (previous && previous.length === next.length && previous.every((value, i) => Object.is(value, next[i]))) return;
    cleanup?.(); previous = next; cleanup = evaluate(effect, { ...context })();
  };
  const advance = (ms: number) => {
    const end = time + ms;
    while (true) {
      const first = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
      if (!first || first[1].due > end) break;
      time = first[1].due; first[1].due += first[1].step; first[1].callback();
    }
    time = end;
  };
  return { context, timers, render, advance, offset: () => offset, unmount: () => cleanup?.() };
}

describe('palette-cycle preview deadlines', () => {
  it.each(['canonical clone', 'cycle rename'])('keeps its deadline through %s', (change) => {
    const f = fixture(); f.render(); f.advance(60); f.context.activePaletteCycle = structuredClone(f.context.activePaletteCycle);
    if (change === 'cycle rename') f.context.activePaletteCycle.name = 'Renamed';
    f.render(); f.advance(39); expect(f.offset()).toBe(0); f.advance(1); expect(f.offset()).toBe(1);
    expect(f.context.window.setInterval).toHaveBeenCalledOnce();
  });

  it('retires a replaced interval and its unmounted successor', () => {
    const f = fixture(); f.render(); const old = [...f.timers.values()][0].callback;
    f.context.activePaletteCycle = { ...f.context.activePaletteCycle, stepMs: 200 }; f.render(); old(); expect(f.offset()).toBe(0);
    const current = [...f.timers.values()][0].callback; f.unmount(); current(); expect(f.offset()).toBe(0); expect(f.timers.size).toBe(0);
  });

  it.each(['stepMs', 'range', 'direction', 'cycle', 'document'])('reschedules a changed %s', (change) => {
    const f = fixture(); f.render(); f.advance(60);
    if (change === 'document') f.context.document = { ...f.context.document, id: 'other-document' };
    else f.context.activePaletteCycle = { ...f.context.activePaletteCycle,
      ...(change === 'stepMs' ? { stepMs: 200 } : change === 'range' ? { toIndex: 5 } : change === 'direction' ? { direction: 'reverse' } : { id: 'other-cycle' }) };
    f.render(); const step = change === 'stepMs' ? 200 : 100;
    f.advance(step - 1); expect(f.offset()).toBe(0); f.advance(1); expect(f.offset()).toBe(1); expect(f.timers.size).toBe(1);
  });

  it('cycles only the named range in either direction and loops repeatedly', () => {
    const f = fixture(); f.render();
    for (let step = 1; step <= 7; step++) {
      f.advance(100); expect(f.offset()).toBe(step % 3);
      expect(cycledPaletteIndex(2, f.context.activePaletteCycle, f.offset())).toBe(2 + step % 3);
      expect(cycledPaletteIndex(0, f.context.activePaletteCycle, f.offset())).toBe(0);
    }
    f.context.activePaletteCycle = { ...f.context.activePaletteCycle, direction: 'reverse' }; f.render(); f.advance(100);
    expect(cycledPaletteIndex(2, f.context.activePaletteCycle, f.offset())).toBe(3);
  });

  it('keeps fallback timing and stops while disabled or the palette has no cycleable range', () => {
    const f = fixture(); f.context.activePaletteCycle = undefined; f.render(); f.advance(179); expect(f.offset()).toBe(0); f.advance(1); expect(f.offset()).toBe(1);
    f.context.paletteCycling = false; f.render(); expect(f.timers.size).toBe(0); f.advance(1000); expect(f.offset()).toBe(1);
    f.context.paletteCycling = true; f.context.document.palette = [0, 1]; f.render(); expect(f.timers.size).toBe(0);
    f.context.document.palette = [0, 1, 2]; f.render(); f.advance(180); expect(f.offset()).toBe(0);
  });
});
