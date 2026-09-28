import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import * as preferences from '../../src/common/ordered-dither-preferences';

const names = ['updateDitherConfiguration', 'setDitherPhaseDraft', 'resetDitherPhaseDraft', 'commitDitherPhase', 'saveDitherPreset', 'applyDitherPreset', 'deleteDitherPreset'];
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const definitions: string[] = [];
const collect = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(parsed))) definitions.push(`const ${node.getText(parsed)};`); ts.forEachChild(node, collect); }; collect(parsed);
const compiled = ts.transpileModule(`(() => { ${definitions.join('\n')} return { ${names.join(',')} }; })()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function fixture() {
  const original: preferences.OrderedDitherPreferences = { current: { matrixSize: 4, coverage: 0.5, phaseX: 0, phaseY: 0 }, activePresetId: null, presets: [
    { id: 'a', name: 'A', matrixSize: 4, coverage: 0.25, phaseX: 1, phaseY: 1 },
    { id: 'b', name: 'B', matrixSize: 8, coverage: 0.75, phaseX: 2, phaseY: 3 },
  ] };
  let current = structuredClone(original); const notify = vi.fn(); let nextId = 0;
  const initialDraft = { phaseX: preferences.createOrderedDitherPhaseDraft(0, 4), phaseY: preferences.createOrderedDitherPhaseDraft(0, 4) };
  const ditherPhaseDraftStateRef = { current: initialDraft };
  const context = { ...preferences, orderedDitherPreferences: original, ditherPhaseX: 0, ditherPhaseY: 0, ditherMatrixSize: 4, ditherPhaseDrafts: initialDraft, ditherPhaseDraftStateRef,
    setDitherPhaseDraftState: (update: (draft: typeof initialDraft) => typeof initialDraft) => { ditherPhaseDraftStateRef.current = update(ditherPhaseDraftStateRef.current); },
    useEditorStore: { getState: () => ({ orderedDitherPreferences: current }) }, setOrderedDitherPreferences: (value: preferences.OrderedDitherPreferences) => { current = value; }, notify, createId: () => `preset-${++nextId}`,
  };
  const actions = runInNewContext(compiled, context) as Record<string, (...args: any[]) => any>;
  return { actions, notify, current: () => current, drafts: () => ditherPhaseDraftStateRef.current };
}

describe('dither context actions use current settings', () => {
  it('saves the current configuration without undoing an immediately preceding coverage edit', () => {
    const f = fixture(); f.actions.updateDitherConfiguration({ coverage: 0.375 }); f.actions.saveDitherPreset('Three eighths'); expect(f.current().current.coverage).toBe(0.375); expect(f.current().presets.at(-1)!.coverage).toBe(0.375);
  });
  it('preserves cumulative preset deletion before repaint', () => {
    const f = fixture(); f.actions.deleteDitherPreset('a'); f.actions.deleteDitherPreset('b'); expect(f.current().presets).toEqual([]);
  });
  it('keeps an applied preset configuration when editing one setting immediately afterward', () => {
    const f = fixture(); f.actions.applyDitherPreset('b'); f.actions.updateDitherConfiguration({ coverage: 0.625 }); expect(f.current().current).toEqual({ matrixSize: 8, coverage: 0.625, phaseX: 2, phaseY: 3 });
  });
  it('commits the latest signed phase text and preserves both axes across immediate commits', () => {
    const f = fixture(); f.actions.setDitherPhaseDraft('phaseX', '-13'); f.actions.commitDitherPhase('phaseX'); expect(f.current().current.phaseX).toBe(3); f.actions.setDitherPhaseDraft('phaseY', '6'); f.actions.commitDitherPhase('phaseY'); expect(f.current().current).toMatchObject({ phaseX: 3, phaseY: 2 });
  });
  it('cancels a stale phase draft after matrix authority changes and resets to current values', () => {
    const f = fixture(); f.actions.setDitherPhaseDraft('phaseX', '-13'); f.actions.applyDitherPreset('b'); f.actions.commitDitherPhase('phaseX'); expect(f.current().current).toEqual({ matrixSize: 8, coverage: 0.75, phaseX: 2, phaseY: 3 }); expect(f.drafts().phaseX.text).toBe('2'); f.actions.resetDitherPhaseDraft('phaseY'); expect(f.drafts().phaseY.text).toBe('3');
  });
});
