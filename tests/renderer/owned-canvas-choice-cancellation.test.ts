import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createPixelTileset } from '@aidraw/core';
import { selectScopedMapTileId } from '../../src/common/map-tile-authoring';
import { reusableStampChoiceFromValue } from '../../src/renderer/stamp-selection';

const subject = process.env.AIDRAW_OWNED_CANVAS_CHOICE_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit owned canvas choice subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const routes = {
  terrainTileset: { tag: 'select', label: 'Wang terrain tileset', guard: 'ownsTerrainChoice', sourceKey: 'tileset', value: 'other-terrain-tileset' },
  terrainSet: { tag: 'select', label: 'Active Wang set', guard: 'ownsTerrainChoice', sourceKey: 'set', value: 'other-set' },
  terrainColor: { tag: 'select', label: 'Active Wang color', guard: 'ownsTerrainChoice', sourceKey: 'color', value: '12' },
  objectTileset: { tag: 'select', label: 'Tile object tileset', guard: 'ownsTileObjectChoice', sourceKey: 'tileset', value: 'other-object-tileset' },
  objectTile: { tag: 'input', label: 'Tile object local tile ID', guard: 'ownsTileObjectChoice', sourceKey: 'tile-id', value: '3' },
  pixelStamp: { tag: 'select', label: 'Active reusable stamp', guard: 'ownsReusableStampChoice', sourceKey: 'pixel', value: 'saved: new pixel ' },
  tileStamp: { tag: 'select', label: 'Active reusable tile stamp', guard: 'ownsReusableStampChoice', sourceKey: 'tile', value: 'builtin' },
} as const;
type Choice = keyof typeof routes;
const callbacks = new Map<Choice, string>(), names = Object.keys(routes) as Choice[];
function visit(node: ts.Node) {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const attributes = node.attributes.getText(parsed), name = names.find(key => routes[key].tag === node.tagName.getText(parsed) && attributes.includes('aria-label="' + routes[key].label + '"'));
    if (name) {
      const attribute = node.attributes.properties.find(entry => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onChange');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) callbacks.set(name, attribute.initializer.expression.getText(parsed));
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
type Slot = 'currentTarget' | 'value';
function fixture(name: Choice, owned: boolean) {
  const route = routes[name], document = { id: 'document' }, tilemap = { id: 'map' };
  const tileset = createPixelTileset('Choice atlas', 'sprite', 8, 8, 2, 2), scope = { documentId: document.id, mapId: tilemap.id, tilesetId: tileset.id };
  const state: Record<string, unknown> = {
    terrainChoice: { documentId: 'old-document', mapId: 'old-map', tilesetId: 'old-terrain' }, terrainSet: 'old-set', terrainColor: 9,
    objectChoice: { documentId: 'old-document', mapId: 'old-map', tilesetId: 'old-object' }, objectDraft: { ...scope, value: '99' }, pixelIndex: 21,
    pixelStamp: { kind: 'saved', id: 'old-pixel' }, tileStamp: { kind: 'saved', id: 'old-tile' },
  };
  const before = structuredClone(state), commands: Record<Choice, Record<string, unknown>> = {
    terrainTileset: { terrainChoice: { documentId: document.id, mapId: tilemap.id, tilesetId: route.value }, terrainSet: undefined, terrainColor: undefined },
    terrainSet: { terrainSet: route.value, terrainColor: undefined },
    terrainColor: { terrainColor: 12 },
    objectTileset: { objectChoice: { documentId: document.id, mapId: tilemap.id, tilesetId: route.value }, objectDraft: undefined },
    objectTile: { objectDraft: { ...scope, value: route.value }, pixelIndex: 4 },
    pixelStamp: { pixelStamp: { kind: 'saved', id: ' new pixel ' } },
    tileStamp: { tileStamp: { kind: 'builtin' } },
  };
  const setter = (key: string) => vi.fn((value: unknown) => { state[key] = value; });
  const setters = { terrainChoice: setter('terrainChoice'), terrainSet: setter('terrainSet'), terrainColor: setter('terrainColor'), objectChoice: setter('objectChoice'), objectDraft: setter('objectDraft'), pixelIndex: setter('pixelIndex'), pixelStamp: setter('pixelStamp'), tileStamp: setter('tileStamp') };
  let currentTargetReads = 0, valueReads = 0, slot: Slot | undefined, fault = new Error('unconfigured native field fault');
  const control = { isConnected: true, get value() { valueReads++; if (slot === 'value') throw fault; return route.value; } };
  const guard = vi.fn((key: string, candidate: unknown) => owned && key === route.sourceKey && candidate === control);
  const tileHelper = vi.fn(selectScopedMapTileId), stampHelper = vi.fn(reusableStampChoiceFromValue);
  const expression = callbacks.get(name); if (!expression) throw new Error('Missing actual owned choice ' + name);
  const callback = runInNewContext('(() => {' + ts.transpileModule('const callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', {
    document, tilemap, tileObjectTileset: tileset, [route.guard]: guard, selectScopedMapTileId: tileHelper, reusableStampChoiceFromValue: stampHelper,
    setTerrainTilesetChoice: setters.terrainChoice, setTerrainSetId: setters.terrainSet, setTerrainColorId: setters.terrainColor,
    setTileObjectTilesetChoice: setters.objectChoice, setTileObjectTileDraft: setters.objectDraft, setPixelIndex: setters.pixelIndex,
    setStampChoice: setters.pixelStamp, setTileStampChoice: setters.tileStamp,
  }) as (event: { defaultPrevented: boolean; readonly currentTarget: typeof control }) => void;
  return { before, commands: commands[name], setters, control, guard, tileHelper, stampHelper, scope, tileset, state: () => structuredClone(state), reads: () => ({ currentTarget: currentTargetReads, value: valueReads }),
    change(canceled: boolean, faultSlot?: Slot, injectedFault?: Error) {
      slot = faultSlot; fault = injectedFault ?? new Error('unconfigured native field fault');
      callback({ defaultPrevented: canceled, get currentTarget() { currentTargetReads++; if (slot === 'currentTarget') throw fault; return control; } });
    },
  };
}
describe('owned canvas choice input cancellation', () => {
  for (const name of names) for (const owned of [false, true]) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + name + ' owned=' + owned, () => {
      const f = fixture(name, owned), accepted = !canceled || !final, eligible = accepted && owned;
      f.change(canceled);
      expect(f.state()).toEqual(eligible ? { ...f.before, ...f.commands } : f.before);
      expect(f.reads()).toEqual({ currentTarget: accepted ? 1 + Number(owned) : 0, value: eligible ? 1 : 0 });
      expect(f.guard).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) expect(f.guard).toHaveBeenCalledExactlyOnceWith(routes[name].sourceKey, f.control);
      for (const [key, setter] of Object.entries(f.setters)) {
        if (eligible && Object.prototype.hasOwnProperty.call(f.commands, key)) expect(setter).toHaveBeenCalledExactlyOnceWith(f.commands[key]);
        else expect(setter).not.toHaveBeenCalled();
      }
      expect(f.tileHelper).toHaveBeenCalledTimes(eligible && name === 'objectTile' ? 1 : 0);
      expect(f.stampHelper).toHaveBeenCalledTimes(eligible && (name === 'pixelStamp' || name === 'tileStamp') ? 1 : 0);
      if (eligible && name === 'objectTile') expect(f.tileHelper).toHaveBeenCalledExactlyOnceWith(f.scope, f.tileset, routes[name].value);
    });
  }
  for (const name of names) for (const slot of ['currentTarget', 'value'] as const) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + name + ' ' + slot + ' getter fault', () => {
      const f = fixture(name, true), fault = new Error('controlled native choice field fault'), accepted = !canceled || !final;
      const change = () => f.change(canceled, slot, fault);
      if (accepted) expect(change).toThrow(fault); else expect(change).not.toThrow();
      expect(f.state()).toEqual(f.before);
      expect(f.reads()).toEqual({ currentTarget: accepted ? 1 + Number(slot === 'value') : 0, value: accepted && slot === 'value' ? 1 : 0 });
      expect(f.guard).toHaveBeenCalledTimes(accepted && slot === 'value' ? 1 : 0);
      for (const setter of Object.values(f.setters)) expect(setter).not.toHaveBeenCalled();
      expect(f.tileHelper).not.toHaveBeenCalled(); expect(f.stampHelper).not.toHaveBeenCalled();
    });
  }
});
