import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { PixelAsset } from '@aidraw/core';
import { Check, Grid3X3, Layers3, Shapes } from 'lucide-react';
import { menuFocusIndex, menuTypeahead, type MenuTypeaheadState } from '../popover-navigation';

export function PixelAssetChooser({ assets, activeAssetId, onSelect }: {
  assets: readonly PixelAsset[];
  activeAssetId: string;
  onSelect: (assetId: string) => void;
}) {
  const [focusedId, setFocusedId] = useState(activeAssetId);
  const listRef = useRef<HTMLDivElement>(null);
  const focusedButton = useRef<HTMLButtonElement | null>(null);
  const search = useRef<MenuTypeaheadState>({ query: '', at: 0 });
  const currentSource = useRef({ assets, activeAssetId, onSelect });
  const tabStop = assets.some((asset) => asset.id === focusedId) ? focusedId
    : assets.some((asset) => asset.id === activeAssetId) ? activeAssetId : assets[0]?.id;
  useLayoutEffect(() => { currentSource.current = { assets, activeAssetId, onSelect }; }, [assets, activeAssetId, onSelect]);
  const ownsSource = (source: HTMLButtonElement, index: number) => Boolean(source?.isConnected
    && currentSource.current.assets === assets && currentSource.current.activeAssetId === activeAssetId && currentSource.current.onSelect === onSelect
    && listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-asset-id]')[index] === source);
  useLayoutEffect(() => {
    const previous = focusedButton.current;
    if (!previous || previous.isConnected) return;
    focusedButton.current = null;
    if (!document.hasFocus() || document.activeElement !== document.body) return;
    const target = listRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]');
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [assets, tabStop]);
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!ownsSource(event.currentTarget, index) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
    let next: number | undefined;
    const match = menuTypeahead(event.key, index, assets.map((asset) => asset.name), search.current, event.timeStamp);
    if (match) {
      search.current = match.state;
      next = match.index;
    } else {
      search.current = { query: '', at: 0 };
      if (event.shiftKey) return;
      next = menuFocusIndex(event.key, index, assets.length);
      if (next === undefined) return;
    }
    event.preventDefault(); event.stopPropagation();
    if (next === undefined) return;
    const target = listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-asset-id]')[next];
    setFocusedId(assets[next].id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  return <div ref={listRef} className="pixel-asset-list" role="group" aria-label="Project assets"
    aria-description="Use Up and Down, Home and End, or type an asset name to move focus. Enter or Space opens the focused asset."
    onBlur={(event) => {
      if (currentSource.current.assets !== assets || currentSource.current.activeAssetId !== activeAssetId || currentSource.current.onSelect !== onSelect) return;
      if (!event.currentTarget.contains(event.relatedTarget)) search.current = { query: '', at: 0 };
      if (focusedButton.current === (event.target as HTMLElement) && event.target.isConnected) focusedButton.current = null;
    }}>
    {assets.map((asset, index) => <button
      key={asset.id} type="button" data-asset-id={asset.id} tabIndex={asset.id === tabStop ? 0 : -1}
      className={asset.id === activeAssetId ? 'is-active' : ''} aria-pressed={asset.id === activeAssetId}
      onFocus={(event) => { if (currentSource.current.assets !== assets || currentSource.current.activeAssetId !== activeAssetId || currentSource.current.onSelect !== onSelect) return; if (ownsSource(event.currentTarget, index) && event.currentTarget.ownerDocument.hasFocus() && document.activeElement === event.currentTarget) { focusedButton.current = event.currentTarget; setFocusedId(asset.id); } }}
      onKeyDown={(event) => { if (currentSource.current.assets !== assets || currentSource.current.activeAssetId !== activeAssetId || currentSource.current.onSelect !== onSelect) return; if (event?.defaultPrevented) return; return navigate(event, index); }} onClick={(event) => { if (currentSource.current.assets !== assets || currentSource.current.activeAssetId !== activeAssetId || currentSource.current.onSelect !== onSelect) return; if (event?.defaultPrevented) return; if (ownsSource(event.currentTarget, index)) onSelect(asset.id); }}>
      <span className={`asset-kind ${asset.type}`} aria-hidden="true">
        {asset.type === 'sprite' ? <Grid3X3 size={16} /> : asset.type === 'tilemap' ? <Shapes size={16} /> : <Layers3 size={16} />}
      </span>
      <span><strong>{asset.name}</strong><small>{asset.type === 'sprite'
        ? `${asset.width} × ${asset.height} · ${asset.frameIds.length} frames`
        : asset.type === 'tilemap' ? `${asset.orientation} · ${asset.width} × ${asset.height}`
        : asset.spriteAssetId ? `${asset.columns} × ${asset.rows} tiles`
        : `Image collection · ${Object.keys(asset.tiles).length} sparse tiles`}</small></span>
      {asset.id === activeAssetId && <Check className="asset-selected-mark" size={16} aria-hidden="true" />}
    </button>)}
  </div>;
}
