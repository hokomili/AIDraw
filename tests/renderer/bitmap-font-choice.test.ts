import { applyTransaction, createDefaultBitmapFont, createEmptyBitmapFont, createId, createIllustrationDocument, createPixelDocument, createPixelSprite, createPixelTilemap, deleteBitmapFont, deleteBitmapFontGlyph, editBitmapFontGlyph, HUMAN_ACTOR, nowIso, renameBitmapFont, type AIDrawDocument, type BitmapFont, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBitmapFontChoice } from '../../src/renderer/use-bitmap-font-choice';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { pixelLibraryEditDocumentRevision } from '../../src/common/pixel-library-edit';
import { spriteCelEditDocumentRevision } from '../../src/common/sprite-layer-access';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, layouts: [] as (() => void)[], effects: [] as (() => void)[], writes: 0 }));
const same = (a: unknown[] | undefined, b: unknown[]) => a?.length === b.length && a.every((value, i) => Object.is(value, b[i]));
vi.mock('react', async original => {
  const memo = (calculate: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (!same(previous?.deps, deps)) hooks.values[index] = { value: calculate(), deps: [...deps] };
    return hooks.values[index].value;
  };
  const effect = (queue: (() => void)[], setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (same(previous?.deps, deps)) return;
    queue.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], setup, cleanup: setup() }; });
  };
  return { ...await original<typeof import('react')>(),
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useState: (initial: unknown) => {
      const index = hooks.cursor++;
      if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
    },
    useMemo: memo,
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => effect(hooks.layouts, setup, deps),
    useEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => effect(hooks.effects, setup, deps),
  };
});
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.layouts = []; hooks.effects = []; hooks.writes = 0; });

function fixture() {
  const first = createDefaultBitmapFont(), second = { ...createDefaultBitmapFont(), id: 'second', name: 'Second' };
  const created: BitmapFont = { id: 'created', name: 'Dialogue', lineHeight: 13, glyphs: {} };
  const props = { documentId: 'document', fonts: [first, second] }, opening = { current: 'opening' as string | undefined };
  const flush = () => { for (const layout of hooks.layouts.splice(0)) layout(); for (const effect of hooks.effects.splice(0)) effect(); };
  function Harness() { return useBitmapFontChoice(props.documentId, props.fonts, opening); }
  const render = (commit = true) => { hooks.cursor = 0; const result = Harness(); if (commit) flush(); return result; };
  const settled = () => { render(); return render(); };
  const choice = render();
  const changeOpening = (id: string | undefined) => { choice.openingChanged(id); opening.current = id; };
  const publish = () => { props.fonts = [...props.fonts, created]; };
  const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
  return { first, second, created, props, opening, flush, render, settled, changeOpening, publish, unmount, choice };
}

describe('confirmed created bitmap font choice', () => {
  it.each(['publication-first', 'reply-first'])('selects once after both confirmation and table adoption for %s', order => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (order === 'publication-first') { f.publish(); expect(f.settled().selectedFontId).toBe(f.first.id); complete(f.created.id); }
    else { complete(f.created.id); expect(f.settled().selectedFontId).toBe(f.first.id); f.publish(); }
    expect(f.settled().selectedFontId).toBe(f.created.id);
    f.choice.selectFont(f.second.id); complete(f.created.id); f.props.fonts = structuredClone(f.props.fonts);
    expect(f.settled().selectedFontId).toBe(f.second.id);
  });

  it('keeps an admitted choice across its own confirmed dialog close', () => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    complete(f.created.id); f.changeOpening(undefined);
    expect(f.settled().selectedFontId).toBe(f.first.id); f.publish();
    expect(f.settled().selectedFontId).toBe(f.created.id);
  });

  it('waits for React to adopt the table even if a live store has already published it', () => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current), live = [...f.props.fonts, f.created];
    complete(f.created.id); expect(f.settled().selectedFontId).toBe(f.first.id);
    f.props.fonts = live; expect(f.settled().selectedFontId).toBe(f.created.id);
  });

  it.each(['before-confirmation', 'after-confirmation', 'before-effect'])('preserves a manual font visit and return during %s', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval !== 'before-confirmation') complete(f.created.id);
    if (interval === 'before-effect') { f.publish(); f.render(false); }
    f.choice.selectFont(f.second.id); f.choice.selectFont(f.first.id); f.flush();
    complete(f.created.id); if (interval !== 'before-effect') f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it.each(['before-confirmation', 'after-confirmation', 'before-effect'])('retires a later opening even when it closes and the old ID returns during %s', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval !== 'before-confirmation') complete(f.created.id);
    if (interval === 'before-effect') { f.publish(); f.render(false); }
    f.changeOpening('later'); f.changeOpening(undefined); f.changeOpening('opening'); f.flush();
    complete(f.created.id); if (interval !== 'before-effect') f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('rejects Cancel before confirmation without reviving on a repeated completion', () => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    f.changeOpening(undefined); complete(f.created.id); f.changeOpening('opening'); complete(f.created.id); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('does not select an unconfirmed font that arrives in a snapshot', () => {
    const f = fixture(); f.choice.beginCreation(f.opening.current); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it.each(['absent', 'foreign'])('does not admit a creation from an %s opening', kind => {
    const f = fixture(), writes = hooks.writes;
    f.choice.beginCreation(kind === 'absent' ? undefined : 'old-opening')(f.created.id);
    expect(hooks.writes).toBe(writes); f.publish(); expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('supersedes an earlier creation within the same opening', () => {
    const f = fixture(), old = f.choice.beginCreation(f.opening.current), current = f.choice.beginCreation(f.opening.current);
    old(f.created.id); f.publish(); expect(f.settled().selectedFontId).toBe(f.first.id);
    current(f.created.id); expect(f.settled().selectedFontId).toBe(f.created.id);
  });

  it.each(['before-confirmation', 'after-confirmation'])('retires unmount during %s and makes retained callbacks inert', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval === 'after-confirmation') complete(f.created.id);
    f.unmount(); const writes = hooks.writes;
    complete(f.created.id); f.choice.selectFont(f.second.id); f.choice.openingChanged('later'); f.choice.beginCreation('opening')(f.created.id);
    expect(hooks.writes).toBe(writes);
  });

  it.each(['before-confirmation', 'after-confirmation'])('retires a document visit and return during %s', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval === 'after-confirmation') complete(f.created.id);
    f.props.documentId = 'other-document'; f.settled(); f.props.documentId = 'document'; f.settled();
    complete(f.created.id); f.choice.selectFont(f.second.id); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('falls back after the chosen font is removed and does not restore it when reintroduced', () => {
    const f = fixture(); f.choice.selectFont(f.second.id); expect(f.settled().selectedFontId).toBe(f.second.id);
    f.props.fonts = [f.first]; expect(f.settled().selectedFontId).toBe(f.first.id);
    f.props.fonts = [f.first, f.second]; expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('survives the opening StrictMode effect replay without selecting an unconfirmed font', () => {
    const f = fixture(); for (const value of hooks.values) if (value?.setup) { value.cleanup?.(); value.cleanup = value.setup(); }
    const complete = f.choice.beginCreation(f.opening.current); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id); complete(f.created.id);
    expect(f.settled().selectedFontId).toBe(f.created.id);
  });
});

const fontCanvasSource = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), fontCanvasParsed = ts.createSourceFile('PixelCanvas.tsx', fontCanvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), fontCanvasExpressions = new Map<string, string>();
function visitFontCanvas(node: ts.Node) { if (ts.isVariableDeclaration(node) && node.initializer) fontCanvasExpressions.set(node.name.getText(fontCanvasParsed), node.initializer.getText(fontCanvasParsed)); ts.forEachChild(node, visitFontCanvas); } visitFontCanvas(fontCanvasParsed);
function evaluateFontCanvas(name: string, context: Record<string, any>): (...args: any[]) => any {
  const expression = fontCanvasExpressions.get(name); if (!expression) throw new Error('Missing font callback ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
const fontCanvasActions = ['create', 'delete-font', 'rename', 'edit-glyph', 'delete-glyph'] as const;
type FontCanvasAction = typeof fontCanvasActions[number];
function fontCanvasDeferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function fontCompletionFixture(action: FontCanvasAction) {
  const document = createPixelDocument('project'), first = { ...createDefaultBitmapFont(), id: 'first' }, second = { ...createDefaultBitmapFont(), id: 'second', name: 'Second' }, map = createPixelTilemap('Map'), sprite = createPixelSprite('Other sprite');
  document.bitmapFonts = [first, second]; document.assetIds.push(map.id, sprite.id); document.pixelAssets[map.id] = map; document.pixelAssets[sprite.id] = sprite;
  const choice = fixture(); choice.props.documentId = document.id; choice.props.fonts = document.bitmapFonts; const currentChoice = choice.render();
  let live: AIDrawDocument | undefined = document; const mountedRef = { current: true }, response = fontCanvasDeferred<boolean>(), notify = vi.fn();
  const applyToActiveDocument = vi.fn<(label: string, operations: CanvasOperation[], documentId: string, expectedRevision: number) => Promise<boolean>>(() => response.promise);
  const environment: Record<string, any> = { document, mountedRef, notify, applyToActiveDocument, pixelLibraryEditDocumentRevision, spriteCelEditDocumentRevision, useCallback: (callback: unknown) => callback,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) }, createId: () => 'created', createEmptyBitmapFont, deleteBitmapFont, renameBitmapFont, editBitmapFontGlyph, deleteBitmapFontGlyph,
    beginBitmapFontCreation: currentChoice.beginCreation, setBitmapFontId: currentChoice.selectFont, fontLibraryOpen: choice.opening.current, fontLibraryOpeningRef: choice.opening,
  };
  environment.apply = evaluateFontCanvas('apply', environment); environment.currentBitmapDocument = evaluateFontCanvas('currentBitmapDocument', environment);
  if (fontCanvasExpressions.has('bitmapDocumentIsCurrent')) environment.bitmapDocumentIsCurrent = evaluateFontCanvas('bitmapDocumentIsCurrent', environment);
  const names = { create: 'createBitmapFont', 'delete-font': 'removeBitmapFont', rename: 'renameSelectedBitmapFont', 'edit-glyph': 'editSelectedBitmapGlyph', 'delete-glyph': 'removeSelectedBitmapGlyph' };
  const requests = { create: { name: 'New Font', lineHeight: 9 }, 'delete-font': { expectedFont: first }, rename: { expectedFont: first, name: 'Renamed Font' }, 'edit-glyph': { expectedFont: first, character: 'A', glyph: { width: 2, advance: 3, rows: ['#.', '.#'] }, lineHeight: 12 }, 'delete-glyph': { expectedFont: first, character: 'A' } };
  const pending: Promise<boolean> = evaluateFontCanvas(names[action], environment)(requests[action]);
  const expectedFonts = () => {
    if (action === 'create') return [first, second, { id: 'created', name: 'New Font', lineHeight: 9, glyphs: {} }];
    if (action === 'delete-font') return [second];
    if (action === 'rename') return [{ ...first, name: 'Renamed Font' }, second];
    if (action === 'edit-glyph') return [{ ...first, lineHeight: 12, glyphs: { ...first.glyphs, A: { width: 2, advance: 3, rows: ['#.', '.#'] } } }, second];
    const glyphs = { ...first.glyphs }; delete glyphs.A; return [{ ...first, glyphs }, second];
  };
  const commit = (publish: boolean) => {
    const [label, operations, documentId, expectedDocumentRevision] = applyToActiveDocument.mock.calls[0];
    const applied = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() });
    if (publish) live = applied.document; return applied;
  };
  const messages = { create: 'Created empty bitmap font New Font. Map characters with Glyph or Glyph sheet before painting text.', 'delete-font': `Deleted bitmap font ${first.name}. Existing bitmap text remains rasterized in its cels.`, rename: 'Renamed bitmap font to Renamed Font.', 'edit-glyph': `Updated A in ${first.name}.`, 'delete-glyph': `Deleted A from ${first.name}. Existing cel pixels remain unchanged.` };
  return { document, first, second, map, sprite, choice, mountedRef, response, notify, applyToActiveDocument, pending, expectedFonts, commit, message: messages[action], setLive: (next: AIDrawDocument | undefined) => { live = next; } };
}
describe('bitmap font canvas completion ownership', () => {
  it.each(fontCanvasActions.flatMap(action => (['unmounted', 'absent-document', 'other-pixel', 'illustration'] as const).map(retirement => ({ action, retirement }))))('keeps confirmed $action completion local after $retirement', async ({ action, retirement }) => {
    const f = fontCompletionFixture(action), before = structuredClone(f.document), applied = f.commit(false);
    if (retirement === 'unmounted') { f.mountedRef.current = false; f.choice.unmount(); }
    else f.setLive(retirement === 'absent-document' ? undefined : retirement === 'other-pixel' ? createPixelDocument() : createIllustrationDocument());
    const writes = hooks.writes; f.response.resolve(true); expect(await f.pending).toBe(true);
    expect(f.notify).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(f.applyToActiveDocument).toHaveBeenCalledOnce(); expect(f.applyToActiveDocument.mock.calls[0][2]).toBe(f.document.id); expect(f.applyToActiveDocument.mock.calls[0][3]).toBe(f.document.revision);
    expect((applied.document as PixelDocument).bitmapFonts).toEqual(f.expectedFonts()); expect(applied.document.revision).toBe(f.document.revision + 1); expect(f.document).toEqual(before);
  });
  it.each(fontCanvasActions.flatMap(action => (['current', 'other-sprite', 'map'] as const).map(scope => ({ action, scope }))))('retains $action completion for the same document on $scope', async ({ action, scope }) => {
    const f = fontCompletionFixture(action), applied = f.commit(false), committed = applied.document as PixelDocument;
    f.setLive(scope === 'current' ? committed : { ...committed, activeAssetId: scope === 'map' ? f.map.id : f.sprite.id }); f.response.resolve(true); expect(await f.pending).toBe(true);
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(f.message, 'success'); expect(f.applyToActiveDocument).toHaveBeenCalledOnce(); expect(committed.bitmapFonts).toEqual(f.expectedFonts()); expect(committed.pixelAssets).toEqual(f.document.pixelAssets); expect(committed.palette).toEqual(f.document.palette);
    f.choice.props.fonts = committed.bitmapFonts; expect(f.choice.settled().selectedFontId).toBe(action === 'create' ? 'created' : action === 'delete-font' ? 'second' : 'first');
    expect((applyTransaction(applied.document, applied.inverse).document as PixelDocument).bitmapFonts).toEqual(f.document.bitmapFonts);
  });
  it.each(fontCanvasActions)('retains an uncommitted %s result without completion effects', async (action) => {
    const f = fontCompletionFixture(action), before = structuredClone(f.document), writes = hooks.writes; f.response.resolve(false); expect(await f.pending).toBe(false);
    expect(f.notify).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(f.applyToActiveDocument).toHaveBeenCalledOnce(); expect(f.document).toEqual(before);
  });
  it.each(fontCanvasActions)('preserves a rejected %s result without replay or success effects', async (action) => {
    const f = fontCompletionFixture(action), before = structuredClone(f.document), writes = hooks.writes; f.response.reject(new Error('Lost commit reply')); await expect(f.pending).rejects.toThrow('Lost commit reply');
    expect(f.notify).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(f.applyToActiveDocument).toHaveBeenCalledOnce(); expect(f.document).toEqual(before);
  });
});
