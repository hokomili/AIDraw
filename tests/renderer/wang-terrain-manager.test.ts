import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { WangSet } from '@aidraw/core';
import {
  WangTerrainSetEditor,
  WangTerrainSetList,
} from '../../src/renderer/components/WangTerrainManager';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useLayoutEffect: () => undefined,
}));

const longSetName = 'Mountain foothills and rain-darkened courtyard transition terrain';
const longColorName = 'Ancient moss-covered upper courtyard transition with rain-darkened stone';
const sets: WangSet[] = [
  {
    id: 'terrain-mountain-courtyard',
    name: longSetName,
    type: 'mixed',
    colors: [
      { id: 7, name: longColorName, color: '#456b3fff', tileId: 300, probability: 0.75 },
      { id: 12, name: 'Dry path', color: '#b58b5a', tileId: 301, probability: 1 },
    ],
    tiles: [{ tileId: 300, wangId: [7, 0, 7, 0, 7, 0, 7, 0] }],
  },
  {
    id: 'terrain-water',
    name: 'Water',
    type: 'edge',
    colors: [{ id: 3, name: 'Deep water', color: '#334d88', tileId: 302, probability: 2 }],
    tiles: [],
  },
];

function descendantElements(node: ReactNode): ReactElement[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...Children.toArray(element.props.children).flatMap(descendantElements)];
}

function changeRegisteredColor(input: ReactElement<any>, value: string) {
  const source = { isConnected: true, value };
  const ref = input.props.ref;
  if (typeof ref === 'function') ref(source);
  input.props.onChange({ currentTarget: source });
}

function changeRegisteredMode(control: ReactElement<any>, value: string) {
  changeRegisteredColor(control, value);
}

describe('Wang terrain set and color manager', () => {
  it.each(['', '00', '80', 'ff'])('preserves stored alpha %j when the RGB picker edits a Wang color', (alpha) => {
    const set = structuredClone(sets[0]); set.colors[0].color = `#123456${alpha}`;
    const changes: unknown[] = [];
    const tree = WangTerrainSetEditor({ set, children: null, onRename: () => undefined, onChangeType: () => undefined, onChangeColor: (...args) => { changes.push(args); return true; }, onDeleteColor: () => undefined });
    const input = descendantElements(tree).find((element) => element.type === 'input' && (element.props as Record<string, unknown>)['aria-label'] === `Wang color ${set.colors[0].id} value`) as ReactElement<{ onChange(event: { currentTarget: { value: string } }): void }>;
    changeRegisteredColor(input, '#abcdef');
    expect(changes).toEqual([[0, { color: `#abcdef${alpha}` }, 'Change Wang color']]);
  });

  it('does not create a Wang edit for an unchanged RGB value', () => {
    const set = structuredClone(sets[0]); set.colors[0].color = '#ABCDEF80'; const changes: unknown[] = [];
    const tree = WangTerrainSetEditor({ set, children: null, onRename: () => undefined, onChangeType: () => undefined, onChangeColor: (...args) => { changes.push(args); return true; }, onDeleteColor: () => undefined });
    const input = descendantElements(tree).find((element) => element.type === 'input' && (element.props as Record<string, unknown>)['aria-label'] === `Wang color ${set.colors[0].id} value`) as ReactElement<{ onChange(event: { currentTarget: { value: string } }): void }>;
    changeRegisteredColor(input, '#abcdef'); expect(changes).toEqual([]);
  });
  it('shows authored-order sets with exact IDs, full names, and non-color-only selected meaning', () => {
    const markup = renderToStaticMarkup(createElement(WangTerrainSetList, {
      sets,
      activeSetId: sets[0].id,
      onSelect: () => undefined,
    }));
    expect(markup).toContain('role="group" aria-label="Wang terrain sets"');
    expect(markup).toContain(`aria-label="Select Wang terrain set ${longSetName}, ID ${sets[0].id}, Mixed mode" aria-pressed="true"`);
    expect(markup).toContain('aria-label="Select Wang terrain set Water, ID terrain-water, Edge mode" aria-pressed="false"');
    expect(markup).toContain(`${longSetName}</strong><small>Set ID ${sets[0].id} · Mixed · 2 colors · 1 mapped tile`);
    expect(markup).toContain('Selected</span>');
    expect(markup).toContain('Select</span>');
    expect(markup.indexOf(longSetName)).toBeLessThan(markup.indexOf('Water'));
  });

  it('labels every native set/color control, probability, exact ID, and visible text delete action', () => {
    const markup = renderToStaticMarkup(createElement(WangTerrainSetEditor, {
      set: sets[0],
      children: createElement('div', null, 'Signature editor remains adjacent'),
      onRename: () => undefined,
      onChangeType: () => undefined,
      onChangeColor: () => undefined,
      onDeleteColor: () => undefined,
    }));
    expect(markup).toContain(`${longSetName}</strong><small>Selected set · ID ${sets[0].id}`);
    expect(markup).toContain('Mixed mode');
    expect(markup).toContain(`aria-label="Wang set ${sets[0].id} name"`);
    expect(markup).toContain(`aria-label="Wang set ${sets[0].id} mode"`);
    expect(markup).toContain(`role="group" aria-label="Colors in Wang set ${longSetName}, ID ${sets[0].id}"`);
    expect(markup).toContain(`${longColorName}</strong><small>Color ID 7`);
    expect(markup).toContain('<span>Color</span>');
    expect(markup).toContain('<span>Name</span>');
    expect(markup).toContain('<span>Probability</span>');
    expect(markup).toContain('aria-label="Wang color 7 value"');
    expect(markup).toContain('aria-label="Wang color 7 name"');
    expect(markup).toContain('aria-label="Wang color 7 probability"');
    expect(markup).toContain(`aria-label="Delete Wang color ${longColorName}, ID 7"`);
    expect(markup).toContain('Delete color 7');
    expect(markup).toContain('Signature editor remains adjacent');
  });

  it('routes authored-order selection and every edit through naturally focusable native controls', () => {
    const canonicalBefore = structuredClone(sets);
    const selections: string[] = [];
    const list = WangTerrainSetList({ sets, activeSetId: sets[0].id, onSelect: (id) => selections.push(id) });
    const setButtons = descendantElements(list).filter((element) => element.type === 'button' || typeof (element.props as Record<string, unknown>).onCommit === 'function') as Array<ReactElement<{
      disabled?: boolean;
      tabIndex?: number;
      onClick(): void;
    }>>;
    expect(setButtons).toHaveLength(2);
    expect(setButtons.every((button) => button.props.disabled !== true && button.props.tabIndex !== -1)).toBe(true);
    setButtons[1].props.onClick();
    expect(selections).toEqual([sets[1].id]);

    const events: unknown[] = [];
    const editor = WangTerrainSetEditor({
      set: sets[0],
      children: createElement('div'),
      onRename: (name) => { events.push(['rename', name]); return true; },
      onChangeType: (type) => events.push(['type', type]),
      onChangeColor: (index, patch, label) => { events.push(['color', index, patch, label]); return true; },
      onDeleteColor: (id, button) => events.push(['delete', id, button]),
    });
    const controls = descendantElements(editor).filter((element) => (element.type === 'input' || element.type === 'select' || element.type === 'button' || typeof (element.props as Record<string, unknown>).onCommit === 'function') && (element.props as Record<string, unknown>).className !== 'wang-color-browse') as Array<ReactElement<Record<string, unknown>>>;
    expect(controls).toHaveLength(10);
    expect(controls.every((control) => control.props.disabled !== true && control.props.tabIndex !== -1)).toBe(true);

    const byLabel = (label: string) => controls.find((control) => control.props['aria-label'] === label)!;
    (byLabel(`Wang set ${sets[0].id} name`).props.onCommit as (value: string) => void)('Renamed set');
    changeRegisteredMode(byLabel(`Wang set ${sets[0].id} mode`), 'corner');
    changeRegisteredColor(byLabel('Wang color 7 value'), '#abcdef');
    (byLabel('Wang color 7 name').props.onCommit as (value: string) => void)('New color name');
    (byLabel('Wang color 7 probability').props.onCommit as (value: number) => void)(0);
    const deleteButton = { isConnected: true, disabled: false } as HTMLButtonElement;
    const deleteRef = byLabel(`Delete Wang color ${longColorName}, ID 7`).props.ref;
    if (typeof deleteRef === 'function') deleteRef(deleteButton);
    (byLabel(`Delete Wang color ${longColorName}, ID 7`).props.onClick as (event: { currentTarget: HTMLButtonElement }) => void)({ currentTarget: deleteButton });
    expect(events).toEqual([
      ['rename', 'Renamed set'],
      ['type', 'corner'],
      ['color', 0, { color: '#abcdefff' }, 'Change Wang color'],
      ['color', 0, { name: 'New color name' }, 'Rename Wang color'],
      ['color', 0, { probability: 0 }, 'Change Wang probability'],
      ['delete', 7, deleteButton],
    ]);
    expect(sets).toEqual(canonicalBefore);
  });
});


describe('Wang field pending controls', () => {
  it('keeps pending metadata fields reachable and blocks direct mode/RGB dispatch', () => {
    const changes: unknown[] = [];
    const props = { set: sets[0], pending: true, children: null, onRename: () => true, onChangeType: (value: unknown) => { changes.push(value); }, onChangeColor: (...args: unknown[]) => { changes.push(args); return true; }, onDeleteColor: () => undefined };
    const tree = WangTerrainSetEditor(props); const controls = descendantElements(tree).filter(element => element.type === 'input' || element.type === 'select' || typeof (element.props as Record<string, unknown>).onCommit === 'function');
    for (const control of controls) {
      const p = control.props as Record<string, any>; expect(p.disabled).not.toBe(true);
      if (control.type === 'select' || control.type === 'input') { p.onChange({ currentTarget: { value: control.type === 'select' ? 'edge' : '#abcdef' } }); expect(p['aria-disabled']).toBe(true); }
      else expect(p.pending).toBe(true);
    }
    expect(changes).toEqual([]);
    const markup = renderToStaticMarkup(createElement(WangTerrainSetEditor, props)); expect(markup.match(/readonly=""/gi)).toHaveLength(5); expect(markup).not.toContain('disabled=""');
  });
});
