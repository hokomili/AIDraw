
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TileMapObject } from '@aidraw/core';
import { TileMapObjectInspector } from '../../src/renderer/components/TileMapObjectInspector';

const deletionFocus = vi.hoisted(() => ({ inputs: undefined as any, prepared: [] as any[] }));
vi.mock('../../src/renderer/use-property-deletion-focus', () => ({ usePropertyDeletionFocus: (...inputs: any[]) => {
  deletionFocus.inputs = inputs;
  return (key: string, properties: TileMapObject['properties'], button?: HTMLButtonElement) => { if (!button) return; const completion = Object.assign(vi.fn(), { dispose: vi.fn() }); deletionFocus.prepared.push({ key, properties, button, completion }); return completion; };
} }));
const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; deletionFocus.inputs = undefined; deletionFocus.prepared = []; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };
function fixture(disabled = false) {
  const object: TileMapObject = { id: 'door', type: 'tile', gid: 0xa000_0011, x: 12.5, y: 31, width: 24, height: 32, rotation: 15, name: 'Door', className: 'portal', properties: { target: 'north' } };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onReplace = vi.fn<(object: TileMapObject, label: string) => Promise<boolean>>(() => new Promise<boolean>((done, fail) => { resolve = done; reject = fail; })); const onInvalid = vi.fn();
  let current = object; let currentCommit = onReplace;
  const render = () => { hooks.cursor = 0; return descendants(TileMapObjectInspector({ object: current, identity: 'Actors · tile 0 · D+H', disabled, onReplace: currentCommit, onInvalid })); };
  const field = (label: string) => render().find((element) => element.props['aria-label'] === label)!.props;
  const button = (text: string) => render().find((element) => element.type === 'button' && element.props.children === text)!.props;
  return { object, field, button, onReplace, onInvalid, setDisabled: (value: boolean) => { disabled = value; render(); }, propertyRow: (key: string) => render().find((element) => element.props.className === 'tile-object-property-main' && element.props.children[0].props.children === key)!.props, setSource: (next: TileMapObject, commit = onReplace) => { current = next; currentCommit = commit; }, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}
describe('tile-object edit confirmation', () => {
  it.each(['confirmed', 'refused', 'uncertain'])('binds property deletion focus to the native source and %s settlement', async (outcome) => {
    const f = fixture(); const button = {} as HTMLButtonElement; f.field('Delete tile object property target').onClick({ currentTarget: button }); expect(deletionFocus.prepared).toHaveLength(1);
    const prepared = deletionFocus.prepared[0]; expect(prepared.key).toBe('target'); expect(prepared.properties).toEqual({}); expect(prepared.button).toBe(button);
    if (outcome === 'uncertain') f.reject(); else f.resolve(outcome === 'confirmed'); await flush(); expect(prepared.completion).toHaveBeenCalledTimes(outcome === 'confirmed' ? 1 : 0); expect(prepared.completion.dispose).toHaveBeenCalledOnce(); expect(f.onReplace).toHaveBeenCalledOnce();
  });

  it('retains pending property rows and keeps saved Edit and Delete callbacks inert', async () => {
    const f = fixture(); const edit = f.propertyRow('target'), remove = f.field('Delete tile object property target'); f.field('Tile object property name').onChange({ target: { value: 'later' } }); remove.onClick({ currentTarget: {} });
    for (const row of [f.propertyRow('target'), f.field('Delete tile object property target')]) { expect(row.disabled).toBe(false); expect(row['aria-disabled']).toBe(true); }
    const writes = hooks.writes; edit.onClick(); remove.onClick({ currentTarget: {} }); expect(hooks.writes).toBe(writes); expect(f.onReplace).toHaveBeenCalledOnce(); expect(f.field('Tile object property name').value).toBe('later'); f.resolve(false); await flush();
  });

  it('disposes native deletion focus after unmount without confirming it', async () => {
    const f = fixture(); f.field('Delete tile object property target').onClick({ currentTarget: {} }); expect(deletionFocus.prepared).toHaveLength(1); const focus = deletionFocus.prepared[0].completion;
    hooks.cleanups.forEach(cleanup => cleanup()); const writes = hooks.writes; f.resolve(true); await flush(); expect(focus).not.toHaveBeenCalled(); expect(focus.dispose).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });

  it('invalidates deletion ownership when local field or property drafts change and reset', () => {
    const f = fixture(); f.button('Set'); expect(deletionFocus.inputs).toBeDefined(); const draft = deletionFocus.inputs[5]; expect(draft.current.version).toBe(0);
    f.field('Tile object X').onChange({ target: { value: '20' } }); f.button('Reset tile object fields').onClick(); expect(draft.current.version).toBe(2);
    f.field('Tile object property name').onChange({ target: { value: 'later' } }); f.field('Tile object property type').onChange({ target: { value: 'number' } }); f.field('Tile object property value').onChange({ target: { value: '03.5' } }); f.button('Reset property draft').onClick(); expect(draft.current.version).toBe(6); expect(f.field('Tile object property type').value).toBe('number');
  });

  it.each(['refused', 'uncertain'])('retains pending property Set and Reset keyboard stops through %s settlement', async (outcome) => {
    const f = fixture(); f.field('Tile object property name').onChange({ target: { value: '  cost  ' } }); f.field('Tile object property type').onChange({ target: { value: 'number' } }); f.field('Tile object property value').onChange({ target: { value: '03.5' } });
    const set = f.button('Set'), reset = f.button('Reset property draft'); set.onClick(); const writes = hooks.writes; set.onClick(); reset.onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).toHaveBeenCalledOnce();
    for (const label of ['Set', 'Reset property draft']) { const pending = f.button(label); expect(pending.disabled).toBe(false); expect(pending['aria-disabled']).toBe(true); }
    if (outcome === 'uncertain') f.reject(); else f.resolve(false); await flush(); expect(f.field('Tile object property name').value).toBe('  cost  '); expect(f.field('Tile object property value').value).toBe('03.5'); expect(f.button('Set')['aria-disabled']).toBe(false); expect(f.onReplace).toHaveBeenCalledOnce();
  });

  it('retains confirmed blank Set and Reset stops and makes saved actions inert', async () => {
    const f = fixture(); const set = f.button('Set'); f.field('Tile object property name').onChange({ target: { value: 'cost' } }); f.field('Tile object property value').onChange({ target: { value: '3' } }); set.onClick();
    const reset = f.button('Reset property draft'); f.resolve(true); await flush(); const writes = hooks.writes; set.onClick(); reset.onClick(); f.button('Set').onClick(); f.button('Reset property draft').onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).toHaveBeenCalledOnce(); expect(f.onInvalid).not.toHaveBeenCalled();
    for (const label of ['Set', 'Reset property draft']) { expect(f.button(label).disabled).toBe(false); expect(f.button(label)['aria-disabled']).toBe(true); }
  });

  it('retains cleared property Reset and preserves the latest type without repeated writes', () => {
    const f = fixture(); f.field('Tile object property name').onChange({ target: { value: 'cost' } }); const reset = f.button('Reset property draft'); f.field('Tile object property type').onChange({ target: { value: 'number' } }); reset.onClick();
    expect(f.field('Tile object property type').value).toBe('number'); expect(f.field('Tile object property name').value).toBe(''); expect(f.button('Reset property draft').disabled).toBe(false); expect(f.button('Reset property draft')['aria-disabled']).toBe(true);
    const writes = hooks.writes; reset.onClick(); f.button('Reset property draft').onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).not.toHaveBeenCalled();
  });

  it('keeps initially blank property actions reachable and inert', () => {
    const f = fixture(); const writes = hooks.writes; for (const label of ['Set', 'Reset property draft']) { const button = f.button(label); expect(button.disabled).toBe(false); expect(button['aria-disabled']).toBe(true); button.onClick(); }
    expect(hooks.writes).toBe(writes); expect(f.onInvalid).not.toHaveBeenCalled(); expect(f.onReplace).not.toHaveBeenCalled();
  });

  it('guards a blank key against the latest committed property source while retaining the old draft', () => {
    const f = fixture(); f.setSource({ ...f.object, properties: { '': 'old', target: 'north' } }); f.propertyRow('').onClick(); const set = f.button('Set'); f.field('Tile object property value').onChange({ target: { value: 'new' } });
    f.setSource({ ...f.object, properties: { target: 'south' } }); expect(f.button('Set')['aria-disabled']).toBe(true); set.onClick(); expect(f.onReplace).not.toHaveBeenCalled(); expect(f.onInvalid).not.toHaveBeenCalled(); expect(f.field('Tile object property value').value).toBe('new');
  });

  it.each(['refused', 'uncertain'])('retains pending field action keyboard stops through %s settlement', async (outcome) => {
    const f = fixture(); f.field('Tile object X').onChange({ target: { value: '14.25' } });
    const apply = f.button('Apply tile object fields'); const reset = f.button('Reset tile object fields'); apply.onClick();
    const writes = hooks.writes; apply.onClick(); reset.onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).toHaveBeenCalledOnce();
    for (const label of ['Apply tile object fields', 'Reset tile object fields']) { const pending = f.button(label); expect(pending.disabled).toBe(false); expect(pending['aria-disabled']).toBe(true); }
    expect(f.field('Tile object X').readOnly).toBe(true);
    if (outcome === 'uncertain') f.reject(); else f.resolve(false); await flush();
    expect(f.field('Tile object X').value).toBe('14.25'); expect(f.button('Apply tile object fields')['aria-disabled']).toBe(false); expect(f.onReplace).toHaveBeenCalledOnce();
  });

  it('retains the cleared Reset stop and makes repeated activation inert', () => {
    const f = fixture(); f.field('Tile object X').onChange({ target: { value: '14.25' } }); const reset = f.button('Reset tile object fields'); reset.onClick();
    const cleared = f.button('Reset tile object fields'); expect(cleared.disabled).toBe(false); expect(cleared['aria-disabled']).toBe(true); expect(f.field('Tile object X').value).toBe('12.5');
    const writes = hooks.writes; reset.onClick(); cleared.onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).not.toHaveBeenCalled();
  });

  it('keeps an initially unused Reset stop reachable without a draft or presentation writes', () => {
    const f = fixture(); const reset = f.button('Reset tile object fields'); expect(reset.disabled).toBe(false); expect(reset['aria-disabled']).toBe(true);
    const writes = hooks.writes; reset.onClick(); f.button('Apply tile object fields').onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).not.toHaveBeenCalled();
  });

  it('preserves native protection on both field actions and retires old callbacks', () => {
    const f = fixture(); f.field('Tile object X').onChange({ target: { value: '14.25' } }); const reset = f.button('Reset tile object fields'); const apply = f.button('Apply tile object fields');
    f.setDisabled(true); for (const label of ['Apply tile object fields', 'Reset tile object fields']) expect(f.button(label).disabled).toBe(true);
    const writes = hooks.writes; reset.onClick(); apply.onClick(); expect(hooks.writes).toBe(writes); expect(f.onReplace).not.toHaveBeenCalled();
  });

  it.each(['X', 'Y', 'width', 'height', 'clockwise rotation', 'name', 'class', 'property name', 'property value', 'property type', 'boolean value', 'apply fields', 'reset fields', 'set property', 'reset property', 'edit property', 'delete property'])('keeps retained %s actions inert after committed protection and preserves drafts for explicit resumption', (action) => {
    const f = fixture(); f.field('Tile object X').onChange({ target: { value: '14.25' } });
    f.field('Tile object property name').onChange({ target: { value: 'cost' } }); f.field('Tile object property type').onChange({ target: { value: action === 'boolean value' ? 'boolean' : 'number' } });
    f.field('Tile object property value').onChange({ target: { value: action === 'boolean value' ? 'false' : '03.5' } });
    const labels: Record<string, string> = { 'apply fields': 'Apply tile object fields', 'reset fields': 'Reset tile object fields', 'set property': 'Set', 'reset property': 'Reset property draft' };
    const control = action === 'edit property' ? f.propertyRow('target') : action === 'delete property' ? f.field('Delete tile object property target') : action in labels ? f.button(labels[action]) : f.field(action === 'boolean value' ? 'Tile object property value' : `Tile object ${action}`);
    f.setDisabled(true); const writes = hooks.writes;
    if (action in labels || action === 'edit property' || action === 'delete property') control.onClick();
    else control.onChange({ target: { value: action === 'property type' ? 'boolean' : action === 'boolean value' ? 'true' : '99' } });
    expect(hooks.writes).toBe(writes); expect(f.onReplace).not.toHaveBeenCalled(); expect(f.onInvalid).not.toHaveBeenCalled();
    expect(f.field('Tile object X').value).toBe('14.25'); expect(f.field('Tile object property name').value).toBe('cost'); expect(f.field('Tile object property type').value).toBe(action === 'boolean value' ? 'boolean' : 'number'); expect(f.field('Tile object property value').value).toBe(action === 'boolean value' ? 'false' : '03.5');
    expect(f.field('Tile object X').disabled).toBe(true); expect(f.button('Set').disabled).toBe(true);
    f.setDisabled(false); f.button('Apply tile object fields').onClick(); expect(f.onReplace).toHaveBeenCalledExactlyOnceWith({ ...f.object, x: 14.25 }, 'Edit tile object');
  });

  it.each(['fields', 'property'])('allows already dispatched %s work to settle while protected', async (kind) => {
    const f = fixture();
    if (kind === 'fields') { f.field('Tile object X').onChange({ target: { value: '14.25' } }); f.button('Apply tile object fields').onClick(); }
    else { f.field('Tile object property name').onChange({ target: { value: 'cost' } }); f.field('Tile object property value').onChange({ target: { value: 'literal' } }); f.button('Set').onClick(); }
    f.setDisabled(true); f.resolve(true); await flush(); expect(f.onReplace).toHaveBeenCalledOnce(); expect(f.onInvalid).not.toHaveBeenCalled();
    if (kind === 'fields') expect(f.field('Tile object X').value).toBe(String(f.object.x)); else expect(f.field('Tile object property name').value).toBe('');
    expect(f.field('Tile object X').disabled).toBe(true); expect(f.field('Tile object X').readOnly).toBe(false);
  });

  it('retains exact typed property text through pending and refusal, clearing only confirmed Set', async () => {
    const f = fixture(); f.field('Tile object property name').onChange({ target: { value: '  cost  ' } }); f.field('Tile object property type').onChange({ target: { value: 'number' } }); f.field('Tile object property value').onChange({ target: { value: '03.5' } });
    f.button('Set').onClick(); expect(f.field('Tile object property name').value).toBe('  cost  '); expect(f.field('Tile object property value').value).toBe('03.5');
    expect(f.onReplace.mock.calls[0][0]).toEqual({ ...f.object, properties: { target: 'north', cost: 3.5 } });
    f.resolve(false); await flush(); expect(f.field('Tile object property value').value).toBe('03.5'); expect(f.onInvalid).toHaveBeenCalledWith(expect.stringMatching(/not applied/i));
    f.button('Set').onClick(); f.resolve(true); await flush(); expect(f.field('Tile object property name').value).toBe(''); expect(f.field('Tile object property value').value).toBe('');
  });

  it('reads current pre-repaint drafts and serializes geometry, Set and Delete', async () => {
    const f = fixture(); const apply = f.button('Apply tile object fields'); const remove = f.field('Delete tile object property target');
    f.field('Tile object X').onChange({ target: { value: '14.25' } }); f.field('Tile object name').onChange({ target: { value: 'Gate' } }); apply.onClick(); apply.onClick(); remove.onClick();
    expect(f.onReplace).toHaveBeenCalledExactlyOnceWith({ ...f.object, x: 14.25, name: 'Gate' }, 'Edit tile object');
    f.field('Tile object X').onChange({ target: { value: '99' } }); expect(f.field('Tile object X').value).toBe('14.25');
    f.resolve(true); await flush();
  });

  it('preserves unrelated drafts on property deletion and contains uncertain completion', async () => {
    const f = fixture(); f.field('Tile object property name').onChange({ target: { value: 'later' } }); f.field('Tile object property value').onChange({ target: { value: 'unfinished' } });
    f.field('Delete tile object property target').onClick({ currentTarget: undefined }); f.resolve(true); await flush();
    expect(f.field('Tile object property name').value).toBe('later'); expect(f.field('Tile object property value').value).toBe('unfinished');
    f.button('Set').onClick(); f.reject(); await flush(); expect(f.onInvalid).toHaveBeenCalledWith(expect.stringMatching(/could not be confirmed/i)); expect(f.onReplace).toHaveBeenCalledTimes(2);
  });

  it('retires delayed completion and saved controls on unmount', async () => {
    const f = fixture(); f.field('Tile object property name').onChange({ target: { value: 'cost' } }); const button = f.button('Set'); button.onClick();
    hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes; f.resolve(true); await flush(); button.onClick();
    expect(hooks.writes).toBe(writes); expect(f.onReplace).toHaveBeenCalledOnce(); expect(f.onInvalid).not.toHaveBeenCalled();
  });

  it('retains both drafts through source updates without rebasing their original callbacks', async () => {
    const f = fixture(); f.field('Tile object X').onChange({ target: { value: '14' } }); f.field('Tile object property name').onChange({ target: { value: 'cost' } }); f.field('Tile object property value').onChange({ target: { value: '3' } });
    const newer = vi.fn<(object: TileMapObject, label: string) => Promise<boolean>>(async () => true);
    f.setSource({ ...f.object, x: 20, properties: { target: 'south' } }, newer);
    expect(f.field('Tile object X').value).toBe('14'); expect(f.field('Tile object property value').value).toBe('3');
    f.button('Set').onClick(); expect(f.onReplace.mock.calls[0][0].properties).toEqual({ target: 'north', cost: '3' }); f.resolve(false); await flush();
    f.button('Apply tile object fields').onClick(); expect(f.onReplace.mock.calls[1][0]).toMatchObject({ x: 14, properties: { target: 'north' } }); f.resolve(false); await flush(); expect(newer).not.toHaveBeenCalled();
    f.button('Reset tile object fields').onClick(); f.button('Reset property draft').onClick(); expect(f.field('Tile object X').value).toBe('20'); expect(f.field('Tile object property value').value).toBe('');
    f.field('Tile object X').onChange({ target: { value: '21' } }); f.button('Apply tile object fields').onClick(); await flush(); expect(newer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ x: 21, properties: { target: 'south' } }), 'Edit tile object');
  });

  it('treats selecting an existing property as a fresh edit of the current source', async () => {
    const f = fixture(); f.field('Tile object property name').onChange({ target: { value: 'old draft' } });
    const newer = vi.fn<(object: TileMapObject, label: string) => Promise<boolean>>(async () => true); f.setSource({ ...f.object, properties: { target: 'south', cost: 4 } }, newer);
    f.propertyRow('target').onClick(); expect(f.field('Tile object property value').value).toBe('south'); f.field('Tile object property value').onChange({ target: { value: 'east' } }); f.button('Set').onClick(); await flush();
    expect(newer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ properties: { target: 'east', cost: 4 } }), 'Edit tile object property'); expect(f.onReplace).not.toHaveBeenCalled();
  });

  it('keeps a source refresh mounted while isolating documents with cloned IDs', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TileMapObjectInspector') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const key = (id: string, revision: number) => (runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, TileMapObjectInspector, document: { id }, asset: { id: 'map', revision }, selectedLayer: { id: 'layer' }, selectedTileObject: { id: 'object' }, tileObjectIdentity: 'Door', tileObjectLayerError: undefined, replaceTileObject: vi.fn() }) as ReactElement).key;
    expect(key('first', 0)).toBe(key('first', 1)); expect(key('first', 0)).not.toBe(key('second', 0));
  });

  it('guards disabled handlers as well as their native controls', () => {
    const f = fixture(true); f.field('Tile object name').onChange({ target: { value: 'Changed' } }); f.button('Apply tile object fields').onClick(); f.field('Delete tile object property target').onClick({ currentTarget: undefined });
    expect(f.onReplace).not.toHaveBeenCalled(); expect(f.field('Tile object name').value).toBe('Door');
  });
});
