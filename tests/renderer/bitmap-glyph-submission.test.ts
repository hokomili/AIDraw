import type { ReactElement } from 'react';
import { readFile } from 'node:fs/promises';
import { captureBitmapGlyph, createDefaultBitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapGlyphMapperDialog } from '../../src/renderer/components/BitmapGlyphMapperDialog';
import { BitmapGlyphSheetMapperDialog } from '../../src/renderer/components/BitmapGlyphSheetMapperDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useEffect: () => undefined, useMemo: (calculate: () => unknown) => calculate(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; });

function render(component: (props: any) => ReactElement, props: any) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(component(props));
  return {
    form: elements.find((entry) => entry.type === 'form')!.props,
    submit: elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props,
    field: elements.find((entry) => entry.props['aria-label'] === 'Bitmap glyph character' || entry.props['aria-label'] === 'Bitmap glyph sheet character order')!.props,
    font: elements.find((entry) => entry.type === 'select')!.props,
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

describe.each(cases)('$name pending submission', ({ component, initial, next, extra }) => {
  const props = () => { const font = createDefaultBitmapFont(); return { fonts: [font], selectedFontId: font.id, onSubmit: vi.fn<(value: any) => Promise<boolean>>(async () => true), onClose: vi.fn(), onSelectedFontChange: vi.fn(), ...extra() }; };

  it('admits once and holds editable fields before and after the disabled-button render', async () => {
    const p = props(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const first = render(component, p); first.form.onSubmit(event()); first.form.onSubmit(event());
    first.field.onChange({ target: { value: next } }); first.font.onChange({ target: { value: 'other' } });
    expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onSelectedFontChange).not.toHaveBeenCalled();
    const busy = render(component, p); expect(busy.field.value).toBe(initial); expect(busy.field.readOnly).toBe(true); expect(busy.form['aria-busy']).toBe(true); expect(busy.font.disabled).toBe(true);
    busy.cancel.onClick(); expect(p.onClose).toHaveBeenCalledOnce();
    pending.resolve(true); await flush(); expect(render(component, p).submit.disabled).toBe(false);
  });

  it('keeps input and releases the guard after rejection for an explicit retry', async () => {
    const p = props(); p.onSubmit.mockRejectedValue(new Error('Connection lost'));
    render(component, p).form.onSubmit(event()); await flush();
    const view = render(component, p); expect(view.error).toBe('Connection lost'); expect(view.field.value).toBe(initial); expect(view.submit.disabled).toBe(false);
    view.field.onChange({ target: { value: next } }); p.onSubmit.mockResolvedValue(true);
    render(component, p).form.onSubmit(event()); await flush(); expect(p.onSubmit).toHaveBeenCalledTimes(2); expect(render(component, p).error).toBeUndefined();
  });

  it('does not submit invalid character input or lose it on validation failure', () => {
    const p = props(); render(component, p).field.onChange({ target: { value: '' } });
    const view = render(component, p); view.form.onSubmit(event());
    expect(p.onSubmit).not.toHaveBeenCalled(); expect(view.submit.disabled).toBe(true); expect(view.field.value).toBe('');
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
