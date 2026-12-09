import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TilesetTileChooser } from "../../src/renderer/components/TilesetTileChooser";

vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useRef: (value: unknown) => ({ current: value }),
  useLayoutEffect: () => undefined,
}));

function descendantElements(node: ReactNode): ReactElement[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...Children.toArray(element.props.children).flatMap(descendantElements)];
}

describe("selected-tileset exact-ID chooser", () => {
  it("renders an explicit bounded empty state", () => {
    const markup = renderToStaticMarkup(createElement(TilesetTileChooser, {
      sourceKind: "image-collection",
      tileIds: [],
      selectedTileId: 0,
      onSelect: () => undefined,
    }));
    expect(markup).toContain('class="tile-definition-empty" role="status"');
    expect(markup).toContain("No authored image-collection tile IDs are available.");
    expect(markup).not.toContain("<button");
  });

  it("renders ordinary atlas IDs in exact order with visible and programmatic selection meaning", () => {
    const tileIds = Object.freeze([0, 1, 2]);
    const before = [...tileIds];
    const markup = renderToStaticMarkup(createElement(TilesetTileChooser, {
      sourceKind: "atlas",
      tileIds,
      selectedTileId: 1,
      onSelect: () => undefined,
    }));
    expect(markup).toContain('role="group" aria-label="atlas tile IDs"');
    expect(markup).toContain('aria-label="atlas tile ID 1, selected" aria-pressed="true"');
    expect(markup).toContain('aria-label="atlas tile ID 0, not selected" aria-pressed="false"');
    expect(markup).toContain('aria-hidden="true">ID <strong>0</strong>');
    expect(markup).not.toContain("Not selected");
    expect(markup.match(/tile-definition-state/g)).toHaveLength(1);
    expect(markup).toContain("lucide-check");
    expect(markup.indexOf("<strong>0</strong>")).toBeLessThan(markup.indexOf("<strong>1</strong>"));
    expect(markup.indexOf("<strong>1</strong>")).toBeLessThan(markup.indexOf("<strong>2</strong>"));
    expect(tileIds).toEqual(before);
  });

  it("preserves exact sparse gaps and long IDs while routing one native button activation", () => {
    const tileIds = Object.freeze([0, 300, 1022]);
    const before = [...tileIds];
    const selected: number[] = [];
    const tree = TilesetTileChooser({
      sourceKind: "image-collection",
      tileIds,
      selectedTileId: 300,
      onSelect: (tileId) => selected.push(tileId),
    });
    const buttons = descendantElements(tree).filter((element) => element.type === "button") as Array<ReactElement<Record<string, unknown>>>;
    expect(buttons).toHaveLength(3);
    expect(buttons.map((button) => button.props["aria-label"])).toEqual([
      "image-collection tile ID 0, not selected",
      "image-collection tile ID 300, selected",
      "image-collection tile ID 1022, not selected",
    ]);
    expect(buttons.map((button) => button.props["aria-pressed"])).toEqual([false, true, false]);
    expect(buttons.every((button) => button.props.type === "button")).toBe(true);
    expect(buttons.map((button) => button.props.tabIndex)).toEqual([-1, 0, -1]);
    const sources = buttons.map(() => ({ isConnected: true }));
    (tree.props.ref as { current: unknown }).current = { querySelectorAll: () => sources };
    (buttons[2].props.onClick as (event: { currentTarget: unknown }) => void)({ currentTarget: sources[2] });
    expect(selected).toEqual([1022]);
    expect(tileIds).toEqual(before);

    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain("<strong>1022</strong>");
    expect(markup).not.toContain("<strong>1</strong>");
    expect(markup.indexOf("<strong>0</strong>")).toBeLessThan(markup.indexOf("<strong>300</strong>"));
    expect(markup.indexOf("<strong>300</strong>")).toBeLessThan(markup.indexOf("<strong>1022</strong>"));
  });
});
