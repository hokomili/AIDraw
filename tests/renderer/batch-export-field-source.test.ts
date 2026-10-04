import { createElement, useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous && previous.deps.length === deps.length && deps.every((value, position) => Object.is(value, previous.deps[position]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'BatchExportDialog')!;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type Field = 'format' | 'scale' | 'tag';
type Source = { isConnected: boolean; value: string };
const labels: Record<Field, string> = { format: 'Format', scale: 'Pixel presentation scale', tag: 'Shared pixel-animation tag (optional)' };
async function flush() { for (let index = 0; index < 8; index++) await Promise.resolve(); }
function fixture() {
  const batchExportDocuments = vi.fn<(format: string, options: { scale: number; animationTagName?: string }) => Promise<{ cancelled: boolean; items: [] }>>(async () => ({ cancelled: true, items: [] })), onClose = vi.fn(), props = { documentCount: 2, onClose };
  const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, EditorDialog: 'dialog', BatchResultDialog: 'result', Download: 'icon', window: { aidraw: { batchExportDocuments } } });
  const physical = Object.fromEntries(Object.keys(labels).map(field => [field, { isConnected: true, value: '' }])) as Record<Field, Source>, disposers = new Map<Field, (source: Source | null) => void>();
  const render = () => {
    for (const dispose of disposers.values()) dispose(null); disposers.clear(); hooks.cursor = 0; const elements = descendants(panel(props)), view = {} as Record<Field, { source: Source; value: string | number; change(value: string, eventSource?: Source, target?: Source): void; release(): void }>;
    for (const field of Object.keys(labels) as Field[]) {
      const label = elements.find(element => element.type === 'label' && descendants(element).some(child => child.type === 'span' && child.props.children === labels[field])); if (!label) continue;
      const element = descendants(label).find(element => element.type === 'input' || element.type === 'select')!, captured = physical[field]; if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, value: element.props.value, change: (value, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); }, release: () => element.props.ref?.(null) };
    }
    return { ...view, run: async () => { elements.find(element => element.type === 'button' && element.props.className === 'primary-modal-button')!.props.onClick(); await flush(); } };
  };
  render().format.change('sprite-sheet'); render().tag.change('  Walk  ');
  return { render, props, batchExportDocuments, onClose, replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '' }; }, dispose: (field: Field) => disposers.get(field)?.(null) };
}

describe('batch export native setting source ownership', () => {
  for (const field of ['format', 'scale', 'tag'] as const) {
    const value = field === 'format' ? 'apng' : field === 'scale' ? '4' : '  Run  ';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired ${field} %s before settings or export changes`, retirement => {
      const f = fixture(), old = f.render();
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { f.props.documentCount = 3; f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const writes = hooks.writes; old[field].change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined); expect(hooks.writes).toBe(writes); expect(f.batchExportDocuments).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
      const current = f.render(); expect([current.format.value, current.scale.value, current.tag.value]).toEqual(['sprite-sheet', 1, '  Walk  ']);
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through cancelled export`, async refresh => {
      const f = fixture(), first = f.render(); if (refresh === 'props refresh') f.props.documentCount = 3; const current = f.render(); first[field].release();
      current[field].change(value, undefined, { isConnected: true, value: field === 'format' ? 'png' : field === 'scale' ? '16' : 'Wrong target tag' }); await current.run();
      expect(f.batchExportDocuments).toHaveBeenCalledExactlyOnceWith(field === 'format' ? 'apng' : 'sprite-sheet', { scale: field === 'scale' ? 4 : 1, animationTagName: field === 'tag' ? 'Run' : 'Walk' }); expect(f.onClose).not.toHaveBeenCalled();
      const restored = f.render(); expect([restored.format.value, restored.scale.value, restored.tag.value]).toEqual([field === 'format' ? 'apng' : 'sprite-sheet', field === 'scale' ? 4 : 1, field === 'tag' ? '  Run  ' : '  Walk  ']);
    });
  }
  it('retires hidden animation-tag value after a static format replaces its control', () => {
    const f = fixture(), old = f.render(); old.format.change('png'); f.render(); const writes = hooks.writes; old.tag.change('Queued hidden tag'); expect(hooks.writes).toBe(writes); expect(f.batchExportDocuments).not.toHaveBeenCalled();
  });
  it('retains current whitespace tag while omitting its animation filter', async () => {
    const f = fixture(), current = f.render(); current.tag.change(' \t '); await current.run(); expect(f.batchExportDocuments).toHaveBeenCalledExactlyOnceWith('sprite-sheet', { scale: 1, animationTagName: undefined }); expect(f.render().tag.value).toBe(' \t ');
  });
});
