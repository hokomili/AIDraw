import { useEffect, useMemo, useRef, useState } from 'react';
import { Grid3X3 } from 'lucide-react';
import type { PixelDocument, PixelSprite } from '@aidraw/core';
import { drawSpriteThumbnail } from '../canvas/pixel-bitmap';
import { createThumbnailRenderQueue } from '../thumbnail-render-queue';

const thumbnails = createThumbnailRenderQueue();

export function SpriteFrameThumbnail({ sprite, frameId, palette }: { sprite: PixelSprite; frameId: string; palette: PixelDocument['palette'] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const source = useMemo(() => ({ spriteRevision: sprite.revision, frameId, paletteEntries: palette.length }), [sprite, frameId, palette]);
  const [painted, setPainted] = useState<{ source: object; ready: boolean }>();
  const ready = painted?.source === source && painted.ready;
  const unavailable = painted?.source === source && !painted.ready;
  useEffect(() => {
    const canvas = canvasRef.current;
    const target = canvas?.parentElement;
    if (!canvas || !target) return;
    let active = true;
    let cancel: (() => void) | undefined;
    const enqueue = () => {
      if (!active) return;
      cancel?.();
      cancel = thumbnails.enqueue(canvas, () => {
        if (!active) return;
        try {
          const scale = Math.min(52 / sprite.width, 36 / sprite.height);
          canvas.width = Math.max(1, Math.floor(sprite.width * scale));
          canvas.height = Math.max(1, Math.floor(sprite.height * scale));
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Thumbnail canvas is unavailable.');
          drawSpriteThumbnail(context, sprite, frameId, palette, canvas.width, canvas.height);
          setPainted({ source, ready: true });
        } catch { if (active) setPainted({ source, ready: false }); }
      });
    };
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver((entries) => {
      const entry = entries.find((value) => value.target === target);
      if (!entry || !active) return;
      if (entry.isIntersecting) enqueue(); else { cancel?.(); cancel = undefined; }
    }, { root: canvas.closest('.frame-strip'), rootMargin: '0px 62px' });
    if (observer) observer.observe(target); else enqueue();
    return () => { active = false; observer?.disconnect(); cancel?.(); };
  }, [sprite, frameId, palette, source]);
  return <span className="frame-thumb" aria-hidden="true" title={ready ? undefined : unavailable ? 'Frame preview unavailable' : 'Frame preview loading'}>
    <canvas ref={canvasRef} width={1} height={1} className="frame-preview-canvas" hidden={!ready} />
    {!ready && <Grid3X3 size={13} />}
  </span>;
}
