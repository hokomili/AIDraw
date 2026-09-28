import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let expression = '';
const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('focusAfterCloseRef.current')) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
function fixture(ids: string[], bodyFocused: boolean) {
  const focus = vi.fn(); const body = {}; const document = { body, activeElement: bodyFocused ? body : { isConnected: true } };
  const context = { documents: ids.map((id) => ({ id })), snapshot: { activeDocumentId: 'survivor' }, document, window: { requestAnimationFrame: vi.fn((action: () => void) => { action(); return 1; }), cancelAnimationFrame: vi.fn() }, focusAfterCloseRef: { current: 'closing' as string | undefined }, viewportRef: { current: { querySelector: () => ({ focus }) } } };
  const effect = runInNewContext(`(() => { ${ts.transpileModule(`const effect = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return effect; })()`, context);
  return { context, effect, focus };
}
describe('document-close focus recovery ownership', () => {
  it('waits for the requested document to disappear instead of reacting to another tab activation', () => {
    const f = fixture(['closing', 'survivor'], true); f.effect(); expect(f.context.window.requestAnimationFrame).not.toHaveBeenCalled(); expect(f.focus).not.toHaveBeenCalled();
  });
  it('preserves a newer focus choice after the requested tab closes', () => {
    const f = fixture(['survivor'], false); f.effect(); expect(f.focus).not.toHaveBeenCalled();
  });
  it('recovers focus from the body after the requested tab disappears', () => {
    const f = fixture(['survivor'], true); const cleanup = f.effect(); expect(f.focus).toHaveBeenCalledOnce(); cleanup(); expect(f.context.window.cancelAnimationFrame).toHaveBeenCalledOnce();
  });
  it('checks a newer focus choice again when scheduled recovery runs', () => {
    const f = fixture(['survivor'], true); let tick!: () => void; f.context.window.requestAnimationFrame.mockImplementation((action) => { tick = action; return 1; });
    f.effect(); f.context.document.activeElement = { isConnected: true }; tick(); expect(f.focus).not.toHaveBeenCalled(); expect(f.context.focusAfterCloseRef.current).toBeUndefined();
  });
});
