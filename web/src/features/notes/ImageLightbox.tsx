import { useEffect, useRef, useState } from 'react';
import { Download, Maximize2, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { useI18n } from '../../i18n';

interface ImageLightboxProps {
  src: string;
  alt: string;
  onClose: () => void;
}

export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  const { messages } = useI18n();
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [isFitMode, setIsFitMode] = useState(true);
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        setIsFitMode(false);
        setScale((s) => Math.min(8, Number((s * 1.25).toFixed(2))));
      } else if (e.key === '-') {
        setIsFitMode(false);
        setScale((s) => Math.max(0.1, Number((s / 1.25).toFixed(2))));
      } else if (e.key === '0') {
        resetFit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const resetFit = () => {
    setIsFitMode(true);
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const setOneToOne = () => {
    setIsFitMode(false);
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setIsFitMode(false);
    setScale((prev) => Math.min(8, Math.max(0.1, Number((prev * factor).toFixed(3)))));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: position.x,
      origY: position.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - draggingRef.current.startX;
    const dy = e.clientY - draggingRef.current.startY;
    setPosition({
      x: draggingRef.current.origX + dx,
      y: draggingRef.current.origY + dy,
    });
  };

  const handlePointerUp = () => {
    draggingRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 text-white backdrop-blur-sm select-none"
      onClick={onClose}
      onWheel={handleWheel}
    >
      {/* Top Toolbar */}
      <div
        className="flex items-center justify-between border-b border-white/10 px-4 py-3 text-sm"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="truncate font-medium text-white/90">
            {alt || messages.lightbox.defaultAlt}
          </span>
          {naturalSize && (
            <span className="shrink-0 rounded bg-white/10 px-2 py-0.5 text-xs text-white/75">
              {naturalSize.w} × {naturalSize.h}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setIsFitMode(false);
              setScale((s) => Math.max(0.1, Number((s / 1.25).toFixed(2))));
            }}
            className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"
            title={messages.lightbox.zoomOut}
          >
            <Minus className="h-4 w-4" />
          </button>
          <span className="w-12 text-center text-xs tabular-nums text-white/80">
            {isFitMode ? messages.lightbox.fit : `${Math.round(scale * 100)}%`}
          </span>
          <button
            type="button"
            onClick={() => {
              setIsFitMode(false);
              setScale((s) => Math.min(8, Number((s * 1.25).toFixed(2))));
            }}
            className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"
            title={messages.lightbox.zoomIn}
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={setOneToOne}
            className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-white/85 hover:bg-white/10 hover:text-white"
            title={messages.lightbox.actualPixels}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            1:1
          </button>
          <button
            type="button"
            onClick={resetFit}
            className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"
            title={messages.lightbox.fitScreen}
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <a
            href={src}
            download={alt || 'image'}
            className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"
            title={messages.lightbox.download}
          >
            <Download className="h-4 w-4" />
          </a>
          <div className="mx-1 h-4 w-px bg-white/15" />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-white/80 hover:bg-white/15 hover:text-white"
            title={messages.lightbox.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Image Canvas */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
        <img
          src={src}
          alt={alt}
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget;
            setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
            maxWidth: isFitMode ? '100%' : 'none',
            maxHeight: isFitMode ? '100%' : 'none',
            cursor: draggingRef.current ? 'grabbing' : isFitMode ? 'zoom-in' : 'grab',
          }}
          className="rounded-sm object-contain shadow-2xl transition-[box-shadow]"
        />
      </div>
    </div>
  );
}
