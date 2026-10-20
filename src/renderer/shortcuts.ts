import {
  defaultShortcutPreferences,
  shortcutActionsForMode,
  shortcutChordLabel,
  type ShortcutActionId,
  type ShortcutMode,
  type ShortcutPreferences,
} from '../common/shortcut-preferences';

export type { ShortcutMode } from '../common/shortcut-preferences';

export interface ShortcutEntry {
  id: string;
  label: string;
  keys: string[];
  scope?: ShortcutMode;
  actionId?: ShortcutActionId;
  fixedReason?: string;
}

export interface ShortcutSection {
  id: string;
  title: string;
  entries: ShortcutEntry[];
}

const nativeMenuReason = "Fixed by Electron's native application menu in this checkpoint.";
const redoReason = 'Ctrl/Cmd+Y is fixed by the native menu; Ctrl/Cmd+Shift+Z is the fixed renderer redo alias.';

const fixedShortcutSections: ShortcutSection[] = [
  {
    id: 'file-history',
    title: 'File and history',
    entries: [
      { id: 'new-illustration', label: 'New illustration', keys: ['Ctrl/Cmd + N'], fixedReason: nativeMenuReason },
      { id: 'new-pixel', label: 'New pixel sprite', keys: ['Ctrl/Cmd + Shift + N'], fixedReason: nativeMenuReason },
      { id: 'open', label: 'Open document', keys: ['Ctrl/Cmd + O'], fixedReason: nativeMenuReason },
      { id: 'save', label: 'Save document', keys: ['Ctrl/Cmd + S'], fixedReason: nativeMenuReason },
      { id: 'save-as', label: 'Save as', keys: ['Ctrl/Cmd + Shift + S'], fixedReason: nativeMenuReason },
      { id: 'undo', label: 'Undo my action', keys: ['Ctrl/Cmd + Z'], fixedReason: nativeMenuReason },
      { id: 'redo', label: 'Redo my action', keys: ['Ctrl/Cmd + Shift + Z', 'Ctrl/Cmd + Y'], fixedReason: redoReason },
    ],
  },
  {
    id: 'selection',
    title: 'Selection and clipboard',
    entries: [
      { id: 'copy', label: 'Copy selection', keys: ['Ctrl/Cmd + C'], fixedReason: nativeMenuReason },
      { id: 'cut', label: 'Cut selection', keys: ['Ctrl/Cmd + X'], fixedReason: nativeMenuReason },
      { id: 'paste', label: 'Paste', keys: ['Ctrl/Cmd + V'], fixedReason: nativeMenuReason },
      { id: 'delete', label: 'Delete selection', keys: ['Delete', 'Backspace'] },
      { id: 'edit-text', label: 'Edit selected illustration text', keys: ['Enter'], scope: 'illustration' },
      { id: 'select-all-pixels', label: 'Select all finite pixel cells', keys: ['Ctrl/Cmd + A'], scope: 'pixel', fixedReason: nativeMenuReason },
      { id: 'clear-pixels', label: 'Clear pixel selection or cancel a canvas gesture', keys: ['Escape'], scope: 'pixel' },
      { id: 'move-pixel-selection', label: 'Move selected pixels or tiles on the focused canvas (1 cell; Shift: 10)', keys: ['Arrow keys', 'Shift + Arrow keys'], scope: 'pixel', fixedReason: 'Fixed canvas editing keys; available when a pixel or tile selection exists.' },
      { id: 'move-map-object', label: 'Move selected map object on the focused canvas (1 X/Y unit; Shift: 10)', keys: ['Arrow keys', 'Shift + Arrow keys'], scope: 'pixel', fixedReason: 'Fixed canvas editing keys; use Select with one writable map object selected.' },
      { id: 'move-illustration-selection', label: 'Move selected illustration objects on the focused canvas (1 unit; Shift: 10)', keys: ['Arrow keys', 'Shift + Arrow keys'], scope: 'illustration', fixedReason: 'Fixed focused-canvas keys with Select and visible, unlocked objects. Pause animation first; moves at a paused timeline time edit keyframes.' },
      { id: 'draw-illustration-shape-coordinates', label: 'Draw shapes at coordinates: line, rectangle, ellipse, polygon, star', keys: ['Tab', 'Enter / Space'], scope: 'illustration', fixedReason: 'Choose Line, Rectangle, Ellipse, Polygon or Star, then Tab to Draw [shape] at coordinates and press Enter or Space. Enter decimal start X, Y; end X, Y, review the geometry preview, and activate Draw shape.' },
      { id: 'draw-illustration-path-coordinates', label: 'Draw an open Bézier path at coordinates', keys: ['Tab', 'Enter / Space'], scope: 'illustration', fixedReason: 'Choose Bézier path and cancel any pointer point draft with Escape on the canvas. Tab to Draw open path at coordinates, enter 2–32 X, Y pairs separated by semicolons, review the open curve preview and activate Draw path.' },
      { id: 'add-illustration-text-in-view', label: 'Add illustration text in view', keys: ['Tab', 'Enter / Space'], scope: 'illustration', fixedReason: 'Choose Text, Tab to Add text in view and press Enter or Space. Enter the caption and activate Add text. It starts at the visible canvas center; select it in Layers to refine position or typography in the inspector.' },
      { id: 'select-illustration-lasso-coordinates', label: 'Select an illustration polygon at coordinates', keys: ['Tab', 'Enter / Space'], scope: 'illustration', fixedReason: 'Choose Lasso, Tab to Select polygon at coordinates and press Enter or Space. Enter 3–32 X, Y vertices separated by semicolons, review the closed polygon outline and activate Select objects. This replaces the current selection with intersecting visible, unlocked artwork.' },
    ],
  },
  {
    id: 'navigation',
    title: 'Keyboard navigation',
    entries: [
      { id: 'shortcut-guide', label: 'Open this shortcut guide', keys: ['F1', '?'] },
      { id: 'document-tabs', label: 'Move through focused document tabs', keys: ['Arrow Left / Right', 'Home / End'] },
      { id: 'all-documents-menu', label: 'Move through the open All documents menu', keys: ['Arrow Up / Down', 'Home / End'] },
      { id: 'all-documents-typeahead', label: 'Find a name in the focused All documents menu; repeat a letter to cycle matches', keys: ['Type a name'] },
      { id: 'tool-rail', label: 'Move through the focused tool rail', keys: ['Arrow Up / Down', 'Home / End'] },
      { id: 'inspector-tabs', label: 'Move through focused inspector tabs', keys: ['Arrow Left / Right', 'Home / End'] },
      { id: 'pixel-layers', label: 'Navigate sprite or map layers from a focused name', keys: ['Arrow Up / Down', 'Home / End', 'Arrow Left / Right', 'Type a name'], scope: 'pixel', fixedReason: 'Collapsed children are skipped. Typed names select a displayed layer; repeat a letter to cycle matches. Left collapses or selects the parent; Right expands or selects the first displayed child.' },
      { id: 'map-objects', label: 'Navigate map objects from a focused selection button', keys: ['Arrow Up / Down', 'Home / End', 'Type a name or type'], scope: 'pixel', fixedReason: 'Follows authored row order. Typed tile-object names or unnamed object types select a match; repeat a letter to cycle matches. Shape fields and modified keys retain their own input.' },
      { id: 'palette-colors', label: 'Choose a color in the focused indexed palette', keys: ['Arrow keys', 'Home / End'], scope: 'pixel', fixedReason: 'Up and Down follow the displayed grid rows; Home and End choose the first and last colors.' },
      { id: 'illustration-outliner', label: 'Navigate illustration layers and objects from a focused name', keys: ['Arrow Up / Down', 'Home / End', 'Arrow Left / Right', 'Type a name'], scope: 'illustration', fixedReason: 'Follows displayed rows. Typed names select a displayed layer or object; repeat a letter to cycle matches. Left collapses or selects the parent; Right expands or selects the first displayed child. Filter matches remain expanded.' },
      { id: 'animation-frames', label: 'Select a frame in the focused animation strip', keys: ['Arrow Left / Right', 'Home / End', 'Page Up / Page Down'], scope: 'pixel', fixedReason: 'Page Up/Down selects a frame on the adjacent page and pauses preview.' },
      { id: 'animation-frame-typeahead', label: 'Find a named frame in the focused animation strip; repeat a letter to cycle matches', keys: ['Type a name'], scope: 'pixel', fixedReason: 'Selects the matching frame across pages and pauses preview.' },
      { id: 'animation-tags', label: 'Browse independent animation tags from a focused tag', keys: ['Arrow Left / Right', 'Home / End', 'Page Up / Page Down', 'Type a name', 'Enter / Space', 'F2'], scope: 'pixel', fixedReason: 'Arrows and typed names move focus across pages. Page Up/Down browses the adjacent page without changing the preview range. Repeat a letter to cycle matches. Enter or Space selects the preview range; F2 edits the focused tag.' },
      { id: 'canvas-animation-frames', label: 'Select the previous or next frame from the focused sprite canvas and pause preview', keys: ['Page Up / Page Down'], scope: 'pixel', fixedReason: 'Keeps focus on the canvas. Map and tileset canvases retain their existing keys.' },
      { id: 'frame-duration', label: 'Edit the focused animation frame name and duration', keys: ['F2'], scope: 'pixel' },
      { id: 'rename-object', label: 'Rename the focused object in the outliner', keys: ['F2'], scope: 'illustration' },
      { id: 'cel-grid', label: 'Select a cel in the exposure grid', keys: ['Arrow keys', 'Home / End', 'Ctrl/Cmd+Home / End'], scope: 'pixel' },
      { id: 'close-tile-transforms', label: 'Close the focused tile-transform preview and return to Transforms', keys: ['Escape'], scope: 'pixel' },
      { id: 'project-assets', label: 'Browse project assets without opening them; Enter or Space opens the focused asset', keys: ['Arrow Up / Down', 'Home / End', 'Type a name'], scope: 'pixel' },
      { id: 'skip-canvas', label: 'Use the focus-visible Skip to canvas control', keys: ['Tab', 'Enter'] },
    ],
  },
];

export function shortcutSections(
  mode: ShortcutMode,
  preferences: ShortcutPreferences = defaultShortcutPreferences(),
): ShortcutSection[] {
  const sections = fixedShortcutSections.map((section) => ({
    ...section,
    entries: section.entries.filter((entry) => !entry.scope || entry.scope === mode),
  }));
  for (const action of shortcutActionsForMode(mode).filter((entry) => entry.kind === 'application')) {
    const section = sections.find((entry) => entry.id === action.section);
    section?.entries.push({
      id: action.id,
      label: action.label,
      keys: [shortcutChordLabel(preferences.bindings[action.id])],
      actionId: action.id,
    });
  }
  const toolEntries = shortcutActionsForMode(mode)
    .filter((action) => action.kind === 'tool')
    .map((action) => ({
      id: action.id,
      label: action.label,
      keys: [shortcutChordLabel(preferences.bindings[action.id])],
      actionId: action.id,
    }));
  if (toolEntries.length) sections.push({
    id: 'tools',
    title: mode === 'illustration' ? 'Illustration tools' : 'Pixel tools',
    entries: toolEntries,
  });
  return sections;
}

export function filterShortcutSections(sections: ShortcutSection[], rawQuery: string): ShortcutSection[] {
  const terms = rawQuery.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  if (!terms.length) return sections;
  return sections
    .map((section) => ({
      ...section,
      entries: section.entries.filter((entry) => {
        const searchable = `${section.title} ${entry.label} ${entry.keys.join(' ')}`.toLowerCase();
        return terms.every((term) => searchable.includes(term));
      }),
    }))
    .filter((section) => section.entries.length > 0);
}

export function shortcutHelpRequested(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  return event.key === 'F1' || event.key === '?';
}

export function toolRailFocusIndex(key: string, currentIndex: number, count: number): number | undefined {
  if (count <= 0) return undefined;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  if (key === 'ArrowUp') return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  return undefined;
}

export function pixelSelectionNudgeOffset(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'defaultPrevented'>): { x: number; y: number } | undefined {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return undefined;
  const step = event.shiftKey ? 10 : 1;
  if (event.key === 'ArrowLeft') return { x: -step, y: 0 };
  if (event.key === 'ArrowRight') return { x: step, y: 0 };
  if (event.key === 'ArrowUp') return { x: 0, y: -step };
  if (event.key === 'ArrowDown') return { x: 0, y: step };
  return undefined;
}
