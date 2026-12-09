import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PaletteEntry } from "@aidraw/core";
import { describe, expect, it, vi } from "vitest";

import {
  PALETTE_USAGE_REVIEW_LIMIT,
  PaletteControls,
  PaletteSwatch,
  type PaletteControlsProps,
} from "../../src/renderer/components/PaletteControls";

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useRef: (current: unknown) => ({ current }), useLayoutEffect: () => undefined }));

function descendantElements(node: ReactNode): ReactElement[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...Children.toArray(element.props.children).flatMap(descendantElements)];
}

function palette(length = 4): PaletteEntry[] {
  return Array.from({ length }, (_, index) => ({
    id: index === 0 ? "transparent-entry" : `entry-${index}`,
    name: index === 0 ? "Transparent" : `Color ${index}`,
    color: index === 0 ? "#00000000" : `#${(0x110000 + index * 0x10101).toString(16).slice(-6)}`,
  }));
}

function props(overrides: Partial<PaletteControlsProps> = {}): PaletteControlsProps {
  return {
    palette: palette(),
    selectedIndex: 2,
    importMode: "replace-slots",
    replacementIndex: 1,
    selectedUsage: 0,
    hasCustomOverride: false,
    onImportModeChange: () => undefined,
    onImport: () => undefined,
    onExportJson: () => undefined,
    onExportGpl: () => undefined,
    onSelect: () => undefined,
    onColorChange: () => undefined,
    onPrevious: () => undefined,
    onNext: () => undefined,
    onMoveEarlier: () => undefined,
    onMoveLater: () => undefined,
    onAdd: () => undefined,
    onDeleteUnused: () => undefined,
    onReplacementChange: () => undefined,
    onReplaceAndDelete: () => undefined,
    ...overrides,
  };
}

function nativeControls(tree: ReactNode) {
  return descendantElements(tree).filter((element) => element.type === "button" || element.type === "input" || element.type === "select") as Array<ReactElement<Record<string, unknown>>>;
}

describe("indexed palette controls", () => {
  it('holds the import mode and exposes pending file actions without removing their focus route', () => {
    const controls = nativeControls(PaletteControls(props({ filePending: true })));
    expect(controls.find((entry) => entry.props['aria-label'] === 'Palette import behavior')?.props.disabled).toBe(true);
    for (const label of ['Import AIDraw JSON or GIMP GPL palette', 'Export portable AIDraw palette JSON', 'Export GIMP GPL palette; transparent index 0 is omitted']) {
      const control = controls.find((entry) => entry.props['aria-label'] === label)!; expect(control.props['aria-disabled']).toBe(true); expect(control.props.disabled).not.toBe(true);
    }
  });
  it('names and selects the first valid paint slot for a retained high atlas index', () => {
    const tree = PaletteControls(props({ selectedIndex: 300 })); const html = renderToStaticMarkup(tree);
    expect(html).toContain('Selected palette entry: Index 1'); expect(html).not.toContain('Selected palette entry: Index 300');
    const swatches = descendantElements(tree).filter((entry) => entry.type === PaletteSwatch) as Array<ReactElement<Parameters<typeof PaletteSwatch>[0]>>;
    expect(swatches.filter((entry) => entry.props.selected).map((entry) => entry.props.index)).toEqual([1]);
  });
  it("renders transparent and ordinary swatches with exact native pressed and non-color selected meaning", () => {
    const entries = palette();
    entries[2] = {
      id: "long-authored-entry-identifier-that-must-remain-recoverable",
      name: "Very long authored violet highlight name that must remain recoverable",
      color: "#5634ef",
    };
    const before = structuredClone(entries);
    Object.freeze(entries);
    const markup = renderToStaticMarkup(createElement(PaletteControls, props({ palette: entries, selectedIndex: 2 })));

    expect(markup).toContain('role="group" aria-label="Indexed palette colors"');
    expect(markup).toContain('class="palette-swatch is-transparent"');
    expect(markup).toContain('aria-label="Palette index 0, Transparent, #00000000, protected transparent, not selected" aria-pressed="false"');
    expect(markup).toContain('aria-label="Palette index 2, Very long authored violet highlight name that must remain recoverable, #5634ef, selected" aria-pressed="true"');
    expect(markup).toContain("lucide-check");
    expect(markup.match(/palette-swatch-selection/gu)).toHaveLength(1);
    expect(markup).toContain("Very long authored violet highlight name that must remain recoverable");
    expect(markup).toContain("Index 2 · Very long authored violet highlight name that must remain recoverable · #5634ef · ID long-authored-entry-identifier-that-must-remain-recoverable");
    expect(entries).toEqual(before);
  });

  it("routes an exact swatch without mutating its palette entry", () => {
    const entry = Object.freeze({ id: "entry-102", name: "Exact cyan", color: "#12cdef" });
    const before = structuredClone(entry);
    const selected: number[] = [];
    const swatch = PaletteSwatch({ entry, index: 102, selected: false, onSelect: () => selected.push(102) }) as ReactElement<Record<string, unknown>>;
    expect(swatch.type).toBe("button");
    expect(swatch.props.type).toBe("button");
    expect(swatch.props["aria-label"]).toBe("Palette index 102, Exact cyan, #12cdef, not selected");
    expect(swatch.props["aria-pressed"]).toBe(false);
    expect(swatch.props.tabIndex).not.toBe(-1);
    (swatch.props.onClick as () => void)();
    expect(selected).toEqual([102]);
    expect(entry).toEqual(before);
  });

  it("keeps import, color, all six selected-color actions, and replacement on distinct exact native routes", () => {
    const routed: string[] = [];
    const replacementSelections: number[] = [];
    const tree = PaletteControls(props({
      onImportModeChange: (mode) => routed.push(`mode:${mode}`),
      onImport: () => routed.push("import"),
      onExportJson: () => routed.push("json"),
      onExportGpl: () => routed.push("gpl"),
      onSelect: (index, color) => routed.push(`select:${index}:${color}`),
      onColorChange: (color) => routed.push(`color:${color}`),
      onPrevious: () => routed.push("previous"),
      onNext: () => routed.push("next"),
      onMoveEarlier: () => routed.push("earlier"),
      onMoveLater: () => routed.push("later"),
      onAdd: () => routed.push("add"),
      onDeleteUnused: () => routed.push("delete-unused"),
      onReplacementChange: (index) => replacementSelections.push(index),
      onReplaceAndDelete: () => routed.push("replace-delete"),
    }));
    const controls = nativeControls(tree);
    const byLabel = (label: string) => controls.find((control) => control.props["aria-label"] === label)!;

    (byLabel("Palette import behavior").props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "append-unique" } });
    for (const label of [
      "Import AIDraw JSON or GIMP GPL palette",
      "Export portable AIDraw palette JSON",
      "Export GIMP GPL palette; transparent index 0 is omitted",
      "Select previous palette color",
      "Select next palette color",
      "Move selected palette color one slot earlier",
      "Move selected palette color one slot later",
      "Add palette color",
      "Delete selected unused palette color",
      "Replace palette index 2 with index 1 and delete the source",
    ]) (byLabel(label).props.onClick as () => void)();
    const colorControl = byLabel("Edit selected palette color for index 2, Color 2");
    const colorSource = { isConnected: true };
    (colorControl.props.ref as { current: unknown }).current = colorSource;
    (colorControl.props.onChange as (event: { target: { value: string }; currentTarget: unknown }) => void)({ target: { value: "#abcdef" }, currentTarget: colorSource });
    (byLabel("Replacement palette color for source index 2").props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "3" } });

    const swatches = descendantElements(tree).filter((element) => element.type === PaletteSwatch) as Array<ReactElement<Parameters<typeof PaletteSwatch>[0]>>;
    const exactSwatch = PaletteSwatch(swatches[3].props) as ReactElement<Record<string, unknown>>;
    const swatchButtons: Array<{ isConnected: boolean; closest: () => unknown }> = [];
    const grid = { querySelectorAll: () => swatchButtons };
    swatches.forEach(() => swatchButtons.push({ isConnected: true, closest: () => grid }));
    const gridProps = (descendantElements(tree).find(element => (element.props as Record<string, unknown>).className === 'palette-grid')!.props as Record<string, unknown>);
    (gridProps.ref as { current: unknown }).current = grid;
    (exactSwatch.props.onClick as (event: { currentTarget: typeof swatchButtons[number] }) => void)({ currentTarget: swatchButtons[3] });

    expect(routed).toEqual([
      "mode:append-unique", "import", "json", "gpl", "previous", "next", "earlier", "later", "add", "delete-unused", "replace-delete", "color:#abcdef", "select:3:#140303",
    ]);
    expect(replacementSelections).toEqual([3]);
  });

  it("states protected, used, unused, override, fallback, and 256-entry boundaries exactly", () => {
    const transparentTree = PaletteControls(props({ palette: palette(256), selectedIndex: 0, replacementIndex: 0 }));
    const transparentControls = nativeControls(transparentTree);
    const transparentSwatches = descendantElements(transparentTree).filter((element) => element.type === PaletteSwatch);
    const transparentDelete = transparentControls.find((control) => control.props["aria-label"] === "Transparent index 0 cannot be deleted")!;
    const add = transparentControls.find((control) => control.props["aria-label"] === "Add palette color unavailable; palette has reached the 256-entry limit")!;
    const previous = transparentControls.find((control) => control.props["aria-label"] === "Select previous palette color")!;
    const next = transparentControls.find((control) => control.props["aria-label"] === "Select next palette color")!;
    const earlier = transparentControls.find((control) => control.props["aria-label"] === "Move selected palette color one slot earlier")!;
    const later = transparentControls.find((control) => control.props["aria-label"] === "Move selected palette color one slot later")!;
    expect(transparentSwatches).toHaveLength(256);
    expect(transparentDelete.props['aria-disabled']).toBe(true);
    expect(transparentDelete.props.title).toBe("Transparent index 0 cannot be deleted");
    expect(previous.props["aria-disabled"]).toBe(true);
    expect(next.props["aria-disabled"]).toBe(false);
    expect(earlier.props['aria-disabled']).toBe(true);
    expect(later.props['aria-disabled']).toBe(true);
    expect(add.props['aria-disabled']).toBe(true);
    expect(add.props.title).toBe("Palette has reached the 256-entry limit");
    expect(renderToStaticMarkup(transparentTree)).not.toContain("Replace &amp; delete");

    const firstOpaqueControls = nativeControls(PaletteControls(props({ selectedIndex: 1 })));
    expect(firstOpaqueControls.find((control) => control.props["aria-label"] === "Select previous palette color")?.props["aria-disabled"]).toBe(true);
    expect(firstOpaqueControls.find((control) => control.props["aria-label"] === "Move selected palette color one slot earlier")?.props['aria-disabled']).toBe(true);
    expect(firstOpaqueControls.find((control) => control.props["aria-label"] === "Select next palette color")?.props["aria-disabled"]).toBe(false);
    expect(firstOpaqueControls.find((control) => control.props["aria-label"] === "Move selected palette color one slot later")?.props['aria-disabled']).toBe(false);

    const lastControls = nativeControls(PaletteControls(props({ selectedIndex: 3 })));
    expect(lastControls.find((control) => control.props["aria-label"] === "Select next palette color")?.props["aria-disabled"]).toBe(true);
    expect(lastControls.find((control) => control.props["aria-label"] === "Move selected palette color one slot later")?.props['aria-disabled']).toBe(true);

    const usedMarkup = renderToStaticMarkup(createElement(PaletteControls, props({
      selectedUsage: PALETTE_USAGE_REVIEW_LIMIT,
      hasCustomOverride: true,
      replacementIndex: 2,
    })));
    expect(usedMarkup).toContain("10,000+ indexed cel or reusable-stamp cells (bounded scan stopped at the limit).");
    expect(usedMarkup).toContain("A frame-specific palette override has a custom value in this source slot; replacement normalizes it before removal.");
    expect(usedMarkup).toContain("Index 2 · Color 2 · #130202 · ID entry-2");
    expect(usedMarkup).toContain("Will replace with");
    expect(usedMarkup).toContain("Index 0 · Transparent · #00000000 · ID transparent-entry");

    const outsideFallback = nativeControls(PaletteControls(props({ replacementIndex: 999 }))).find((control) => control.props["aria-label"] === "Replacement palette color for source index 2")!;
    expect(outsideFallback.props.value).toBe(0);

    const usedTree = PaletteControls(props({ selectedUsage: 17, hasCustomOverride: false }));
    const usedDelete = nativeControls(usedTree).find((control) => control.props["aria-label"] === "Replace this color first; it is used 17 times")!;
    expect(usedDelete.props['aria-disabled']).toBe(true);
    expect(usedDelete.props.title).toBe("Replace this color first; it is used 17 times");

    const overrideTree = PaletteControls(props({ selectedUsage: 0, hasCustomOverride: true }));
    const overrideDelete = nativeControls(overrideTree).find((control) => control.props["aria-label"] === "Clear this color's frame-specific overrides before deleting it")!;
    expect(overrideDelete.props['aria-disabled']).toBe(true);
    expect(overrideDelete.props.title).toBe("Clear this color's frame-specific overrides before deleting it");

    const unusedMarkup = renderToStaticMarkup(createElement(PaletteControls, props()));
    expect(unusedMarkup).toContain("No indexed cel or reusable-stamp cell uses this source slot.");
    expect(unusedMarkup).toContain("No frame-specific palette override has a custom value in this source slot.");
  });
});
