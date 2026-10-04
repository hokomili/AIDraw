import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import type { OrderedDitherPreferences } from '../../src/common/ordered-dither-preferences';
import { DitherPresetDialog, OrderedDitherPhaseInput } from '../../src/renderer/components/DitherPresetDialog';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (initial: unknown) => ({ current: initial }) }));
function bindPhaseInput<T>(input: ReactElement<T>): ReactElement<T> {
  const props = input.props as any;
  const native = { isConnected: true, value: String(props.value ?? ''), blur: () => undefined as void };
  props.ref?.(native);
  return { ...input, props: { ...props,
    onChange: (event: any) => { native.value = event.currentTarget?.value ?? event.target.value; props.onChange({ ...event, currentTarget: native }); },
    onBlur: () => props.onBlur({ currentTarget: native }),
    onKeyDown: (event: any) => { native.blur = () => event.currentTarget.blur(); props.onKeyDown({ ...event, currentTarget: native }); },
  } } as ReactElement<T>;
}

const preferences: OrderedDitherPreferences = {
  current: { matrixSize: 8, coverage: 0.375, phaseX: 7, phaseY: 2 },
  presets: [{ id: 'fine-shade', name: 'Fine shade', matrixSize: 8, coverage: 0.375, phaseX: 7, phaseY: 2 }],
  activePresetId: 'fine-shade',
};

describe('ordered dither settings', () => {
  it('keeps keyboard drafts intact and commits or cancels only at the field boundary', () => {
    const changed: string[] = [];
    const actions: string[] = [];
    const field = OrderedDitherPhaseInput({
      axis: 'X',
      draft: '-13',
      onDraftChange: (value) => changed.push(value),
      onCommit: () => actions.push('commit'),
      onCancel: () => actions.push('cancel'),
    }) as ReactElement<{ children: ReactNode }>;
    type InputProps = {
      type: string;
      value: string;
      onChange(event: { target: { value: string } }): void;
      onBlur(): void;
      onKeyDown(event: { key: string; nativeEvent: { isComposing: boolean }; preventDefault(): void; stopPropagation(): void; currentTarget: { blur(): void } }): void;
    };
    const input = bindPhaseInput(Children.toArray(field.props.children).find(
      (child) => isValidElement(child) && child.type === 'input',
    ) as ReactElement<InputProps>);

    expect(input.props.type).toBe('text');
    expect(input.props.value).toBe('-13');
    input.props.onChange({ target: { value: '-' } });
    input.props.onChange({ target: { value: '-1' } });
    input.props.onChange({ target: { value: '-13' } });
    expect(changed).toEqual(['-', '-1', '-13']);
    expect(actions).toEqual([]);

    let prevented = false;
    let blurred = false;
    input.props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false }, stopPropagation: () => undefined, preventDefault: () => { prevented = true; }, currentTarget: { blur: () => { blurred = true; } } });
    expect({ prevented, blurred, actions }).toEqual({ prevented: true, blurred: true, actions: [] });
    input.props.onBlur();
    expect(actions).toEqual(['commit']);
    input.props.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: false }, stopPropagation: () => undefined, preventDefault: () => undefined, currentTarget: { blur: () => undefined } });
    expect(actions).toEqual(['commit', 'cancel']);
  });

  it('renders durable named presets with truthful active state, matrix-local phase, and no palette identity', () => {
    const markup = renderToStaticMarkup(createElement(DitherPresetDialog, {
      preferences,
      onSave: () => true,
      onApply: () => undefined,
      onDelete: () => undefined,
      onClose: () => undefined,
    }));
    expect(markup).toContain('Ordered dither presets');
    expect(markup).toContain('Saved locally across restarts.');
    expect(markup).toContain('Current preset: Fine shade');
    expect(markup).toContain('8×8 · 38% · phase 7,2');
    expect(markup).toContain('Base and mix palette indices stay with the current document and are never stored in presets.');
    expect(markup).toContain('aria-label="Current dither preset Fine shade"');
    expect(markup).toContain('aria-label="Delete dither preset Fine shade"');
    expect(markup).toContain('aria-label="New dither preset name"');
    expect(markup).toContain('Save current settings');
    expect(markup).not.toContain('icon-only');
  });

  it('wires hydrated phase through the same preview and commit kernel with wrap, selection, symmetry, and density boundaries intact', async () => {
    const [app, canvas, store, styles, controls] = await Promise.all([
      readFile(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/styles.css', import.meta.url), 'utf8'),
      readFile(new URL('../../src/renderer/components/DitherPresetDialog.tsx', import.meta.url), 'utf8'),
    ]);
    expect(controls).toContain('aria-label={`Ordered dither matrix-local phase ${axis}`}');
    expect(app).toContain('withOrderedDitherConfiguration(orderedDitherPreferences, update)');
    expect(app).toContain("onCommit={() => commitDitherPhase('phaseX')}");
    expect(app).toContain("onCommit={() => commitDitherPhase('phaseY')}");
    expect(app).toContain('<DitherPresetDialog');
    expect(app.includes('if (loading || initializationError || !document) return <LoadingScreen')).toBe(true);
    expect(store).toContain('orderedDitherPreferences: structuredClone(snapshot.orderedDitherPreferences)');
    expect(store).toContain('setOrderedDitherPreferences: (value) =>');
    const phasedCall = 'orderedDitherIndex(point.x, point.y, ditherMixIndex, pixelIndex, ditherCoverage, ditherMatrixSize, ditherPhaseX, ditherPhaseY)';
    expect(canvas).toContain('orderedDitherIndex(sample.x, sample.y, ditherMixIndex, pixelIndex, ditherCoverage, ditherMatrixSize, ditherPhaseX, ditherPhaseY)');
    expect(canvas).toContain(phasedCall);
    expect(canvas).toContain('const sample = sprite && wrapEditing ? wrapPixelPoint(point, sprite.width, sprite.height) : point');
    expect(canvas.includes("tool === 'dither' && selection.length ? filterSelectedPoints(symmetric, selection) : symmetric")).toBe(true);
    expect(canvas).toContain('wrapPixelPoints(authoredPoints, sprite.width, sprite.height)');
    expect(canvas).toContain('region: { kind: bounds.kind, assetId: sprite.id, x: 0, y: 0, width: bounds.width, height: bounds.height }');
    expect(styles).toMatch(/\.dither-preset-row > button \{[^}]*min-height: var\(--ui-hit-secondary\)/);
    expect(styles).toMatch(/\.dither-preset-row > button strong \{[^}]*font-size: var\(--ui-type-label\)/);
    expect(styles).toMatch(/\.dither-preset-row > button small \{[^}]*font-size: var\(--ui-type-caption\)/);
  });
});


it('keeps handled, composing and modified phase keys with their owner while consuming plain actions', () => {
  const commit = vi.fn(); const cancel = vi.fn(); const field = OrderedDitherPhaseInput({ axis: 'X', draft: '-13', onDraftChange: vi.fn(), onCommit: commit, onCancel: cancel });
  const input = bindPhaseInput(Children.toArray(field.props.children).find((child) => isValidElement(child) && child.type === 'input') as ReactElement<any>);
  const key = (name: string, flags: Record<string, unknown> = {}) => ({ key: name, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), currentTarget: { blur: vi.fn() }, ...flags });
  for (const name of ['Enter', 'Escape']) for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) { const event = key(name, flags); input.props.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.currentTarget.blur).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled(); }
  const enter = key('Enter'); input.props.onKeyDown(enter); expect(enter.stopPropagation).toHaveBeenCalledOnce(); expect(enter.currentTarget.blur).toHaveBeenCalledOnce(); expect(commit).not.toHaveBeenCalled(); input.props.onBlur(); expect(commit).toHaveBeenCalledOnce();
  const escape = key('Escape'); input.props.onKeyDown(escape); expect(escape.stopPropagation).toHaveBeenCalledOnce(); expect(cancel).toHaveBeenCalledOnce(); const tab = key('Tab'); input.props.onKeyDown(tab); expect(tab.preventDefault).not.toHaveBeenCalled();
});
