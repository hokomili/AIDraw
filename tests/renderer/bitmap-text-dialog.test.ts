import { type ReactElement } from 'react';
import { createDefaultBitmapFont, type BitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapTextDialog, type BitmapTextRequest } from '../../src/renderer/components/BitmapTextDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useMemo: (calculate: () => unknown) => calculate(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous && dependencies.every((value, i) => value === previous[i])) return;
    hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });

function render(props: Parameters<typeof BitmapTextDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(BitmapTextDialog(props));
  return {
    paint: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props,
    cancel: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Cancel')!.props,
    text: elements.find((entry) => entry.type === 'textarea')!.props,
    file: elements.find((entry) => entry.type === 'input' && entry.props.type === 'file')!.props,
    font: elements.find((entry) => entry.type === 'select')!.props,
    scale: elements.find((entry) => entry.type === 'input' && entry.props.type === 'number')!.props,
    error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
  };
}
function deferred<T = void>() {
  let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject };
}
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
const props = () => {
  const font = createDefaultBitmapFont();
  return { fonts: [font], selectedFontId: font.id, origin: { x: 0, y: 0 }, spriteSize: { width: 64, height: 64 }, paletteIndex: 2, wrap: false,
    onSubmit: vi.fn<(request: BitmapTextRequest) => Promise<void>>(async () => undefined), onFontsReplace: vi.fn<(fonts: BitmapFont[]) => Promise<boolean>>(async () => true), onSelectedFontChange: vi.fn(), onManageFonts: vi.fn(), onClose: vi.fn() };
};
function chooseFile(view: ReturnType<typeof render>, content: Promise<string>) {
  view.file.onChange({ target: { files: [{ size: 100, text: () => content }] }, currentTarget: { value: 'font.json' } });
}
const importedFont = () => JSON.stringify({ version: 1, font: { ...createDefaultBitmapFont(), id: 'imported-font', name: 'Imported' } });

describe('bitmap text source callbacks', () => {
  it('keeps oversized text editable with a visible budget error and recovers at a smaller scale', async () => {
    const p = props(); p.fonts[0] = { ...p.fonts[0], lineHeight: 64, glyphs: { X: { width: 64, advance: 64, rows: Array.from({ length: 64 }, () => '#'.repeat(64)) } } };
    render(p).text.onChange({ target: { value: 'X' } });
    render(p).scale.onChange({ target: { value: '16' } });
    const refused = render(p); expect(refused.error).toMatch(/1,000,000 scaled ink cells/); expect(refused.paint.disabled).toBe(true); expect(refused.text.value).toBe('X');
    refused.paint.onClick(); expect(p.onSubmit).not.toHaveBeenCalled();
    refused.scale.onChange({ target: { value: '1' } });
    const ready = render(p); expect(ready.error).toBeUndefined(); expect(ready.paint.disabled).toBe(false);
    ready.paint.onClick(); await flush(); expect(p.onSubmit).toHaveBeenCalledOnce();
  });

  it('admits only one paint and holds draft changes even before rerender', async () => {
    const p = props(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const first = render(p); first.paint.onClick(); first.paint.onClick();
    first.text.onChange({ target: { value: 'NEW' } }); first.font.onChange({ target: { value: 'other' } });
    expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    const busy = render(p); expect(busy.text.value).toBe('PIXEL'); expect(busy.text.readOnly).toBe(true); expect(busy.file.disabled).toBe(true);
    pending.resolve(); await flush(); expect(render(p).paint.disabled).toBe(false);
  });

  it('serializes import and paint and selects the imported font only after confirmed completion', async () => {
    const p = props(); const read = deferred<string>(); const apply = deferred<boolean>(); p.onFontsReplace.mockImplementation(() => apply.promise);
    const first = render(p); chooseFile(first, read.promise); first.paint.onClick(); chooseFile(first, Promise.resolve(importedFont()));
    expect(p.onSubmit).not.toHaveBeenCalled(); expect(p.onFontsReplace).not.toHaveBeenCalled();
    read.resolve(importedFont()); await flush(); expect(p.onFontsReplace).toHaveBeenCalledOnce(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    const imported = p.onFontsReplace.mock.calls[0][0].at(-1)!;
    apply.resolve(true); await flush(); expect(p.onSelectedFontChange).toHaveBeenCalledExactlyOnceWith(imported.id);
    expect(render(p).paint.disabled).toBe(false);
  });

  it('does not dispatch a font replacement after Cancel during file reading', async () => {
    const p = props(); const read = deferred<string>(); const view = render(p);
    chooseFile(view, read.promise); view.cancel.onClick(); read.resolve(importedFont()); await flush();
    expect(p.onClose).toHaveBeenCalledOnce(); expect(p.onFontsReplace).not.toHaveBeenCalled(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
  });

  it('does not change font selection from an old committed import after the dialog unmounts', async () => {
    const p = props(); const apply = deferred<boolean>(); p.onFontsReplace.mockImplementation(() => apply.promise);
    chooseFile(render(p), Promise.resolve(importedFont())); await flush(); expect(p.onFontsReplace).toHaveBeenCalledOnce();
    hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); apply.resolve(true); await flush();
    expect(p.onSelectedFontChange).not.toHaveBeenCalled();
  });

  it('retains editable text and reports ambiguous paint failure without an unhandled rejection', async () => {
    const p = props(); p.onSubmit.mockRejectedValue(new Error('Disconnected'));
    render(p).paint.onClick(); await flush();
    const view = render(p); expect(view.error).toMatch(/Could not confirm the update/); expect(view.text.value).toBe('PIXEL'); expect(view.paint.disabled).toBe(false);
    p.onSubmit.mockResolvedValue(undefined); view.paint.onClick(); await flush(); expect(p.onSubmit).toHaveBeenCalledTimes(2); expect(render(p).error).toBeUndefined();
  });
});
