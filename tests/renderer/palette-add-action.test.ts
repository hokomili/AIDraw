import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function expression(name: string, context: Record<string, unknown>) {
  let text = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) text = node.initializer!.getText(parsed);
    if (name === 'addPaletteEntry' && !text && ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onAdd' && node.initializer && ts.isJsxExpression(node.initializer)) text = node.initializer.expression!.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(panel);
  if (!text) throw new Error('Missing palette callback ' + name);
  return runInNewContext(ts.transpileModule('(' + text + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function commitSource(context: Record<string, unknown>) {
  let text = '';
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('paletteDocumentRef.current = document')) text = node.arguments[0].getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(panel);
  if (text) runInNewContext(ts.transpileModule('(' + text + ')()', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function fixture(length = 254) {
  const document = createPixelDocument('sprite', 'Palette Add source'); document.revision = 4;
  document.palette = Array.from({ length }, (_, index) => ({ id: 'color-' + index, name: 'Color ' + index, color: index ? '#123456' : '#00000000' }));
  const busy = { current: false }, adopted = { current: document }, waiting = { current: undefined as number | undefined }, mounted = { current: true }, scope = new AbortController();
  let live = document;
  const replies: ((value: boolean) => void)[] = [];
  const applyTransaction = vi.fn(() => new Promise<boolean>(resolve => replies.push(resolve)));
  const setPending = vi.fn((value: boolean) => { busy.current = value; });
  const context: Record<string, unknown> = { document, paletteMountedRef: mounted, paletteSelectionScopeRef: { current: scope }, paletteDocumentRef: adopted, paletteAwaitingRevisionRef: waiting, paletteActionPendingRef: busy, setPaletteActionPending: setPending, applyTransaction, createId: () => 'color-new', useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
  context.apply = expression('apply', context);
  const add = expression('addPaletteEntry', context);
  return { document, busy, waiting, mounted, scope, applyTransaction, setPending, add, reply: (value: boolean) => replies.at(-1)!(value), adopt: (next: PixelDocument) => { live = next; adopted.current = next; commitSource({ ...context, document: next }); const current: Record<string, unknown> = { ...context, document: next }; current.apply = expression('apply', current); return expression('addPaletteEntry', current); } };
}
const flush = async () => { for (let index = 0; index < 4; index++) await Promise.resolve(); };

describe('palette Add source ownership', () => {
  it('admits one append synchronously while its first reply waits', async () => {
    const f = fixture(); f.add(); f.add(); expect(f.applyTransaction).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.reply(false); await flush(); expect(f.busy.current).toBe(false);
  });
  it('holds an early success until the committed source revision arrives', async () => {
    const f = fixture(); f.add(); f.reply(true); await flush(); f.add(); expect(f.applyTransaction).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true);
    const next = structuredClone(f.document); next.revision++; next.palette.push({ id: 'color-new', name: 'Color 254', color: '#ff6b7a' }); const current = f.adopt(next); expect(f.busy.current).toBe(false); current(); expect(f.applyTransaction).toHaveBeenCalledTimes(2); f.reply(false); await flush();
  });
  it('refuses the full-palette callback without entering a pending lane', () => {
    const f = fixture(256); f.add(); expect(f.applyTransaction).not.toHaveBeenCalled(); expect(f.busy.current).toBe(false); expect(f.setPending).not.toHaveBeenCalled();
  });
  it('refuses an old source callback after a newer revision is committed', () => {
    const f = fixture(); const next = structuredClone(f.document); next.revision++; f.adopt(next); f.add(); expect(f.applyTransaction).not.toHaveBeenCalled();
  });
  it('retires old callbacks and completion without writing component state', async () => {
    const f = fixture(); f.add(); f.mounted.current = false; f.scope.abort(); f.reply(true); await flush(); f.add(); expect(f.applyTransaction).toHaveBeenCalledOnce(); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.busy.current).toBe(false); expect(f.waiting.current).toBeUndefined();
  });
  it('retains the exact append payload and permits a deliberate refused retry', async () => {
    const f = fixture(); f.add(); expect(f.applyTransaction.mock.calls[0]).toEqual(['Add palette color', [{ kind: 'pixel.palette.replace', palette: [...f.document.palette, { id: 'color-new', name: 'Color 254', color: '#ff6b7a' }] }], f.document.id, 4]); f.reply(false); await flush(); expect(f.applyTransaction).toHaveBeenCalledOnce(); f.add(); expect(f.applyTransaction).toHaveBeenCalledTimes(2); f.reply(false); await flush();
  });
  it('releases after a success whose source publication preceded the reply', async () => {
    const f = fixture(); f.add(); const next = structuredClone(f.document); next.revision++; const current = f.adopt(next); f.reply(true); await flush(); expect(f.busy.current).toBe(false); current(); expect(f.applyTransaction).toHaveBeenCalledTimes(2); f.reply(false); await flush();
  });
});
