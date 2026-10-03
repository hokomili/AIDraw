import type { ReactElement } from 'react';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { PaletteControls, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (previous && previous.dependencies.length === dependencies.length && previous.dependencies.every((value: unknown, i: number) => Object.is(value, dependencies[i]))) return;
    previous?.cleanup?.(); hooks.values[index] = { dependencies: [...dependencies], cleanup: setup() };
  },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; });

type InputSource = { isConnected: boolean };
type Field = { source: InputSource; change(rgb: string, source?: InputSource): void };
function fixture(alpha: '' | '00' | '80') {
  let document = createPixelDocument('sprite', 'Palette source');
  document.palette = [
    { id: 'zero', name: 'Transparent', color: '#00000000' },
    { id: 'one', name: 'First', color: '#112233' },
    { id: 'two', name: 'Selected', color: '#345678' + alpha },
    { id: 'three', name: 'Next', color: '#abcdef' + alpha },
  ];
  const noop = () => undefined;
  const props: PaletteControlsProps = {
    palette: document.palette, selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false,
    onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onSelect: noop, onColorChange: noop,
    onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop,
  };
  const deliveries: Array<{ index: number; rgb: string }> = [];
  let source: InputSource | undefined, key: string | null | undefined, lastInverse: Parameters<typeof applyTransaction>[1] | undefined;
  const replacePalette = (palette: PixelDocument['palette']) => { document = { ...document, palette, revision: document.revision + 1 }; props.palette = palette; };
  const render = (): Field => {
    const currentDocument = document, index = props.selectedIndex;
    props.onColorChange = (rgb) => {
      deliveries.push({ index, rgb });
      const palette = structuredClone(currentDocument.palette);
      palette[index] = { ...palette[index], color: paletteColorWithRgb(palette[index].color, rgb, index) };
      const result = applyTransaction(currentDocument, { id: createId('tx'), clientOperationId: createId('operation'), documentId: currentDocument.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Controlled RGB delivery', expectedDocumentRevision: currentDocument.revision, operations: [{ kind: 'pixel.palette.replace', palette }] });
      if (result.document.kind !== 'pixel') throw new Error('Expected pixel result');
      document = result.document; props.palette = document.palette; lastInverse = result.inverse;
    };
    hooks.cursor = 0;
    const elements: ReactElement<any>[] = [];
    const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
    visit(PaletteControls(props));
    const input = elements.find((element) => element.type === 'input' && element.props.type === 'color');
    if (!input) { if (source) source.isConnected = false; return { source: { isConnected: false }, change: () => undefined }; }
    if (!source || key !== input.key) { if (source) source.isConnected = false; source = { isConnected: true }; key = input.key; }
    input.props.ref.current = source;
    const captured = source;
    return { source: captured, change: (rgb, eventSource = captured) => input.props.onChange({ currentTarget: eventSource, target: { value: rgb } }) };
  };
  return {
    props, render, deliveries, document: () => document, replacePalette,
    replaceInput: () => { if (source) source.isConnected = false; source = undefined; },
    unmount: () => { for (const value of hooks.values) value?.cleanup?.(); },
    undo: () => { if (!lastInverse) throw new Error('Missing inverse'); return applyTransaction(document, lastInverse).document as PixelDocument; },
  };
}

describe('palette RGB field source ownership', () => {
  for (const alpha of ['', '00', '80'] as const) {
    it.each(['selection', 'move', 'replacement', 'deletion', 'input replacement', 'detached input', 'unregistered input'] as const)(`refuses a retired %s field with alpha ${alpha || 'opaque RGB'}`, (change) => {
      const f = fixture(alpha), old = f.render();
      if (change === 'selection') f.props.selectedIndex = 3;
      else if (change === 'move') { const palette = structuredClone(f.props.palette) as PixelDocument['palette']; [palette[2], palette[3]] = [palette[3], palette[2]]; f.replacePalette(palette); f.props.selectedIndex = 3; }
      else if (change === 'replacement') { const palette = structuredClone(f.props.palette) as PixelDocument['palette']; palette[2] = { ...palette[2], id: 'replacement' }; f.replacePalette(palette); }
      else if (change === 'deletion') { const palette = structuredClone(f.props.palette) as PixelDocument['palette']; palette.splice(2, 1); f.replacePalette(palette); }
      else if (change === 'input replacement') f.replaceInput();
      f.render();
      if (change === 'detached input') old.source.isConnected = false;
      const before = structuredClone(f.document());
      old.change('#876543', change === 'unregistered input' ? { isConnected: true } : undefined);
      expect(f.deliveries).toEqual([]); expect(f.document()).toEqual(before);
    });
    it.each(['ordinary', 'callback refresh', 'current alpha refresh'] as const)(`keeps a registered %s field with alpha ${alpha || 'opaque RGB'} exact and undoable`, (refresh) => {
      const f = fixture(alpha), old = f.render();
      if (refresh !== 'ordinary') {
        const palette = structuredClone(f.props.palette) as PixelDocument['palette'];
        if (refresh === 'callback refresh') palette[1].name = 'Revised sibling';
        else palette[2].color = '#34567840';
        f.replacePalette(palette); f.render();
      }
      const before = structuredClone(f.document());
      old.change('#876543');
      const expected = '#876543' + (refresh === 'current alpha refresh' ? '40' : alpha);
      expect(f.deliveries).toEqual([{ index: 2, rgb: '#876543' }]);
      expect(f.document().palette[2]).toEqual({ ...before.palette[2], color: expected });
      expect(f.document().palette.filter((_, index) => index !== 2)).toEqual(before.palette.filter((_, index) => index !== 2));
      expect(f.document().pixelAssets).toEqual(before.pixelAssets); expect(f.undo().palette).toEqual(before.palette);
    });
  }
  it('keeps registered slot-zero RGB editing transparent and undoable', () => {
    const f = fixture('80'); f.props.selectedIndex = 0; const before = structuredClone(f.document()); f.render().change('#123456');
    expect(f.document().palette[0].color).toBe('#12345600'); expect(f.undo().palette).toEqual(before.palette);
  });
  it.each(['pending', 'empty', 'unmount'] as const)('keeps the existing %s refusal', (condition) => {
    const f = fixture('80'), old = f.render();
    if (condition === 'pending') { f.props.actionPending = true; f.render(); }
    else if (condition === 'empty') { f.props.palette = []; f.render(); }
    else f.unmount();
    const before = structuredClone(f.document()); old.change('#876543');
    expect(f.deliveries).toEqual([]); expect(f.document()).toEqual(before);
  });
});
