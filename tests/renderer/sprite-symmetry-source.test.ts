import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { effectiveSpriteSymmetry, withSpriteSymmetryAxes, withSpriteSymmetryMode, type SpriteSymmetryPreferences } from '../../src/common/sprite-symmetry';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function fixture() {
  let expression = ''; let modeExpression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'saveSymmetryAxes') expression = node.initializer!.getText(parsed); if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'saveSymmetryMode') modeExpression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  if (!expression) throw new Error('Missing symmetry source callback');
  const sprite = { id: 'sprite', type: 'sprite', width: 8, height: 6 };
  const document = { id: 'document', kind: 'pixel', activeAssetId: 'sprite', pixelAssets: { sprite } };
  const target = { documentId: document.id, spriteId: sprite.id, width: sprite.width, height: sprite.height };
  const initial: SpriteSymmetryPreferences = { mode: 'both', bindings: [] };
  const state = { snapshot: { activeDocument: document }, symmetryPreferences: initial, setSpriteSymmetryPreferences: vi.fn((value: SpriteSymmetryPreferences) => { state.symmetryPreferences = value; }) };
  const notify = vi.fn();
  const save = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { document, sprite, symmetryPreferences: initial, symmetry: effectiveSpriteSymmetry(initial, target), setSpriteSymmetryPreferences: state.setSpriteSymmetryPreferences, useEditorStore: { getState: () => state }, withSpriteSymmetryAxes, withSpriteSymmetryMode, effectiveSpriteSymmetry, notify });
  const mode = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${modeExpression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { useEditorStore: { getState: () => state }, withSpriteSymmetryMode });
  return { state, save, mode, target, notify };
}

describe('symmetry source admission', () => {
  it('preserves current mode and unrelated sprite bindings when applying reviewed axes', () => {
    const f = fixture(); f.state.symmetryPreferences = withSpriteSymmetryAxes({ mode: 'vertical', bindings: [] }, { ...f.target, spriteId: 'other', horizontalAxis: 1, verticalAxis: 2 });
    const result = f.save(1.5, 4.5); expect(f.state.symmetryPreferences.mode).toBe('vertical'); expect(f.state.symmetryPreferences.bindings).toHaveLength(2); expect(result).toBe(true);
  });
  it('refuses an original-axis draft after the current axes change', () => {
    const f = fixture(); f.state.symmetryPreferences = withSpriteSymmetryAxes(f.state.symmetryPreferences, { ...f.target, horizontalAxis: 1, verticalAxis: 1 });
    const result = f.save(1.5, 4.5); expect(f.state.setSpriteSymmetryPreferences).not.toHaveBeenCalled(); expect(result).toBe(false);
  });
  it.each(['document', 'sprite', 'size'])('refuses the old callback after a %s switch', (change) => {
    const f = fixture(); const current = structuredClone(f.state.snapshot.activeDocument);
    if (change === 'document') current.id = 'other'; else if (change === 'sprite') current.activeAssetId = 'other'; else current.pixelAssets.sprite.width = 9;
    f.state.snapshot.activeDocument = current;
    const result = f.save(1.5, 4.5); expect(f.state.setSpriteSymmetryPreferences).not.toHaveBeenCalled(); expect(result).toBe(false);
  });
  it('keeps newly saved axes when changing the current global mode', () => {
    const f = fixture(); f.save(1.5, 4.5); f.mode('horizontal');
    expect(f.state.symmetryPreferences.mode).toBe('horizontal'); expect(f.state.symmetryPreferences.bindings).toEqual([{ ...f.target, horizontalAxis: 1.5, verticalAxis: 4.5 }]);
  });
  it('surfaces an uncertain setter failure instead of declaring a known refusal', () => {
    const f = fixture(); f.state.setSpriteSymmetryPreferences.mockImplementation((value) => { f.state.symmetryPreferences = value; throw new Error('Transport unavailable'); });
    expect(() => f.save(1.5, 4.5)).toThrow('Transport unavailable'); expect(f.state.symmetryPreferences.bindings[0]).toMatchObject({ horizontalAxis: 1.5, verticalAxis: 4.5 });
  });
});
