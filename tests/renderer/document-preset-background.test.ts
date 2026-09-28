import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { NewDocumentOptionsSchema } from '@aidraw/core';
import { colorWithRgb } from '../../src/common/palette-color';
import { newDocumentPresetDraft, prepareNewDocumentOptions } from '../../src/renderer/new-document-draft';
import { pixelDimension } from '../../src/renderer/pixel-project-sizing';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const dialog = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'NewDocumentDialog')!;
const callbacks: Record<string, string> = {}; let input = '';
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.initializer) callbacks[node.name.getText(parsed)] = node.initializer.getText(parsed); if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.getText(parsed).includes('aria-label="Artboard background color"')) input = node.getText(parsed); ts.forEachChild(node, visit); }; visit(dialog);
const compile = (code: string) => ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
function fixture(backgroundColor = '#ffffff') {
  const context: Record<string, any> = { React: { createElement }, pixelDimension, colorWithRgb, newDocumentPresetDraft, prepareNewDocumentOptions, newDocumentDefinitions: [{ kind: "illustration", width: 64, height: 64 }], dialogActions: { current: { open: true, pending: false } }, definition: { width: 64, height: 64 }, kind: 'illustration', width: '64', height: '64', backgroundMode: 'solid', backgroundColor };
  context.draftRef = { get current() { return { ...context, name: '', presetName: '', tileWidth: '16', tileHeight: '16', orientation: 'orthogonal', infinite: false }; } };
  context.setDraft = (next: object) => Object.assign(context, next);
  context.setDraftField = (key: string, value: any) => { context[key] = typeof value === 'function' ? value(context[key]) : value; };
  return { context, apply: (background: string | null) => {
    const preset = { id: 'preset', kind: 'illustration', options: { kind: 'illustration', width: 32, height: 48, background } };
    context.customPresetsRef = { current: [preset] }; runInNewContext(compile(callbacks.applyPreset), context)(preset);
  }, options: () => runInNewContext(compile(callbacks.configuredOptions), context)(), input: () => (runInNewContext(compile(input), context) as ReactElement<any>).props };

}
describe('reusable document-preset background alpha', () => {
  it.each(['#33669980', '#33669900'])('retains %s when applying and reusing a preset', (color) => {
    const f = fixture(); f.apply(color); expect(f.options()).toMatchObject({ width: 32, height: 48, background: color }); expect(NewDocumentOptionsSchema.parse(f.options()).background).toBe(color);
  });
  it('shows RGB in the native color input while retaining alpha during RGB edits', () => {
    const f = fixture('#33669980'); expect(f.input().value).toBe('#336699'); f.input().onChange({ target: { value: '#abcdef' } }); expect(f.options().background).toBe('#abcdef80');
  });
  it('preserves explicit transparent mode and ordinary opaque colors', () => {
    const f = fixture(); f.apply(null); expect(f.options().background).toBeNull(); f.apply('#123456'); f.input().onChange({ target: { value: '#abcdef' } }); expect(f.options().background).toBe('#abcdef');
  });
});
