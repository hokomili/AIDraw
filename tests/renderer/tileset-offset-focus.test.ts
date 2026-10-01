import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => { if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'button') { if (node.getText(parsed).includes('Apply drawing offset')) expressions.apply = node.getText(parsed); if (node.getText(parsed).includes('Reset offset')) expressions.reset = node.getText(parsed); } ts.forEachChild(node, visit); }; visit(panel);
const cases = [
  { name: 'no draft', draft: false, matches: true, stale: false, pending: false, livePending: false },
  { name: 'changed draft', draft: true, matches: false, stale: false, pending: false, livePending: false },
  { name: 'same-value draft', draft: true, matches: true, stale: false, pending: false, livePending: false },
  { name: 'stale draft', draft: true, matches: false, stale: true, pending: false, livePending: false },
  { name: 'pending changed draft', draft: true, matches: false, stale: false, pending: true, livePending: true },
  { name: 'pending publication makes draft stale', draft: true, matches: false, stale: true, pending: true, livePending: true },
  { name: 'pending before repaint', draft: true, matches: false, stale: false, pending: false, livePending: true },
];
describe('drawing-offset action keyboard stops', () => {
  it.each(cases)('$name stays reachable and guards only unavailable activation', flags => {
    const applyDrawingOffset = vi.fn(); const setDrawingOffsetDraft = vi.fn(); const draft = flags.draft ? { revision: 0, x: '4', y: '-3' } : undefined;
    const context = { drawingOffsetDraft: draft, drawingOffsetDraftRef: { current: draft }, drawingOffsetDraftMatchesTileset: flags.matches, drawingOffsetDraftIsStale: flags.stale, drawingOffsetPending: flags.pending, drawingOffsetPendingRef: { current: flags.livePending }, applyDrawingOffset, setDrawingOffsetDraft, React: { createElement: (_tag: unknown, props: Record<string, any>) => props } };
    const control = (name: string) => { expect(expressions[name]).toBeTruthy(); const code = ts.transpileModule(`const button = ${expressions[name]};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText; return runInNewContext(`(() => { ${code}; return button; })()`, context) as Record<string, any>; };
    const apply = control('apply'); const reset = control('reset');
    for (const button of [apply, reset]) { expect(button.disabled).not.toBe(true); expect(button.tabIndex).not.toBe(-1); }
    expect(Boolean(apply['aria-disabled'])).toBe(flags.matches || flags.stale || flags.pending); expect(Boolean(reset['aria-disabled'])).toBe(!flags.draft || flags.pending);
    apply.onClick(); reset.onClick(); expect(applyDrawingOffset).toHaveBeenCalledTimes(flags.matches || flags.stale || flags.livePending ? 0 : 1); expect(setDrawingOffsetDraft).toHaveBeenCalledTimes(!flags.draft || flags.livePending ? 0 : 1); if (flags.draft && !flags.livePending) expect(setDrawingOffsetDraft).toHaveBeenCalledWith(undefined);
  });
});
