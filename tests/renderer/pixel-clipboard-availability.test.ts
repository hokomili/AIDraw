import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { PixelSelectionClipboardReadResult } from '../../src/common/contracts';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), effects: string[] = [];
const visit = (node: ts.Node) => {
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes("window.addEventListener('focus', refreshClipboardAvailability)")) effects.push(node.arguments[0].getText(parsed));
  ts.forEachChild(node, visit);
};
visit(parsed); if (effects.length !== 1) throw new Error('Expected one clipboard availability effect');
const compiled = ts.transpileModule(`(${effects[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
type Status = PixelSelectionClipboardReadResult['status'];
type Answer = Status | 'rejected';
const answers: Answer[] = ['valid', 'png', 'invalid', 'absent', 'incompatible', 'rejected'];
const available = (answer: Answer) => answer === 'valid' || answer === 'png';
function fixture() {
  const listeners = new Set<() => void>(), writes: boolean[] = [], reads: Array<{ resolve: (value: { status: Status }) => void; reject: (error: Error) => void }> = [];
  let value = false;
  const install = (scope: 'sprite' | 'finite-map' | 'infinite-map' = 'sprite', localClipboard = false) => {
    const setup = runInNewContext(compiled, {
      tilemap: scope === 'sprite' ? undefined : { id: 'map', infinite: scope === 'infinite-map' }, localSelectionClipboard: localClipboard ? { kind: 'tile' } : undefined,
      setClipboardAvailable: (next: boolean) => { writes.push(next); value = next; },
      window: { aidraw: { readPixelSelectionClipboard: () => {
        let resolve!: (result: { status: Status }) => void, reject!: (error: Error) => void;
        const pending = new Promise<{ status: Status }>((yes, no) => { resolve = yes; reject = no; }); reads.push({ resolve, reject }); return pending;
      } }, addEventListener: (_kind: string, callback: () => void) => listeners.add(callback), removeEventListener: (_kind: string, callback: () => void) => listeners.delete(callback) },
    }) as () => (() => void) | undefined;
    const cleanup = setup(); return { cleanup: cleanup ?? (() => undefined), saved: [...listeners].at(-1) };
  };
  const settle = async (index: number, answer: Answer) => { if (answer === 'rejected') reads[index].reject(new Error('Unavailable clipboard')); else reads[index].resolve({ status: answer }); await Promise.resolve(); };
  return { listeners, writes, reads, install, settle, value: () => value, focus: () => { for (const listener of listeners) listener(); } };
}

describe('pixel clipboard availability refresh ownership', () => {
  it.each(answers.flatMap(older => answers.map(latest => ({ older, latest }))))('ignores superseded $older after latest $latest', async ({ older, latest }) => {
    const f = fixture(), current = f.install(); f.focus(); await f.settle(1, latest); await f.settle(0, older);
    expect(f.reads).toHaveLength(2); expect(f.writes).toEqual([available(latest)]); expect(f.value()).toBe(available(latest)); current.cleanup();
  });
  it.each(answers)('ignores superseded %s while the latest refresh remains pending', async (answer) => {
    const f = fixture(), current = f.install(); f.focus(); await f.settle(0, answer);
    expect(f.writes).toEqual([]); expect(f.value()).toBe(false); await f.settle(1, 'png'); expect(f.writes).toEqual([true]); current.cleanup();
  });
  it.each(answers)('accepts current %s availability', async (answer) => {
    const f = fixture(), current = f.install(); expect(f.reads).toHaveLength(1); await f.settle(0, answer);
    expect(f.writes).toEqual([available(answer)]); expect(f.value()).toBe(available(answer)); current.cleanup();
  });
  it.each(answers)('accepts a later current %s focus refresh', async (answer) => {
    const f = fixture(), current = f.install(); await f.settle(0, 'png'); f.focus(); await f.settle(1, answer);
    expect(f.reads).toHaveLength(2); expect(f.writes).toEqual([true, available(answer)]); expect(f.value()).toBe(available(answer)); current.cleanup();
  });
  it.each((['replacement', 'unmount'] as const).flatMap(retirement => answers.map(answer => ({ retirement, answer }))))('ignores a retired $answer result after $retirement', async ({ retirement, answer }) => {
    const f = fixture(), previous = f.install(); previous.cleanup(); const current = retirement === 'replacement' ? f.install() : undefined;
    expect(f.listeners.has(previous.saved!)).toBe(false); expect(f.listeners.size).toBe(current ? 1 : 0); await f.settle(0, answer);
    expect(f.writes).toEqual([]); expect(f.value()).toBe(false); if (current) { await f.settle(1, 'png'); expect(f.writes).toEqual([true]); } current?.cleanup();
  });
  it.each(['replacement', 'unmount'] as const)('rejects retired refresh invocation after %s', (retirement) => {
    const f = fixture(), previous = f.install(); previous.cleanup(); const current = retirement === 'replacement' ? f.install() : undefined, count = f.reads.length;
    previous.saved!(); expect(f.reads).toHaveLength(count); expect(f.writes).toEqual([]); expect(f.listeners.size).toBe(current ? 1 : 0); current?.cleanup();
  });
  it.each((['finite-map', 'infinite-map'] as const).flatMap(scope => [false, true].map(localClipboard => ({ scope, localClipboard }))))('keeps $scope local clipboard=$localClipboard independent of system reads', ({ scope, localClipboard }) => {
    const f = fixture(), current = f.install(scope, localClipboard); expect(f.reads).toEqual([]); expect(f.listeners.size).toBe(0); expect(f.writes).toEqual([localClipboard]); expect(f.value()).toBe(localClipboard); current.cleanup();
  });
});
