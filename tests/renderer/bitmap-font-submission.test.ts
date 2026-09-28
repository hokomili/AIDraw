import type { ReactElement } from 'react';
import { createDefaultBitmapFont, createEmptyBitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapFontLibraryDialog } from '../../src/renderer/components/BitmapFontLibraryDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useMemo: (calculate: () => unknown) => calculate(),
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
function render(props: Parameters<typeof BitmapFontLibraryDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(BitmapFontLibraryDialog(props));
  const find = (predicate: (entry: ReactElement<any>) => boolean) => elements.find(predicate)!.props;
  const field = (label: string) => find((entry) => entry.props['aria-label'] === label);
  const form = (name: string) => find((entry) => entry.type === 'form' && entry.props.className === `bitmap-font-${name}-form`);
  const deleteButtons = elements.filter((entry) => entry.type === 'button' && entry.props.className === 'bitmap-font-delete-button').map((entry) => entry.props);
  return { field, create: () => form('create').onSubmit(event()), rename: () => form('rename').onSubmit(event()), glyph: () => form('glyph').onSubmit(event()),
    deleteFont: () => deleteButtons[0].onClick(), deleteGlyph: () => deleteButtons[1].onClick(),
    close: () => find((entry) => entry.type === 'button' && entry.props.children === 'Close').onClick(),
    cell: find((entry) => entry.props.role === 'gridcell'),
    error: elements.find((entry) => entry.props.className === 'entry-dialog-error bitmap-font-library-action-error')?.props.children,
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

describe('bitmap font library pending actions', () => {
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
