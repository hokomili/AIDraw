import type { ReactElement } from 'react';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameRangeTimingDialog } from '../../src/renderer/components/SpriteFrameRangeTimingDialog';
import { captureSpriteFrameRangeTiming, planSpriteFrameRangeTiming, type SpriteFrameRangeTiming } from '../../src/common/sprite-frame-range-timing';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown, dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { callback, dependencies }; return hooks.values[index].callback; },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous && dependencies.every((value, i) => value === previous[i])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type Field = 'from' | 'to' | 'duration';
type Source = { isConnected: boolean; value: string };
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function fixture() {
  let document = createPixelDocument('sprite'); const initial = document.pixelAssets[document.activeAssetId]; if (initial.type !== 'sprite') throw new Error('Expected sprite');
  const frame = initial.frames[initial.frameIds[0]], cel = Object.values(initial.cels)[0];
  for (let index = 1; index < 3; index++) {
    const id = createId('frame'), celId = createId('cel'); initial.frameIds.push(id); initial.frames[id] = { ...structuredClone(frame), id, name: `Frame ${index + 1}` };
    initial.cels[celId] = { ...structuredClone(cel), id: celId, frameId: id, chunks: {}, ...(index === 1 ? { linkedToCelId: cel.id } : {}) };
  }
  initial.tags = [{ id: 'range-tag', name: 'Range', fromFrameId: initial.frameIds[0], toFrameId: initial.frameIds[2], direction: 'ping-pong', color: '#12345680' }]; initial.paletteOverrides[initial.frameIds[1]] = structuredClone(document.palette);
  const painted = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Fixture artwork', createdAt: nowIso(), operations: [{ kind: 'pixel.cel.set', spriteId: initial.id, celId: cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: cel.revision }] }); if (painted.document.kind !== 'pixel') throw new Error('Expected pixel artwork'); document = painted.document;
  const sprite = () => document.pixelAssets[initial.id] as PixelSprite, draft = captureSpriteFrameRangeTiming(sprite());
  const physical: Record<Field, Source> = { from: { isConnected: true, value: '' }, to: { isConnected: true, value: '' }, duration: { isConnected: true, value: '' } }, disposers = new Map<Field, (source: Source | null) => void>(); let inverse: CanvasTransaction | undefined, returnFocusRef: { current: HTMLElement | null } = { current: null };
  const onSubmit = vi.fn<(values: SpriteFrameRangeTiming) => Promise<boolean>>(async values => {
    const plan = planSpriteFrameRangeTiming(document, draft, values); if (!plan.operation) return true;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Frame timing', createdAt: nowIso(), expectedDocumentRevision: plan.expectedDocumentRevision, operations: [plan.operation] }); if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse; return true;
  });
  const render = () => {
    for (const dispose of disposers.values()) dispose(null); disposers.clear(); hooks.cursor = 0;
    const elements = descendants(SpriteFrameRangeTimingDialog({ sprite: sprite(), draft, initial: { fromIndex: 0, toIndex: 2, durationMs: frame.durationMs }, onSubmit, onClose: () => undefined, returnFocusRef })), inputs = elements.filter(element => element.type === 'input');
    const view = {} as Record<Field, { source: Source; change(value: string, eventSource?: Source, target?: Source): void }>;
    for (const [index, field] of (['from', 'to', 'duration'] as const).entries()) {
      const captured = physical[field], element = inputs[index]; if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, change: (value, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); } };
    }
    return { ...view, submit: async () => { elements.find(element => element.type === 'form')!.props.onSubmit({ preventDefault: () => undefined }); await flush(); } };
  };
  return { render, onSubmit, sprite, document: () => document, values: () => hooks.values[1].current,
    refresh: () => { returnFocusRef = { current: null }; }, replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '' }; }, dispose: (field: Field) => disposers.get(field)?.(null),
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('frame range timing native field source ownership', () => {
  for (const field of ['from', 'to', 'duration'] as const) {
    const value = field === 'duration' ? '175' : '2';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal', 'other registered field'] as const)(`refuses retired ${field} %s without replacing current raw values`, retirement => {
      const f = fixture(), old = f.render(); old.duration.change('125');
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { old[field].change(field === 'duration' ? '225' : '3'); f.refresh(); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const before = f.values(), document = structuredClone(f.document()); old[field].change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : retirement === 'other registered field' ? old[field === 'from' ? 'to' : 'from'].source : undefined);
      expect(f.values()).toBe(before); expect(f.document()).toEqual(document); expect(f.onSubmit).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through compact timing and Undo/Redo`, async refresh => {
      const f = fixture(), first = f.render(); first.duration.change('125'); if (refresh === 'props refresh') { first[field === 'from' ? 'to' : 'from'].change('2'); f.refresh(); }
      const current = f.render(), before = structuredClone(f.document()), raw = structuredClone(f.values()); current[field].change(value, undefined, { isConnected: true, value: '999' }); const editedRaw = { ...raw, [field]: value }; expect(f.values()).toEqual(editedRaw); await current.submit();
      const expected = { fromIndex: Number(editedRaw.from) - 1, toIndex: Number(editedRaw.to) - 1, durationMs: Number(editedRaw.duration) }; expect(f.onSubmit).toHaveBeenCalledExactlyOnceWith(expected);
      const original = before.pixelAssets[before.activeAssetId] as PixelSprite, edited = f.sprite(), frames = Object.fromEntries(original.frameIds.map((id, index) => [id, index >= expected.fromIndex && index <= expected.toIndex ? { ...original.frames[id], durationMs: expected.durationMs, revision: original.frames[id].revision + 1, updatedAt: edited.frames[id].updatedAt } : original.frames[id]]));
      expect(edited).toEqual({ ...original, frames, revision: original.revision + 1, updatedAt: edited.updatedAt }); expect(f.document().palette).toEqual(before.palette);
      const restored = f.undo(), restoredSprite = restored.document.pixelAssets[before.activeAssetId] as PixelSprite; expect(restoredSprite.frameIds.map(id => restoredSprite.frames[id].durationMs)).toEqual(original.frameIds.map(id => original.frames[id].durationMs)); expect(restoredSprite.cels).toEqual(original.cels);
      const redoSprite = restored.redo().pixelAssets[before.activeAssetId] as PixelSprite; expect(redoSprite.frameIds.map(id => redoSprite.frames[id].durationMs)).toEqual(edited.frameIds.map(id => edited.frames[id].durationMs)); expect(redoSprite.cels).toEqual(edited.cels);
    });
    it(`retains current ${field} incomplete raw text without canonical writes`, async () => {
      const f = fixture(), current = f.render(), before = structuredClone(f.document()); current[field].change('-'); await current.submit(); expect(f.values()[field]).toBe('-'); expect(f.document()).toEqual(before); expect(f.onSubmit).not.toHaveBeenCalled();
    });
  }
});
