import { createElement, useState, useRef, useLayoutEffect, useMemo, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpriteSheetSliceOptions } from '../../src/common/sprite-sheet';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { prepareSpriteSheetDraft } from '../../src/renderer/sprite-sheet-draft';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback, useMemo: (factory: () => unknown) => factory(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
const nativeCleanups: (() => void)[] = [];
afterEach(() => { nativeCleanups.splice(0).forEach(cleanup => cleanup()); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'SpriteSheetImportDialog')!;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const labels = { frameWidth: 'Frame width', frameHeight: 'Frame height', marginX: 'Margin X', marginY: 'Margin Y', spacingX: 'Spacing X', spacingY: 'Spacing Y', frameCount: 'Frame count', order: 'Read order', durationMs: 'Frame duration', trimTransparent: 'Trim shared transparent border', skipEmpty: 'Skip empty cells' } as const;
type Field = keyof typeof labels;
type Source = { isConnected: boolean; value: string; checked: boolean };
type Control = { source: Source; value: string; checked: boolean; change(value: string | boolean, eventSource?: Source, target?: Source): void; release(): void };
const fields = Object.keys(labels) as Field[];
const defaults: SpriteSheetSliceOptions = { frameWidth: 16, frameHeight: 16, marginX: 0, marginY: 0, spacingX: 0, spacingY: 0, frameCount: undefined, order: 'rows', durationMs: 100, trimTransparent: false, skipEmpty: false };
const rawDefaults = ['16', '16', '0', '0', '0', '0', '', 'rows', '100', false, false];
const edits: Record<Field, string | boolean> = { frameWidth: '008', frameHeight: '008', marginX: '001', marginY: '001', spacingX: '002', spacingY: '002', frameCount: '003', order: 'columns', durationMs: '00125', trimTransparent: true, skipEmpty: true };
async function flush() { for (let index = 0; index < 8; index++) await Promise.resolve(); }
const rawValues = (view: Record<Field, Control>) => fields.map(field => field === 'trimTransparent' || field === 'skipEmpty' ? view[field].checked : view[field].value);
function fixture() {
  const selection = { id: 'sheet-one', name: 'Sheet', width: 64, height: 32, previewDataUrl: 'data:image/png;base64,fixture', suggestedFrameWidth: 16, suggestedFrameHeight: 16, expiresAt: '2030-01-01T00:00:00.000Z' }, onClose = vi.fn(), notify = vi.fn(), props = { selection, onClose };
  const importSpriteSheet = vi.fn<(id: string, options: SpriteSheetSliceOptions) => Promise<{ imported: boolean; cancelled: boolean; warnings: string[] }>>(async () => ({ imported: false, cancelled: true, warnings: [] }));
  const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, useMemo, usePointerState, prepareSpriteSheetDraft, ModalShell: 'dialog', useEditorStore: (select: (state: { notify: typeof notify }) => unknown) => select({ notify }), window: { aidraw: { importSpriteSheet } } });
  const physical = Object.fromEntries(fields.map(field => [field, { isConnected: true, value: '', checked: false }])) as Record<Field, Source>, disposers = new Map<Field, (source: Source | null) => void>();
  nativeCleanups.push(() => { for (const dispose of disposers.values()) dispose(null); disposers.clear(); });
  const render = () => {
    for (const dispose of disposers.values()) dispose(null); disposers.clear(); hooks.cursor = 0; const elements = descendants(panel(props)), view = {} as Record<Field, Control>;
    for (const field of fields) {
      const label = elements.find(element => element.type === 'label' && descendants(element).some(child => (child.type === 'span' || child.type === 'strong') && child.props.children === labels[field]));
      const element = descendants(label).find(element => element.type === 'input' || element.type === 'select')!, captured = physical[field]; if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, value: element.props.value, checked: element.props.checked, change: (value, eventSource = captured, target = eventSource) => { if (typeof value === 'boolean') eventSource.checked = value; else eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); }, release: () => element.props.ref?.(null) };
    }
    return { ...view, submit: async () => { elements.find(element => element.type === 'form')!.props.onSubmit({ preventDefault: vi.fn() }); await flush(); }, error: elements.find(element => element.props.role === 'alert')?.props.children, rectangles: elements.filter(element => element.type === 'rect').map(element => [element.props.x, element.props.y, element.props.width, element.props.height]) };
  };
  return { render, props, importSpriteSheet, onClose, notify, replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '', checked: false }; }, dispose: (field: Field) => disposers.get(field)?.(null) };
}

describe('sprite sheet native slice field source ownership', () => {
  for (const field of fields) {
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired ${field} %s before slice settings or import changes`, retirement => {
      const f = fixture(), old = f.render();
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { f.props.selection = { ...f.props.selection, name: 'Refreshed Sheet' }; f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const writes = hooks.writes; old[field].change(edits[field], retirement === 'unregistered' ? { isConnected: true, value: '', checked: false } : undefined); expect(hooks.writes).toBe(writes); expect(f.importSpriteSheet).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
      expect(rawValues(f.render())).toEqual(rawDefaults);
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through cancelled import`, async refresh => {
      const f = fixture(), first = f.render(); if (refresh === 'props refresh') f.props.selection = { ...f.props.selection, name: 'Refreshed Sheet' }; const current = f.render(); first[field].release();
      current[field].change(edits[field], undefined, { isConnected: true, value: field === 'order' ? 'rows' : '7', checked: false }); await current.submit();
      const normalized = typeof edits[field] === 'boolean' || field === 'order' ? edits[field] : Number(edits[field]); expect(f.importSpriteSheet).toHaveBeenCalledExactlyOnceWith('sheet-one', { ...defaults, [field]: normalized }); expect(f.onClose).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
      expect(rawValues(f.render())).toEqual(rawDefaults.map((value, index) => fields[index] === field ? edits[field] : value));
    });
  }
  it('retains current required empty dimension without importing', async () => {
    const f = fixture(), current = f.render(); current.frameWidth.change(''); await current.submit(); const invalid = f.render(); expect(invalid.frameWidth.value).toBe(''); expect(invalid.error).toMatch(/Frame width.*required/i); expect(f.importSpriteSheet).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });
  it('clears current optional count to all cells while retaining its empty raw draft', async () => {
    const f = fixture(); f.render().frameCount.change('003'); const current = f.render(); current.frameCount.change(''); await current.submit(); expect(f.importSpriteSheet).toHaveBeenCalledExactlyOnceWith('sheet-one', defaults); const restored = f.render(); expect(restored.frameCount.value).toBe(''); expect(restored.rectangles).toHaveLength(8);
  });
});
