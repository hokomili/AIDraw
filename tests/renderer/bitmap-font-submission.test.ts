import type { ReactElement } from 'react';
import { createDefaultBitmapFont, createEmptyBitmapFont, upsertBitmapFontGlyph, type BitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapFontLibraryDialog, type BitmapFontGlyphEditRequest } from '../../src/renderer/components/BitmapFontLibraryDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { callback, dependencies };
    return hooks.values[index].callback;
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous && dependencies.every((value, i) => value === previous[i])) return;
    hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
  useMemo: (calculate: () => unknown, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { value: calculate(), dependencies };
    return hooks.values[index].value;
  },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous && dependencies.every((value, i) => value === previous[i])) return;
    hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });

const event = () => ({ preventDefault: vi.fn() });
const metadataSources = new Map<string, { isConnected: boolean; value: string }>();
afterEach(() => { metadataSources.forEach(source => { source.isConnected = false; }); metadataSources.clear(); });
function render(props: Parameters<typeof BitmapFontLibraryDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(BitmapFontLibraryDialog(props));
  const glyphMetadataLabels = ['Bitmap glyph width', 'Bitmap glyph height', 'Bitmap glyph advance', 'Bitmap font line height'];
  const metadataLabels = ['New bitmap font name', 'New bitmap font line height', 'Rename selected bitmap font', 'Selected bitmap font asset', 'Selected mapped Unicode character', ...glyphMetadataLabels];
  const metadataForms = ['bitmap-font-create-form', 'bitmap-font-rename-form', 'bitmap-font-glyph-form'];
  const glyphFormKey = elements.find(entry => entry.type === 'form' && entry.props.className === 'bitmap-font-glyph-form')?.key ?? '';
  const sourceFor = (entry: ReactElement<any>) => {
    const key = entry.type === 'form' ? entry.props.className + (entry.props.className === 'bitmap-font-glyph-form' ? props.selectedFontId : '') + (entry.key ?? '') : entry.props['aria-label'] + (entry.props['aria-label'] === 'Rename selected bitmap font' || entry.props['aria-label'] === 'Selected mapped Unicode character' ? props.selectedFontId : glyphMetadataLabels.includes(entry.props['aria-label']) ? props.selectedFontId + glyphFormKey : '');
    let source = metadataSources.get(key); if (!source) { source = { isConnected: true, value: String(entry.props.value ?? '') }; metadataSources.set(key, source); }
    return source;
  };
  for (const entry of elements) if (metadataLabels.includes(entry.props['aria-label']) || (entry.type === 'form' && metadataForms.includes(entry.props.className))) {
    const ref = entry.props.ref; if (typeof ref === 'function') ref(sourceFor(entry)); else if (ref) ref.current = sourceFor(entry);
  }
  const find = (predicate: (entry: ReactElement<any>) => boolean) => elements.find(predicate)!.props;
  const field = (label: string) => { const entry = elements.find(entry => entry.props['aria-label'] === label)!; if (!metadataLabels.includes(label)) return entry.props; const source = sourceFor(entry); const forwarded = { ...entry.props, onChange: (inputEvent: any) => { source.value = inputEvent.currentTarget?.value ?? inputEvent.target.value; entry.props.onChange({ ...inputEvent, currentTarget: source }); } }; if (entry.props.onBlur) forwarded.onBlur = (inputEvent: any = {}) => entry.props.onBlur({ ...inputEvent, currentTarget: source }); if (entry.props.onKeyDown) forwarded.onKeyDown = (inputEvent: any) => entry.props.onKeyDown({ ...inputEvent, currentTarget: source }); return forwarded; };
  const form = (name: string) => find((entry) => entry.type === 'form' && entry.props.className === `bitmap-font-${name}-form`);
  const metadataSubmit = (name: 'create' | 'rename' | 'glyph') => { const entry = elements.find(entry => entry.type === 'form' && entry.props.className === `bitmap-font-${name}-form`)!; return entry.props.onSubmit({ ...event(), currentTarget: sourceFor(entry) }); };
  const actionButton = (name: string) => {
    let button: ReactElement<any> | undefined;
    const search = (value: any) => { if (Array.isArray(value)) value.forEach(search); else if (value?.props) { if (value.type === 'button' && value.props.type === 'submit') button = value; else search(value.props.children); } };
    search(form(name).children); return button!.props;
  };
  const deleteButtons = elements.filter((entry) => entry.type === 'button' && entry.props.className === 'bitmap-font-delete-button').map((entry) => entry.props);
  return { field, actionButton, create: () => metadataSubmit('create'), rename: () => metadataSubmit('rename'), glyph: () => metadataSubmit('glyph'),
    deleteFontButton: deleteButtons[0], deleteGlyphButton: deleteButtons[1],
    deleteFont: () => deleteButtons[0].onClick(), deleteGlyph: (button?: HTMLButtonElement) => deleteButtons[1].onClick({ currentTarget: button }),
    close: () => find((entry) => entry.type === 'button' && entry.props.children === 'Close').onClick(),
    cell: elements.find((entry) => entry.props.role === 'gridcell')?.props,
    cells: elements.filter((entry) => entry.props.role === 'gridcell').map((entry) => entry.props),
    grid: elements.find((entry) => entry.props.role === 'grid')?.props,
    error: elements.find((entry) => entry.props.className === 'entry-dialog-error bitmap-font-library-action-error')?.props.children,
    conflict: elements.find((entry) => entry.props.className === 'bitmap-font-library-conflict')?.props,
    reload: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Reload current font')?.props.onClick,
  };
}
function deferred() { let resolve!: (value: boolean) => void; const promise = new Promise<boolean>((yes) => { resolve = yes; }); return { promise, resolve }; }
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const props = () => {
  const first = createDefaultBitmapFont(); const fonts = createEmptyBitmapFont([first], { id: 'second', name: 'Second', lineHeight: 8 }).fonts;
  return { fonts, selectedFontId: first.id, onSelectedFontChange: vi.fn(), onClose: vi.fn(), onCreate: vi.fn(async () => true), onDelete: vi.fn(async () => true), onRename: vi.fn(async () => true), onEditGlyph: vi.fn(async () => true), onDeleteGlyph: vi.fn(async () => true) };
};
const cases = [
  { action: 'create', callback: 'onCreate' }, { action: 'rename', callback: 'onRename' }, { action: 'glyph', callback: 'onEditGlyph' },
  { action: 'deleteFont', callback: 'onDelete' }, { action: 'deleteGlyph', callback: 'onDeleteGlyph' },
] as const;
function prepare(p: ReturnType<typeof props>, action: typeof cases[number]['action']) {
  const view = render(p);
  if (action === 'rename') view.field('Rename selected bitmap font').onChange({ target: { value: 'New font name' } });
  if (action === 'glyph') view.cell.onClick();
  if (action === 'deleteFont' || action === 'deleteGlyph') view[action]();
  return render(p);
}

describe('bitmap font library submit keyboard availability', () => {
  const submitCases = [{ action: 'create', callback: 'onCreate' }, { action: 'rename', callback: 'onRename' }, { action: 'glyph', callback: 'onEditGlyph' }] as const;
  it.each(submitCases)('keeps pending $action reachable and independently serialized', async ({ action, callback }) => {
    const p = props(), work = deferred(); p[callback].mockImplementation(() => work.promise);
    const prepared = prepare(p, action); prepared[action]();
    const busy = render(p); expect(busy.actionButton(action).disabled).not.toBe(true); expect(busy.actionButton(action)['aria-disabled']).toBe(true);
    busy[action](); expect(p[callback]).toHaveBeenCalledOnce(); work.resolve(false); await flush();
    expect(render(p).actionButton(action)['aria-disabled']).toBe(false);
  });
  it.each(submitCases)('keeps invalid $action reachable without forwarding a request', ({ action, callback }) => {
    const p = props(), first = render(p), label = action === 'create' ? 'New bitmap font name' : action === 'rename' ? 'Rename selected bitmap font' : 'Bitmap glyph advance';
    first.field(label).onChange({ target: { value: '' } });
    const invalid = render(p); expect(invalid.actionButton(action).disabled).not.toBe(true); expect(invalid.actionButton(action)['aria-disabled']).toBe(true);
    invalid[action](); expect(p[callback]).not.toHaveBeenCalled();
  });
});

describe('bitmap font library Delete keyboard availability', () => {
  it.each([{ action: 'deleteFont', callback: 'onDelete', button: 'deleteFontButton' }, { action: 'deleteGlyph', callback: 'onDeleteGlyph', button: 'deleteGlyphButton' }] as const)('keeps pending $action reachable and serialized', async ({ action, callback, button }) => {
    const p = props(), work = deferred(); p[callback].mockImplementation(() => work.promise);
    prepare(p, action)[action](); const busy = render(p);
    expect(busy[button].disabled).not.toBe(true); expect(busy[button]['aria-disabled']).toBe(true);
    busy[action](); expect(p[callback]).toHaveBeenCalledOnce(); work.resolve(false); await flush();
    expect(render(p)[button]['aria-disabled']).toBe(false);
  });
  it('keeps last-font Delete reachable without arming or forwarding it', () => {
    const p = props(); p.fonts = [p.fonts[0]]; const view = render(p);
    expect(view.deleteFontButton.disabled).not.toBe(true); expect(view.deleteFontButton['aria-disabled']).toBe(true);
    view.deleteFont(); view.deleteFont(); expect(p.onDelete).not.toHaveBeenCalled();
  });
  it('keeps a conflicted glyph Delete reachable without arming or forwarding it', () => {
    const p = props(); render(p); p.fonts = [{ ...p.fonts[0], name: 'External font name' }, p.fonts[1]];
    const view = render(p); expect(view.conflict).toBeDefined(); expect(view.deleteGlyphButton.disabled).not.toBe(true); expect(view.deleteGlyphButton['aria-disabled']).toBe(true);
    view.deleteGlyph(); view.deleteGlyph(); expect(p.onDeleteGlyph).not.toHaveBeenCalled();
  });
});

describe('bitmap font library pending actions', () => {
  it('submits the exact confirmed font content for deletion, independent of later input-object mutation', async () => {
    const p = props(); const observed = structuredClone(p.fonts[0]);
    const armed = prepare(p, 'deleteFont'); await armed.deleteFont();
    expect(p.onDelete).toHaveBeenCalledExactlyOnceWith({ expectedFont: observed });
    const request = p.onDelete.mock.calls[0] as unknown as [{ expectedFont: BitmapFont }];
    p.fonts[0].glyphs.A.advance += 1;
    expect(request[0].expectedFont).toEqual(observed);
  });

  it('retains an unfinished glyph and rename across identical font snapshots', () => {
    const p = props(); const first = render(p); first.cell.onClick();
    first.field('Rename selected bitmap font').onChange({ target: { value: 'My draft name' } });
    expect(render(p).cell['aria-pressed']).toBe(true);
    const refreshed = { ...p, fonts: structuredClone(p.fonts) };
    render(refreshed); // Flush source effects, then inspect the following render.
    const kept = render(refreshed);
    expect(kept.cell['aria-pressed']).toBe(true);
    expect(kept.field('Rename selected bitmap font').value).toBe('My draft name');
  });

  it('keeps a conflicted glyph draft visible and blocks replacement until explicit reload', () => {
    const p = props(); const first = render(p); first.cell.onClick();
    first.field('Rename selected bitmap font').onChange({ target: { value: 'My draft name' } });
    const updated = { ...p, fonts: p.fonts.map((font, i) => i ? font : { ...font, lineHeight: font.lineHeight + 1 }) };
    render(updated); const conflicted = render(updated);
    expect(conflicted.conflict).toBeDefined(); expect(conflicted.cell['aria-pressed']).toBe(true);
    expect(conflicted.field('Rename selected bitmap font').value).toBe('My draft name');
    conflicted.glyph(); conflicted.rename(); conflicted.deleteFont(); conflicted.deleteGlyph();
    expect(p.onEditGlyph).not.toHaveBeenCalled(); expect(p.onRename).not.toHaveBeenCalled(); expect(p.onDelete).not.toHaveBeenCalled(); expect(p.onDeleteGlyph).not.toHaveBeenCalled();
    conflicted.reload!(); render(updated); const reloaded = render(updated);
    expect(reloaded.conflict).toBeUndefined(); expect(reloaded.cell['aria-pressed']).toBe(false);
    expect(reloaded.field('Bitmap font line height').value).toBe(String(updated.fonts[0].lineHeight));
    expect(reloaded.field('Rename selected bitmap font').value).toBe(updated.fonts[0].name);
  });

  it('advances the draft source after its own successful glyph edit and preserves subsequent edits', async () => {
    let accepted!: BitmapFont; const initial = props();
    const p = { ...initial, onEditGlyph: vi.fn(async (request: BitmapFontGlyphEditRequest) => { accepted = upsertBitmapFontGlyph(request.expectedFont, request.character, request.glyph, request.lineHeight); return true; }) };
    const initialView = render(p); initialView.cell.onClick(); initialView.field('Rename selected bitmap font').onChange({ target: { value: 'Future name' } });
    render(p).glyph(); await flush();
    const committed = { ...p, fonts: [accepted, p.fonts[1]] }; render(committed);
    const view = render(committed); expect(view.conflict).toBeUndefined(); expect(view.cell['aria-pressed']).toBe(true);
    expect(view.field('Rename selected bitmap font').value).toBe('Future name');
    view.cell.onClick(); const cloned = { ...committed, fonts: structuredClone(committed.fonts) }; render(cloned);
    expect(render(cloned).cell['aria-pressed']).toBe(false);
    expect(p.onEditGlyph).toHaveBeenCalledWith(expect.objectContaining({ expectedFont: initial.fonts[0] }));
  });

  it('keeps an unfinished glyph when a font rename succeeds', async () => {
    const p = props(); const first = render(p); first.cell.onClick();
    first.field('Rename selected bitmap font').onChange({ target: { value: 'Renamed font' } });
    render(p).rename(); await flush();
    const committed = { ...p, fonts: p.fonts.map((font, index) => index ? font : { ...font, name: 'Renamed font' }) };
    render(committed); const view = render(committed);
    expect(view.conflict).toBeUndefined(); expect(view.cell['aria-pressed']).toBe(true);
    view.glyph(); await flush();
    expect(p.onEditGlyph).toHaveBeenCalledWith(expect.objectContaining({ expectedFont: expect.objectContaining({ name: 'Renamed font' }) }));
  });

  it.each(cases)('serializes $action with all other library mutations and holds draft fields', async ({ action, callback }) => {
    const p = props(); const pending = deferred(); p[callback].mockImplementation(() => pending.promise);
    const view = prepare(p, action); const originalName = view.field('New bitmap font name').value; const originalCell = view.cell['aria-pressed'];
    view[action](); view[action](); view.create(); view.rename(); view.glyph(); view.deleteFont(); view.deleteGlyph();
    view.field('New bitmap font name').onChange({ target: { value: 'Later' } });
    view.field('Selected bitmap font asset').onChange({ target: { value: 'second' } }); view.cell.onClick();
    expect(p[callback]).toHaveBeenCalledOnce(); for (const other of cases) if (other.callback !== callback) expect(p[other.callback]).not.toHaveBeenCalled();
    const busy = render(p); expect(busy.field('New bitmap font name').value).toBe(originalName); expect(busy.field('New bitmap font name').readOnly).toBe(true); expect(busy.cell['aria-pressed']).toBe(originalCell); expect(busy.cell['aria-disabled']).toBe(true); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    pending.resolve(false); await flush(); expect(render(p).field('New bitmap font name').readOnly).toBe(false); expect(p.onClose).not.toHaveBeenCalled();
  });

  it.each(cases.filter((entry) => entry.action === 'create' || entry.action === 'deleteFont'))('does not close a later opening after $action finishes', async ({ action, callback }) => {
    const p = props(); const pending = deferred(); p[callback].mockImplementation(() => pending.promise);
    const view = prepare(p, action); view[action](); view.close(); expect(p.onClose).toHaveBeenCalledOnce();
    pending.resolve(true); await flush(); expect(p.onClose).toHaveBeenCalledOnce();
  });

  it('preserves a rejected rename for explicit retry and catches the failure', async () => {
    const p = props(); p.onRename.mockRejectedValue(new Error('Connection lost'));
    prepare(p, 'rename').rename(); await flush();
    const view = render(p); expect(view.error).toBe('Connection lost'); expect(view.field('Rename selected bitmap font').value).toBe('New font name');
    p.onRename.mockResolvedValue(true); view.rename(); await flush(); expect(p.onRename).toHaveBeenCalledTimes(2); expect(render(p).error).toBeUndefined();
  });
});


const key = (key: string, flags: Record<string, unknown> = {}) => ({ key, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
describe('bitmap font input key ownership', () => {
  it('leaves handled, composing and modified dimension Enter/Escape with their owner', () => {
    const p = props();
    for (const name of ['Enter', 'Escape']) for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      render(p).field('Bitmap glyph width').onChange({ target: { value: '12' } }); const event = key(name, flags); render(p).field('Bitmap glyph width').onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(render(p).field('Bitmap glyph width').value).toBe('12');
    }
  });

  it('consumes plain dimension confirmation/reset and preserves native Tab', () => {
    const p = props(); render(p).field('Bitmap glyph width').onChange({ target: { value: '12' } }); const enter = key('Enter'); render(p).field('Bitmap glyph width').onKeyDown(enter); expect(enter.preventDefault).toHaveBeenCalledOnce(); expect(enter.stopPropagation).toHaveBeenCalledOnce(); expect(render(p).grid['aria-colcount']).toBe(12);
    render(p).field('Bitmap glyph width').onChange({ target: { value: '9' } }); const escape = key('Escape'); render(p).field('Bitmap glyph width').onKeyDown(escape); expect(escape.stopPropagation).toHaveBeenCalledOnce(); expect(render(p).field('Bitmap glyph width').value).toBe('12');
    const tab = key('Tab'); render(p).field('Bitmap glyph width').onKeyDown(tab); expect(tab.preventDefault).not.toHaveBeenCalled();
  });

  it('keeps grid activation local and preserves only its documented modified corner navigation', () => {
    const p = props(); const original = render(p).cell['aria-pressed'];
    for (const name of ['Enter', ' ', 'ArrowRight']) for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      const event = key(name, flags); render(p).cell.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(render(p).cell['aria-pressed']).toBe(original);
    }
    const space = key(' '); render(p).cell.onKeyDown(space); expect(space.stopPropagation).toHaveBeenCalledOnce(); expect(render(p).cell['aria-pressed']).toBe(!original);
    render(p).cell.onKeyDown(key(' ', { repeat: true })); expect(render(p).cell['aria-pressed']).toBe(!original);
    const view = render(p); const focus = vi.fn(); view.cells.at(-1)!.ref({ focus }); const end = key('End', { ctrlKey: true }); view.cell.onKeyDown(end); expect(end.stopPropagation).toHaveBeenCalledOnce(); expect(focus).toHaveBeenCalledOnce(); expect(render(p).cells.findIndex((cell) => cell.tabIndex === 0)).toBe(view.cells.length - 1);
  });
});


describe('bitmap font latest draft admission', () => {
  it('creates from the latest complete name and line height before repaint', async () => {
    const p = props(); const view = render(p);
    view.field('New bitmap font name').onChange({ target: { value: '  Dialogue  ' } });
    view.field('New bitmap font line height').onChange({ target: { value: '13' } });
    view.create(); await flush();
    expect(p.onCreate).toHaveBeenCalledExactlyOnceWith({ name: 'Dialogue', lineHeight: 13 });
  });

  it.each(['New bitmap font name', 'New bitmap font line height'])('rejects a newly emptied %s instead of submitting its older valid value', (label) => {
    const p = props(); const view = render(p); view.field(label).onChange({ target: { value: '' } }); view.create();
    expect(p.onCreate).not.toHaveBeenCalled();
  });

  it('renames from the latest text even when the rendered name was unchanged', async () => {
    const p = props(); const view = render(p); view.field('Rename selected bitmap font').onChange({ target: { value: '  Dialogue  ' } }); view.rename(); await flush();
    expect(p.onRename).toHaveBeenCalledExactlyOnceWith({ expectedFont: p.fonts[0], name: 'Dialogue' });
  });

  it('applies the latest cells and metrics together before repaint', async () => {
    const p = props(); const view = render(p); view.cell.onClick();
    view.field('Bitmap glyph advance').onChange({ target: { value: '12' } });
    view.field('Bitmap font line height').onChange({ target: { value: '15' } }); view.glyph(); await flush();
    const original = p.fonts[0].glyphs[' '];
    expect(p.onEditGlyph).toHaveBeenCalledExactlyOnceWith({ expectedFont: p.fonts[0], character: ' ', glyph: { ...original, advance: 12, rows: ['#' + original.rows[0].slice(1), ...original.rows.slice(1)] }, lineHeight: 15 });
  });

  it('blocks uncommitted dimensions and submits their latest resized cells only after confirmation', async () => {
    const p = props(); const first = render(p); first.cell.onClick(); const view = render(p);
    view.field('Bitmap glyph width').onChange({ target: { value: '12' } }); view.glyph(); expect(p.onEditGlyph).not.toHaveBeenCalled();
    view.field('Bitmap glyph width').onBlur(); view.glyph(); await flush();
    expect(p.onEditGlyph).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ glyph: expect.objectContaining({ width: 12, rows: ['#...........', ...Array(6).fill('............')] }) }));
  });

  it('closes once and retires draft events', () => {
    const p = props(); const view = render(p); view.close(); view.close(); expect(p.onClose).toHaveBeenCalledOnce();
    view.create(); view.field('New bitmap font name').onChange({ target: { value: 'Retired' } }); expect(p.onCreate).not.toHaveBeenCalled();
  });
});


it('ignores a removed cell callback after a dimension commit and retires callbacks on unmount', () => {
  const p = props(); const view = render(p); const oldCell = view.cells.at(-1)!;
  view.field('Bitmap glyph width').onChange({ target: { value: '1' } }); view.field('Bitmap glyph width').onBlur();
  expect(() => oldCell.onClick()).not.toThrow(); expect(render(p).grid['aria-colcount']).toBe(1);
  hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); view.create(); view.close(); expect(p.onCreate).not.toHaveBeenCalled(); expect(p.onClose).not.toHaveBeenCalled();
});


describe('bitmap font selection ownership', () => {
  it('retires the previous glyph immediately when the character selection changes', () => {
    const p = props(); render(p).cell.onClick(); const old = render(p);
    old.field('Selected mapped Unicode character').onChange({ target: { value: 'A' } }); old.glyph(); expect(p.onEditGlyph).not.toHaveBeenCalled();
    render(p); const next = render(p); const original = next.cells.map((cell) => cell['aria-pressed']);
    old.cell.onClick(); old.field('Bitmap glyph advance').onChange({ target: { value: '99' } }); old.field('Bitmap glyph width').onChange({ target: { value: '1' } }); old.field('Bitmap glyph width').onBlur();
    const kept = render(p); expect(kept.cells.map((cell) => cell['aria-pressed'])).toEqual(original); expect(kept.field('Bitmap glyph advance').value).toBe(String(p.fonts[0].glyphs.A.advance)); expect(kept.grid['aria-colcount']).toBe(p.fonts[0].glyphs.A.width);
  });

  it('retires font actions at font selection and requires a new delete confirmation', async () => {
    const p = props(); let view = render(p); view.field('Rename selected bitmap font').onChange({ target: { value: 'Old draft' } }); view.deleteFont(); view = render(p);
    view.field('Selected bitmap font asset').onChange({ target: { value: 'second' } }); view.rename(); view.deleteFont(); expect(p.onRename).not.toHaveBeenCalled(); expect(p.onDelete).not.toHaveBeenCalled();
    const second = { ...p, selectedFontId: 'second' }; render(second); const next = render(second); next.deleteFont(); expect(p.onDelete).not.toHaveBeenCalled(); render(second).deleteFont(); await flush(); expect(p.onDelete).toHaveBeenCalledExactlyOnceWith({ expectedFont: p.fonts[1] });
  });

  it('does not revive an old glyph callback after selecting away and back', () => {
    const p = props(); const old = render(p); old.field('Selected mapped Unicode character').onChange({ target: { value: 'A' } }); render(p);
    render(p).field('Selected mapped Unicode character').onChange({ target: { value: ' ' } }); render(p); const before = render(p).cell['aria-pressed']; old.cell.onClick(); expect(render(p).cell['aria-pressed']).toBe(before);
  });

  it('keeps an armed glyph deletion with the character that was actually confirmed', () => {
    const p = props(); render(p).deleteGlyph(); const armed = render(p); armed.field('Selected mapped Unicode character').onChange({ target: { value: 'A' } }); render(p); render(p); armed.deleteGlyph(); expect(p.onDeleteGlyph).not.toHaveBeenCalled();
    render(p).deleteGlyph(); expect(p.onDeleteGlyph).not.toHaveBeenCalled(); render(p).deleteGlyph(); expect(p.onDeleteGlyph).toHaveBeenCalledExactlyOnceWith({ expectedFont: p.fonts[0], character: 'A' });
  });
});


it('retires failure feedback after an external font selection change while an edit is pending', async () => {
  const p = props(); const pending = deferred(); p.onRename.mockImplementation(() => pending.promise);
  prepare(p, 'rename').rename(); const other = { ...p, selectedFontId: 'second' }; render(other); const next = render(other); expect(next.field('Rename selected bitmap font').readOnly).toBe(true);
  pending.resolve(false); await flush(); const settled = render(other); expect(settled.error).toBeUndefined(); expect(settled.field('Rename selected bitmap font').readOnly).toBe(false); expect(settled.field('Rename selected bitmap font').value).toBe('Second');
});
