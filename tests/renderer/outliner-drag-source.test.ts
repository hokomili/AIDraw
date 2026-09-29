import { useState } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSourceDrag } from '../../src/renderer/use-source-drag';
import { layerTreeDescendants } from '../../src/common/layer-tree';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (create: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.value;
    const value = create(); hooks.values[index] = { deps: [...deps], value }; return value;
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() };
  },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function evaluate(component: string, name: string, context: Record<string, unknown>) {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)!; let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && (node.name.getText(parsed) === name || (name === 'dragBinding' && node.name.getText(parsed).includes(component === 'PixelLayers' ? 'setDraggedLayerId' : 'setDraggedObjectId')))) expression = node.initializer!.getText(parsed);
    if (name === 'layerDrop' && ts.isArrowFunction(node) && node.getText(parsed).includes('moveObject(source, layer.id, layer.objectIds.length)')) expression = node.getText(parsed);
    if (name === 'parentOption' && ts.isArrowFunction(node) && node.getText(parsed).includes('.type === "group"') && node.getText(parsed).includes('.id !== selectedLayer.id')) expression = node.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(panel); expect(expression).not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return value; })()`, context);
}
type Route = 'pixel' | 'object' | 'vector-layer';
function fixture(route: Route) {
  const component = route === 'pixel' ? 'PixelLayers' : 'IllustrationLayers'; const move = vi.fn();
  const target = { id: 'target', type: 'pixel', layerId: 'vector' }; const source = { id: 'source', type: 'pixel', layerId: 'vector' };
  const layer = { id: 'vector', type: 'vector', objectIds: ['source', 'target'] };
  const context: Record<string, any> = { document: { id: 'document', revision: 0, objects: { source, target } }, asset: { id: 'asset', revision: 0, type: 'sprite', layerIds: ['source', 'target'] }, layerTable: { source, target }, layer, moveLayer: move, moveObject: move, useState, useSourceDrag, setCollapsedLayerIds: vi.fn() };
  const render = () => {
    hooks.cursor = 0; const [value, set, current] = evaluate(component, 'dragBinding', context);
    Object.assign(context, route === 'pixel' ? { draggedLayerId: value, setDraggedLayerId: set, currentDraggedLayerId: current } : { draggedObjectId: value, setDraggedObjectId: set, currentDraggedObjectId: current });
    return { dragged: value, start: set, drop: (event: any) => evaluate(component, route === 'pixel' ? 'dropLayer' : route === 'object' ? 'dropObject' : 'layerDrop', context)(event, target, layer) };
  };
  const event = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn(), altKey: false, clientY: 0, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 10 }) } });
  return { context, render, event, move };
}

describe('outliner drag source ownership', () => {
  it.each(['pixel', 'object', 'vector-layer'] as Route[])('%s uses a drag before repaint, consumes it once and ignores foreign drops', (route) => {
    const f = fixture(route); const view = f.render(); view.start('source'); view.drop(f.event());
    expect(f.move).toHaveBeenCalledOnce(); expect(f.move.mock.calls[0][0].id).toBe('source');
    const foreign = f.event(); view.drop(foreign); expect(f.move).toHaveBeenCalledOnce(); expect(foreign.preventDefault).not.toHaveBeenCalled();
  });

  it.each((['pixel', 'object', 'vector-layer'] as Route[]).flatMap((route) => ['document', 'revision'].map((change) => ({ route, change }))))('$route retires its drag when the $change changes', ({ route, change }) => {
    const f = fixture(route); f.render().start('source'); f.render();
    f.context.document = { ...f.context.document, ...(change === 'document' ? { id: 'other-document' } : { revision: 1 }) };
    f.render().drop(f.event()); expect(f.move).not.toHaveBeenCalled();
  });

  it('retires a pixel drag when its active asset changes with reused layer IDs', () => {
    const f = fixture('pixel'); f.render().start('source'); f.render(); f.context.asset = { ...f.context.asset, id: 'other-sprite' };
    f.render().drop(f.event()); expect(f.move).not.toHaveBeenCalled();
  });

  it.each(['pixel', 'object', 'vector-layer'] as Route[])('%s retires cancellation and old callbacks after unmount', (route) => {
    const f = fixture(route); f.render().start('source'); const view = f.render(); view.start(undefined); view.drop(f.event()); expect(f.move).not.toHaveBeenCalled();
    view.start('source'); for (const value of hooks.values) value?.cleanup?.(); view.drop(f.event()); expect(f.move).not.toHaveBeenCalled();
  });

  it.each(['pixel', 'object', 'vector-layer'] as Route[])('%s does not revive an old drag or its callbacks after returning to the same source', (route) => {
    const f = fixture(route); f.render().start('source'); const old = f.render(); const sourceDocument = f.context.document;
    f.context.document = { ...sourceDocument, id: 'other-document' }; f.render(); f.context.document = sourceDocument; const current = f.render();
    expect(current.dragged).toBeUndefined(); old.start('source'); current.drop(f.event()); expect(f.move).not.toHaveBeenCalled();
    current.start('source'); old.start(undefined); current.drop(f.event()); expect(f.move).toHaveBeenCalledOnce();
  });
});

describe('outliner parent group choices', () => {
  it.each(['IllustrationLayers', 'PixelLayers'])('%s omits the selected group and all of its descendant groups', (component) => {
    const layerTable = {
      selected: { id: 'selected', type: 'group', childIds: ['child'] },
      child: { id: 'child', type: 'group', parentId: 'selected', childIds: ['grandchild'] },
      grandchild: { id: 'grandchild', type: 'group', parentId: 'child', childIds: [] },
      eligible: { id: 'eligible', type: 'group', childIds: [] },
      paint: { id: 'paint', type: 'paint' },
    };
    const readDescendants = vi.fn(layerTreeDescendants);
    const context = { document: { layers: layerTable }, layerTable, selectedLayer: layerTable.selected, layerTreeDescendants: readDescendants, selectedLayerDescendants: undefined as Set<string> | undefined };
    context.selectedLayerDescendants = evaluate(component, 'selectedLayerDescendants', context);
    const option = evaluate(component, 'parentOption', context);
    expect(Object.values(layerTable).filter(option).map((entry) => entry.id)).toEqual(['eligible']);
    expect(readDescendants).toHaveBeenCalledExactlyOnceWith(layerTable, 'selected');
  });
});
