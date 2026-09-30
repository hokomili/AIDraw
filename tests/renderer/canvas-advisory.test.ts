import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createIllustrationDocument, createPixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { animationAdvisoryDirection } from '../../src/renderer/animation-tag-timeline';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

function canvasExpressions(file: string) {
  const source = readFileSync(new URL(`../../src/renderer/canvas/${file}.tsx`, import.meta.url), 'utf8');
  const parsed = ts.createSourceFile(`${file}.tsx`, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const expressions = new Map<string, string>();
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'frameActions') expressions.set('guard', node.initializer!.getText(parsed));
    if (ts.isCallExpression(node) && ['useEffect', 'useLayoutEffect'].includes(node.expression.getText(parsed))) {
      const setup = node.arguments[0]?.getText(parsed) ?? '';
      if (setup.includes('frameActions.attach()') || setup.includes('const pendingGesture = gestureRef')) expressions.set('lifecycle', setup);
      if (setup.includes('setCanvasAnimation') && setup.includes('animationAdvisoryDirection')) expressions.set('publish', setup);
      if (setup.includes('setCanvasViewport') && setup.includes('view.offsetX')) expressions.set('viewport', setup);
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed); return expressions;
}
const pixelExpressions = canvasExpressions('PixelCanvas');
const illustrationExpressions = canvasExpressions('IllustrationCanvas');
function evaluate(name: string, context: Record<string, any>, expressions = pixelExpressions): any {
  const expression = expressions.get(name); if (!expression) throw new Error(`Missing ${name}`);
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}

function illustrationFixture() {
  const document = createIllustrationDocument(); const state = { snapshot: { activeDocument: document }, canvasViewport: undefined as any };
  const setCanvasViewport = vi.fn((value: unknown) => { state.canvasViewport = value; });
  const context: Record<string, any> = { document, mountedRef: { current: true }, gestureRef: { current: undefined }, publishedViewport: { current: undefined },
    view: { scale: 2, offsetX: 4, offsetY: 6 }, size: { width: 200, height: 120 }, setCanvasViewport, useEditorStore: { getState: () => state },
    window: { aidraw: { releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const cleanup = evaluate('lifecycle', context, illustrationExpressions)();
  return { context, document, state, setCanvasViewport, cleanup, publish: () => evaluate('viewport', { ...context }, illustrationExpressions)() };
}

describe('illustration viewport advisory ownership', () => {
  it.each(['document', 'unmount'])('refuses viewport publication after %s', (change) => {
    const f = illustrationFixture(); const successor = { x: 40, y: 50, width: 100, height: 100 }; f.state.canvasViewport = successor;
    if (change === 'document') f.state.snapshot.activeDocument = { ...f.document, id: 'other-document' };
    else f.cleanup();
    f.publish(); expect(f.setCanvasViewport).not.toHaveBeenCalled(); expect(f.state.canvasViewport).toBe(successor);
  });

  it('publishes viewport updates without clearing between samples and clears its last value on cleanup', () => {
    const f = illustrationFixture(); f.publish(); expect(f.state.canvasViewport).toEqual({ x: -2, y: -3, width: 100, height: 60 });
    f.context.view = { scale: 4, offsetX: 8, offsetY: 16 }; f.publish(); expect(f.state.canvasViewport).toEqual({ x: -2, y: -4, width: 50, height: 30 });
    expect(f.setCanvasViewport.mock.calls.every(([value]) => value !== undefined)).toBe(true);
    f.cleanup(); expect(f.state.canvasViewport).toBeUndefined();
  });

  it('preserves a successor publication while still releasing a pending gesture lock', async () => {
    const f = illustrationFixture(); f.publish(); const successor = { ...f.state.canvasViewport }; f.state.canvasViewport = successor;
    f.context.gestureRef.current = { lockPromise: Promise.resolve({ lockId: 'owned-lock' }) };
    f.setCanvasViewport.mockClear(); f.cleanup(); await Promise.resolve();
    expect(f.setCanvasViewport).not.toHaveBeenCalled(); expect(f.state.canvasViewport).toBe(successor);
    expect(f.context.window.aidraw.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned-lock');
  });
});
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const state = { snapshot: { activeDocument: document }, canvasAnimation: undefined as any, canvasViewport: undefined as any };
  const listeners = new Set<() => void>();
  const setCanvasAnimation = vi.fn((value: unknown) => { state.canvasAnimation = value; });
  const setCanvasViewport = vi.fn((value: unknown) => { state.canvasViewport = value; });
  const context: Record<string, any> = { document, sprite, activeFrameId: sprite.frameIds[0], selectedTagId: undefined, playing: false, onionSkin: true, pingPong: false,
    mountedRef: { current: true }, publishedAnimation: { current: undefined }, publishedViewport: { current: undefined }, framePlaybackTimer: { current: undefined },
    view: { scale: 2, offsetX: 4, offsetY: 6 }, size: { width: 200, height: 120 },
    setCanvasAnimation, setCanvasViewport, useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }, useMemo: (create: () => unknown) => create(), createSpriteFrameActionGuard, observeSpriteFrameActionChoices,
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
