import type { ReactElement } from 'react';
import { createPixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializePixelStampLibrary, type StampLibraryImportPlan } from '../../src/common/stamp-library-interchange';
import { StampLibraryDialog } from '../../src/renderer/components/StampLibraryDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, i) => value === previous[i])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = dependencies;
    const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; vi.unstubAllGlobals(); });

function render(props: Parameters<typeof StampLibraryDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(StampLibraryDialog(props));
  const button = (label: string) => elements.find((entry) => entry.type === 'button' && entry.props.children === label)!.props;
  return {
    json: elements.find((entry) => entry.type === 'textarea')!.props,
    file: elements.find((entry) => entry.type === 'input' && entry.props.type === 'file')!.props,
    replace: elements.filter((entry) => entry.type === 'input' && entry.props.type === 'radio')[1].props,
    preview: button('Preview import'), copy: button('Copy current JSON'), cancel: button('Cancel'),
    apply: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props,
    notices: elements.filter((entry) => entry.props.role === 'status').map((entry) => entry.props.children),
    error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
  };
}
function deferred<T = void>() { let resolve!: (value: T) => void; let reject!: (value: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
function fixture() {
  const document = createPixelDocument('sprite'); document.stamps = [{ id: 'dot', name: 'Dot', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, index: 1 }] }];
  return { document, onApply: vi.fn<(plan: StampLibraryImportPlan) => Promise<boolean>>(async () => true), onClose: vi.fn() };
}
function prepare(p: ReturnType<typeof fixture>) {
  render(p).json.onChange({ target: { value: serializePixelStampLibrary(p.document) } });
  render(p).preview.onClick(); return render(p);
}
function fileEvent(text: () => Promise<string>) { return { target: { files: [{ size: 100, name: 'stamps.json', text }] }, currentTarget: { value: 'stamps.json' } }; }

describe('stamp library asynchronous callbacks', () => {
  it('applies one frozen preview and holds JSON/mode while blocking other asynchronous actions', async () => {
    const p = fixture(); const pending = deferred<boolean>(); p.onApply.mockImplementation(() => pending.promise);
    const clipboard = vi.fn(); vi.stubGlobal('window', { aidraw: { writeClipboardText: clipboard } });
    const view = prepare(p); const before = view.json.value; const read = vi.fn(async () => 'new file');
    view.apply.onClick(); view.apply.onClick(); view.copy.onClick(); view.file.onChange(fileEvent(read));
    view.json.onChange({ target: { value: 'new draft' } }); view.replace.onChange(); view.preview.onClick();
    expect(p.onApply).toHaveBeenCalledOnce(); expect(p.onApply.mock.calls[0][0]).toMatchObject({ expectedDocumentId: p.document.id, expectedDocumentRevision: p.document.revision, mode: 'append' });
    expect(clipboard).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
    const busy = render(p); expect(busy.json.value).toBe(before); expect(busy.json.readOnly).toBe(true); expect(busy.apply['aria-disabled']).toBe(true);
    pending.resolve(true); await flush(); expect(p.onClose).toHaveBeenCalledOnce();
  });

  it('does not close again when a committed import returns after Cancel', async () => {
    const p = fixture(); const pending = deferred<boolean>(); p.onApply.mockImplementation(() => pending.promise);
    const view = prepare(p); view.apply.onClick(); view.cancel.onClick(); pending.resolve(true); await flush();
    expect(p.onClose).toHaveBeenCalledOnce();
  });

  it('retires file reads on Close without changing a new opening', async () => {
    const p = fixture(); const read = deferred<string>(); const view = render(p);
    view.file.onChange(fileEvent(() => read.promise)); view.cancel.onClick();
    hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = [];
    const next = fixture(); render(next).json.onChange({ target: { value: 'new opening draft' } });
    read.resolve(serializePixelStampLibrary(p.document)); await flush();
    expect(render(next).json.value).toBe('new opening draft'); expect(p.onApply).not.toHaveBeenCalled();
  });

  it('requires explicit preview after a file finishes reading', async () => {
    const p = fixture(); const read = deferred<string>(); const view = render(p);
    view.file.onChange(fileEvent(() => read.promise)); view.json.onChange({ target: { value: 'later typing' } });
    expect(render(p).json.readOnly).toBe(true);
    const json = serializePixelStampLibrary(p.document); read.resolve(json); await flush();
    const loaded = render(p); expect(loaded.json.value).toBe(json); expect(loaded.apply['aria-disabled']).toBe(true); expect(p.onApply).not.toHaveBeenCalled();
    loaded.preview.onClick(); expect(render(p).apply['aria-disabled']).toBe(false);
  });

  it('keeps the JSON after a rejected apply and requires a new explicit preview', async () => {
    const p = fixture(); p.onApply.mockRejectedValue(new Error('Disconnected'));
    const view = prepare(p); const json = view.json.value; view.apply.onClick(); await flush();
    const failed = render(p); expect(failed.json.value).toBe(json); expect(failed.error).toBe('Disconnected'); expect(failed.apply['aria-disabled']).toBe(true);
    p.onApply.mockResolvedValue(true); failed.preview.onClick(); render(p).apply.onClick(); await flush(); expect(p.onApply).toHaveBeenCalledTimes(2);
  });

  it('refuses a frozen preview after the document revision changes', () => {
    const p = fixture(); prepare(p); const newer = { ...p, document: { ...p.document, revision: p.document.revision + 1 } };
    const view = render(newer); view.apply.onClick(); expect(p.onApply).not.toHaveBeenCalled(); expect(view.apply['aria-disabled']).toBe(true);
    expect(view.notices).toContain('The document changed after preview. Preview again before applying.');
  });
});


describe('stamp library current preview ownership', () => {
  it('builds a preview from the current JSON and import mode before repaint', () => {
    const p = fixture(); const view = render(p); view.json.onChange({ target: { value: serializePixelStampLibrary(p.document) } }); view.replace.onChange(); view.preview.onClick(); render(p).apply.onClick(); expect(p.onApply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: 'replace', totalCount: 1 }));
  });
  it.each(['json', 'mode'])('invalidates the old Apply callback immediately after a %s change', (kind) => {
    const p = fixture(); const view = prepare(p); if (kind === 'json') view.json.onChange({ target: { value: '' } }); else view.replace.onChange(); view.apply.onClick(); expect(p.onApply).not.toHaveBeenCalled();
  });
  it('cannot replay a cleared preview after uncertain completion', async () => {
    const p = fixture(); p.onApply.mockRejectedValue(new Error('Confirmation lost')); const view = prepare(p); view.apply.onClick(); await flush(); view.apply.onClick(); expect(p.onApply).toHaveBeenCalledOnce(); expect(render(p).apply['aria-disabled']).toBe(true);
  });
  it('retains the exact reviewed plan after a refusal and uses the new plan after explicit re-preview', async () => {
    const p = fixture(); p.onApply.mockResolvedValue(false); const view = prepare(p); view.apply.onClick(); await flush(); const original = p.onApply.mock.calls[0][0]; view.apply.onClick(); await flush(); expect(p.onApply.mock.calls[1][0]).toBe(original);
    render(p).replace.onChange(); render(p).preview.onClick(); view.apply.onClick(); await flush(); expect(p.onApply.mock.calls[2][0]).not.toBe(original); expect(p.onApply.mock.calls[2][0].mode).toBe('replace');
  });
  it('closes once and retires old controls', () => {
    const p = fixture(); const view = prepare(p); view.cancel.onClick(); view.cancel.onClick(); expect(p.onClose).toHaveBeenCalledOnce(); view.apply.onClick(); expect(p.onApply).not.toHaveBeenCalled();
  });
});


it('retires a stamp preview and pending feedback at layout cleanup', async () => {
  const p = fixture(); const pending = deferred<boolean>(); p.onApply.mockImplementation(() => pending.promise); const view = prepare(p); view.apply.onClick(); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); pending.reject(new Error('Late failure')); await flush(); view.apply.onClick(); view.cancel.onClick(); expect(p.onApply).toHaveBeenCalledOnce(); expect(p.onClose).not.toHaveBeenCalled(); expect(render(p).error).toBeUndefined();
});


describe('stamp library keyboard footer availability', () => {
  const reachable = (button: any, unavailable: boolean) => { expect(button.disabled).toBeUndefined(); expect(button['aria-disabled']).toBe(unavailable); };
  it.each(['', ' \n\t '])('keeps blank Preview and Apply reachable and silent for %j', value => {
    const p = fixture(); render(p).json.onChange({ target: { value } }); const view = render(p); reachable(view.preview, true); reachable(view.apply, true);
    view.preview.onClick(); view.apply.onClick(); expect(p.onApply).not.toHaveBeenCalled(); expect(render(p).error).toBeUndefined();
  });
  it('silently guards retained Preview against the latest blank JSON before repaint', () => {
    const p = fixture(), view = prepare(p); view.json.onChange({ target: { value: ' \n ' } }); view.preview.onClick(); expect(render(p).error).toBeUndefined(); expect(p.onApply).not.toHaveBeenCalled();
  });
  it('keeps a ready exact-plan Preview and Apply reachable', async () => {
    const p = fixture(), view = prepare(p); reachable(view.preview, false); reachable(view.apply, false); view.apply.onClick(); await flush(); expect(p.onApply).toHaveBeenCalledOnce();
  });
  it('retains both footer stops during a file read and requires a fresh preview after loading', async () => {
    const p = fixture(), view = prepare(p), read = deferred<string>(); view.file.onChange(fileEvent(() => read.promise));
    reachable(render(p).preview, true); reachable(render(p).apply, true); view.preview.onClick(); view.apply.onClick(); view.json.onChange({ target: { value: 'competing' } });
    expect(p.onApply).not.toHaveBeenCalled(); expect(render(p).json.value).toBe(view.json.value); expect(render(p).json.readOnly).toBe(true);
    read.resolve(view.json.value); await flush(); reachable(render(p).preview, false); reachable(render(p).apply, true);
  });
  it('retains pending Apply and Preview while serializing repeated callbacks', async () => {
    const p = fixture(), wait = deferred<boolean>(); p.onApply.mockImplementation(() => wait.promise); const view = prepare(p); view.apply.onClick();
    reachable(render(p).preview, true); reachable(render(p).apply, true); view.apply.onClick(); view.preview.onClick(); expect(p.onApply).toHaveBeenCalledOnce();
    wait.resolve(false); await flush(); reachable(render(p).apply, false); render(p).apply.onClick(); expect(p.onApply.mock.calls[1][0]).toBe(p.onApply.mock.calls[0][0]);
  });
  it('retains both footer stops while copying and blocks import until copy settles', async () => {
    const p = fixture(), wait = deferred<void>(), clipboard = vi.fn(() => wait.promise); vi.stubGlobal('window', { aidraw: { writeClipboardText: clipboard } });
    const view = prepare(p); view.copy.onClick(); reachable(render(p).preview, true); reachable(render(p).apply, true); view.apply.onClick(); view.preview.onClick();
    expect(clipboard).toHaveBeenCalledOnce(); expect(p.onApply).not.toHaveBeenCalled(); wait.resolve(); await flush(); reachable(render(p).preview, false); reachable(render(p).apply, false);
  });
  it('retains uncertain Apply as a guarded stop and keeps explicit Preview available', async () => {
    const p = fixture(); p.onApply.mockRejectedValue(new Error('Uncertain import')); const view = prepare(p); view.apply.onClick(); await flush();
    reachable(render(p).preview, false); reachable(render(p).apply, true); view.apply.onClick(); expect(p.onApply).toHaveBeenCalledOnce(); expect(render(p).error).toBe('Uncertain import');
  });
  it('retains the previous reviewed plan and both stops after a failed file read', async () => {
    const p = fixture(), view = prepare(p); view.file.onChange(fileEvent(() => Promise.reject(new Error('Read failed')))); await flush();
    reachable(render(p).preview, false); reachable(render(p).apply, false); expect(render(p).error).toBe('Read failed'); render(p).apply.onClick(); await flush(); expect(p.onApply).toHaveBeenCalledOnce();
  });
  it('retains expired Apply as a guarded stop after a revision changes', () => {
    const p = fixture(); prepare(p); p.document = { ...p.document, revision: p.document.revision + 1 }; const view = render(p); reachable(view.preview, false); reachable(view.apply, true); view.apply.onClick(); expect(p.onApply).not.toHaveBeenCalled();
  });
  it('retains expired Apply as a guarded stop across equal-revision document IDs', () => {
    const p = fixture(); prepare(p); p.document = { ...p.document, id: 'other' }; const view = render(p); reachable(view.preview, false); reachable(view.apply, true); view.apply.onClick(); expect(p.onApply).not.toHaveBeenCalled();
  });
});
