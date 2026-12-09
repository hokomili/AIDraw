import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createPixelSprite, createPixelTileset } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

import {
  TilesetSliceEditor,
  TilesetSliceLegend,
  TilesetSliceReview,
  type TilesetSliceReviewProps,
} from '../../src/renderer/components/TilesetSliceEditor';
import { tilesetSliceReviewIdentity } from '../../src/renderer/components/tileset-slice-review';
import type { TilesetResliceImpact } from '../../src/common/tileset-reslice';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (initial: unknown) => ({ current: initial }), useLayoutEffect: (setup: () => void | (() => void)) => { setup(); } }));

function descendantElements(node: ReactNode): ReactElement[] {
  if (!isValidElement(node)) return [];
  let element = node as ReactElement<any>;
  if (element.type === 'input') { const props = element.props, source = { isConnected: true, checked: Boolean(props.checked) }; props.ref?.(source); element = { ...element, props: { ...props, onChange: (event?: any) => { if (event?.target) source.checked = event.target.checked; props.onChange?.({ ...event, currentTarget: source }); } } }; }
  return [element, ...Children.toArray(element.props.children).flatMap(descendantElements)];
}

const ordinaryImpact: TilesetResliceImpact = {
  metadataTiles: 1_048_576,
  preservedMetadataTiles: 1_048_575,
  reframedMetadataTiles: 999_999,
  remappedMetadataTileIds: 888_888,
  droppedMetadataTiles: 1,
  droppedAnimationFrames: 12_345,
  droppedCollisionShapes: 23_456,
  droppedCustomProperties: 34_567,
  droppedWangColors: 45_678,
  droppedWangTiles: 56_789,
};

function reviewProps(overrides: Partial<TilesetSliceReviewProps> = {}): TilesetSliceReviewProps {
  return {
    result: { kind: 'plan', columns: 1_024, rows: 1_024, impact: ordinaryImpact },
    remap: 'source-position',
    layoutChanged: false,
    draftChanged: false,
    requiresAcknowledgement: false,
    acknowledged: false,
    onRemapChange: () => undefined,
    onAcknowledgedChange: () => undefined,
    onReset: () => undefined,
    onApply: () => undefined,
    radioName: 'fixture-remap',
    ...overrides,
  };
}

describe('tileset source-sheet review presentation', () => {
  it('invalidates a reviewed plan when source geometry, metadata revision or draft/remap changes', () => {
    const source = createPixelSprite('Review source', 32, 16);
    const tileset = createPixelTileset('Review tiles', source.id, 16, 16, 2, 1);
    const draft = { tileWidth: '8', tileHeight: '16', margin: '0', spacing: '0' };
    const reviewed = tilesetSliceReviewIdentity(tileset, source, draft, 'source-position');
    expect(tilesetSliceReviewIdentity(structuredClone(tileset), structuredClone(source), { ...draft }, 'source-position')).toBe(reviewed);
    const changed = [
      tilesetSliceReviewIdentity(tileset, { ...source, height: 32 }, draft, 'source-position'),
      tilesetSliceReviewIdentity(tileset, { ...source, revision: source.revision + 1 }, draft, 'source-position'),
      tilesetSliceReviewIdentity(tileset, { ...source, id: 'other-source' }, draft, 'source-position'),
      tilesetSliceReviewIdentity({ ...tileset, revision: tileset.revision + 1 }, source, draft, 'source-position'),
      tilesetSliceReviewIdentity(tileset, undefined, draft, 'source-position'),
      tilesetSliceReviewIdentity(tileset, source, { ...draft, tileWidth: '4' }, 'source-position'),
      tilesetSliceReviewIdentity(tileset, source, draft, 'tile-id'),
    ];
    for (const identity of changed) {
      expect(identity).not.toBe(reviewed);
      const markup = renderToStaticMarkup(createElement(TilesetSliceReview, reviewProps({
        result: { kind: 'plan', columns: 4, rows: 2, impact: ordinaryImpact },
        layoutChanged: true, requiresAcknowledgement: true, acknowledged: reviewed === identity,
      })));
      expect(markup).toContain('<button type="button" class="primary" aria-disabled="true" data-review-unavailable="true">Apply re-slice</button>');
    }
  });

  it('describes every non-color overlay cue and connects the bounded preview to the full legend', () => {
    const legend = renderToStaticMarkup(createElement(TilesetSliceLegend, { id: 'slice-review-legend' }));
    expect(legend).toContain('id="slice-review-legend" aria-label="Slice preview overlay legend"');
    expect(legend).toContain('<strong>Current grid</strong><small>Existing slice geometry</small>');
    expect(legend).toContain('<strong>Draft grid</strong><small>Proposed slice geometry</small>');
    expect(legend).toContain('<strong>Selected tile</strong><small>Current source rectangle</small>');
    expect(legend).toContain('class="current" aria-hidden="true"');
    expect(legend).toContain('class="draft" aria-hidden="true"');
    expect(legend).toContain('class="selected" aria-hidden="true"');
    expect(legend.indexOf('Current grid')).toBeLessThan(legend.indexOf('Draft grid'));
    expect(legend.indexOf('Draft grid')).toBeLessThan(legend.indexOf('Selected tile'));

    const sourceSprite = createPixelSprite('Bounded source sheet', 32, 16);
    const tileset = createPixelTileset('Readable crops', sourceSprite.id, 16, 16, 2, 1);
    const editor = renderToStaticMarkup(createElement(TilesetSliceEditor, {
      palette: [],
      tileset,
      sourceSprite,
      selectedTileId: 0,
      onCommit: async () => false,
    }));
    const describedBy = editor.match(/aria-describedby="([^"]+-legend)"/u)?.[1];
    expect(describedBy).toBeDefined();
    expect(editor).toContain(`id="${describedBy}" aria-label="Slice preview overlay legend"`);
    for (const field of ['Tile width', 'Tile height', 'Margin', 'Spacing']) expect(editor).toContain(`<span>${field}</span><input type="number"`);
  });

  it('renders complete long impact counts and explicit disabled action meaning without truncating categories', () => {
    const before = structuredClone(ordinaryImpact);
    const markup = renderToStaticMarkup(createElement(TilesetSliceReview, reviewProps()));
    expect(markup).toContain('aria-label="Re-slice impact" role="status"');
    expect(markup).toContain('Planned sheet: 1024 × 1024 · 1048576 tiles');
    expect(markup).toContain('<dt>Metadata tiles</dt><dd>1048575 of 1048576 preserved</dd>');
    expect(markup).toContain('<dt>Moved metadata</dt><dd>999999 reframed · 888888 renumbered</dd>');
    expect(markup).toContain('<dt>Dropped metadata</dt><dd>1 tiles · 12345 animation frames · 23456 collisions · 34567 properties · 45678 Wang colors · 56789 Wang assignments</dd>');
    expect(markup).not.toContain('tileset-reslice-ack');
    expect(markup).toContain('<button type="button" aria-disabled="true" data-review-unavailable="true">Reset</button>');
    expect(markup).toContain('<button type="button" class="primary" aria-disabled="true" data-review-unavailable="true">Apply re-slice</button>');
    expect(ordinaryImpact).toEqual(before);
  });

  it('keeps loss acknowledgment, remap, Reset, and Apply on distinct native callback routes', () => {
    const events: unknown[] = [];
    const before = structuredClone(ordinaryImpact);
    const tree = TilesetSliceReview(reviewProps({
      remap: 'tile-id',
      layoutChanged: true,
      requiresAcknowledgement: true,
      onRemapChange: (remap) => events.push(['remap', remap]),
      onAcknowledgedChange: (acknowledged) => events.push(['acknowledged', acknowledged]),
      onReset: () => events.push(['reset']),
      onApply: () => events.push(['apply']),
    }));
    const controls = descendantElements(tree).filter((element) => element.type === 'input' || element.type === 'button') as Array<ReactElement<Record<string, unknown>>>;
    expect(controls.every((control) => control.props.tabIndex !== -1)).toBe(true);
    const radios = controls.filter((control) => control.type === 'input' && control.props.type === 'radio');
    const acknowledgement = controls.find((control) => control.type === 'input' && control.props.type === 'checkbox')!;
    const buttons = controls.filter((control) => control.type === 'button');
    const reset = buttons.find((button) => button.props.children === 'Reset')!;
    const apply = buttons.find((button) => button.props.children === 'Apply re-slice')!;
    expect(radios.map((radio) => radio.props.checked)).toEqual([false, true]);
    expect(acknowledgement.props.checked).toBe(false);
    expect(reset.props.disabled).not.toBe(true); expect(reset.props['aria-disabled']).toBe(false);
    expect(apply.props.disabled).not.toBe(true); expect(apply.props['aria-disabled']).toBe(true);
    (radios[0].props.onChange as () => void)();
    (acknowledgement.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: true } });
    (reset.props.onClick as () => void)();

    const admitted = TilesetSliceReview(reviewProps({
      layoutChanged: true,
      requiresAcknowledgement: true,
      acknowledged: true,
      onApply: () => events.push(['apply']),
    }));
    const admittedApply = descendantElements(admitted).find((element) => element.type === 'button' && (element as ReactElement<Record<string, unknown>>).props.children === 'Apply re-slice') as ReactElement<Record<string, unknown>>;
    expect(admittedApply.props.disabled).not.toBe(true); expect(admittedApply.props['aria-disabled']).toBe(false);
    (admittedApply.props.onClick as () => void)();
    expect(events).toEqual([
      ['remap', 'source-position'],
      ['acknowledged', true],
      ['reset'],
      ['apply'],
    ]);
    expect(ordinaryImpact).toEqual(before);
  });

  it('makes missing-source and planning errors explicit before every final action', () => {
    const tileset = createPixelTileset('Missing source review', 'missing-source', 16, 16, 2, 2);
    const markup = renderToStaticMarkup(createElement(TilesetSliceEditor, {
      palette: [],
      tileset,
      selectedTileId: 0,
      onCommit: async () => false,
    }));
    expect(markup).toContain('class="tileset-reslice-error" role="alert"');
    expect(markup).toContain('<strong>Re-slice unavailable</strong>');
    expect(markup).toContain('The source sprite is missing, so this tileset cannot be re-sliced safely.');
    expect(markup).not.toContain('tileset-reslice-impact');
    expect(markup).not.toContain('tileset-reslice-ack');
    expect(markup).toContain('<button type="button" aria-disabled="true" data-review-unavailable="true">Reset</button>');
    expect(markup).toContain('<button type="button" class="primary" aria-disabled="true" data-review-unavailable="true">Apply re-slice</button>');
    const events: string[] = [];
    const invalidDraft = reviewProps({
      result: { kind: 'error', message: 'The margin exceeds source bounds.' },
      draftChanged: true,
      onReset: () => events.push('reset'),
      onApply: () => events.push('apply'),
    });
    const invalidMarkup = renderToStaticMarkup(createElement(TilesetSliceReview, invalidDraft));
    expect(invalidMarkup).toContain('<button type="button" aria-disabled="false">Reset</button>');
    expect(invalidMarkup).toContain('<button type="button" class="primary" aria-disabled="true" data-review-unavailable="true">Apply re-slice</button>');
    const reset = descendantElements(TilesetSliceReview(invalidDraft)).find((element) => element.type === 'button' && (element as ReactElement<{ children: string }>).props.children === 'Reset') as ReactElement<{ disabled?: boolean; 'aria-disabled': boolean; onClick(): void }>;
    expect(reset.props.disabled).not.toBe(true); expect(reset.props['aria-disabled']).toBe(false);
    reset.props.onClick();
    expect(events).toEqual(['reset']);
  });
});
