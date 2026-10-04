import type { ReactElement } from 'react';
import { readFile } from 'node:fs/promises';
import { captureBitmapGlyph, createDefaultBitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapGlyphMapperDialog } from '../../src/renderer/components/BitmapGlyphMapperDialog';
import { BitmapGlyphSheetMapperDialog } from '../../src/renderer/components/BitmapGlyphSheetMapperDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, i) => value === previous[i])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
  useCallback: (callback: unknown, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { callback, dependencies }; return hooks.values[index].callback; },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, i) => value === previous[i])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); }, useMemo: (calculate: () => unknown) => calculate(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });

const mapperSources = new Map<string, { isConnected: boolean; value: string }>();
afterEach(() => { mapperSources.forEach(source => { source.isConnected = false; }); mapperSources.clear(); });
function render(component: (props: any) => ReactElement, props: any) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(component(props));
  const nativeProps = (entry: ReactElement<any>) => {
    if (component !== BitmapGlyphMapperDialog && component !== BitmapGlyphSheetMapperDialog) return entry.props;
    const key = entry.type === 'form' ? 'form' : entry.type === 'select' ? 'font' : entry.props['aria-label'];
    let source = mapperSources.get(key); if (!source) { source = { isConnected: true, value: String(entry.props.value ?? '') }; mapperSources.set(key, source); }
    const forwarded = { ...entry.props };
    if (entry.props.onChange) forwarded.onChange = (event: any) => { source!.value = event.currentTarget?.value ?? event.target.value; entry.props.onChange({ ...event, currentTarget: source }); };
    if (entry.props.onSubmit) forwarded.onSubmit = (event: any) => entry.props.onSubmit({ ...event, currentTarget: source });
    if (typeof entry.props.ref === 'function') entry.props.ref(source);
    return forwarded;
  };
  const native = new Map(elements.filter(entry => ['form', 'input', 'select', 'textarea'].includes(String(entry.type))).map(entry => [entry, nativeProps(entry)]));
  const propsFor = (entry: ReactElement<any>) => native.get(entry) ?? entry.props;
  return {
    form: propsFor(elements.find((entry) => entry.type === 'form')!),
    submit: elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props,
    field: propsFor(elements.find((entry) => entry.props['aria-label'] === 'Bitmap glyph character' || entry.props['aria-label'] === 'Bitmap glyph sheet character order')!),
    font: propsFor(elements.find((entry) => entry.type === 'select')!),
    reset: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Reset metrics')?.props,
    manage: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Manage fonts')?.props,
    input: (label: string) => propsFor(elements.find((entry) => entry.props['aria-label'] === label)!),
    cancel: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Cancel')!.props,
    error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
  };
}
function deferred() { let resolve!: (value: boolean) => void; let reject!: (reason?: unknown) => void; const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const event = () => ({ preventDefault: vi.fn() });
const cases = [
  { name: 'single glyph', component: BitmapGlyphMapperDialog, initial: 'A', next: 'Z', extra: () => ({ capture: captureBitmapGlyph([{ x: 0, y: 0 }], () => 1) }) },
  { name: 'glyph sheet', component: BitmapGlyphSheetMapperDialog, initial: 'AB', next: 'YZ', extra: () => ({ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], readIndex: () => 1 }) },
];

describe('single glyph action keyboard stops', () => {
  const props = () => { const font = createDefaultBitmapFont(); return { fonts: [font], selectedFontId: font.id, capture: captureBitmapGlyph([{ x: 0, y: 0 }], () => 1), onSubmit: vi.fn<(value: any) => Promise<boolean>>(async () => true), onClose: vi.fn() }; };
  it.each(['refused', 'uncertain'])('keeps pending actions reachable and guarded through %s settlement', async (outcome) => {
    const p = props(), pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const first = render(BitmapGlyphMapperDialog, p); first.input('Bitmap glyph advance').onChange({ target: { value: '0012' } }); first.form.onSubmit(event());
    const busy = render(BitmapGlyphMapperDialog, p); for (const action of [busy.submit, busy.reset!]) { expect(action.disabled).toBeUndefined(); expect(action['aria-disabled']).toBe(true); }
    const writes = hooks.writes; first.form.onSubmit(event()); first.reset!.onClick(); expect(hooks.writes).toBe(writes); expect(p.onSubmit).toHaveBeenCalledOnce();
    if (outcome === 'uncertain') pending.reject(new Error('Reply lost')); else pending.resolve(false); await flush();
    const settled = render(BitmapGlyphMapperDialog, p); expect(settled.input('Bitmap glyph advance').value).toBe('0012'); expect(settled.submit['aria-disabled']).toBe(false); expect(settled.reset!['aria-disabled']).toBe(false);
  });
  it('keeps cleared Reset reachable and repeated saved callbacks inert', () => {
    const p = props(), first = render(BitmapGlyphMapperDialog, p); first.input('Bitmap glyph advance').onChange({ target: { value: '12' } }); first.input('Bitmap font line height').onChange({ target: { value: '16' } });
    const reset = render(BitmapGlyphMapperDialog, p).reset!; reset.onClick(); const cleared = render(BitmapGlyphMapperDialog, p); expect(cleared.reset!.disabled).toBeUndefined(); expect(cleared.reset!['aria-disabled']).toBe(true);
    const writes = hooks.writes; reset.onClick(); cleared.reset!.onClick(); expect(hooks.writes).toBe(writes); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it('keeps pristine Reset inert while a saved callback still reads a later live draft', () => {
    const p = props(), first = render(BitmapGlyphMapperDialog, p); expect(first.reset!.disabled).toBeUndefined(); expect(first.reset!['aria-disabled']).toBe(true);
    const writes = hooks.writes; first.reset!.onClick(); expect(hooks.writes).toBe(writes); first.input('Bitmap glyph advance').onChange({ target: { value: '12' } }); first.reset!.onClick();
    expect(render(BitmapGlyphMapperDialog, p).input('Bitmap glyph advance').value).toBe(String(p.capture.glyph.advance)); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it('keeps invalid character submit reachable without reusing its old valid preview', () => {
    const p = props(), first = render(BitmapGlyphMapperDialog, p); first.field.onChange({ target: { value: '' } }); const invalid = render(BitmapGlyphMapperDialog, p);
    expect(invalid.submit.disabled).toBeUndefined(); expect(invalid.submit['aria-disabled']).toBe(true); first.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(BitmapGlyphMapperDialog, p).field.value).toBe('');
  });
  it.each(['capture', 'font'])('keeps unavailable %s submission reachable and inert', (missing) => {
    const p = props(), unavailable = missing === 'capture' ? { ...p, capture: undefined, captureError: 'Capture unavailable' } : { ...p, fonts: [] }; const view = render(BitmapGlyphMapperDialog, unavailable);
    expect(view.submit.disabled).toBeUndefined(); expect(view.submit['aria-disabled']).toBe(true); const writes = hooks.writes; view.form.onSubmit(event()); expect(hooks.writes).toBe(writes); expect(p.onSubmit).not.toHaveBeenCalled();
  });
});

describe('glyph sheet action keyboard stop', () => {
  const props = () => { const font = createDefaultBitmapFont(); return { fonts: [font], selectedFontId: font.id, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], readIndex: () => 1, onSubmit: vi.fn<(value: any) => Promise<boolean>>(async () => true), onClose: vi.fn() }; };
  it.each(['refused', 'uncertain'])('keeps the pending action reachable and guarded through %s settlement', async (outcome) => {
    const p = props(), pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise); const first = render(BitmapGlyphSheetMapperDialog, p);
    first.input('Bitmap glyph sheet advance').onChange({ target: { value: '0012' } }); first.form.onSubmit(event()); const busy = render(BitmapGlyphSheetMapperDialog, p);
    expect(busy.submit.disabled).toBeUndefined(); expect(busy.submit['aria-disabled']).toBe(true); const writes = hooks.writes; first.form.onSubmit(event()); first.field.onChange({ target: { value: 'YZ' } }); expect(hooks.writes).toBe(writes); expect(p.onSubmit).toHaveBeenCalledOnce();
    if (outcome === 'uncertain') pending.reject(new Error('Reply lost')); else pending.resolve(false); await flush(); const settled = render(BitmapGlyphSheetMapperDialog, p);
    expect(settled.submit['aria-disabled']).toBe(false); expect(settled.input('Bitmap glyph sheet advance').value).toBe('0012'); expect(settled.field.value).toBe('AB');
  });
  it('keeps an invalid order reachable and rejects it before repaint', () => {
    const p = props(), first = render(BitmapGlyphSheetMapperDialog, p); first.field.onChange({ target: { value: 'AA' } }); const invalid = render(BitmapGlyphSheetMapperDialog, p);
    expect(invalid.submit.disabled).toBeUndefined(); expect(invalid.submit['aria-disabled']).toBe(true); first.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(BitmapGlyphSheetMapperDialog, p).field.value).toBe('AA');
  });
  it('keeps unavailable-font submission reachable and inert', () => {
    const p = props(), view = render(BitmapGlyphSheetMapperDialog, { ...p, fonts: [] }); expect(view.submit.disabled).toBeUndefined(); expect(view.submit['aria-disabled']).toBe(true);
    const writes = hooks.writes; view.form.onSubmit(event()); expect(hooks.writes).toBe(writes); expect(p.onSubmit).not.toHaveBeenCalled();
  });
});

describe.each(cases)('$name pending submission', ({ component, initial, next, extra }) => {
  const props = () => { const font = createDefaultBitmapFont(); return { fonts: [font], selectedFontId: font.id, onSubmit: vi.fn<(value: any) => Promise<boolean>>(async () => true), onClose: vi.fn(), onSelectedFontChange: vi.fn(), ...extra() }; };

  it('admits once and holds editable fields before and after the busy render', async () => {
    const p = props(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const first = render(component, p); first.form.onSubmit(event()); first.form.onSubmit(event());
    first.field.onChange({ target: { value: next } }); first.font.onChange({ target: { value: 'other' } });
    expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    const busy = render(component, p); expect(busy.field.value).toBe(initial); expect(busy.field.readOnly).toBe(true); expect(busy.form['aria-busy']).toBe(true); expect(busy.font.disabled).toBe(true);
    busy.cancel.onClick(); expect(p.onClose).toHaveBeenCalledOnce();
    pending.resolve(true); await flush(); first.form.onSubmit(event()); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onClose).toHaveBeenCalledOnce();
  });

  it('keeps input and releases the guard after rejection for an explicit retry', async () => {
    const p = props(); p.onSubmit.mockRejectedValue(new Error('Connection lost'));
    render(component, p).form.onSubmit(event()); await flush();
    const view = render(component, p); expect(view.error).toBe('Connection lost'); expect(view.field.value).toBe(initial); expect(view.submit.disabled).toBeUndefined(); expect(view.submit['aria-disabled']).toBe(false);
    view.field.onChange({ target: { value: next } }); p.onSubmit.mockResolvedValue(true);
    render(component, p).form.onSubmit(event()); await flush(); expect(p.onSubmit).toHaveBeenCalledTimes(2); expect(render(component, p).error).toBeUndefined();
  });

  it('maps the latest complete character and numeric drafts before repaint', async () => {
    const p = props(); const view = render(component, p); view.field.onChange({ target: { value: next } });
    view.input(component === BitmapGlyphMapperDialog ? 'Bitmap glyph advance' : 'Bitmap glyph sheet advance').onChange({ target: { value: '12' } });
    view.input(component === BitmapGlyphMapperDialog ? 'Bitmap font line height' : 'Bitmap glyph sheet line height').onChange({ target: { value: '16' } }); view.form.onSubmit(event()); await flush();
    expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ [component === BitmapGlyphMapperDialog ? 'character' : 'characters']: next, advance: 12, lineHeight: 16 }));
  });

  it('rejects newly empty text before a valid preview can be reused', () => {
    const p = props(); const view = render(component, p); view.field.onChange({ target: { value: '' } }); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it('closes only once and makes every retired control inert', () => {
    const p = props(); const view = render(component, p); view.cancel.onClick(); view.cancel.onClick(); view.field.onChange({ target: { value: next } }); view.form.onSubmit(event()); expect(p.onClose).toHaveBeenCalledOnce(); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(component, p).field.value).toBe(initial);
  });

  it('moves to font management once and retires before a later submission', () => {
    const p = { ...props(), onManageFonts: vi.fn() }; const view = render(component, p); view.manage!.onClick(); view.manage!.onClick(); view.cancel.onClick(); view.form.onSubmit(event()); expect(p.onManageFonts).toHaveBeenCalledOnce(); expect(p.onClose).not.toHaveBeenCalled(); expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it('does not map to the previous font while a new font selection is waiting for repaint', async () => {
    const p = props(); p.fonts.push({ ...createDefaultBitmapFont(), id: 'second', name: 'Second' }); const view = render(component, p); view.font.onChange({ target: { value: 'second' } }); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
    render(component, { ...p, selectedFontId: 'second' }).form.onSubmit(event()); await flush(); expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fontId: 'second' }));
  });

  it('retires both pending feedback and controls on unmount', async () => {
    const p = props(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise); const view = render(component, p); view.form.onSubmit(event());
    hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); pending.reject(new Error('Late failure')); await flush(); view.cancel.onClick(); view.form.onSubmit(event()); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onClose).not.toHaveBeenCalled(); expect(render(component, p).error).toBeUndefined();
  });

  it('does not submit invalid character input or lose it on validation failure', () => {
    const p = props(); render(component, p).field.onChange({ target: { value: '' } });
    const view = render(component, p); view.form.onSubmit(event());
    expect(p.onSubmit).not.toHaveBeenCalled(); expect(view.submit['aria-disabled']).toBe(true); expect(view.field.value).toBe('');
  });
});

it('binds mapper completion to one opening and retires target changes in the canvas source', async () => {
  const source = await readFile(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
  for (const [state, setter] of [['glyphMapperOpen', 'setGlyphMapperOpen'], ['glyphSheetMapperOpen', 'setGlyphSheetMapperOpen']]) {
    expect(source).toContain(`const [${state}, ${setter}] = useState<string>()`);
    expect(source).toContain(`key={${state}}`);
    expect(source).toContain(`const opening = ${state}`);
    expect(source).toContain(`${setter}((current) => current === opening ? undefined : current)`);
  }
  const opening = source.slice(source.indexOf('const openGlyphMapper ='), source.indexOf('const createBitmapFont ='));
  expect(opening).toContain('void cancelGesture(); pauseFramePlayback(); frameActions.supersede();');
  expect(opening).toContain("createId('glyph-dialog')"); expect(opening).toContain("createId('glyph-sheet-dialog')");
  expect(source).toContain('setBitmapTextPoint(undefined); setGlyphMapperOpen(undefined); setGlyphSheetMapperOpen(undefined); setStampCaptureOpen(undefined); }, [activeFrameId, selectedEntityId, tool, setBitmapTextPoint, setStampCaptureOpen]');
});


describe('single glyph metric draft continuity', () => {
  const props = () => { const font = createDefaultBitmapFont(); return { fonts: [font], selectedFontId: font.id, capture: captureBitmapGlyph([{ x: 0, y: 0 }], () => 1), onSubmit: vi.fn(async () => true), onClose: vi.fn() }; };
  it('retains typed metrics across equivalent capture snapshots and changed canonical minimums', () => {
    const p = props(); const view = render(BitmapGlyphMapperDialog, p); view.input('Bitmap glyph advance').onChange({ target: { value: '12' } }); view.input('Bitmap font line height').onChange({ target: { value: '16' } });
    const refreshed = { ...p, capture: structuredClone(p.capture) }; render(BitmapGlyphMapperDialog, refreshed); let kept = render(BitmapGlyphMapperDialog, refreshed); expect(kept.input('Bitmap glyph advance').value).toBe('12'); expect(kept.input('Bitmap font line height').value).toBe('16');
    const taller = { ...refreshed, fonts: [{ ...p.fonts[0], lineHeight: 20 }] }; render(BitmapGlyphMapperDialog, taller); kept = render(BitmapGlyphMapperDialog, taller); expect(kept.input('Bitmap glyph advance').value).toBe('12'); expect(kept.input('Bitmap font line height').value).toBe('16');
  });

  it('keeps an incomplete metric editable through refresh and restores current defaults only on Reset', () => {
    const p = props(); const view = render(BitmapGlyphMapperDialog, p); view.input('Bitmap glyph advance').onChange({ target: { value: '' } });
    const refreshed = { ...p, capture: captureBitmapGlyph([{ x: 0, y: 0 }, { x: 1, y: 0 }], () => 1), fonts: [{ ...p.fonts[0], lineHeight: 12 }] }; render(BitmapGlyphMapperDialog, refreshed); let next = render(BitmapGlyphMapperDialog, refreshed); expect(next.input('Bitmap glyph advance').value).toBe(''); next.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
    next.reset!.onClick(); next = render(BitmapGlyphMapperDialog, refreshed); expect(next.input('Bitmap glyph advance').value).toBe(String(refreshed.capture.glyph.advance)); expect(next.input('Bitmap font line height').value).toBe('12'); expect(next.reset!['aria-disabled']).toBe(true);
  });

  it('lets untouched defaults follow changed capture geometry', () => {
    const p = props(); render(BitmapGlyphMapperDialog, p); const refreshed = { ...p, capture: captureBitmapGlyph([{ x: 0, y: 0 }, { x: 1, y: 0 }], () => 1) }; render(BitmapGlyphMapperDialog, refreshed); expect(render(BitmapGlyphMapperDialog, refreshed).input('Bitmap glyph advance').value).toBe(String(refreshed.capture.glyph.advance));
  });
});
