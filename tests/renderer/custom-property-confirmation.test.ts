import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomPropertyEditor } from '../../src/renderer/components/CustomPropertyEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.updates++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup };
    if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onChange = vi.fn(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }));
  const props: Parameters<typeof CustomPropertyEditor>[0] & { pending?: boolean } = { title: 'Tile properties', scopeLabel: 'Tile', properties: { kept: 'original' }, disabled: false, nameDraft: ' speed ', valueDraft: '0.25', onNameDraftChange: vi.fn((name: string) => { props.nameDraft = name; }), onValueDraftChange: vi.fn((value: string) => { props.valueDraft = value; }), onChange };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(CustomPropertyEditor(props));
    return { name: elements.find((e) => e.props['aria-label'] === 'Tile property name')!.props, value: elements.find((e) => e.props['aria-label'] === 'Tile property value')!.props, type: elements.find((e) => e.props['aria-label'] === 'Tile property value type')!.props, set: elements.find((e) => e.props.className === 'custom-property-set')!.props, reset: elements.find((e) => e.props.className === 'custom-property-reset')!.props, remove: elements.find((e) => e.props['aria-label'] === 'Delete tile property 1, key "kept"')?.props, edit: (key: string) => elements.find((e) => e.props.className === 'custom-property-edit' && e.props['aria-label'].endsWith(`key ${JSON.stringify(key)}`))!.props, error: elements.find((e) => e.props.role === 'alert')?.props.children };
  };
  return { props, render, onChange, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}

describe('custom property confirmation', () => {
  it.each(['', '   '])('keeps an empty name %j keyboard reachable without submitting', name => {
    const f = fixture(); f.props.nameDraft = name; f.props.valueDraft = ''; const view = f.render(); const updates = hooks.updates;
    expect(view.set.disabled).not.toBe(true); expect(view.set['aria-disabled']).toBe(true); view.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(f.props.nameDraft).toBe(name);
  });
  it('keeps the same property action reachable after a confirmed set clears its draft', async () => {
    const f = fixture(); f.render().set.onClick(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 0.25 }, 'set');
    f.props.properties = Object.assign({}, f.props.properties, { speed: 0.25 }); f.resolve(true); await flush(); const view = f.render();
    expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe(''); expect(view.set.disabled).not.toBe(true); expect(view.set['aria-disabled']).toBe(true); view.set.onClick(); expect(f.onChange).toHaveBeenCalledOnce();
  });
  it('keeps an exact retained empty-key edit available, then preserves its stop after confirmation', async () => {
    const f = fixture(); f.props.properties = Object.assign({ '': 'old' }, f.props.properties); f.render().edit('').onClick(); const edit = f.render();
    expect(edit.set.disabled).not.toBe(true); expect(edit.set['aria-disabled']).not.toBe(true); edit.value.onChange({ currentTarget: { value: '00123' } }); edit.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ '': '00123', kept: 'original' }, 'set'); f.props.properties = Object.assign({ '': '00123' }, { kept: 'original' }); f.resolve(true); await flush(); const view = f.render();
    expect(view.set.disabled).not.toBe(true); expect(view.set['aria-disabled']).toBe(true); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe('');
  });
  it('retains a pending/refused property stop and exact draft without forwarding another activation', async () => {
    const f = fixture(); f.render().set.onClick(); const pending = f.render(); expect(pending.set.disabled).not.toBe(true); expect(pending.set['aria-disabled']).toBe(true); pending.set.onClick(); expect(f.onChange).toHaveBeenCalledOnce();
    f.resolve(false); await flush(); const refused = f.render(); expect(refused.set.disabled).not.toBe(true); expect(refused.set['aria-disabled']).not.toBe(true); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25'); expect(refused.error).toMatch(/not applied/);
  });
  it.each(['name', 'value', 'type', 'set', 'reset', 'edit', 'remove'] as const)('keeps retained %s handlers inert after committed protection without losing the draft', (action) => {
    const f = fixture(); const old = f.render(); f.props.disabled = true; const protectedView = f.render(); const updates = hooks.updates;
    if (action === 'name' || action === 'value') old[action].onChange({ currentTarget: { value: 'ignored' } });
    else if (action === 'type') old.type.onChange({ currentTarget: { value: 'number' } });
    else if (action === 'edit') old.edit('kept').onClick();
    else old[action]!.onClick(action === 'remove' ? { currentTarget: undefined } : undefined);
    expect(f.onChange).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25'); expect(f.render().type.value).toBe('auto');
    expect(protectedView.name.disabled).toBe(true); expect(protectedView.set.disabled).toBe(true);
    f.props.disabled = false; f.render().set.onClick(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 0.25 }, 'set');
  });

  it('allows its already dispatched edit to settle while the layer becomes protected', async () => {
    const f = fixture(); f.render().set.onClick(); f.props.disabled = true; f.render();
    f.resolve(true); await flush();
    expect(f.onChange).toHaveBeenCalledOnce(); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe('');
    expect(f.render().name.disabled).toBe(true); expect(f.render().set['aria-disabled']).toBe(true); expect(f.render().error).toBeUndefined();
  });

  it.each(['  imported  ', '', '   ', '__proto__', 'constructor'])('edits the exact retained key %j with its observed type and preserves distinct aliases', async (key) => {
    const f = fixture(); f.props.properties = { kept: 'original', [key]: '123', imported: 'distinct alias' } as any;
    f.render().edit(key).onClick(); const view = f.render(); expect(view.type.value).toBe('string'); expect(f.props.nameDraft).toBe(key); expect(f.props.valueDraft).toBe('123'); expect(view.set.disabled).toBe(false);
    view.value.onChange({ currentTarget: { value: 'true' } }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', [key]: 'true', imported: 'distinct alias' }, 'set');
    f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe('');
  });
  it('preserves newer unrelated properties while committing an unchanged reviewed target through the latest callback', () => {
    const f = fixture(); f.render().edit('kept').onClick(); const old = f.render(); old.value.onChange({ currentTarget: { value: 'edited' } });
    const latestCommit = vi.fn(() => false); f.props.properties = { kept: 'original', newer: 42 } as any; f.props.onChange = latestCommit as any; f.render(); old.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(latestCommit).toHaveBeenCalledExactlyOnceWith({ kept: 'edited', newer: 42 }, 'set');
  });
  it.each(['changed', 'removed'])('retains an exact-key edit draft when its target was %s', (change) => {
    const f = fixture(); f.render().edit('kept').onClick(); f.render().value.onChange({ currentTarget: { value: 'my draft' } });
    f.props.properties = change === 'changed' ? { kept: 'foreign edit' } : {} as any; const view = f.render(); expect(view.set['aria-label']).toBe('Overwrite tile property kept'); view.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.props.valueDraft).toBe('my draft'); expect(f.render().error).toMatch(/changed or was removed/);
  });
  it('treats a deliberate name change as a separate ordinary property rather than renaming the retained entry', () => {
    const f = fixture(); f.render().edit('kept').onClick(); const view = f.render(); view.name.onChange({ currentTarget: { value: ' fresh ' } }); view.value.onChange({ currentTarget: { value: '123' } }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', fresh: '123' }, 'set');
  });
  it('resets a removed-target edit without mutating properties and permits a deliberate new entry', () => {
    const f = fixture(); f.render().edit('kept').onClick(); f.props.properties = {} as any; const view = f.render(); view.set.onClick(); expect(f.render().error).toMatch(/removed/);
    f.render().reset.onClick(); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe(''); expect(f.render().error).toBeUndefined(); expect(f.onChange).not.toHaveBeenCalled();
    const fresh = f.render(); fresh.name.onChange({ currentTarget: { value: ' new ' } }); fresh.value.onChange({ currentTarget: { value: '123' } }); fresh.set.onClick(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ new: '123' }, 'set');
  });
  it('deletes only the reviewed current entry while preserving newly added unrelated properties', () => {
    const f = fixture(); const old = f.render(); f.props.properties = { kept: 'original', newer: true } as any; f.render(); old.remove.onClick({ currentTarget: undefined });
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ newer: true }, 'delete');
  });
  it('refuses deletion from an older displayed row after its value changed', () => {
    const f = fixture(); const old = f.render(); f.props.properties = { kept: 'new value' }; f.render(); old.remove.onClick({ currentTarget: undefined });
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/Review its current value/);
  });
  it('retires Edit and Delete actions during pending work and after unmount', () => {
    const f = fixture(); const view = f.render(); view.set.onClick(); const name = f.props.nameDraft; view.edit('kept').onClick(); view.remove.onClick({ currentTarget: undefined });
    expect(f.props.nameDraft).toBe(name); expect(f.onChange).toHaveBeenCalledOnce();
    hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates; view.edit('kept').onClick(); view.remove.onClick({ currentTarget: undefined }); expect(hooks.updates).toBe(updates);
  });
  it('submits the latest explicit String choice before repaint and retains it for the next entry', async () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'string' } }); view.value.onChange({ currentTarget: { value: 'true' } }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 'true' }, 'set');
    f.resolve(true); await flush(); expect(f.render().type.value).toBe('string'); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe('');
  });
  it('refuses invalid explicit Number without dispatch and permits a deliberate String correction', () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'number' } }); view.value.onChange({ currentTarget: { value: 'Infinity' } }); view.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/finite number/); expect(f.props.valueDraft).toBe('Infinity');
    const latest = f.render(); latest.type.onChange({ currentTarget: { value: 'string' } }); latest.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 'Infinity' }, 'set');
  });
  it('validates explicit Boolean without silently inferring another type', () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'boolean' } }); view.value.onChange({ currentTarget: { value: 'True' } }); view.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/lowercase true or false/);
    const latest = f.render(); latest.value.onChange({ currentTarget: { value: 'false' } }); latest.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: false }, 'set');
  });
  it('keeps type and exact text through pending, refusal and explicit retry', async () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'string' } }); view.set.onClick();
    view.type.onChange({ currentTarget: { value: 'number' } }); expect(f.render().type.value).toBe('string'); expect(f.render().type.disabled).not.toBe(true); expect(f.render().type['aria-disabled']).toBe(true);
    f.resolve(false); await flush(); expect(f.render().type.value).toBe('string'); expect(f.props.valueDraft).toBe('0.25');
    f.render().set.onClick(); expect(f.onChange).toHaveBeenCalledTimes(2); expect(f.onChange).toHaveBeenLastCalledWith({ kept: 'original', speed: '0.25' }, 'set');
  });
  it('retires type choices and submission on unmount', () => {
    const f = fixture(); const view = f.render(); hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates;
    view.type.onChange({ currentTarget: { value: 'string' } }); view.set.onClick(); expect(hooks.updates).toBe(updates); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('retains submitted name/value through pending and refusal, then clears on confirmed success', async () => {
    const f = fixture(); const view = f.render(); view.set.onClick();
    expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
    view.set.onClick(); view.remove.onClick({ currentTarget: undefined }); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 0.25 }, 'set');
    expect(f.render().name.readOnly).toBe(true); view.name.onChange({ currentTarget: { value: 'ignored' } }); expect(f.props.nameDraft).toBe(' speed ');
    f.resolve(false); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.render().error).toMatch(/not applied/i);
    f.render().set.onClick(); f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe(''); expect(f.render().error).toBeUndefined();
    expect(f.props.properties).toEqual({ kept: 'original' });
  });

  it('submits both latest input values before repaint without losing exact text', () => {
    const f = fixture(); const view = f.render();
    view.name.onChange({ currentTarget: { value: '  description  ' } }); view.value.onChange({ currentTarget: { value: '  exact text  ' } }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', description: '  exact text  ' }, 'set');
  });

  it('keeps a newer externally supplied draft even if it returns to the submitted text', async () => {
    const f = fixture(); f.render().set.onClick();
    f.props.nameDraft = 'other'; f.render(); f.props.nameDraft = ' speed '; f.render();
    f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
  });

  it('contains uncertainty without replay and never clears drafts after unmount', async () => {
    const f = fixture(); f.render().set.onClick(); f.reject(); await flush(); expect(f.onChange).toHaveBeenCalledOnce();
    expect(f.render().error).toMatch(/could not be confirmed/i); expect(f.props.nameDraft).toBe(' speed ');
    f.render().set.onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates;
    f.resolve(true); await flush(); expect(hooks.updates).toBe(updates); expect(f.props.onNameDraftChange).not.toHaveBeenCalled();
  });

  it('holds deletion pending and preserves the unsubmitted property draft on success', async () => {
    const f = fixture(); const view = f.render(); view.remove.onClick({ currentTarget: undefined }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({}, 'delete'); expect(f.props.properties).toEqual({ kept: 'original' });
    f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
  });
});


describe('custom property incoming structural admission', () => {
  it.each(['set', 'delete', 'edit', 'reset', 'name', 'value', 'type'] as const)('blocks an old %s callback after incoming pending commits', async action => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); const updates = hooks.updates;
    if (action === 'set') old.set.onClick();
    else if (action === 'delete') old.remove.onClick({ currentTarget: undefined });
    else if (action === 'edit') old.edit('kept').onClick();
    else if (action === 'reset') old.reset.onClick();
    else old[action].onChange({ currentTarget: { value: action === 'type' ? 'string' : 'Changed' } });
    await flush(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25'); expect(hooks.updates).toBe(updates); expect(f.render().type.value).toBe('auto'); expect(f.render().error).toBeUndefined();
  });
  it('presents incoming readonly fields and guarded focusable actions/type choice', () => {
    const f = fixture(); f.props.pending = true; const view = f.render();
    for (const field of [view.name, view.value]) { expect(field.disabled).not.toBe(true); expect(field.readOnly).toBe(true); expect(field['aria-busy']).toBe(true); }
    for (const action of [view.set, view.reset, view.remove, view.edit('kept'), view.type]) { expect(action.disabled).not.toBe(true); expect(action['aria-disabled']).toBe(true); }
    expect(view.type['aria-busy']).toBe(true);
  });
  it('keeps its value type keyboard stop during owned confirmation and guards non-Tab keys', () => {
    const f = fixture(); f.render().set.onClick(); const view = f.render(); expect(view.type.disabled).not.toBe(true); expect(view.type['aria-disabled']).toBe(true); const preventDefault = vi.fn(); view.type.onKeyDown({ key: 'ArrowDown', preventDefault }); expect(preventDefault).toHaveBeenCalledOnce(); view.type.onKeyDown({ key: 'Tab', preventDefault }); expect(preventDefault).toHaveBeenCalledOnce();
  });
  it('keeps an owned request pending through incoming release, then clears its original confirmed draft', async () => {
    const f = fixture(); f.render().set.onClick(); f.props.pending = true; f.render(); f.props.pending = false; f.render().set.onClick(); expect(f.onChange).toHaveBeenCalledOnce();
    f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe(''); expect(f.render().error).toBeUndefined();
  });
  it('keeps protected fields natively disabled and blocks incoming/released callbacks', () => {
    const f = fixture(); f.props.disabled = true; f.props.pending = true; const view = f.render(); view.set.onClick(); expect(view.type.disabled).toBe(true); expect(view.name.disabled).toBe(true); f.props.pending = false; f.render(); view.edit('kept').onClick(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.props.nameDraft).toBe(' speed ');
  });
  it('permits a fresh explicit submission of the retained draft after incoming release', async () => {
    const f = fixture(); f.render().type.onChange({ currentTarget: { value: 'string' } }); f.props.pending = true; f.render(); f.props.pending = false; f.render().set.onClick(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: '0.25' }, 'set'); f.resolve(false); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25'); expect(f.render().type.value).toBe('string');
  });
});
