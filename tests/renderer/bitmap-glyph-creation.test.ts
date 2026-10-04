import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { ReactElement } from 'react';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapFontLibraryDialog } from '../../src/renderer/components/BitmapFontLibraryDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => { const i = hooks.cursor++, values = hooks.values; if (!(i in values)) { const entry = { value: typeof initial === 'function' ? initial() : initial, set: (value: any) => { entry.value = typeof value === 'function' ? value(entry.value) : value; } }; values[i] = entry; } return [values[i].value, values[i].set]; },
  useCallback: (callback: unknown, dependencies: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (!old || old.dependencies.length !== dependencies.length || !old.dependencies.every((value: unknown, j: number) => Object.is(value, dependencies[j]))) hooks.values[i] = { dependencies: [...dependencies], value: callback }; return hooks.values[i].value; },
  useMemo: (calculate: () => unknown, dependencies: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (!old || old.dependencies.length !== dependencies.length || !old.dependencies.every((value: unknown, j: number) => Object.is(value, dependencies[j]))) hooks.values[i] = { dependencies: [...dependencies], value: calculate() }; return hooks.values[i].value; },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies?: unknown[]) => {
    const i = hooks.cursor++, old = hooks.values[i]; if (dependencies && old?.dependencies?.length === dependencies.length && old.dependencies.every((value: unknown, j: number) => Object.is(value, dependencies[j]))) return;
    const entry = { dependencies: dependencies && [...dependencies], cleanup: undefined as (() => void) | undefined }; hooks.values[i] = entry; hooks.effects.push(() => { old?.cleanup?.(); entry.cleanup = setup(); });
  },
  useEffect: (setup: () => (() => void) | undefined, dependencies?: unknown[]) => {
    const i = hooks.cursor++, old = hooks.values[i]; if (dependencies && old?.dependencies?.length === dependencies.length && old.dependencies.every((value: unknown, j: number) => Object.is(value, dependencies[j]))) return;
    const entry = { dependencies: dependencies && [...dependencies], cleanup: undefined as (() => void) | undefined }; hooks.values[i] = entry; hooks.effects.push(() => { old?.cleanup?.(); entry.cleanup = setup(); });
  },
}));
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
type CreationRequest = { expectedFont: core.BitmapFont; character: string };
type BlankCreator = (fonts: core.BitmapFont[], expectedFont: core.BitmapFont, character: string) => core.BitmapFontLibraryEdit;
function creator(): BlankCreator { const helper = Reflect.get(core, 'createBlankBitmapFontGlyph'); expect(helper, 'planned blank glyph creation helper').toBeTypeOf('function'); return helper; }
function library() { const first = core.createDefaultBitmapFont(), second = core.createEmptyBitmapFont([first], { id: 'font:你好:empty', name: 'Dialogue', lineHeight: 12 }).font; return [first, second]; }
function transaction(document: core.PixelDocument, fonts: core.BitmapFont[]) { return core.applyTransaction(document, { id: core.createId('tx'), clientOperationId: core.createId('op'), actor: core.HUMAN_ACTOR, documentId: document.id, expectedDocumentRevision: document.revision, createdAt: core.nowIso(), label: 'Add blank bitmap glyph', operations: [{ kind: 'pixel.bitmap-fonts.replace', fonts }] }); }
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fieldFixture() {
  const fonts = library(), callback = vi.fn<(request: CreationRequest) => Promise<boolean>>(async () => false);
  const props: Parameters<typeof BitmapFontLibraryDialog>[0] & { onCreateGlyph: typeof callback } = { fonts, selectedFontId: fonts[1].id, onSelectedFontChange: vi.fn(), onCreate: vi.fn(async () => false), onDelete: vi.fn(async () => false), onRename: vi.fn(async () => false), onEditGlyph: vi.fn(async () => false), onDeleteGlyph: vi.fn(async () => false), onCreateGlyph: callback, onClose: vi.fn() };
  let input: any, form: any, oldKey: string | null | undefined;
  const unmount = () => { hooks.values.forEach(value => value?.cleanup?.()); if (input) input.isConnected = false; if (form) form.isConnected = false; }; cleanups.push(unmount);
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const elements = descendants(BitmapFontLibraryDialog(props)), element = elements.find(node => node.type === 'form' && node.props.className === 'bitmap-font-create-glyph-form');
    expect(element, 'planned blank glyph form').toBeDefined();
    if (oldKey !== element!.key) { if (input) input.isConnected = false; if (form) form.isConnected = false; input = undefined; form = undefined; oldKey = element!.key; }
    const field = descendants(element!.props.children).find(node => node.props['aria-label'] === 'New bitmap glyph character')!, submit = descendants(element!.props.children).find(node => node.type === 'button' && node.props.type === 'submit')!;
    expect(field, 'planned named character input').toBeDefined(); input ??= { isConnected: true, value: '' }; form ??= { isConnected: true };
    const attach = (ref: any, value: any) => { if (typeof ref === 'function') ref(value); else if (ref) ref.current = value; }; attach(field.props.ref, input); attach(element!.props.ref, form); hooks.effects.splice(0).forEach(effect => effect());
    const inputSource = input, formSource = form;
    return { input: field.props, button: submit.props, elements, inputSource, formSource, inputRef: field.props.ref, formRef: element!.props.ref,
      type: (value: string, native = inputSource, targetValue = value) => { native.value = value; field.props.onChange({ currentTarget: native, target: { value: targetValue } }); },
      submit: async (native = formSource) => { element!.props.onSubmit({ currentTarget: native, preventDefault: vi.fn() }); await flush(); },
      error: elements.find(node => node.props.className === 'entry-dialog-error bitmap-font-library-action-error')?.props.children,
    };
  };
  return { props, callback, fonts, render, unmount, replace: () => { if (input) input.isConnected = false; if (form) form.isConnected = false; input = undefined; form = undefined; } };
}
const canvasSource = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), parsed = ts.createSourceFile('PixelCanvas.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function parentAction(context: Record<string, unknown>) {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'createSelectedBitmapGlyph') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  expect(expression, 'planned blank glyph parent action').not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText}; return action; })()`, context);
}

describe('blank bitmap glyph authoring', () => {
  it.each([' ', 'z', '你', '🦊'])('adds one exact blank %s mapping without copying bundled ink or changing metrics', character => {
    const fonts = library(), before = structuredClone(fonts), added = creator()(fonts, structuredClone(fonts[1]), character);
    expect(added.selectedCharacter).toBe(character); expect(added.font.id).toBe(fonts[1].id); expect(added.font.name).toBe('Dialogue'); expect(added.font.lineHeight).toBe(12); expect(added.font.glyphs).toEqual({ [character]: { width: 1, advance: 1, rows: ['.'] } }); expect(added.fonts[0]).toBe(fonts[0]); expect(fonts).toEqual(before);
  });
  it.each(['', 'AB', '\n', '\r', '\ud800'])('rejects malformed character %s before changing the library', character => { const fonts = library(), before = structuredClone(fonts); expect(() => creator()(fonts, fonts[1], character)).toThrow(/character/i); expect(fonts).toEqual(before); });
  it('refuses an already mapped character instead of replacing its cells', () => { const fonts = library(), before = structuredClone(fonts); expect(() => creator()(fonts, fonts[0], 'A')).toThrow(/already|mapped/i); expect(fonts).toEqual(before); });
  it.each(['renamed', 'line height', 'glyph', 'missing'] as const)('refuses a stale %s expected font', condition => {
    const fonts = library(), observed = structuredClone(fonts[1]);
    if (condition === 'renamed') fonts[1] = { ...fonts[1], name: 'Later' }; else if (condition === 'line height') fonts[1] = { ...fonts[1], lineHeight: 13 }; else if (condition === 'glyph') fonts[1] = core.upsertBitmapFontGlyph(fonts[1], '你', { width: 1, advance: 1, rows: ['#'] }); else fonts.pop();
    const before = structuredClone(fonts); expect(() => creator()(fonts, observed, '🦊')).toThrow(/font changed|no longer exists/i); expect(fonts).toEqual(before);
  });
  it('permits concurrent other-font content while preserving it exactly', () => { const fonts = library(), observed = structuredClone(fonts[1]); fonts[0] = { ...fonts[0], name: 'Other edited' }; const added = creator()(fonts, observed, '你'); expect(added.fonts[0]).toBe(fonts[0]); expect(added.fonts[0].name).toBe('Other edited'); });
  it('commits one blank mapping and restores the exact library through core Undo/Redo', () => {
    const document = core.createPixelDocument('sprite'); document.bitmapFonts = library(); const before = structuredClone(document), added = creator()(document.bitmapFonts, document.bitmapFonts[1], '🦊'), result = transaction(document, added.fonts); if (result.document.kind !== 'pixel') throw new Error('Expected pixel');
    expect(result.document.bitmapFonts).toEqual(added.fonts); expect(result.document.pixelAssets).toEqual(before.pixelAssets); expect(result.document.palette).toEqual(before.palette); expect(result.document.stamps).toEqual(before.stamps); const undone = core.applyTransaction(result.document, result.inverse); if (undone.document.kind !== 'pixel') throw new Error('Expected pixel'); expect(undone.document.bitmapFonts).toEqual(before.bitmapFonts); expect(undone.document.pixelAssets).toEqual(before.pixelAssets); expect((core.applyTransaction(undone.document, undone.inverse).document as core.PixelDocument).bitmapFonts).toEqual(added.fonts); expect(document).toEqual(before);
  });
  it('wires a distinct create callback without changing the existing edit route', () => { expect(canvasSource).toContain('onCreateGlyph={createSelectedBitmapGlyph}'); expect(canvasSource).toContain('onEditGlyph={editSelectedBitmapGlyph}'); });
  it('presents the explicit one-clear-cell action and a Unicode character input', () => { const f = fieldFixture(), view = f.render(); expect(view.input).toMatchObject({ type: 'text', maxLength: 2 }); expect(view.button.children).toBe('Add blank glyph'); expect(view.button.disabled).not.toBe(true); expect(view.button['aria-disabled']).toBe(true); expect(JSON.stringify(descendants(view.elements).map(node => node.props.children))).toMatch(/clear cell/i); });
  it('reads exact currentTarget text and latest raw input before repaint', async () => { const f = fieldFixture(), view = f.render(); view.type('🦊', undefined, 'A'); await view.submit(); expect(f.callback).toHaveBeenCalledExactlyOnceWith({ expectedFont: f.fonts[1], character: '🦊' }); expect(f.render().input.value).toBe('🦊'); });
  it.each(['', 'AB', '\n', '\ud800'])('keeps invalid raw %s outside canonical dispatch', async raw => { const f = fieldFixture(), view = f.render(); view.type(raw); await view.submit(); expect(f.callback).not.toHaveBeenCalled(); expect(f.render().input.value).toBe(raw); });
  it('rejects duplicates while preserving the selected mapping and existing glyph controls', async () => { const f = fieldFixture(); f.props.selectedFontId = f.fonts[0].id; const view = f.render(); view.type('A'); await view.submit(); expect(f.callback).not.toHaveBeenCalled(); expect(f.render().elements.some(node => node.props.role === 'grid')).toBe(true); expect(f.props.onEditGlyph).not.toHaveBeenCalled(); });
  it('serializes pending creation, retains refusal and retries the exact request', async () => {
    let resolve!: (value: boolean) => void; const f = fieldFixture(); f.callback.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const view = f.render(); view.type('你'); const first = view.submit(); view.submit(); expect(f.callback).toHaveBeenCalledTimes(1); const busy = f.render(); expect(busy.input.readOnly).toBe(true); expect(busy.button.disabled).not.toBe(true); expect(busy.button['aria-disabled']).toBe(true); busy.type('A'); expect(f.render().input.value).toBe('你'); resolve(false); await first; expect(f.render().input.value).toBe('你'); expect(f.render().error).toMatch(/not.*created|not.*added/i); const retry = f.render().submit(); expect(f.callback).toHaveBeenCalledTimes(2); expect(f.callback.mock.calls[1]).toEqual(f.callback.mock.calls[0]); resolve(false); await retry;
  });
  it('selects the accepted blank mapping in the existing grid without closing the library', async () => {
    const f = fieldFixture(); f.callback.mockImplementation(async request => { const added = creator()(f.props.fonts, request.expectedFont, request.character); f.props.fonts = added.fonts; return true; }); const view = f.render(); view.type('🦊'); await view.submit(); f.render(); const added = f.render(); expect(added.input.value).toBe(''); expect(added.elements.filter(node => node.props.role === 'gridcell')).toHaveLength(1); expect(added.elements.find(node => node.props['aria-label'] === 'Selected mapped Unicode character')?.props.value).toBe('🦊'); expect(f.props.onClose).not.toHaveBeenCalled();
  });
  it.each(['detached', 'unregistered', 'replacement', 'refresh', 'font switch', 'older cleanup', 'unmount'] as const)('refuses retired %s field/form callbacks without overwriting a current draft', async condition => {
    const f = fieldFixture(), old = f.render(); old.type('你');
    if (condition === 'detached') { old.inputSource.isConnected = false; old.formSource.isConnected = false; }
    else if (condition === 'replacement') { f.replace(); f.render(); }
    else if (condition === 'refresh') f.render();
    else if (condition === 'font switch') { f.props.selectedFontId = f.fonts[0].id; f.render(); }
    else if (condition === 'older cleanup') { const current = f.render(); old.inputRef(null); old.formRef(null); current.type('🦊'); await current.submit(); expect(f.callback).toHaveBeenCalledExactlyOnceWith({ expectedFont: f.fonts[1], character: '🦊' }); return; }
    else if (condition === 'unmount') f.unmount();
    const input = condition === 'unregistered' ? { isConnected: true, value: '' } : old.inputSource, form = condition === 'unregistered' ? { isConnected: true } : old.formSource; old.type('A', input); await old.submit(form); expect(f.callback).not.toHaveBeenCalled();
  });
  it('retires a pending result after font selection changes and does not retarget it on return', async () => {
    let resolve!: (value: boolean) => void; const f = fieldFixture(); f.callback.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const view = f.render(); view.type('你'); const pending = view.submit(); f.props.selectedFontId = f.fonts[0].id; f.render(); f.props.selectedFontId = f.fonts[1].id; f.render(); resolve(true); await pending; expect(f.render().elements.some(node => node.props['aria-label'] === 'Selected mapped Unicode character')).toBe(false); expect(f.props.onClose).not.toHaveBeenCalled();
  });
  it('retains a same-ID source conflict for explicit reload before adding', async () => { const f = fieldFixture(), view = f.render(); view.type('你'); f.props.fonts = f.props.fonts.map(font => font.id === f.fonts[1].id ? { ...font, name: 'Concurrent' } : font); const conflict = f.render(); await conflict.submit(); expect(f.callback).not.toHaveBeenCalled(); expect(conflict.input.value).toBe('你'); });
  it('plans the canonical parent operation from the action-time library and document revision', async () => {
    const document = core.createPixelDocument('sprite'); document.bitmapFonts = library(); const before = structuredClone(document), apply = vi.fn(async () => true), notify = vi.fn();
    const action = parentAction({ currentBitmapDocument: () => document, createBlankBitmapFontGlyph: creator(), apply, bitmapDocumentIsCurrent: () => true, notify });
    const request = { expectedFont: structuredClone(document.bitmapFonts[1]), character: '你' }; expect(await action(request)).toBe(true); expect(apply).toHaveBeenCalledExactlyOnceWith('Add blank bitmap glyph', [{ kind: 'pixel.bitmap-fonts.replace', fonts: creator()(document.bitmapFonts, request.expectedFont, '你').fonts }], document.revision); expect(notify).toHaveBeenCalledTimes(1); expect(document).toEqual(before);
  });
  it('keeps parent notification retired while preserving a confirmed canonical result', async () => {
    const fonts = library(), document = core.createPixelDocument('sprite'); document.bitmapFonts = fonts; const notify = vi.fn(), action = parentAction({ currentBitmapDocument: () => document, createBlankBitmapFontGlyph: creator(), apply: async () => true, bitmapDocumentIsCurrent: () => false, notify }); expect(await action({ expectedFont: fonts[1], character: '你' })).toBe(true); expect(notify).not.toHaveBeenCalled();
  });
});
