import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { animationAdvisoryDirection } from '../../src/renderer/animation-tag-timeline';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'frameActions') expressions.set('guard', node.initializer!.getText(parsed));
  if (ts.isCallExpression(node) && ['useEffect', 'useLayoutEffect'].includes(node.expression.getText(parsed))) {
    const setup = node.arguments[0]?.getText(parsed) ?? '';
    if (setup.includes('frameActions.attach()')) expressions.set('lifecycle', setup);
    if (setup.includes('setCanvasAnimation') && setup.includes('animationAdvisoryDirection')) expressions.set('publish', setup);
    if (setup.includes('setCanvasViewport') && setup.includes('view.offsetX')) expressions.set('viewport', setup);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(name: string, context: Record<string, any>): any {
  const expression = expressions.get(name); if (!expression) throw new Error(`Missing ${name}`);
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const state = { snapshot: { activeDocument: document }, canvasAnimation: undefined as any, canvasViewport: undefined as any };
  const setCanvasAnimation = vi.fn((value: unknown) => { state.canvasAnimation = value; });
  const setCanvasViewport = vi.fn((value: unknown) => { state.canvasViewport = value; });
  const context: Record<string, any> = { document, sprite, activeFrameId: sprite.frameIds[0], selectedTagId: undefined, playing: false, onionSkin: true, pingPong: false,
    mountedRef: { current: true }, publishedAnimation: { current: undefined }, publishedViewport: { current: undefined }, framePlaybackTimer: { current: undefined },
    view: { scale: 2, offsetX: 4, offsetY: 6 }, size: { width: 200, height: 120 },
    setCanvasAnimation, setCanvasViewport, useEditorStore: { getState: () => state }, useMemo: (create: () => unknown) => create(), createSpriteFrameActionGuard,
    animationAdvisoryDirection, window: { clearTimeout: vi.fn() },
  };
  context.frameActions = evaluate('guard', context);
  const cleanup = evaluate('lifecycle', context)();
  return { document, sprite, context, state, setCanvasAnimation, setCanvasViewport, cleanup,
    publish: () => evaluate('publish', { ...context })(), publishViewport: () => evaluate('viewport', { ...context })() };
}

describe('pixel canvas advisory ownership', () => {
  it('publishes a current map viewport without a sprite animation', () => {
    const f = fixture(); f.cleanup(); const document = createPixelDocument('tilemap');
    f.state.snapshot.activeDocument = document; Object.assign(f.context, { document, sprite: undefined, activeFrameId: undefined });
    f.context.frameActions = evaluate('guard', f.context); const cleanup = evaluate('lifecycle', f.context)();
    f.publishViewport(); f.publish();
    expect(f.state.canvasViewport).toEqual({ x: -2, y: -3, width: 100, height: 60 }); expect(f.state.canvasAnimation).toBeUndefined();
    cleanup(); expect(f.state.canvasViewport).toBeUndefined();
  });

  it.each(['asset', 'document', 'unmount'])('refuses viewport publication after a live %s change', (change) => {
    const f = fixture(); const successor = { x: 50, y: 60, width: 100, height: 100 }; f.state.canvasViewport = successor;
    if (change === 'asset') f.state.snapshot.activeDocument = { ...f.document, activeAssetId: 'other' };
    if (change === 'document') f.state.snapshot.activeDocument = { ...f.document, id: 'other-document' };
    if (change === 'unmount') f.context.mountedRef.current = false;
    f.publishViewport(); expect(f.setCanvasViewport).not.toHaveBeenCalled(); expect(f.state.canvasViewport).toBe(successor);
  });

  it('publishes the exact viewport and clears only its own last value on retirement', () => {
    const f = fixture(); f.publishViewport(); expect(f.state.canvasViewport).toEqual({ x: -2, y: -3, width: 100, height: 60 });
    f.context.view = { scale: 4, offsetX: 8, offsetY: 16 }; f.publishViewport(); expect(f.state.canvasViewport).toEqual({ x: -2, y: -4, width: 50, height: 30 });
    expect(f.setCanvasViewport.mock.calls.every(([value]) => value !== undefined)).toBe(true);
    f.cleanup(); expect(f.state.canvasViewport).toBeUndefined();
    f.setCanvasViewport.mockClear(); f.publishViewport(); expect(f.setCanvasViewport).not.toHaveBeenCalled();
  });

  it('preserves a successor viewport when the old canvas retires', () => {
    const f = fixture(); f.publishViewport(); const successor = { ...f.state.canvasViewport }; f.state.canvasViewport = successor;
    f.setCanvasViewport.mockClear(); f.cleanup(); expect(f.state.canvasViewport).toBe(successor); expect(f.setCanvasViewport).not.toHaveBeenCalled();
  });

  it('publishes the current frame and tag direction, then updates without clearing the preceding advisory', () => {
    const f = fixture(); f.sprite.tags = [{ id: 'reverse', name: 'Reverse', fromFrameId: f.sprite.frameIds[0], toFrameId: f.sprite.frameIds[0], color: '#ffffff', direction: 'reverse' }];
    f.context.selectedTagId = 'reverse'; f.publish();
    expect(f.state.canvasAnimation).toEqual({ activeAssetId: f.sprite.id, activeFrameId: f.sprite.frameIds[0], activeTagId: 'reverse', playing: false, onionSkin: true, direction: 'reverse' });
    f.context.playing = true; f.publish();
    expect(f.setCanvasAnimation).toHaveBeenCalledTimes(2); expect(f.setCanvasAnimation.mock.calls.every(([value]) => value !== undefined)).toBe(true);
    expect(f.state.canvasAnimation.playing).toBe(true);
  });

  it.each(['asset', 'document', 'unmount'])('refuses publication after a live %s change before passive effects retire', (change) => {
    const f = fixture(); const successor = { playing: false, illustrationTimeMs: 500 }; f.state.canvasAnimation = successor;
    if (change === 'asset') f.state.snapshot.activeDocument = { ...f.document, activeAssetId: 'other' };
    if (change === 'document') f.state.snapshot.activeDocument = { ...f.document, id: 'other-document' };
    if (change === 'unmount') f.context.mountedRef.current = false;
    f.publish(); expect(f.setCanvasAnimation).not.toHaveBeenCalled(); expect(f.state.canvasAnimation).toBe(successor);
  });

  it('clears its own last publication when the canvas retires and refuses retained publication', () => {
    const f = fixture(); f.publish(); f.cleanup();
    expect(f.state.canvasAnimation).toBeUndefined(); const calls = f.setCanvasAnimation.mock.calls.length;
    f.publish(); expect(f.setCanvasAnimation).toHaveBeenCalledTimes(calls);
  });

  it('does not clear a successor canvas publication during cleanup', () => {
    const f = fixture(); f.publish(); const successor = { ...f.state.canvasAnimation }; f.state.canvasAnimation = successor;
    f.setCanvasAnimation.mockClear(); f.cleanup();
    expect(f.state.canvasAnimation).toBe(successor); expect(f.setCanvasAnimation).not.toHaveBeenCalled();
  });
});
