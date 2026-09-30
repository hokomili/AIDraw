import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES } from '../../src/common/workspace-layout';
import { useEditorStore } from '../../src/renderer/store';

const originalState = useEditorStore.getState();
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(() => {
  useEditorStore.setState(originalState, true);
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
});
function fixture(refuse = false) {
  const initial = { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true };
  const save = vi.fn(async (preferences) => refuse ? { saved: false, message: 'Panel preference save refused.' } : { saved: true, preferences });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { setWorkspaceLayoutPreferences: save }, setTimeout: vi.fn() } });
  useEditorStore.setState({ workspaceLayoutPreferences: initial, rightPanel: 'layers', toast: undefined });
  return { initial, save, snapshot: useEditorStore.getState().snapshot };
}

describe('human-local inspector panel preference', () => {
  it.each(['layers', 'assets', 'animation', 'activity'] as const)('remembers %s with existing width/collapse/disclosure choices before persistence settles', (panel) => {
    const f = fixture(); useEditorStore.getState().setRightPanel(panel);
    const expected = { ...f.initial, inspectorPanel: panel };
    expect(useEditorStore.getState().rightPanel).toBe(panel); expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(expected);
    expect(f.save).toHaveBeenCalledExactlyOnceWith(expected); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });

  it('preserves a newer panel when inspector/disclosure preferences change', () => {
    const f = fixture(); useEditorStore.getState().setRightPanel('animation');
    useEditorStore.getState().setWorkspaceLayoutPreferences({ ...useEditorStore.getState().workspaceLayoutPreferences, inspectorCollapsed: false, inspectorExpandedWidth: 504, mapSetupExpanded: false });
    expect(useEditorStore.getState().rightPanel).toBe('animation'); expect(f.save).toHaveBeenLastCalledWith({ ...f.initial, inspectorCollapsed: false, inspectorExpandedWidth: 504, mapSetupExpanded: false, inspectorPanel: 'animation' });
  });

  it('keeps a refused panel choice usable and allows an explicit retry', async () => {
    const f = fixture(true); useEditorStore.getState().setRightPanel('activity'); await vi.waitFor(() => expect(useEditorStore.getState().toast?.message).toBe('Panel preference save refused.'));
    expect(useEditorStore.getState().rightPanel).toBe('activity'); expect(useEditorStore.getState().workspaceLayoutPreferences).toMatchObject({ inspectorPanel: 'activity' });
    f.save.mockResolvedValueOnce({ saved: true, preferences: useEditorStore.getState().workspaceLayoutPreferences }); useEditorStore.getState().setRightPanel('activity'); expect(f.save).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
});
