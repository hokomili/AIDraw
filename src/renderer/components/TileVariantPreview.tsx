import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEventHandler, type KeyboardEventHandler, type MouseEvent } from 'react';
import type { PixelDocument, PixelTileset, TileDefinition } from '@aidraw/core';
import { Check } from 'lucide-react';

import { resolveTilesetTileSource } from '../../common/tile-animation';
import { drawSpriteRegionThumbnail } from '../canvas/pixel-bitmap';
import { paletteNavigationIndex } from '../palette-navigation';

const MAX_VISIBLE_VARIANTS = 12;
const MAX_VARIANT_THUMBNAIL_SIDE = 32;

function VariantThumbnail({ document, tileset, tile }: {
  document: PixelDocument;
  tileset: PixelTileset;
  tile: TileDefinition;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let source;
    try { source = resolveTilesetTileSource(document, tileset, tile.id); }
    catch { source = undefined; }
    const width = source?.rect.width ?? tileset.tileWidth;
    const height = source?.rect.height ?? tileset.tileHeight;
    const scale = Math.min(1, MAX_VARIANT_THUMBNAIL_SIDE / width, MAX_VARIANT_THUMBNAIL_SIDE / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!source) return;
    drawSpriteRegionThumbnail(context, source.sprite, source.sprite.frameIds[0], document.palette, source.rect, canvas.width, canvas.height);
  }, [document, tile.id, tileset]);
  return <span className="tile-variant-thumbnail" aria-hidden="true"><canvas ref={canvasRef} /></span>;
}

export function TileVariantSwatch({ document, tileset, tile, selected, onSelect, tabIndex, buttonRef, onFocus, onBlur, onKeyDown }: {
  document: PixelDocument;
  tileset: PixelTileset;
  tile: TileDefinition;
  selected: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
  tabIndex?: number;
  buttonRef?: (source: HTMLButtonElement | null) => void;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onBlur?: FocusEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
}) {
  const selectionLabel = selected ? 'selected' : 'not selected';
  return <button type="button" className={selected ? 'is-active' : ''} onClick={onSelect} title={`Tile ${tile.id} · authored weight ${tile.probability} · ${selectionLabel}`} aria-label={`Variant tile ID ${tile.id}, authored weight ${tile.probability}, ${selectionLabel}`} aria-pressed={selected} tabIndex={tabIndex} ref={buttonRef} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}>
    <VariantThumbnail document={document} tileset={tileset} tile={tile} />
    <span className="tile-variant-copy" aria-hidden="true">
      <strong>Tile ID {tile.id}</strong>
      <small>Weight {tile.probability}</small>
    </span>
    {selected && <span className="tile-variant-selection-state" aria-hidden="true"><Check /></span>}
  </button>;
}

function VariantCandidateStrip({ document, tileset, selectedTileId, group, visible, onSelect }: {
  document: PixelDocument;
  tileset: PixelTileset;
  selectedTileId: number;
  group: string;
  visible: TileDefinition[];
  onSelect: (tileId: number) => void;
}) {
  const helpId = useId();
  const scope = JSON.stringify([document.id, document.activeAssetId, tileset.id, group]);
  const [focusedTile, setFocusedTile] = useState<{ scope: string; id: number }>();
  const buttons = useRef(new Map<number, { source: HTMLButtonElement; lease: object }>());
  const refLease = {};
  const current = useRef({ active: true, scope, visible, onSelect, selectedTileId });
  useLayoutEffect(() => {
    const owner = { active: true, scope, visible, onSelect, selectedTileId };
    current.current = owner;
    return () => { owner.active = false; };
  });
  const ownsSource = (source: HTMLButtonElement, tileId: number) => Boolean(source?.isConnected && current.current.active
    && current.current.scope === scope && current.current.visible.some(tile => tile.id === tileId)
    && buttons.current.get(tileId)?.source === source);
  const entryTile = focusedTile?.scope === scope && visible.some(tile => tile.id === focusedTile.id)
    ? focusedTile.id : visible.find(tile => tile.id === selectedTileId)?.id ?? visible[0]!.id;
  return <>
    <div className="tile-variant-strip" role="group" aria-label={`Variant candidates for group ${group}`} aria-describedby={helpId}>
      {visible.map(tile => <TileVariantSwatch key={tile.id} document={document} tileset={tileset} tile={tile} selected={tile.id === selectedTileId}
        tabIndex={tile.id === entryTile ? 0 : -1}
        buttonRef={source => { if (source) buttons.current.set(tile.id, { source, lease: refLease }); else if (buttons.current.get(tile.id)?.lease === refLease) buttons.current.delete(tile.id); }}
        onFocus={event => { if (!current.current.active || current.current.scope !== scope || !current.current.visible.some(candidate => candidate.id === tile.id)) return; if (ownsSource(event.currentTarget, tile.id) && event.currentTarget.ownerDocument.hasFocus() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) setFocusedTile({ scope, id: tile.id }); }}
        onBlur={event => {
          if (!current.current.active || current.current.scope !== scope || current.current.visible !== visible || current.current.onSelect !== onSelect || current.current.selectedTileId !== selectedTileId) return;
          if (!ownsSource(event.currentTarget, tile.id)) return;
          const next = event.relatedTarget;
          if (!current.current.visible.some(candidate => { const source = buttons.current.get(candidate.id)?.source; return source?.isConnected && source === next; })) setFocusedTile(undefined);
        }}
        onKeyDown={event => {
          if (!current.current.active || current.current.scope !== scope || !current.current.visible.some(candidate => candidate.id === tile.id)) return;
          if (!ownsSource(event.currentTarget, tile.id) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (!event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
          const candidates = current.current.visible, index = candidates.findIndex(candidate => candidate.id === tile.id);
          const next = paletteNavigationIndex(event.key, index, candidates.length, 2);
          if (next === undefined) return;
          const targetId = candidates[next]!.id, target = buttons.current.get(targetId)?.source;
          if (!target?.isConnected) return;
          event.preventDefault(); event.stopPropagation();
          if (next !== index) {
            setFocusedTile({ scope, id: targetId });
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }}
        onSelect={event => { if (!current.current.active || current.current.scope !== scope || !current.current.visible.some(candidate => candidate.id === tile.id)) return; if (event.defaultPrevented) return; if (ownsSource(event.currentTarget, tile.id)) current.current.onSelect(tile.id); }}
      />)}
    </div>
    <small id={helpId} className="tile-variant-keyboard-note">Arrow keys browse the two-column grid. Home/End reach its first/last tile. Enter or Space selects.</small>
  </>;
}

export function TileVariantPreview({ document, tileset, selectedTileId, group, candidates, onSelect }: {
  document: PixelDocument;
  tileset: PixelTileset;
  selectedTileId: number;
  group?: string;
  candidates: TileDefinition[];
  onSelect: (tileId: number) => void;
}) {
  if (!group || candidates.length < 2) return null;
  const visible = candidates.slice(0, MAX_VISIBLE_VARIANTS);
  return <div className="tile-variant-preview" role="group" aria-label={`Weighted tile variants for group ${group}`}>
    <dl className="tile-variant-summary">
      <div><dt>Variant group</dt><dd>“{group}”</dd></div>
      <div><dt>Candidate count</dt><dd>{candidates.length} weighted tiles</dd></div>
    </dl>
    <VariantCandidateStrip key={JSON.stringify([document.id, document.activeAssetId, tileset.id, group])} document={document} tileset={tileset} selectedTileId={selectedTileId} group={group} visible={visible} onSelect={onSelect} />
    {candidates.length > visible.length && <small className="tile-variant-overflow">Showing the first {visible.length} of {candidates.length} variants.</small>}
  </div>;
}
