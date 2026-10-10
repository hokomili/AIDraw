import { Check } from "lucide-react";
import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from "react";
import { paletteNavigationIndex as gridNavigationIndex } from "../palette-navigation";

export interface TilesetTileChooserProps {
  sourceKind: "atlas" | "image-collection";
  tileIds: readonly number[];
  selectedTileId: number;
  onSelect: (tileId: number) => void;
}

export function TilesetTileChooser({
  sourceKind,
  tileIds,
  selectedTileId,
  onSelect,
}: TilesetTileChooserProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  const focusedTileRef = useRef<HTMLElement | null>(null);
  const currentSource = useRef({ sourceKind, tileIds, selectedTileId, onSelect });
  useLayoutEffect(() => { currentSource.current = { sourceKind, tileIds, selectedTileId, onSelect }; }, [sourceKind, tileIds, selectedTileId, onSelect]);
  const isCurrent = () => currentSource.current.sourceKind === sourceKind && currentSource.current.tileIds === tileIds
    && currentSource.current.selectedTileId === selectedTileId && currentSource.current.onSelect === onSelect;
  const ownsSource = (source: HTMLButtonElement, index: number) => Boolean(source?.isConnected && isCurrent()
    && gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-tile-id]')[index] === source);
  useLayoutEffect(() => {
    const previous = focusedTileRef.current;
    if (!previous || previous.isConnected) return;
    focusedTileRef.current = null;
    if (!document.hasFocus() || document.activeElement !== document.body) return;
    const target = gridRef.current?.querySelector<HTMLButtonElement>('button[data-tile-id][tabindex="0"]') ?? emptyRef.current;
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tileIds, selectedTileId]);
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    if (!isCurrent()) return;
    const source = event.target;
    if (!source?.isConnected || !source.ownerDocument.hasFocus() || document.activeElement !== source || !isCurrent()) return;
    const index = Array.from(gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-tile-id]') ?? []).indexOf(source as HTMLButtonElement);
    if (tileIds.length ? ownsSource(source as HTMLButtonElement, index) : emptyRef.current === source) focusedTileRef.current = source;
  };
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (!isCurrent()) return;
    if (focusedTileRef.current === event.target && event.target.isConnected) focusedTileRef.current = null;
  };
  const sourceLabel = sourceKind === "image-collection" ? "image-collection" : "atlas";
  if (tileIds.length === 0) {
    return (
      <p className="tile-definition-empty" role="status" ref={emptyRef} tabIndex={-1} onFocus={onFocus} onBlur={onBlur}>
        No {sourceKind === "image-collection" ? "authored image-collection" : "atlas"} tile IDs are available.
      </p>
    );
  }
  const selectedIndex = Math.max(0, tileIds.indexOf(selectedTileId));
  const onTileKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!isCurrent()) return;
    if (!ownsSource(event.currentTarget, index) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
    const grid = event.currentTarget.closest(".tile-definition-grid");
    const buttons = Array.from(grid?.querySelectorAll<HTMLButtonElement>("button[data-tile-id]") ?? []);
    if (!buttons.length) return;
    const nextRow = buttons.findIndex((button) => button.offsetTop !== buttons[0].offsetTop);
    const next = gridNavigationIndex(event.key, index, tileIds.length, nextRow > 0 ? nextRow : buttons.length);
    if (next === undefined || !buttons[next]) return;
    event.preventDefault(); event.stopPropagation();
    if (next === index) return;
    onSelect(tileIds[next]);
    buttons[next].focus({ preventScroll: true });
    buttons[next].scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    <div className="tile-definition-grid" role="group" aria-label={`${sourceLabel} tile IDs`} aria-description="Use arrow keys to choose a tile. Home and End choose the first and last displayed tiles." ref={gridRef} onFocus={onFocus} onBlur={onBlur}>
      {tileIds.map((tileId, index) => {
        const selected = tileId === selectedTileId;
        return (
          <button
            key={tileId}
            type="button"
            className={selected ? "is-active" : undefined}
            aria-label={`${sourceLabel} tile ID ${tileId}, ${selected ? "selected" : "not selected"}`}
            aria-pressed={selected}
            data-tile-id={tileId}
            tabIndex={index === selectedIndex ? 0 : -1}
            onClick={(event) => { if (!isCurrent()) return; if (event?.defaultPrevented) return; if (ownsSource(event.currentTarget, index)) onSelect(tileId); }}
            onKeyDown={(event) => onTileKeyDown(event, index)}
          >
            {selected && <span className="tile-definition-state" aria-hidden="true"><Check /></span>}
            <span className="tile-definition-id" aria-hidden="true">ID <strong>{tileId}</strong></span>
          </button>
        );
      })}
    </div>
  );
}
