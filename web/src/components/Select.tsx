import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { getEffectiveUiZoom } from '../stores/useAppStore';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  dot?: string;
  icon?: ReactNode;
  description?: string;
  disabled?: boolean;
}

interface SelectProps<T extends string = string> {
  value: T;
  options: Array<SelectOption<T>>;
  onChange: (value: T) => void;
  placeholder?: string;
  size?: 'sm' | 'md';
  variant?: 'default' | 'subtle';
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

interface MenuCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  openUp: boolean;
  maxHeight: number;
}

export function Select<T extends string = string>({
  value,
  options,
  onChange,
  placeholder,
  size = 'md',
  variant = 'default',
  disabled = false,
  className = '',
  ariaLabel,
}: SelectProps<T>) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value]
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const z = getEffectiveUiZoom();
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight / z;
    const left = rect.left / z;
    const width = rect.width / z;
    const topEdge = rect.top / z;
    const bottomEdge = rect.bottom / z;
    const gap = 6;
    const viewportPad = 10;
    const spaceBelow = vh - bottomEdge - gap - viewportPad;
    const spaceAbove = topEdge - gap - viewportPad;
    const estimatedHeight = Math.min(options.length * 34 + 12, 260);
    const openUp = spaceBelow < Math.min(estimatedHeight, 180) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(260, openUp ? spaceAbove : spaceBelow));

    setCoords({
      left,
      width,
      top: openUp ? undefined : bottomEdge + gap,
      bottom: openUp ? vh - topEdge + gap : undefined,
      openUp,
      maxHeight,
    });
  }, [options.length]);

  const openMenu = useCallback(() => {
    if (disabled) return;
    updatePosition();
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : options.findIndex((o) => !o.disabled));
    setOpen(true);
  }, [disabled, options, selectedIndex, updatePosition]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu(false);
    };

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    };

    const handleViewportChange = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, closeMenu, updatePosition]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const moveActive = (delta: 1 | -1) => {
    if (options.length === 0) return;
    let next = activeIndex;
    for (let i = 0; i < options.length; i++) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const commitIndex = (idx: number) => {
    const opt = options[idx];
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    closeMenu(true);
  };

  const handleTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const first = options.findIndex((o) => !o.disabled);
      if (first >= 0) setActiveIndex(first);
    } else if (e.key === 'End') {
      e.preventDefault();
      for (let i = options.length - 1; i >= 0; i--) {
        if (!options[i].disabled) {
          setActiveIndex(i);
          break;
        }
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (activeIndex >= 0) {
        commitIndex(activeIndex);
      }
    }
  };

  const heightCls = size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs';
  const bgCls =
    variant === 'subtle'
      ? 'bg-oc-sidebar/40 hover:bg-oc-elevated/60'
      : 'bg-oc-bg hover:bg-oc-elevated/45';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border text-left transition outline-none ${heightCls} ${bgCls} ${
          open
            ? 'border-oc-accent ring-2 ring-oc-accent/15'
            : 'border-oc-border hover:border-oc-muted/45 focus-visible:border-oc-accent focus-visible:ring-2 focus-visible:ring-oc-accent/15'
        } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selectedOption?.dot && (
            <span
              style={{ backgroundColor: selectedOption.dot }}
              className="h-2 w-2 shrink-0 rounded-full"
            />
          )}
          {selectedOption?.icon && (
            <span className="shrink-0 text-oc-muted">{selectedOption.icon}</span>
          )}
          <span className={`truncate ${selectedOption ? 'text-oc-text' : 'text-oc-muted'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-oc-muted transition-transform duration-150 ${
            open ? 'rotate-180 text-oc-accent' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: coords.left,
              width: Math.max(coords.width, 160),
              top: coords.top,
              bottom: coords.bottom,
              maxHeight: coords.maxHeight,
              zIndex: 9999,
            }}
            className={`overflow-y-auto rounded-xl border border-oc-border bg-oc-bg p-1 shadow-xl shadow-black/25 backdrop-blur-md ${
              coords.openUp ? 'oc-select-pop-up' : 'oc-select-pop'
            }`}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <button
                  key={opt.value || '__empty__'}
                  ref={(node) => {
                    itemRefs.current[idx] = node;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onMouseEnter={() => {
                    if (!opt.disabled) setActiveIndex(idx);
                  }}
                  onClick={() => commitIndex(idx)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    opt.disabled
                      ? 'cursor-not-allowed opacity-45'
                      : isSelected
                        ? 'bg-oc-accent/12 font-medium text-oc-accent'
                        : isActive
                          ? 'bg-oc-elevated text-oc-text'
                          : 'text-oc-text hover:bg-oc-elevated'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {opt.dot && (
                      <span
                        style={{ backgroundColor: opt.dot }}
                        className="h-2 w-2 shrink-0 rounded-full"
                      />
                    )}
                    {opt.icon && (
                      <span
                        className={`shrink-0 ${isSelected ? 'text-oc-accent' : 'text-oc-muted'}`}
                      >
                        {opt.icon}
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block truncate">{opt.label}</span>
                      {opt.description && (
                        <span className="block truncate text-[10px] font-normal text-oc-muted">
                          {opt.description}
                        </span>
                      )}
                    </span>
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-oc-accent" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
