import { useLayoutEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import { TilesetTileChooser } from './TilesetTileChooser';

export interface TilesetTileBrowserProps {
  sourceKey: string;
  sourceKind: 'atlas' | 'image-collection';
  tileCount: number;
  collectionTileIds?: readonly number[];
  selectedTileId: number;
  onSelect(tileId: number): void;
}
const PAGE_SIZE = 256;

/** Bound rendered tile buttons while keeping every exact authored local ID reachable. */
export function TilesetTileBrowser({ sourceKey, sourceKind, tileCount, collectionTileIds, selectedTileId, onSelect }: TilesetTileBrowserProps) {
  const [draft, setDraft, draftRef] = usePointerState<{ sourceKey: string; value: string } | undefined>(undefined);
  const [error, setError] = useState<string>();
  const [pagesUsed, setPagesUsed] = useState(false);
  const owner = useRef({ mounted: true, sourceKey });
  const inputSource = useRef<HTMLInputElement | null>(null);
  const inputRefLease = useRef<object | undefined>(undefined);
  const inputLease = {};
  const ownsInputSource = (source: HTMLInputElement) => Boolean(source?.isConnected && inputSource.current === source);
  useLayoutEffect(() => { owner.current = { mounted: true, sourceKey }; });
  useLayoutEffect(() => () => { owner.current.mounted = false; }, []);
  const ids = sourceKind === 'image-collection' ? collectionTileIds ?? [] : undefined;
  const count = ids ? ids.length : tileCount;
  const selectedIndex = Math.max(0, ids ? ids.indexOf(selectedTileId) : selectedTileId);
  const start = Math.floor(selectedIndex / PAGE_SIZE) * PAGE_SIZE;
  const displayedTileIds = ids ? ids.slice(start, start + PAGE_SIZE)
    : Array.from({ length: Math.min(PAGE_SIZE, Math.max(0, count - start)) }, (_, index) => start + index);
  const validId = (value: number) => Number.isSafeInteger(value) && value >= 0 && (ids ? ids.includes(value) : value < count);
  const reset = () => { if (owner.current.mounted && owner.current.sourceKey === sourceKey) { setDraft(undefined); setError(undefined); } };
  const choose = (tileId: number, explicitButton = false) => {
    if (!owner.current.mounted || owner.current.sourceKey !== sourceKey || !validId(tileId)) return;
    reset();
    if (tileId !== selectedTileId || explicitButton) onSelect(tileId);
  };
  const apply = (event?: { defaultPrevented: boolean }) => {
    if (!owner.current.mounted || owner.current.sourceKey !== sourceKey) return;
    if (event?.defaultPrevented) return;
    const submitted = draftRef.current;
    if (!owner.current.mounted || owner.current.sourceKey !== sourceKey || !submitted) return;
    if (submitted.sourceKey !== owner.current.sourceKey) { setError('The tileset selection changed. Reset the tile ID before choosing.'); return; }
    const tileId = Number(submitted.value);
    if (!submitted.value.trim() || !validId(tileId)) {
      setError(ids ? 'Choose an exact authored tile ID; sparse gaps are unavailable.' : `Choose a whole tile ID from 0 through ${Math.max(0, count - 1)}.`); return;
    }
    choose(tileId);
  };
  const page = (index: number, event?: { defaultPrevented: boolean }) => { if (!owner.current.mounted || owner.current.sourceKey !== sourceKey) return; if (!event?.defaultPrevented && index >= 0 && index < count) choose(ids ? ids[index] : index); };
  const retainPages = (event?: { defaultPrevented: boolean; currentTarget: HTMLButtonElement }) => {
    if (!owner.current.mounted || owner.current.sourceKey !== sourceKey) return;
    if (event && (event.defaultPrevented || !event.currentTarget.isConnected || !event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget)) return;
    setPagesUsed(true);
  };
  return <div className="tileset-tile-browser">
    {count > 0 && <>
      <div className="tileset-tile-navigation">
        {(count > PAGE_SIZE || pagesUsed) && <><button type="button" aria-disabled={start === 0} onFocus={retainPages} onClick={(event) => page(start - PAGE_SIZE, event)}>Previous tiles</button>
        <button type="button" aria-disabled={start + PAGE_SIZE >= count} onFocus={retainPages} onClick={(event) => page(start + PAGE_SIZE, event)}>Next tiles</button></>}
        <label className="tile-collision-field"><span>Exact tile ID</span><input type="number" step={1} min={0} max={ids ? undefined : count - 1} aria-label="Tileset exact tile ID" value={draft?.value ?? String(selectedTileId)}
          ref={(node) => { if (node) { inputRefLease.current = inputLease; inputSource.current = node; } else if (inputRefLease.current === inputLease) { inputRefLease.current = undefined; inputSource.current = null; } }}
          onChange={(event) => {
            if (!owner.current.mounted || owner.current.sourceKey !== sourceKey) return;
            if (event.defaultPrevented) return;
            if (!ownsInputSource(event.currentTarget)) return;
            if (!owner.current.mounted || owner.current.sourceKey !== sourceKey) return;
            setDraft({ sourceKey: draftRef.current?.sourceKey ?? sourceKey, value: event.currentTarget.value }); setError(undefined);
          }}
          onKeyDown={(event) => {
            if (!owner.current.mounted || owner.current.sourceKey !== sourceKey) return;
            if (!ownsInputSource(event.currentTarget) || !owner.current.mounted || owner.current.sourceKey !== sourceKey) return;
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (!event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
            if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); apply(); }
            if (event.key === 'Escape' && draftRef.current) { event.preventDefault(); event.stopPropagation(); reset(); }
          }}
        /></label>
        <button type="button" aria-disabled={!draft} onClick={apply}>Choose tile</button>
      </div>
      <p className="tileset-tile-page" role="status">Showing tiles {start + 1}–{Math.min(count, start + PAGE_SIZE)} of {count}. {ids ? 'Authored IDs only; gaps are skipped.' : 'Enter any tile ID to jump to its page.'}</p>
      {draft && draft.sourceKey !== sourceKey && <p className="tileset-tile-page" role="status">The tileset selection changed. Press Escape to reset the tile ID.</p>}
      {error && <p className="tileset-tile-page" role="alert">{error}</p>}
    </>}
    <TilesetTileChooser sourceKind={sourceKind} tileIds={displayedTileIds} selectedTileId={selectedTileId} onSelect={(tileId) => choose(tileId, true)} />
  </div>;
}
