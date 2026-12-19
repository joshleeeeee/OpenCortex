import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

interface ResizeHandleProps {
  width: number;
  min: number;
  max: number;
  defaultWidth: number;
  direction: 'left' | 'right';
  onChange: (nextWidth: number) => void;
  onResizingChange?: (resizing: boolean) => void;
  ariaLabel: string;
}

export function ResizeHandle({
  width,
  min,
  max,
  defaultWidth,
  direction,
  onChange,
  onResizingChange,
  ariaLabel,
}: ResizeHandleProps) {
  const { messages } = useI18n();
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const prevCursorRef = useRef('');
  const prevSelectRef = useRef('');

  const restoreBodyStyles = () => {
    if (typeof document === 'undefined') return;
    document.body.style.cursor = prevCursorRef.current;
    document.body.style.userSelect = prevSelectRef.current;
  };

  useEffect(() => {
    return () => {
      if (dragRef.current) {
        restoreBodyStyles();
        dragRef.current = null;
      }
    };
  }, []);

  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    onResizingChange?.(false);
    restoreBodyStyles();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startWidth: width };
    prevCursorRef.current = document.body.style.cursor;
    prevSelectRef.current = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    setDragging(true);
    onResizingChange?.(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const delta = e.clientX - dragRef.current.startX;
    const raw =
      direction === 'left'
        ? dragRef.current.startWidth + delta
        : dragRef.current.startWidth - delta;
    const clamped = Math.min(max, Math.max(min, Math.round(raw)));
    onChange(clamped);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      data-resize-handle={direction}
      title={messages.resize.title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => onChange(defaultWidth)}
      className="group relative z-10 -mx-[3px] hidden w-1.5 shrink-0 cursor-col-resize select-none items-center justify-center md:flex"
    >
      <div
        className={`h-full w-0.5 transition-colors ${
          dragging ? 'bg-oc-accent' : 'bg-transparent group-hover:bg-oc-accent/70'
        }`}
      />
    </div>
  );
}
