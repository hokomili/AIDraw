import { createElement, useRef, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PaletteCycle, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPaletteCycleDraft, reviewPaletteCycleDraft } from '../../src/renderer/palette-cycle-draft';
import { planPaletteCycleEdit } from '../../src/common/palette-cycle-edit';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown, dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { callback, dependencies }; return hooks.values[index].callback; },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
const declarations = new Map<string, string>(), fields = new Map<string, string>();
type Field = 'name' | 'fromIndex' | 'toIndex' | 'direction' | 'stepMs';
type Source = { isConnected: boolean; value: string };
const fieldNames = ['name', 'fromIndex', 'toIndex', 'direction', 'stepMs'] as const;
const refs: Record<Field, string> = { name: 'cycleNameSourceRef', fromIndex: 'cycleFromSourceRef', toIndex: 'cycleToSourceRef', direction: 'cycleDirectionSourceRef', stepMs: 'cycleStepSourceRef' };
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  const opening = ts.isJsxSelfClosingElement(node) ? node : ts.isJsxElement(node) ? node.openingElement : undefined;
  if (opening && ['input', 'select'].includes(opening.tagName.getText(parsed))) {
    const attributes = opening.attributes.properties.filter(ts.isJsxAttribute);
    for (const field of fieldNames) if (attributes.some(attribute => attribute.name.getText(parsed) === 'value' && attribute.initializer?.getText(parsed) === `{cycleDraft.${field}}`)) fields.set(field, node.getText(parsed));
  }
  ts.forEachChild(node, visit);
}; visit(panel);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, structuredClone, Error, ...context });
}
function fixture() {
  let document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const frame = sprite.frames[sprite.frameIds[0]], cel = Object.values(sprite.cels)[0], frameId = createId('frame'), celId = createId('cel');
  sprite.frameIds.push(frameId); sprite.frames[frameId] = { ...structuredClone(frame), id: frameId, name: 'Linked frame' }; sprite.cels[celId] = { ...structuredClone(cel), id: celId, frameId, chunks: {}, linkedToCelId: cel.id };
  sprite.tags = [{ id: 'cycle-tag', name: 'Keep', fromFrameId: frame.id, toFrameId: frameId, direction: 'ping-pong', color: '#12345680' }]; sprite.paletteOverrides[frameId] = structuredClone(document.palette);
  const original: PaletteCycle = { id: 'selected-cycle', name: 'Loop', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 };
  document.paletteCycles = [original, { ...original, id: 'sibling-cycle', name: 'Sibling', fromIndex: 4, toIndex: 5, direction: 'reverse', stepMs: 125 }];
  const painted = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Fixture artwork', createdAt: nowIso(), operations: [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: cel.revision }] }); if (painted.document.kind !== 'pixel') throw new Error('Expected pixel artwork'); document = painted.document;
  const cycleSourceRef = { current: { id: 'opening', original: structuredClone(original), paletteEntryIds: document.palette.map(entry => entry.id), pending: false } as any };
  const physical = Object.fromEntries(fieldNames.map(field => [field, { isConnected: true, value: '' }])) as Record<Field, Source>, disposers = new Map<Field, (source: Source | null) => void>();
  const busy = { current: false }, paletteDocumentRef = { current: document }, scope = new AbortController(); let inverse: CanvasTransaction | undefined, pointer: any;
  const apply = vi.fn<(label: string, operations: CanvasOperation[], documentId: string, revision: number) => Promise<boolean>>(async (label, operations, documentId, expectedDocumentRevision) => {
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision, operations }); if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse; return true;
  });
  const context = (): Record<string, any> => ({ document, cycleDraft: pointer?.[0], setCycleDraft: pointer?.[1], cycleDraftRef: pointer?.[2], cycleSourceRef, cycleOpeningId: cycleSourceRef.current?.id,
    paletteMountedRef: { current: true }, paletteActionPendingRef: busy, paletteDocumentRef, paletteAwaitingRevisionRef: { current: undefined }, paletteSelectionScopeRef: { current: scope },
    setPaletteActionPending: (value: boolean) => { busy.current = value; }, setCyclePending: () => undefined, setCycleActionError: vi.fn(), applyTransaction: apply,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) }, planPaletteCycleEdit, reviewPaletteCycleDraft, createPaletteCycleDraft,
  });
  const render = () => {
    for (const dispose of disposers.values()) dispose(null); disposers.clear(); hooks.cursor = 0;
    pointer = evaluate(declarations.get('[cycleDraft, setCycleDraft, cycleDraftRef]')!, { usePointerState });
    const ctx = context(); ctx.cycleFieldLease = declarations.has('cycleFieldLease') ? evaluate(declarations.get('cycleFieldLease')!, ctx) : {};
    for (const ref of Object.values(refs)) ctx[ref] = declarations.has(ref) ? evaluate(declarations.get(ref)!, { useRef }) : { current: undefined };
    ctx.cycleEditorIsCurrent = evaluate(declarations.get('cycleEditorIsCurrent')!, ctx); ctx.updateCycleDraft = evaluate(declarations.get('updateCycleDraft')!, ctx);
    const view = {} as Record<Field, { source: Source; change(value: string, eventSource?: Source, target?: Source): void }>;
    for (const field of fieldNames) {
      const captured = physical[field], element = evaluate(fields.get(field)!, ctx) as ReactElement<any>;
      if (typeof element.props.ref === 'function') { disposers.set(field, element.props.ref); element.props.ref(captured); }
      view[field] = { source: captured, change: (value, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); } };
    }
    return view;
  };
  hooks.cursor = 0; pointer = evaluate(declarations.get('[cycleDraft, setCycleDraft, cycleDraftRef]')!, { usePointerState }); pointer[1](createPaletteCycleDraft(original));
  return { render, apply, document: () => document, values: () => pointer[2].current,
    replace: (field: Field) => { physical[field].isConnected = false; physical[field] = { isConnected: true, value: '' }; }, dispose: (field: Field) => disposers.get(field)?.(null),
    submit: () => { const ctx = context(); ctx.cycleEditorIsCurrent = evaluate(declarations.get('cycleEditorIsCurrent')!, ctx); ctx.closeCycle = evaluate(declarations.get('closeCycle')!, ctx); return evaluate(declarations.get('saveCycle')!, ctx)(); },
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('palette cycle native field source ownership', () => {
  for (const field of fieldNames) {
    const value = field === 'name' ? 'Edited cycle' : field === 'direction' ? 'reverse' : field === 'stepMs' ? '0250' : '2';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal', 'other registered field'] as const)(`refuses retired ${field} %s without replacing current raw values`, retirement => {
      const f = fixture(), old = f.render(); old.stepMs.change('0180');
      if (retirement === 'detached') old[field].source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { old[field === 'name' ? 'stepMs' : 'name'].change(field === 'name' ? '0200' : 'Latest draft'); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose(field);
      const before = f.values(), document = structuredClone(f.document()); old[field].change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : retirement === 'other registered field' ? old[field === 'name' ? 'stepMs' : 'name'].source : undefined);
      expect(f.values()).toBe(before); expect(f.document()).toEqual(document); expect(f.apply).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through Save and Undo/Redo`, async refresh => {
      const f = fixture(), first = f.render(); first.stepMs.change('0180'); if (refresh === 'props refresh') first[field === 'name' ? 'stepMs' : 'name'].change(field === 'name' ? '0200' : 'Latest draft');
      const current = f.render(), before = structuredClone(f.document()), raw = structuredClone(f.values()); current[field].change(value, undefined, { isConnected: true, value: field === 'name' ? 'Wrong target text' : field === 'direction' ? 'forward' : '999' });
      const editedRaw = { ...raw, [field]: value }; expect(f.values()).toEqual(editedRaw); await f.submit(); expect(f.apply).toHaveBeenCalledOnce();
      const expectedCycle = { ...editedRaw, fromIndex: Number(editedRaw.fromIndex), toIndex: Number(editedRaw.toIndex), stepMs: Number(editedRaw.stepMs) }, edited = f.document();
      expect(edited).toEqual({ ...before, paletteCycles: [expectedCycle, before.paletteCycles[1]], revision: before.revision + 1, updatedAt: edited.updatedAt, activity: edited.activity });
      expect(edited.activity.slice(0, -1)).toEqual(before.activity); expect(edited.activity).toHaveLength(before.activity.length + 1); expect(edited.activity.at(-1)).toMatchObject({ actor: HUMAN_ACTOR, label: 'Edit palette cycle', timestamp: edited.updatedAt, status: 'committed', operationCount: 1 });
      const restored = f.undo(); expect(restored.document.paletteCycles).toEqual(before.paletteCycles); expect(restored.document.pixelAssets).toEqual(before.pixelAssets); expect(restored.document.palette).toEqual(before.palette);
      const redone = restored.redo(); expect(redone.paletteCycles).toEqual(edited.paletteCycles); expect(redone.pixelAssets).toEqual(edited.pixelAssets); expect(redone.palette).toEqual(edited.palette);
    });
  }
  for (const field of ['name', 'fromIndex', 'toIndex', 'stepMs'] as const) it(`retains current ${field} incomplete raw text without canonical writes`, async () => {
    const f = fixture(), current = f.render(), before = structuredClone(f.document()), value = field === 'name' ? '' : '-'; current[field].change(value); await f.submit(); expect(f.values()[field]).toBe(value); expect(f.document()).toEqual(before); expect(f.apply).not.toHaveBeenCalled();
  });
});
