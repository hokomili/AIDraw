import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'AssetsPanel')!;
let expression = '';
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'manageLink') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
function fixture() {
  const pending: Array<{ resolve(value: any): void; reject(error: Error): void }> = [];
  const request = vi.fn(() => new Promise((resolve, reject) => { pending.push({ resolve, reject }); }));
  const document = { kind: 'pixel', id: 'project', revision: 2 }; let active = document;
  const listeners = new Set<() => void>();
  const context = { document, window: { aidraw: { managePixelLink: request } }, Error, notify: vi.fn(), linkLifetime: { current: { mounted: true, pending: false, retire: undefined as (() => void) | undefined } }, setLinkPending: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: active } }), subscribe: (listen: () => void) => { listeners.add(listen); return () => listeners.delete(listen); } } };
  const run = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
  return { context, request, run: (action = 'extract') => run('link', action), resolve: (value: any) => { for (const entry of pending.splice(0)) entry.resolve(value); }, reject: () => { for (const entry of pending.splice(0)) entry.reject(new Error('Reply lost')); }, leave: () => { active = { ...document, id: 'other' }; for (const listen of listeners) listen(); active = document; for (const listen of listeners) listen(); }, listeners };
}
describe('project link file-action ownership', () => {
  it('admits one operation before pending controls repaint', async () => {
    const f = fixture(); const first = f.run(); const second = f.run('relink'); f.resolve({ updated: true }); await second; await first; expect(f.request).toHaveBeenCalledOnce();
  });
  it('retires success after a document switch away and back', async () => {
    const f = fixture(); const pending = f.run(); f.leave(); f.resolve({ updated: true }); await pending; expect(f.context.notify).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('contains uncertainty and permits only an explicit retry', async () => {
    const f = fixture(); const pending = f.run(); f.reject(); await pending;
    expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.request).toHaveBeenCalledOnce();
    const retry = f.run(); f.resolve({ updated: true, message: 'Extracted tiles.' }); await retry; expect(f.request).toHaveBeenCalledTimes(2); expect(f.context.notify).toHaveBeenLastCalledWith('Extracted tiles.', 'success'); expect(f.listeners.size).toBe(0);
  });
  it('reports a partial extraction without announcing success', async () => {
    const f = fixture(); const pending = f.run(); f.resolve({ updated: false, filePath: '/project/out.png', message: 'The file was written; check the project link.' }); await pending;
    expect(f.context.notify).toHaveBeenCalledWith('The file was written; check the project link.', 'warning');
  });
  it('keeps cancellation quiet and retires unmounted notices', async () => {
    const f = fixture(); const cancelled = f.run(); f.resolve({ updated: false, cancelled: true }); await cancelled; expect(f.context.notify).not.toHaveBeenCalled();
    const pending = f.run(); f.context.linkLifetime.current.mounted = false; f.context.linkLifetime.current.retire?.(); f.resolve({ updated: true }); await pending;
    expect(f.context.notify).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
});
