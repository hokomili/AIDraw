import { type ReactElement } from 'react';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFramePropertiesDialog } from '../../src/renderer/components/SpriteFramePropertiesDialog';
import { planSpriteFrameProperties, type SpriteFrameProperties } from '../../src/common/sprite-frame-properties';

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
type Field = 'name' | 'duration';
type Source = { isConnected: boolean; value: string };
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function fixture() {
  let document = createPixelDocument('sprite'); const initial = document.pixelAssets[document.activeAssetId]; if (initial.type !== 'sprite') throw new Error('Expected sprite');
  const frameId = initial.frameIds[0], frame = initial.frames[frameId], second = createId('frame'); initial.frames[second] = { ...structuredClone(frame), id: second, name: 'Sibling' }; initial.frameIds.push(second);
  const draft = { frameId, frameRevision: frame.revision, durationMs: frame.durationMs, name: frame.name };
  const physical: Record<Field, Source> = { name: { isConnected: true, value: '' }, duration: { isConnected: true, value: '' } }, disposers = new Map<Field, (source: Source | null) => void>(); let inverse: CanvasTransaction | undefined, frameNumber = 1;
  const sprite = () => document.pixelAssets[initial.id] as PixelSprite;
  const onSubmit = vi.fn<(values: SpriteFrameProperties) => Promise<boolean>>(async values => {
    const plan = planSpriteFrameProperties(document, initial.id, draft, values); if (!plan.operation) return true;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Frame properties', createdAt: nowIso(), expectedDocumentRevision: plan.expectedDocumentRevision, operations: [plan.operation] });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse; return true;
  });
  const render = () => {
    for (const dispose of disposers.values()) dispose(null); disposers.clear(); hooks.cursor = 0;
    const elements = descendants(SpriteFramePropertiesDialog({ frame: sprite().frames[frameId], initial: draft, frameNumber, onSubmit, onClose: () => undefined })), inputs = elements.filter(element => element.type === 'input');
    const view = {} as Record<Field, { source: Source; change(value: string, eventSource?: Source, target?: Source): void }>;
    for (const [index, field] of (['name', 'duration'] as const).entries()) {
      const captured = physical[field], element = inputs[index];
      if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, change: (value, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); } };
    }
    return { ...view, submit: async () => { elements.find(element => element.type === 'form')!.props.onSubmit({ preventDefault: () => undefined }); await flush(); } };
  };
  return { render, onSubmit, sprite, frameId, document: () => document, values: () => hooks.values[1].current,
    refresh: () => { frameNumber += 1; }, replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '' }; }, dispose: (field: Field) => disposers.get(field)?.(null),
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('frame properties native field source ownership', () => {
  for (const field of ['name', 'duration'] as const) {
    const value = field === 'name' ? 'Renamed' : '175';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal', 'other registered field'] as const)(`refuses retired ${field} %s without replacing current raw values`, retirement => {
      const f = fixture(), old = f.render();
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { old[field].change(field === 'name' ? 'Latest draft' : '225'); f.refresh(); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const before = f.values(), document = structuredClone(f.document()); old[field].change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : retirement === 'other registered field' ? old[field === 'name' ? 'duration' : 'name'].source : undefined);
      expect(f.values()).toBe(before); expect(f.document()).toEqual(document); expect(f.onSubmit).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through confirmed metadata and Undo/Redo`, async refresh => {
      const f = fixture(), first = f.render();
      if (refresh === 'props refresh') { first[field === 'name' ? 'duration' : 'name'].change(field === 'name' ? '250' : 'Staged name'); f.refresh(); }
      const current = f.render(), before = structuredClone(f.document()), raw = structuredClone(f.values()); current[field].change(value, undefined, { isConnected: true, value: field === 'name' ? 'Wrong target name' : '999' }); expect(f.values()).toEqual({ ...raw, [field]: value }); await current.submit();
      const expected = { name: field === 'name' ? value : raw.name, durationMs: Number(field === 'duration' ? value : raw.duration) }; expect(f.onSubmit).toHaveBeenCalledExactlyOnceWith(expected);
      const original = before.pixelAssets[before.activeAssetId] as PixelSprite, edited = f.sprite(), oldFrame = original.frames[f.frameId], editedFrame = edited.frames[f.frameId];
      expect(editedFrame).toEqual({ ...oldFrame, ...expected, revision: oldFrame.revision + 1, updatedAt: editedFrame.updatedAt }); expect(edited).toEqual({ ...original, frames: { ...original.frames, [f.frameId]: editedFrame }, revision: original.revision + 1, updatedAt: edited.updatedAt }); expect(f.document().palette).toEqual(before.palette);
      const restored = f.undo(), restoredFrame = (restored.document.pixelAssets[before.activeAssetId] as PixelSprite).frames[f.frameId]; expect(restoredFrame).toEqual({ ...oldFrame, revision: restoredFrame.revision, updatedAt: restoredFrame.updatedAt });
      const redoFrame = (restored.redo().pixelAssets[before.activeAssetId] as PixelSprite).frames[f.frameId]; expect(redoFrame).toEqual({ ...editedFrame, revision: redoFrame.revision, updatedAt: redoFrame.updatedAt });
    });
    it(`retains current ${field} invalid raw text without canonical writes`, async () => {
      const f = fixture(), current = f.render(), before = structuredClone(f.document()), value = field === 'name' ? '' : '-'; current[field].change(value); await current.submit(); expect(f.values()[field]).toBe(value); expect(f.document()).toEqual(before); expect(f.onSubmit).not.toHaveBeenCalled();
    });
  }
});
