import { describe, expect, it } from 'vitest';
import {
  EDITOR_CONTENT_VIEWPORT,
  EDITOR_DENSITY,
  EDITOR_TEXT_REFLOW,
  EDITOR_TEXT_REFLOW_FIT,
  editorTextReflowFitAtRoot,
  editorTypeTiersAtRoot,
} from '../../src/common/editor-layout';

describe('primary pixel workspace 200%-text contract', () => {
  it('keeps the normal density tiers exact and doubles only their text geometry at the supported root', () => {
    expect(EDITOR_TEXT_REFLOW).toEqual({
      baseRootFontSize: 16,
      enlargedRootFontSize: 32,
      scale: 2,
      typeRem: {
        body: 0.8125,
        label: 0.75,
        caption: 0.6875,
      },
    });
    expect(editorTypeTiersAtRoot(EDITOR_TEXT_REFLOW.baseRootFontSize)).toEqual({
      body: EDITOR_DENSITY.bodyType,
      label: EDITOR_DENSITY.labelType,
      caption: EDITOR_DENSITY.captionType,
    });
    expect(editorTypeTiersAtRoot(EDITOR_TEXT_REFLOW.enlargedRootFontSize)).toEqual({
      body: 26,
      label: 24,
      caption: 22,
    });
    expect(() => editorTypeTiersAtRoot(0)).toThrow(/positive finite/);
    expect(() => editorTypeTiersAtRoot(Number.NaN)).toThrow(/positive finite/);
    expect(EDITOR_CONTENT_VIEWPORT.minimumWidth).toBe(980);
    expect(EDITOR_CONTENT_VIEWPORT.minimumHeight).toBe(640);
    expect(EDITOR_DENSITY.timelineHeight).toBe(138);
  });

  it('reserves non-overlay scrollbar and frame-metadata space without changing ordinary-root dimensions', () => {
    expect(EDITOR_TEXT_REFLOW_FIT).toEqual({
      inspectorTabs: { minimumHeight: 52, offsetPixels: 31, rootMultiplier: 1.25 },
      timelineFrame: {
        minimumWidth: 62,
        offsetPixels: -18,
        rootMultiplier: 5,
        horizontalPadding: 6,
        expandedLayoutMinimumUsableWidth: 100,
      },
    });
    expect(editorTextReflowFitAtRoot(EDITOR_TEXT_REFLOW.baseRootFontSize)).toEqual({
      inspectorTabsHeight: 52,
      timelineFrameWidth: 62,
      timelineFrameUsableWidth: 56,
      timelineFrameExpandedLayout: false,
      timelineFrameNumberWidth: 28,
      timelineFrameMetadataWidth: 28,
    });
    const enlarged = editorTextReflowFitAtRoot(EDITOR_TEXT_REFLOW.enlargedRootFontSize);
    expect(enlarged).toEqual({
      inspectorTabsHeight: 71,
      timelineFrameWidth: 142,
      timelineFrameUsableWidth: 136,
      timelineFrameExpandedLayout: true,
      timelineFrameNumberWidth: 136,
      timelineFrameMetadataWidth: 136,
    });

    const enlargedCaption = editorTypeTiersAtRoot(EDITOR_TEXT_REFLOW.enlargedRootFontSize).caption;
    const tabContentHeight = 19 + 4 + enlargedCaption * 1.2;
    expect(enlarged.inspectorTabsHeight - 16).toBeGreaterThanOrEqual(tabContentHeight);
    const maximumDurationMetadataWidth = '60000ms'.length * enlargedCaption * 0.75;
    expect(maximumDurationMetadataWidth).toBe(115.5);
    expect(enlarged.timelineFrameMetadataWidth).toBeGreaterThanOrEqual(maximumDurationMetadataWidth);
    expect(enlarged.timelineFrameNumberWidth).toBe(enlarged.timelineFrameUsableWidth);
    expect(editorTextReflowFitAtRoot(24)).toMatchObject({
      timelineFrameWidth: 102,
      timelineFrameUsableWidth: 96,
      timelineFrameExpandedLayout: false,
      timelineFrameNumberWidth: 48,
      timelineFrameMetadataWidth: 48,
    });
    expect(editorTextReflowFitAtRoot(25)).toMatchObject({
      timelineFrameWidth: 107,
      timelineFrameUsableWidth: 101,
      timelineFrameExpandedLayout: true,
      timelineFrameNumberWidth: 101,
      timelineFrameMetadataWidth: 101,
    });
    expect(() => editorTextReflowFitAtRoot(Number.POSITIVE_INFINITY)).toThrow(/positive finite/);
  });
});
