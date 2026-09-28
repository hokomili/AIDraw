import { createDefaultBitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBitmapFontDraftSource } from '../../src/renderer/use-bitmap-font-draft-source';

const state = vi.hoisted(() => ({ value: undefined as any }));
vi.mock('react', () => ({ useState: (initial: () => unknown) => {
  state.value ??= initial(); return [state.value, (update: any) => { state.value = typeof update === 'function' ? update(state.value) : update; }];
} }));
afterEach(() => { state.value = undefined; });

describe('bitmap font draft source ownership', () => {
  it('retains the original source identity through identical cloned snapshots', () => {
    const font = createDefaultBitmapFont(); const first = useBitmapFontDraftSource(font);
    const next = useBitmapFontDraftSource(structuredClone(font));
    expect(next.font).toBe(first.font); expect(next.changed).toBe(false);
  });

  it('keeps an externally changed source as a conflict until explicit reload', () => {
    const font = createDefaultBitmapFont(); useBitmapFontDraftSource(font);
    const changed = { ...font, name: 'External name' }; const draft = useBitmapFontDraftSource(changed);
    expect(draft.font).toBe(font); expect(draft.changed).toBe(true);
    draft.reload(); const reloaded = useBitmapFontDraftSource(changed);
    expect(reloaded.font).toBe(changed); expect(reloaded.changed).toBe(false);
    draft.accept({ ...font, name: 'Old completion' }); expect(useBitmapFontDraftSource(changed).font).toBe(changed);
  });

  it('accepts an exact own edit without mutating the predecessor and matches its canonical snapshot', () => {
    const font = createDefaultBitmapFont(); const draft = useBitmapFontDraftSource(font);
    const accepted = { ...font, name: 'Committed' }; draft.accept(accepted);
    const latest = useBitmapFontDraftSource(structuredClone(accepted));
    expect(latest.font).toBe(accepted); expect(latest.changed).toBe(false); expect(font.name).not.toBe('Committed');
    draft.accept({ ...font, name: 'Duplicate completion' }); expect(useBitmapFontDraftSource(accepted).font).toBe(accepted);
  });

  it('rejects callbacks from a previous font visit even after leaving and returning', () => {
    const font = createDefaultBitmapFont(); const first = useBitmapFontDraftSource(font);
    useBitmapFontDraftSource({ ...font, id: 'other' }); const returned = useBitmapFontDraftSource(structuredClone(font));
    first.accept({ ...font, name: 'Old result' }); expect(useBitmapFontDraftSource(font).font).toBe(returned.font);
    returned.accept({ ...font, id: 'wrong-target' }); expect(useBitmapFontDraftSource(font).font?.id).toBe(font.id);
  });

  it('retires removed sources without letting their old reload restore them', () => {
    const font = createDefaultBitmapFont(); const old = useBitmapFontDraftSource(font);
    expect(useBitmapFontDraftSource(undefined).font).toBeUndefined(); old.reload();
    expect(useBitmapFontDraftSource(undefined).font).toBeUndefined();
  });
});
