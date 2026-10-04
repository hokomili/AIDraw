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
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous && dependencies.every((value, i) => value === previous[i])) return;
    hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
  useEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous && dependencies.every((value, i) => value === previous[i])) return;
    hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });

const textSources = new Map<number, { isConnected: boolean; value: string; files?: any[] }>();
afterEach(() => { textSources.forEach(source => { source.isConnected = false; }); textSources.clear(); });
function render(props: Parameters<typeof BitmapTextDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(BitmapTextDialog(props));
  const nativeElements = elements.filter(entry => ['input', 'select', 'textarea'].includes(String(entry.type)));
  const native = new Map(nativeElements.map((entry, index) => {
    let source = textSources.get(index); if (!source) { source = { isConnected: true, value: String(entry.props.value ?? '') }; textSources.set(index, source); }
    const forwarded = { ...entry.props, onChange: (event: any) => {
      source!.value = event.currentTarget?.value ?? event.target.value;
      if (entry.props.type === 'file') source!.files = event.currentTarget?.files ?? event.target.files;
      entry.props.onChange({ ...event, currentTarget: source });
    } };
    if (entry.props.onBlur) forwarded.onBlur = (event: any = {}) => entry.props.onBlur({ ...event, currentTarget: source });
    if (typeof entry.props.ref === 'function') entry.props.ref(source);
    return [entry, forwarded] as const;
  }));
  const propsFor = (entry: ReactElement<any>) => native.get(entry) ?? entry.props;
  return {
    paint: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props,
    cancel: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Cancel')!.props,
    text: propsFor(elements.find((entry) => entry.type === 'textarea')!),
    file: propsFor(elements.find((entry) => entry.type === 'input' && entry.props.type === 'file')!),
    font: propsFor(elements.find((entry) => entry.type === 'select')!),
    scale: propsFor(elements.find((entry) => entry.type === 'input' && entry.props.type === 'number')!),
    numbers: elements.filter((entry) => entry.type === 'input' && entry.props.type === 'number').map(propsFor),
    align: propsFor(elements.filter((entry) => entry.type === 'select')[1]),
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

describe('bitmap text Paint keyboard availability', () => {
  it('keeps the pending Paint action native enabled and prevents repeat dispatch', async () => {
    const p = props(), work = deferred(); p.onSubmit.mockImplementation(() => work.promise);
    const first = render(p); first.paint.onClick(); const busy = render(p);
    expect(busy.paint.disabled).not.toBe(true); expect(busy.paint['aria-disabled']).toBe(true);
    busy.paint.onClick(); expect(p.onSubmit).toHaveBeenCalledOnce(); work.resolve(); await flush();
    expect(render(p).paint['aria-disabled']).toBe(false);
  });
  it.each(['blank', 'unmapped', 'outside', 'numeric'])('keeps an invalid %s Paint stop inert', kind => {
    const p = props(); if (kind === 'outside') p.origin = { x: 1_000, y: 1_000 };
    if (kind === 'unmapped') p.fonts[0] = { ...p.fonts[0], glyphs: { X: { width: 1, advance: 1, rows: ['#'] } } };
    const first = render(p);
    if (kind === 'blank') first.text.onChange({ target: { value: ' ' } });
    if (kind === 'unmapped') first.text.onChange({ target: { value: '🙂' } });
    if (kind === 'numeric') first.scale.onChange({ target: { value: '' } });
    const invalid = render(p); expect(invalid.paint.disabled).not.toBe(true); expect(invalid.paint['aria-disabled']).toBe(true);
    invalid.paint.onClick(); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it('retains the ready action and exact request', async () => {
    const p = props(), ready = render(p); expect(ready.paint.disabled).not.toBe(true);
    ready.paint.onClick(); await flush(); expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'PIXEL', fontId: p.fonts[0].id, scale: 1, letterSpacing: 0, lineSpacing: 0, align: 'left' });
  });
});

describe('bitmap text imported font publication', () => {
  const fixture = () => {
    const p = props(), apply = deferred<boolean>(); p.fonts.push({ ...createDefaultBitmapFont(), id: 'second', name: 'Second' }); p.onFontsReplace.mockImplementation(() => apply.promise); p.onSelectedFontChange.mockImplementation((id: string) => { p.selectedFontId = id; });
    chooseFile(render(p), Promise.resolve(importedFont())); return { p, apply };
  };
  it.each(['publication-first', 'reply-first'])('selects the imported font exactly once after %s admission', async (order) => {
    const { p, apply } = fixture(); await flush(); const fonts = p.onFontsReplace.mock.calls[0][0], imported = fonts.at(-1)!;
    if (order === 'publication-first') { p.fonts = fonts; render(p); expect(p.onSelectedFontChange).not.toHaveBeenCalled(); }
    apply.resolve(true); await flush(); render(p);
    if (order === 'reply-first') { expect(p.onSelectedFontChange).not.toHaveBeenCalled(); p.fonts = fonts; render(p); }
    render(p); expect(p.selectedFontId).toBe(imported.id); expect(p.onSelectedFontChange).toHaveBeenCalledExactlyOnceWith(imported.id); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it('preserves a later explicit font selection before the imported font appears', async () => {
    const { p, apply } = fixture(); await flush(); const fonts = p.onFontsReplace.mock.calls[0][0]; apply.resolve(true); await flush();
    const view = render(p); expect(p.onSelectedFontChange).not.toHaveBeenCalled(); view.font.onChange({ target: { value: 'second' } }); p.fonts = fonts; render(p); render(p);
    expect(p.selectedFontId).toBe('second'); expect(p.onSelectedFontChange).toHaveBeenCalledExactlyOnceWith('second'); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it.each(['cancel', 'unmount'])('retires confirmed selection awaiting publication after %s', async (retirement) => {
    const { p, apply } = fixture(); await flush(); const fonts = p.onFontsReplace.mock.calls[0][0]; apply.resolve(true); await flush(); const view = render(p);
    expect(p.onSelectedFontChange).not.toHaveBeenCalled(); if (retirement === 'cancel') view.cancel.onClick(); else hooks.cleanups.splice(0).forEach(cleanup => cleanup());
    p.fonts = fonts; render(p); expect(p.onSelectedFontChange).not.toHaveBeenCalled(); expect(p.onSubmit).not.toHaveBeenCalled();
  });
});

describe('bitmap text source callbacks', () => {
  it('keeps oversized text editable with a visible budget error and recovers at a smaller scale', async () => {
    const p = props(); p.fonts[0] = { ...p.fonts[0], lineHeight: 64, glyphs: { X: { width: 64, advance: 64, rows: Array.from({ length: 64 }, () => '#'.repeat(64)) } } };
    render(p).text.onChange({ target: { value: 'X' } });
    render(p).scale.onChange({ target: { value: '16' } });
    const refused = render(p); expect(refused.error).toMatch(/1,000,000 scaled ink cells/); expect(refused.paint['aria-disabled']).toBe(true); expect(refused.text.value).toBe('X');
    refused.paint.onClick(); expect(p.onSubmit).not.toHaveBeenCalled();
    refused.scale.onChange({ target: { value: '1' } });
    const ready = render(p); expect(ready.error).toBeUndefined(); expect(ready.paint['aria-disabled']).toBe(false);
    ready.paint.onClick(); await flush(); expect(p.onSubmit).toHaveBeenCalledOnce();
  });

  it('admits only one paint and holds draft changes even before rerender', async () => {
    const p = props(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const first = render(p); first.paint.onClick(); first.paint.onClick();
    first.text.onChange({ target: { value: 'NEW' } }); first.font.onChange({ target: { value: 'other' } });
    expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    const busy = render(p); expect(busy.text.value).toBe('PIXEL'); expect(busy.text.readOnly).toBe(true); expect(busy.file.disabled).toBe(true);
    pending.resolve(); await flush(); expect(render(p).paint['aria-disabled']).toBe(false);
  });

  it('serializes import and paint and selects the imported font only after confirmed completion', async () => {
    const p = props(); const read = deferred<string>(); const apply = deferred<boolean>(); p.onFontsReplace.mockImplementation(() => apply.promise);
    const first = render(p); chooseFile(first, read.promise); first.paint.onClick(); chooseFile(first, Promise.resolve(importedFont()));
    expect(p.onSubmit).not.toHaveBeenCalled(); expect(p.onFontsReplace).not.toHaveBeenCalled();
    read.resolve(importedFont()); await flush(); expect(p.onFontsReplace).toHaveBeenCalledOnce(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    const imported = p.onFontsReplace.mock.calls[0][0].at(-1)!;
    apply.resolve(true); await flush(); expect(p.onSelectedFontChange).not.toHaveBeenCalled(); p.fonts = p.onFontsReplace.mock.calls[0][0]; render(p); expect(p.onSelectedFontChange).toHaveBeenCalledExactlyOnceWith(imported.id);
    expect(render(p).paint['aria-disabled']).toBe(false);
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

  it('paints the latest complete text and options before a rerender', async () => {
    const p = props(); const view = render(p); view.text.onChange({ target: { value: 'NEW' } }); view.numbers[0].onChange({ target: { value: '2' } }); view.numbers[1].onChange({ target: { value: '3' } }); view.numbers[2].onChange({ target: { value: '4' } }); view.align.onChange({ target: { value: 'center' } }); view.paint.onClick(); await flush();
    expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'NEW', fontId: p.fonts[0].id, scale: 2, letterSpacing: 3, lineSpacing: 4, align: 'center' });
  });

  it('refuses empty or over-budget drafts even when the Paint callback predates the edit', () => {
    const p = props(); const old = render(p); old.text.onChange({ target: { value: ' ' } }); old.paint.onClick(); expect(p.onSubmit).not.toHaveBeenCalled();
    p.fonts[0] = { ...p.fonts[0], lineHeight: 64, glyphs: { X: { width: 64, advance: 64, rows: Array.from({ length: 64 }, () => '#'.repeat(64)) } } };
    render(p).text.onChange({ target: { value: 'X' } }); const small = render(p); small.scale.onChange({ target: { value: '16' } }); small.paint.onClick(); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(p).error).toMatch(/1,000,000 scaled ink cells/);
  });

  it('uses the just-selected font before the controlled selection prop updates', async () => {
    const p = props(); p.fonts.push({ ...createDefaultBitmapFont(), id: 'second', name: 'Second' }); const old = render(p); old.font.onChange({ target: { value: 'second' } }); old.paint.onClick(); await flush();
    expect(p.onSubmit.mock.calls[0][0].fontId).toBe('second');
  });

  it.each([0, 1, 2])('keeps numeric field %i empty until a complete value is supplied', (index) => {
    const p = props(); const view = render(p); view.numbers[index].onChange({ target: { value: '' } }); expect(render(p).numbers[index].value).toBe(''); view.paint.onClick(); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(p).error).toMatch(/Enter/); expect(render(p).paint['aria-disabled']).toBe(true);
  });

  it('normalizes complete numeric input with the bitmap kernel truncation before painting', async () => {
    const p = props(); const view = render(p); view.scale.onChange({ target: { value: '02.75' } }); expect(render(p).scale.value).toBe('02.75'); render(p).scale.onBlur(); expect(render(p).scale.value).toBe('2'); render(p).paint.onClick(); await flush(); expect(p.onSubmit.mock.calls[0][0].scale).toBe(2);
  });

  it('closes once when an old Cancel callback is invoked again', () => {
    const p = props(); const view = render(p); view.cancel.onClick(); view.cancel.onClick(); expect(p.onClose).toHaveBeenCalledOnce();
  });

  it('retains editable text and reports ambiguous paint failure without an unhandled rejection', async () => {
    const p = props(); p.onSubmit.mockRejectedValue(new Error('Disconnected'));
    render(p).paint.onClick(); await flush();
    const view = render(p); expect(view.error).toMatch(/Could not confirm the update/); expect(view.text.value).toBe('PIXEL'); expect(view.paint['aria-disabled']).toBe(false);
    p.onSubmit.mockResolvedValue(undefined); view.paint.onClick(); await flush(); expect(p.onSubmit).toHaveBeenCalledTimes(2); expect(render(p).error).toBeUndefined();
  });
});
