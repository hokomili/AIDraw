import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  const dialog = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'NewDocumentDialog'); if (!dialog) throw new Error('Missing document dialog'); visit(dialog);
  if (!expression) throw new Error('Missing dialog callback ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  let resolve!: () => void; let reject!: (error: Error) => void; const pending = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  const newDocument = vi.fn(() => pending); const onClose = vi.fn(); const notify = vi.fn(); const setCreating = vi.fn(); const state = { current: { open: true, pending: false } };
  const context: Record<string, unknown> = { name: 'Hero', useCallback: (callback: unknown) => callback, configuredOptions: (includeName = false) => ({ kind: 'sprite', width: 32, height: 32, ...(includeName ? { name: String(context.name).trim() || undefined } : {}) }), newDocument, onClose, notify, setCreating, dialogActions: state, setSavingPreset: vi.fn() };
  context.close = callback('close', context);
  return { context, state, newDocument, onClose, notify, setCreating, resolve, reject, create: callback('create', context) };
}
const event = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn() });

describe('New document submission ownership (production callbacks)', () => {
  it('admits one creation before React can disable the submit button', async () => {
    const f = fixture(); const first = f.create(event()); const second = f.create(event()); expect(f.newDocument).toHaveBeenCalledOnce();
    f.resolve(); await first; await second; expect(f.onClose).toHaveBeenCalledOnce();
  });
  it('does not close a newer dialog after the submitted opening has closed', async () => {
    const f = fixture(); const pending = f.create(event()); f.state.current.open = false; f.resolve(); await pending;
    expect(f.onClose).not.toHaveBeenCalled();
  });
  it('contains uncertain creation failure, retains its input and releases the pending guard', async () => {
    const f = fixture(); const pending = f.create(event()); f.reject(new Error('Reply lost'));
    await expect(pending).resolves.toBeUndefined(); expect(f.onClose).not.toHaveBeenCalled(); expect(f.context.name).toBe('Hero'); expect(f.state.current.pending).toBe(false); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
  });
  it('captures submitted settings and permits an explicit retry after failure', async () => {
    const f = fixture(); const pending = f.create(event()); f.context.name = 'Changed'; f.reject(new Error('Reply lost')); await pending;
    expect(f.newDocument).toHaveBeenCalledWith({ kind: 'sprite', width: 32, height: 32, name: 'Hero' });
    f.newDocument.mockResolvedValueOnce(); await f.create(event()); expect(f.newDocument).toHaveBeenCalledTimes(2); expect(f.onClose).toHaveBeenCalledOnce();
  });
  it('retires the opening synchronously when Cancel is selected', async () => {
    const f = fixture(); const pending = f.create(event()); callback('close', f.context)(); callback('close', f.context)();
    f.resolve(); await pending; expect(f.onClose).toHaveBeenCalledOnce(); expect(f.setCreating).not.toHaveBeenCalledWith(false);
  });
  it('suppresses failure notices after its opening closes', async () => {
    const f = fixture(); const pending = f.create(event()); callback('close', f.context)(); f.reject(new Error('Reply lost')); await pending; expect(f.notify).not.toHaveBeenCalled();
  });
  it('holds field events synchronously while allowing idle input', () => {
    const f = fixture(); const hold = callback('holdPendingFields', f.context); const idle = event(); hold(idle); expect(idle.preventDefault).not.toHaveBeenCalled();
    f.state.current.pending = true; const held = event(); hold(held); expect(held.preventDefault).toHaveBeenCalledOnce(); expect(held.stopPropagation).toHaveBeenCalledOnce();
  });
  it('guards kind and preset choices before React disables their controls', () => {
    const f = fixture(); f.state.current.pending = true;
    expect(() => callback('chooseKind', f.context)('sprite')).not.toThrow(); expect(() => callback('applyPreset', f.context)({ options: {} })).not.toThrow();
  });
  it('places editable fields in a disabled group with Cancel outside it', () => {
    const dialog = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'NewDocumentDialog')!.getText(parsed);
    expect(dialog).toMatch(/<fieldset[^>]*disabled=\{busy\}[^>]*onClickCapture=\{holdPendingFields\}[^>]*onChangeCapture=\{holdPendingFields\}/);
    expect(/<\/fieldset>[\s\S]*<footer[\s\S]*onClick=\{close\}/.test(dialog)).toBe(true); expect(dialog).toContain('onClose={close}');
  });
});

function presetFixture() {
  const f = fixture(); let resolve!: (value: any) => void; let reject!: (reason: Error) => void;
  const pending = new Promise((done, fail) => { resolve = done; reject = fail; });
  let presets = [{ id: 'existing', name: 'Before', kind: 'sprite', options: { width: 16, height: 16 } }];
  const setCustomPresets = vi.fn((update: (current: typeof presets) => typeof presets) => { presets = update(presets); });
  const saveDocumentPreset = vi.fn(() => pending); const deleteDocumentPreset = vi.fn(() => pending);
  Object.assign(f.context, { presetName: 'Hero preset', changedPresetIds: { current: new Set() }, setCustomPresets, draftRef: { get current() { return { presetName: String(f.context.presetName) }; } }, setDraft: vi.fn((update) => { f.context.presetName = update({ presetName: f.context.presetName }).presetName; }), setDeletingPreset: vi.fn(), window: { aidraw: { saveDocumentPreset, deleteDocumentPreset } } });
  return { ...f, resolvePreset: resolve, rejectPreset: reject, saveDocumentPreset, deleteDocumentPreset, presets: () => presets, savePreset: callback('savePreset', f.context), deletePreset: callback('deletePreset', f.context), merge: callback('mergeLoadedPresets', f.context) };
}
describe('New document preset ownership', () => {
  it.each(['save', 'delete'])('excludes overlapping actions during %s', async (action) => {
    const f = presetFixture(); const pending = action === 'save' ? f.savePreset() : f.deletePreset('existing');
    await f.savePreset(); await f.deletePreset('existing'); await f.create(event());
    expect(f.saveDocumentPreset).toHaveBeenCalledTimes(action === 'save' ? 1 : 0); expect(f.deleteDocumentPreset).toHaveBeenCalledTimes(action === 'delete' ? 1 : 0); expect(f.newDocument).not.toHaveBeenCalled();
    f.resolvePreset(action === 'save' ? { id: 'saved', name: 'Hero preset' } : { deleted: true }); await pending;
  });
  it.each(['save', 'delete'])('contains %s errors and preserves the original draft/list', async (action) => {
    const f = presetFixture(); const pending = action === 'save' ? f.savePreset() : f.deletePreset('existing'); f.rejectPreset(new Error('Reply lost')); await pending;
    expect(f.presets()).toHaveLength(1); expect(f.context.setDraft).not.toHaveBeenCalled(); expect(f.state.current.pending).toBe(false); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
  });
  it.each(['save', 'delete'])('ignores a late %s reply after close', async (action) => {
    const f = presetFixture(); const pending = action === 'save' ? f.savePreset() : f.deletePreset('existing'); callback('close', f.context)();
    f.resolvePreset(action === 'save' ? { id: 'saved', name: 'Hero preset' } : { deleted: true }); await pending;
    expect(f.context.setCustomPresets).not.toHaveBeenCalled(); expect(f.context.setDraft).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
  });
  it('keeps a saved preset when the original load arrives late, retaining other loaded entries', async () => {
    const f = presetFixture(); const pending = f.savePreset(); const updated = { id: 'existing', name: 'After' }; f.resolvePreset(updated); await pending;
    f.merge([{ id: 'existing', name: 'Stale' }, { id: 'other', name: 'Other' }]); expect(f.presets()).toEqual([{ id: 'other', name: 'Other' }, updated]);
  });
  it('does not resurrect a deleted preset from a late load', async () => {
    const f = presetFixture(); const pending = f.deletePreset('existing'); f.resolvePreset({ deleted: true }); await pending; f.merge([{ id: 'existing', name: 'Stale' }]); expect(f.presets()).toEqual([]);
  });
  it('retains an entry when deletion was not confirmed', async () => {
    const f = presetFixture(); const pending = f.deletePreset('existing'); f.resolvePreset({ deleted: false }); await pending; expect(f.presets()).toHaveLength(1);
  });
});
