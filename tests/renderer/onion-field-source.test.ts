import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONION_SKIN_PREFERENCES, type OnionSkinSettings } from '../../src/common/onion-skin';
import { OnionSkinSettingsPanel } from '../../src/renderer/components/OnionSkinSettingsPanel';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ active: undefined as { current: boolean } | undefined, fields: undefined as { current: unknown } | undefined, cleanup: undefined as (() => void) | undefined }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => typeof initial === 'boolean' ? hooks.active ??= { current: initial } : hooks.fields ??= { current: initial },
  useLayoutEffect: (setup: () => () => void) => { hooks.cleanup ??= setup(); },
}));
const persist = vi.fn(async () => ({ saved: true }));
beforeEach(() => {
  hooks.active = undefined; hooks.fields = undefined; hooks.cleanup = undefined; persist.mockClear();
  vi.stubGlobal('window', { aidraw: { setOnionSkinPreferences: persist } });
  useEditorStore.setState({ onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES } });
});
afterEach(() => { hooks.cleanup?.(); vi.unstubAllGlobals(); });

function descendants(value: any): ReactElement<any>[] { return Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : []; }
type Source = { isConnected: boolean; value: string };
const definitions = [
  { key: 'previousFrames', value: '3', expected: 3 },
  { key: 'previousTint', value: '#234567', expected: '#234567' },
  { key: 'previousOpacity', value: '0.45', expected: 0.45 },
  { key: 'nextFrames', value: '4', expected: 4 },
  { key: 'nextTint', value: '#abcdef', expected: '#abcdef' },
  { key: 'nextOpacity', value: '0.55', expected: 0.55 },
] as const;
const current = () => useEditorStore.getState().onionSkinPreferences;
function fixture() {
  const nodes = new Map<keyof OnionSkinSettings, Source>(), refs: Array<(source: Source | null) => void> = [];
  const deliveries: Array<Partial<OnionSkinSettings>> = [];
  const render = () => {
    refs.splice(0).forEach(ref => ref(null));
    const tree = OnionSkinSettingsPanel({ settings: current(), onClose: () => undefined, onChange: patch => {
      deliveries.push(patch); useEditorStore.getState().setOnionSkinPreferences({ ...current(), ...patch });
    } });
    const inputs = descendants(tree).filter(element => element.type === 'input' || element.type === 'select');
    return definitions.map((definition, index) => {
      const input = inputs[index], source = nodes.get(definition.key) ?? { isConnected: true, value: '' };
      nodes.set(definition.key, source);
      if (typeof input.props.ref === 'function') { input.props.ref(source); refs.push(input.props.ref); }
      return { source, change: (value: string, eventSource = source) => {
        eventSource.value = value; input.props.onChange({ target: eventSource, currentTarget: eventSource });
      } };
    });
  };
  return { render, deliveries,
    dispose: () => refs.splice(0).forEach(ref => ref(null)),
    replace: () => { nodes.forEach(node => { node.isConnected = false; }); nodes.clear(); },
    refresh: () => useEditorStore.setState({ onionSkinPreferences: { enabled: false, previousFrames: 0, nextFrames: 0, previousOpacity: 0.17, nextOpacity: 0.21, previousTint: '#112233', nextTint: '#445566' } }),
  };
}

describe('onion native field source ownership', () => {
  for (const [index, definition] of definitions.entries()) {
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired %s ${definition.key} field`, retirement => {
      const f = fixture(), old = f.render()[index];
      if (retirement === 'detached') old.source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(); f.render(); }
      else if (retirement === 'props refresh') { f.refresh(); f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose();
      const before = current(); old.change(definition.value, retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined);
      expect(f.deliveries).toEqual([]); expect(current()).toBe(before); expect(persist).not.toHaveBeenCalled();
    });
    it(`keeps current refreshed ${definition.key} field and all independent preferences exact`, () => {
      const f = fixture(), old = f.render()[index]; f.refresh(); const view = f.render()[index], before = current();
      expect(view.source).toBe(old.source); expect(view.source.isConnected).toBe(true); view.change(definition.value);
      expect(f.deliveries).toEqual([{ [definition.key]: definition.expected }]);
      expect(current()).toEqual({ ...before, [definition.key]: definition.expected });
      expect(persist).toHaveBeenCalledExactlyOnceWith(current());
    });
  }
});
