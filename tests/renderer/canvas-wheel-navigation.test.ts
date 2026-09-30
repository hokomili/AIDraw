import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createIllustrationDocument, createPixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const handlers = ['PixelCanvas', 'IllustrationCanvas'].map((name) => {
  const source = readFileSync(new URL(`../../src/renderer/canvas/${name}.tsx`, import.meta.url), 'utf8');
  const parsed = ts.createSourceFile(`${name}.tsx`, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'onWheel') handler = node.initializer!.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(parsed);
  if (!handler) throw new Error(`Missing ${name} wheel handler`);
  return { name, handler, down: name === 'PixelCanvas' ? 0.5 : 0.9, up: name === 'PixelCanvas' ? 2 : 1.1 };
});

function fixture({ name, handler }: typeof handlers[number]) {
  const document = name === 'PixelCanvas' ? createPixelDocument('sprite') : createIllustrationDocument();
  const canvas = {}; let zoom = 1; let pan = { x: 0, y: 0 }; let liveScope = true;
  const state = { zoom, snapshot: { activeDocument: document } };
  const setZoom = vi.fn((value: number) => { zoom = Math.max(0.05, Math.min(64, value)); state.zoom = zoom; });
  const setPan = vi.fn((update: (value: typeof pan) => typeof pan) => { pan = update(pan); });
  const mountedRef = { current: true };
  const context = { zoom: 1, document, setZoom, setPan, canvasRef: { current: canvas }, mountedRef, frameActions: { isCurrent: () => liveScope }, useEditorStore: { getState: () => state } };
  const onWheel = runInNewContext(ts.transpileModule(`(${handler})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const wheel = (change: Record<string, unknown> = {}) => {
    const event = { target: canvas, currentTarget: canvas, deltaX: 0, deltaY: 100, ctrlKey: true, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...change };
    onWheel(event); return event;
  };
  return { wheel, document, state, setZoom, setPan, mountedRef, retire: () => { liveScope = false; state.snapshot.activeDocument = { ...document, id: 'other-document' }; }, zoom: () => zoom, pan: () => pan };
}

describe.each(handlers)('$name wheel navigation', (spec) => {
  it('retains every zoom-out event before repaint', () => {
    const f = fixture(spec); f.wheel(); f.wheel(); expect(f.zoom()).toBeCloseTo(spec.down ** 2);
  });
  it('retains every zoom-in event before repaint', () => {
    const f = fixture(spec); f.wheel({ deltaY: -100 }); f.wheel({ deltaY: -100 }); f.wheel({ deltaY: -100 }); expect(f.zoom()).toBeCloseTo(spec.up ** 3);
  });
  it('reads newer zoom intent and preserves the existing zoom limits', () => {
    const f = fixture(spec); f.setZoom(4); f.wheel(); expect(f.zoom()).toBeCloseTo(4 * spec.down);
    f.setZoom(64); f.wheel({ deltaY: -100 }); expect(f.zoom()).toBe(64);
    f.setZoom(0.05); f.wheel(); expect(f.zoom()).toBe(0.05);
  });
  it('ignores horizontal-only Control-wheel movement and invalid deltas', () => {
    const f = fixture(spec);
    for (const deltaY of [0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) f.wheel({ deltaX: 30, deltaY });
    expect(f.setZoom).not.toHaveBeenCalled(); expect(f.setPan).not.toHaveBeenCalled(); expect(f.zoom()).toBe(1);
  });
  it('accumulates both panning axes without repaint', () => {
    const f = fixture(spec); f.wheel({ ctrlKey: false, deltaX: 7, deltaY: 12 }); f.wheel({ ctrlKey: false, deltaX: -2, deltaY: 4 });
    expect(f.pan()).toEqual({ x: -5, y: -16 }); expect(f.setZoom).not.toHaveBeenCalled();
  });
  it('ignores empty or invalid panning input', () => {
    const f = fixture(spec);
    for (const change of [{ deltaX: 0, deltaY: 0 }, { deltaX: Number.NaN }, { deltaY: Number.POSITIVE_INFINITY }]) f.wheel({ ctrlKey: false, ...change });
    expect(f.setPan).not.toHaveBeenCalled(); expect(f.pan()).toEqual({ x: 0, y: 0 });
  });
  it.each(['handled', 'retired', 'unmounted', 'another target'] as const)('ignores a %s event', (kind) => {
    const f = fixture(spec);
    if (kind === 'retired') f.retire();
    if (kind === 'unmounted') f.mountedRef.current = false;
    f.wheel(kind === 'handled' ? { defaultPrevented: true } : kind === 'another target' ? { target: {} } : {});
    f.wheel({ ctrlKey: false, ...(kind === 'handled' ? { defaultPrevented: true } : kind === 'another target' ? { target: {} } : {}) });
    expect(f.setZoom).not.toHaveBeenCalled(); expect(f.setPan).not.toHaveBeenCalled();
  });
});
