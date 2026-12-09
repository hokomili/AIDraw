import { describe, expect, it } from 'vitest';
import {
  EDITOR_CONTENT_VIEWPORT,
  EDITOR_DENSITY,
  MACOS_EDITOR_WINDOW_CHROME,
  editorOuterMinimumSize,
} from '../../src/common/editor-layout';
import { MINIMUM_EDITOR_CANVAS_WIDTH, effectiveInspectorWidth } from '../../src/common/workspace-layout';

describe('professional editor density contract', () => {
  it('keeps a bounded canvas floor at the supported minimum content viewport', () => {
    expect(EDITOR_CONTENT_VIEWPORT).toEqual({
      defaultWidth: 1_520,
      defaultHeight: 940,
      minimumWidth: 980,
      minimumHeight: 640,
      compactBreakpointWidth: 1_120,
    });
    const minimumCanvasWidth = EDITOR_CONTENT_VIEWPORT.minimumWidth
      - EDITOR_DENSITY.toolRailWidth
      - EDITOR_DENSITY.compactSidebarWidth;
    const minimumCanvasHeight = EDITOR_CONTENT_VIEWPORT.minimumHeight
      - EDITOR_DENSITY.topbarHeight
      - EDITOR_DENSITY.contextHeight
      - EDITOR_DENSITY.statusHeight;
    expect(minimumCanvasWidth).toBeGreaterThanOrEqual(600);
    expect(minimumCanvasHeight).toBeGreaterThanOrEqual(480);
    expect(minimumCanvasHeight - EDITOR_DENSITY.timelineHeight).toBeGreaterThanOrEqual(340);
  });

  it('adds measured native frame insets to the renderer-content minimum', () => {
    expect(editorOuterMinimumSize(
      { width: 1_536, height: 979 },
      { width: 1_520, height: 940 },
    )).toEqual({ width: 996, height: 679 });
    expect(editorOuterMinimumSize(
      { width: 1_520, height: 940 },
      { width: 1_520, height: 940 },
    )).toEqual({ width: 980, height: 640 });
    expect(editorOuterMinimumSize(
      { width: 1_500, height: 920 },
      { width: 1_520, height: 940 },
    )).toEqual({ width: 980, height: 640 });
  });

  it('keeps the macOS window chrome and the minimum canvas width consistent', () => {
    expect(MACOS_EDITOR_WINDOW_CHROME).toEqual({
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 11 },
      trafficLightReservedWidth: 84,
    });
    expect(effectiveInspectorWidth(EDITOR_DENSITY.sidebarWidth, EDITOR_CONTENT_VIEWPORT.minimumWidth)).toBe(EDITOR_DENSITY.compactSidebarWidth);
    expect(MINIMUM_EDITOR_CANVAS_WIDTH).toBe(EDITOR_CONTENT_VIEWPORT.minimumWidth - EDITOR_DENSITY.toolRailWidth - EDITOR_DENSITY.compactSidebarWidth);
  });

  it('keeps the r2 host work area reachable instead of extending a decorated window below it', () => {
    const hostWorkArea = { width: 1_920, height: 960 };
    const r2ObservedContent = { width: 1_520, height: 928 };
    const inferredDefaultFrameHeight = hostWorkArea.height - r2ObservedContent.height;
    const largerThanScreenOuterHeight = EDITOR_CONTENT_VIEWPORT.defaultHeight + inferredDefaultFrameHeight;
    expect(inferredDefaultFrameHeight).toBe(32);
    expect(largerThanScreenOuterHeight - hostWorkArea.height).toBe(12);
    expect(EDITOR_CONTENT_VIEWPORT.defaultWidth).toBeLessThanOrEqual(hostWorkArea.width);
    expect(EDITOR_CONTENT_VIEWPORT.defaultHeight).toBeLessThanOrEqual(hostWorkArea.height);
    expect(EDITOR_CONTENT_VIEWPORT.minimumWidth).toBeLessThanOrEqual(hostWorkArea.width);
    expect(EDITOR_CONTENT_VIEWPORT.minimumHeight).toBeLessThanOrEqual(hostWorkArea.height);
  });

  it('brings sprite-animation companion panels onto the shared secondary tier', async () => {
    expect(EDITOR_DENSITY.secondaryIcon).toBe(18);
  });
});
