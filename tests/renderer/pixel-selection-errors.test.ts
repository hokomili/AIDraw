import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    if (name.startsWith('button:') && ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onClick' && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression?.getText(parsed).includes(name.slice(7))) expression = node.initializer.expression.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing callback ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
const routes = [
  ['copy', 'copyLocalSelection'], ['cut', 'cutLocalSelection'], ['paste', 'pasteLocalSelection'], ['delete', 'deleteSelection'],
  ['button:copyLocalSelection', 'copyLocalSelection'], ['button:cutLocalSelection', 'cutLocalSelection'], ['button:pasteLocalSelection', 'pasteLocalSelection'], ['button:deleteSelection', 'deleteSelection'],
  ["button:transformSelection('flip-horizontal')", 'transformSelection'], ["button:transformSelection('flip-vertical')", 'transformSelection'],
  ["button:transformSelection('rotate-clockwise')", 'transformSelection'], ["button:transformSelection('rotate-counterclockwise')", 'transformSelection'],
] as const;
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe('pixel selection failure reporting (production callbacks)', () => {
  it.each(routes)('%s reports an uncertain result once without replaying', async (route, method) => {
    let fail!: (error: Error) => void; const pending = new Promise<void>((_resolve, reject) => { fail = reject; });
    // Observe the mock's promise independently so the predecessor's missing catch
    // is reported as missing user feedback, not a test-runner unhandled rejection.
    const observed = pending.catch(() => undefined); const action = vi.fn(() => pending); const notify = vi.fn();
    const context: Record<string, unknown> = { active: true, [method]: action, notify, frameActions: { isCurrent: () => true } };
    context.runSelectionCommand = callback('runSelectionCommand', context);
    if (route.startsWith('button:')) callback(route, context)(); else callback('onSelectionCommand', context)({ detail: route });
    expect(action).toHaveBeenCalledOnce(); expect(notify).not.toHaveBeenCalled();
    fail(new Error('Lost lock or transaction reply')); await observed; await flush(); expect(action).toHaveBeenCalledOnce(); expect(notify).toHaveBeenCalledWith(expect.stringContaining('Could not confirm'), 'warning');
  });

  it('starts intent synchronously and preserves deliberate false/no-op results without extra warnings', async () => {
    const notify = vi.fn(); const run = callback('runSelectionCommand', { notify, frameActions: { isCurrent: () => true } }); let started = false;
    const pending = run(async () => { started = true; return false; }); expect(started).toBe(true); await pending; expect(notify).not.toHaveBeenCalled();
    await run(async () => true); expect(notify).not.toHaveBeenCalled();
  });

  it('contains a synchronous planning exception and a late cleanup failure without claiming rollback', async () => {
    const notify = vi.fn(); const run = callback('runSelectionCommand', { notify, frameActions: { isCurrent: () => true } });
    await run(() => { throw new Error('Invalid plan'); }); expect(notify).toHaveBeenCalledOnce();
    let committed = false; await run(async () => { committed = true; throw new Error('Lock release reply lost'); });
    expect(committed).toBe(true); expect(notify).toHaveBeenCalledTimes(2); expect(notify.mock.calls.every(([message]) => !String(message).includes('Nothing was applied'))).toBe(true);
  });

  it('gives pointer selection movement the same failure reporter', () => {
    expect(source.includes("await runSelectionCommand(() => transformSelection('move', offset))")).toBe(true);
  });
});

describe('pixel selection failure source ownership', () => {
  it.each(routes)('%s keeps a detached source quiet when its uncertain result arrives', async (route, method) => {
    let reject!: (error: Error) => void; const pending = new Promise<void>((_resolve, fail) => { reject = fail; });
    const action = vi.fn(() => pending), notify = vi.fn(), frameActions = createSpriteFrameActionGuard(() => true); frameActions.attach();
    const context: Record<string, unknown> = { active: true, [method]: action, notify, frameActions }; context.runSelectionCommand = callback('runSelectionCommand', context);
    if (route.startsWith('button:')) callback(route, context)(); else callback('onSelectionCommand', context)({ detail: route });
    expect(action).toHaveBeenCalledOnce(); frameActions.detach(); expect(frameActions.isCurrent()).toBe(false); reject(new Error('Lost lock or transaction reply')); await flush();
    expect(action).toHaveBeenCalledOnce(); expect(notify).not.toHaveBeenCalled();
  });
  it('keeps current uncertainty feedback after same-source supersession', async () => {
    let reject!: (error: Error) => void; const pending = new Promise<void>((_resolve, fail) => { reject = fail; });
    const action = vi.fn(() => pending), notify = vi.fn(), frameActions = createSpriteFrameActionGuard(() => true); frameActions.attach();
    const run = callback('runSelectionCommand', { notify, frameActions }), running = run(action); frameActions.supersede(); expect(frameActions.isCurrent()).toBe(true);
    reject(new Error('Lock release reply lost')); await running; expect(action).toHaveBeenCalledOnce(); expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not confirm'), 'warning');
    expect(notify.mock.calls.every(([message]) => !String(message).includes('Nothing was applied'))).toBe(true);
  });
});
