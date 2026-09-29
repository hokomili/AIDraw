import { createElement, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterchangeReport, WorkspaceSnapshot } from '../../src/common/contracts';
import { useInterchangeReports } from '../../src/renderer/use-interchange-reports';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => {
  const effect = (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps, cleanup: setup() }; }); };
  return { ...await original<typeof import('react')>(),
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) hooks.values[index] = { deps, callback }; return hooks.values[index].callback; },
    useEffect: effect, useLayoutEffect: effect,
  };
});
const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
const initial = useEditorStore.getState();
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; useEditorStore.setState(initial, true); vi.unstubAllGlobals(); });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
const report = (id = 'first', documentId = 'A') => ({ id, documentIds: [documentId], documentNames: ['Artwork'], actor: { name: 'Human' }, kind: 'export', status: 'completed', format: 'png', createdAt: '2026-09-29T00:00:00Z', sourcePaths: [], destinationPaths: [], warnings: [], rasterized: [], fidelity: [] }) as unknown as InterchangeReport;
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'InterchangeReportDialog')!;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const notify = vi.fn(); const close = vi.fn(); const api = { listInterchangeReports: vi.fn(), exportInterchangeReport: vi.fn() };
  const snapshot = (id: string) => useEditorStore.setState({ snapshot: { activeDocumentId: id } as WorkspaceSnapshot }); snapshot('A'); useEditorStore.setState({ notify }); vi.stubGlobal('window', { aidraw: api });
  function ReportsHarness({ pulse }: { pulse: number }) { return useInterchangeReports('A', pulse); }
  const render = (pulse = 0) => { hooks.cursor = 0; const view = ReportsHarness({ pulse }); hooks.effects.splice(0).forEach((effect) => effect()); return view; };
  const store = Object.assign((selector: (state: typeof initial) => unknown) => selector(useEditorStore.getState()), { getState: useEditorStore.getState, subscribe: useEditorStore.subscribe });
  const Dialog = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, useEditorStore: store, ModalShell: 'dialog', actorIdentityLabel: () => 'Human', window: { aidraw: api } });
  const renderDialog = () => { hooks.cursor = 0; const elements = descendants(Dialog({ documentId: 'A', report: report(), onClose: close })); hooks.effects.splice(0).forEach((effect) => effect()); return { export: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary')!.props, close: elements.find((entry) => entry.type === 'button' && !entry.props.className)!.props, shell: elements.find((entry) => entry.type === 'dialog')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children }; };
  return { api, notify, close, snapshot, render, renderDialog };
}
describe('document-owned interchange report loading', () => {
  it('loads the exact document and allows only current list selection and exact close', async () => {
    const f = fixture(); const first = report(); f.api.listInterchangeReports.mockResolvedValue([first]); expect(f.render().loading).toBe(true); await flush();
    const a = f.render(); expect(f.api.listInterchangeReports).toHaveBeenCalledExactlyOnceWith('A'); expect(a.reports).toEqual([first]); expect(a.loading).toBe(false);
    a.select(report('other')); expect(f.render().selected).toBeUndefined(); a.select(first); a.close(report()); expect(f.render().selected).toBe(first); a.close(first); expect(f.render().selected).toBeUndefined();
  });
  it('ignores a replaced load and retires list handlers for removed reports', async () => {
    const f = fixture(); const old = deferred<InterchangeReport[]>(); const first = report(); const second = report('new'); f.api.listInterchangeReports.mockReturnValueOnce(old.promise).mockResolvedValueOnce([second]);
    f.render(); f.render(1); await flush(); old.resolve([first]); await flush(); expect(f.render(1).reports).toEqual([second]);
    const previous = f.render(1); f.api.listInterchangeReports.mockResolvedValue([]); f.render(2); await flush(); previous.select(second); expect(f.render(2).selected).toBeUndefined();
  });
  it('retains prior reports on failure and makes explicit Refresh one request', async () => {
    const f = fixture(); const first = report(); f.api.listInterchangeReports.mockResolvedValueOnce([first]).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    f.render(); await flush(); f.render(1); await flush(); const failed = f.render(1); expect(failed.error).toMatch(/could not be loaded/); expect(failed.reports).toEqual([first]);
    failed.refresh(); failed.refresh(); f.render(1); await flush(); const done = f.render(1); expect(f.api.listInterchangeReports).toHaveBeenCalledTimes(3); expect(done.reports).toEqual([]); expect(done.error).toBeUndefined();
  });
  it('rejects foreign reports and retires an A→B→A response with a refresh explanation', async () => {
    const f = fixture(); f.api.listInterchangeReports.mockResolvedValueOnce([report('other', 'B')]); f.render(); await flush(); expect(f.render().reports).toEqual([]); expect(f.render().error).toMatch(/could not be loaded/);
    const pending = deferred<InterchangeReport[]>(); f.api.listInterchangeReports.mockReturnValue(pending.promise); f.render().refresh(); f.render(); f.snapshot('B'); f.snapshot('A'); pending.resolve([report()]); await flush();
    expect(f.render().reports).toEqual([]); expect(f.render().loading).toBe(false); expect(f.render().error).toMatch(/document changed/);
  });
  it('does not write state or accept old handlers after unmount', async () => {
    const f = fixture(); const pending = deferred<InterchangeReport[]>(); f.api.listInterchangeReports.mockReturnValue(pending.promise); const old = f.render(); unmount(); const writes = hooks.writes; pending.reject(new Error('closed')); await flush(); old.refresh(); old.select(report()); expect(hooks.writes).toBe(writes); expect(f.api.listInterchangeReports).toHaveBeenCalledOnce();
  });
  it('keys report lists and selected dialogs independently by their document and report', () => {
    expect(source.includes('<InterchangeReportsPanel key={document.id} documentId={document.id} />')).toBe(true);
    expect(source.includes('<InterchangeReportDialog key={reports.selected.id} documentId={documentId}')).toBe(true);
    expect(source.includes('!reports.loading && !reports.error && reports.reports.length === 0')).toBe(true);
  });
});
describe('interchange report export dialog', () => {
  it('exports the original report once and keeps close inactive until completion', async () => {
    const f = fixture(); const pending = deferred<any>(); f.api.exportInterchangeReport.mockReturnValue(pending.promise); const view = f.renderDialog(); view.export.onClick(); view.export.onClick(); view.close.onClick(); view.shell.onClose();
    expect(f.api.exportInterchangeReport).toHaveBeenCalledExactlyOnceWith('first'); expect(f.close).not.toHaveBeenCalled(); expect(f.renderDialog().close.disabled).toBe(true); expect(f.renderDialog().export.disabled).toBe(true);
    pending.resolve({ exported: true, filePath: '/art/report.json' }); await flush(); expect(f.notify).toHaveBeenCalledWith('Saved report to /art/report.json.', 'success'); expect(f.renderDialog().export.disabled).toBe(false);
    f.renderDialog().close.onClick(); view.shell.onClose(); view.export.onClick(); expect(f.close).toHaveBeenCalledOnce(); expect(f.api.exportInterchangeReport).toHaveBeenCalledOnce();
  });
  it.each(['cancelled', 'missing', 'rejected'] as const)('retains the dialog and settles %s without replay', async (result) => {
    const f = fixture(); if (result === 'rejected') f.api.exportInterchangeReport.mockRejectedValue(new Error('lost reply')); else f.api.exportInterchangeReport.mockResolvedValue({ exported: false, cancelled: result === 'cancelled' });
    f.renderDialog().export.onClick(); await flush(); const view = f.renderDialog(); expect(view.export.disabled).toBe(false); expect(f.close).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled(); expect(f.api.exportInterchangeReport).toHaveBeenCalledOnce();
    if (result === 'cancelled') expect(view.error).toBeUndefined(); else expect(view.error).toMatch(result === 'missing' ? /not exported/ : /could not be confirmed/);
  });
  it('retires completion across a document switch, including a return before repaint', async () => {
    const f = fixture(); const pending = deferred<any>(); f.api.exportInterchangeReport.mockReturnValue(pending.promise); const view = f.renderDialog(); view.export.onClick(); f.snapshot('B'); f.snapshot('A'); pending.resolve({ exported: true, filePath: '/art/report.json' }); await flush();
    expect(f.notify).not.toHaveBeenCalled(); expect(f.renderDialog().export.disabled).toBe(false);
  });
  it('ignores replies and retained controls after layout cleanup', async () => {
    const f = fixture(); const pending = deferred<any>(); f.api.exportInterchangeReport.mockReturnValue(pending.promise); const view = f.renderDialog(); view.export.onClick(); unmount(); const writes = hooks.writes;
    pending.reject(new Error('closed')); await flush(); view.export.onClick(); view.close.onClick(); expect(hooks.writes).toBe(writes); expect(f.notify).not.toHaveBeenCalled(); expect(f.close).not.toHaveBeenCalled(); expect(f.api.exportInterchangeReport).toHaveBeenCalledOnce();
  });
});
