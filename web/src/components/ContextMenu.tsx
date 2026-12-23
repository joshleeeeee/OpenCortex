import { shortcutLabel } from '../services/shortcuts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { getEffectiveUiZoom } from '../stores/useAppStore';

export interface ContextMenuItemEntry {
  type?: 'item';
  id: string;
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  submenu?: ContextMenuEntry[];
  onSelect?: () => void;
}

export interface ContextMenuSeparatorEntry {
  type: 'separator';
  id: string;
}

export interface ContextMenuLabelEntry {
  type: 'label';
  id: string;
  label: string;
}

export type ContextMenuEntry =
  | ContextMenuItemEntry
  | ContextMenuSeparatorEntry
  | ContextMenuLabelEntry;

interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

const VIEWPORT_MARGIN = 8;

function isActionable(entry: ContextMenuEntry): entry is ContextMenuItemEntry {
  return (!entry.type || entry.type === 'item') && !entry.disabled;
}

interface SubmenuPanelProps {
  entries: ContextMenuEntry[];
  anchorRect: DOMRect;
  onCloseAll: () => void;
  onRequestCloseSubmenu: () => void;
}

function SubmenuPanel({
  entries,
  anchorRect,
  onCloseAll,
  onRequestCloseSubmenu,
}: SubmenuPanelProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: anchorRect.right + 4,
    top: anchorRect.top - 6,
    ready: false,
  });
  const [activeId, setActiveId] = useState<string | null>(null);

  const actionable = useMemo(() => entries.filter(isActionable), [entries]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const z = getEffectiveUiZoom();
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const rw = rect.width / z;
    const rh = rect.height / z;
    const aLeft = anchorRect.left / z;
    const aRight = anchorRect.right / z;
    const aTop = anchorRect.top / z;

    let left = aRight + 4;
    if (left + rw + VIEWPORT_MARGIN > vw) {
      left = Math.max(VIEWPORT_MARGIN, aLeft - rw - 4);
    }
    let top = aTop - 6;
    if (top + rh + VIEWPORT_MARGIN > vh) {
      top = Math.max(VIEWPORT_MARGIN, vh - rh - VIEWPORT_MARGIN);
    }
    setPos((prev) =>
      prev.left === left && prev.top === top && prev.ready
        ? prev
        : { left, top, ready: true }
    );
  }, [anchorRect]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        onRequestCloseSubmenu();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (actionable.length === 0) return;
        const idx = actionable.findIndex((a) => a.id === activeId);
        setActiveId(actionable[(idx + 1) % actionable.length].id);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (actionable.length === 0) return;
        const idx = actionable.findIndex((a) => a.id === activeId);
        const next = idx <= 0 ? actionable.length - 1 : idx - 1;
        setActiveId(actionable[next].id);
      } else if (e.key === 'Enter' && activeId) {
        const picked = actionable.find((a) => a.id === activeId);
        if (picked?.onSelect) {
          e.preventDefault();
          e.stopPropagation();
          onCloseAll();
          picked.onSelect();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [actionable, activeId, onCloseAll, onRequestCloseSubmenu]);

  return (
    <div
      ref={ref}
      role="menu"
      data-context-submenu="true"
      style={{
        left: pos.left,
        top: pos.top,
        opacity: pos.ready ? 1 : 0,
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="fixed z-[61] min-w-[200px] max-w-[280px] rounded-xl border border-oc-border bg-oc-bg/95 py-1.5 text-oc-text shadow-2xl backdrop-blur-md transition-opacity duration-75"
    >
      {entries.map((entry) => {
        if (entry.type === 'separator') {
          return <div key={entry.id} className="my-1.5 h-px bg-oc-border/80" />;
        }
        if (entry.type === 'label') {
          return (
            <div
              key={entry.id}
              className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-oc-muted"
            >
              {entry.label}
            </div>
          );
        }

        const Icon = entry.icon;
        const isActive = activeId === entry.id;
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseEnter={() => setActiveId(entry.disabled ? null : entry.id)}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (entry.disabled || !entry.onSelect) return;
              onCloseAll();
              entry.onSelect();
            }}
            className={`mx-1 flex w-[calc(100%-8px)] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition ${
              entry.disabled
                ? 'cursor-not-allowed text-oc-muted/45'
                : entry.danger
                  ? isActive
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                    : 'text-rose-600 hover:bg-rose-500/15 dark:text-rose-400'
                  : isActive
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : 'text-oc-text hover:bg-oc-accent/15 hover:text-oc-accent'
            }`}
          >
            {Icon ? (
              <Icon className="h-3.5 w-3.5 shrink-0 opacity-85" />
            ) : (
              <span className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            {entry.shortcut && (
              <span className="ml-3 shrink-0 font-mono text-[10px] text-oc-muted/85">
                {shortcutLabel(entry.shortcut)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ContextMenu({ open, x, y, entries, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const submenuCloseTimerRef = useRef<number | null>(null);

  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: x,
    top: y,
    ready: false,
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<{
    id: string;
    rect: DOMRect;
    entries: ContextMenuEntry[];
  } | null>(null);

  const actionable = useMemo(() => entries.filter(isActionable), [entries]);

  const clearSubmenuTimer = useCallback(() => {
    if (submenuCloseTimerRef.current !== null) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setActiveId(null);
      setOpenSubmenu(null);
      setPos((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      clearSubmenuTimer();
      return;
    }
    setActiveId(null);
    setOpenSubmenu(null);
  }, [open, x, y, clearSubmenuTimer]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return;
    const z = getEffectiveUiZoom();
    const rect = menuRef.current.getBoundingClientRect();
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const rw = rect.width / z;
    const rh = rect.height / z;

    let left = x / z;
    let top = y / z;
    if (left + rw + VIEWPORT_MARGIN > vw) {
      left = Math.max(VIEWPORT_MARGIN, vw - rw - VIEWPORT_MARGIN);
    }
    if (top + rh + VIEWPORT_MARGIN > vh) {
      top = Math.max(VIEWPORT_MARGIN, vh - rh - VIEWPORT_MARGIN);
    }
    setPos((prev) =>
      prev.left === left && prev.top === top && prev.ready
        ? prev
        : { left, top, ready: true }
    );
  }, [open, x, y, entries]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[data-context-menu="true"]') ||
        target?.closest('[data-context-submenu="true"]')
      ) {
        return;
      }
      onClose();
    };
    const handleResizeOrBlur = () => onClose();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (openSubmenu) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (actionable.length === 0) return;
        const idx = actionable.findIndex((a) => a.id === activeId);
        setActiveId(actionable[(idx + 1) % actionable.length].id);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (actionable.length === 0) return;
        const idx = actionable.findIndex((a) => a.id === activeId);
        const next = idx <= 0 ? actionable.length - 1 : idx - 1;
        setActiveId(actionable[next].id);
      } else if (e.key === 'ArrowRight' && activeId) {
        const picked = actionable.find((a) => a.id === activeId);
        const btn = itemRefs.current.get(activeId);
        if (picked?.submenu && picked.submenu.length > 0 && btn) {
          e.preventDefault();
          e.stopPropagation();
          setOpenSubmenu({
            id: picked.id,
            rect: btn.getBoundingClientRect(),
            entries: picked.submenu,
          });
        }
      } else if (e.key === 'Enter' && activeId) {
        const picked = actionable.find((a) => a.id === activeId);
        if (!picked) return;
        e.preventDefault();
        e.stopPropagation();
        if (picked.submenu && picked.submenu.length > 0) {
          const btn = itemRefs.current.get(activeId);
          if (btn) {
            setOpenSubmenu({
              id: picked.id,
              rect: btn.getBoundingClientRect(),
              entries: picked.submenu,
            });
          }
        } else if (picked.onSelect) {
          onClose();
          picked.onSelect();
        }
      }
    };

    window.addEventListener('mousedown', handleOutside, true);
    window.addEventListener('contextmenu', handleOutside, true);
    window.addEventListener('resize', handleResizeOrBlur);
    window.addEventListener('blur', handleResizeOrBlur);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handleOutside, true);
      window.removeEventListener('contextmenu', handleOutside, true);
      window.removeEventListener('resize', handleResizeOrBlur);
      window.removeEventListener('blur', handleResizeOrBlur);
      window.removeEventListener('keydown', handleKeyDown, true);
      clearSubmenuTimer();
    };
  }, [open, onClose, actionable, activeId, openSubmenu, clearSubmenuTimer]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        ref={menuRef}
        role="menu"
        data-context-menu="true"
        style={{
          left: pos.left,
          top: pos.top,
          opacity: pos.ready ? 1 : 0,
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="fixed z-[60] min-w-[216px] max-w-[300px] rounded-xl border border-oc-border bg-oc-bg/95 py-1.5 text-oc-text shadow-2xl backdrop-blur-md transition-opacity duration-75"
      >
        {entries.map((entry) => {
          if (entry.type === 'separator') {
            return <div key={entry.id} className="my-1.5 h-px bg-oc-border/80" />;
          }
          if (entry.type === 'label') {
            return (
              <div
                key={entry.id}
                className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-oc-muted"
              >
                {entry.label}
              </div>
            );
          }

          const Icon = entry.icon;
          const hasSub = Boolean(entry.submenu && entry.submenu.length > 0);
          const isActive = activeId === entry.id || openSubmenu?.id === entry.id;

          return (
            <button
              key={entry.id}
              ref={(el) => {
                if (el) {
                  itemRefs.current.set(entry.id, el);
                } else {
                  itemRefs.current.delete(entry.id);
                }
              }}
              type="button"
              role="menuitem"
              aria-haspopup={hasSub ? 'menu' : undefined}
              aria-expanded={hasSub ? openSubmenu?.id === entry.id : undefined}
              disabled={entry.disabled}
              onMouseEnter={(e) => {
                if (entry.disabled) {
                  setActiveId(null);
                  return;
                }
                clearSubmenuTimer();
                setActiveId(entry.id);
                if (hasSub && entry.submenu) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setOpenSubmenu({ id: entry.id, rect, entries: entry.submenu });
                } else if (openSubmenu) {
                  submenuCloseTimerRef.current = window.setTimeout(() => {
                    setOpenSubmenu(null);
                    submenuCloseTimerRef.current = null;
                  }, 120);
                }
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (entry.disabled) return;
                if (hasSub && entry.submenu) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setOpenSubmenu({ id: entry.id, rect, entries: entry.submenu });
                  return;
                }
                if (entry.onSelect) {
                  onClose();
                  entry.onSelect();
                }
              }}
              className={`mx-1 flex w-[calc(100%-8px)] items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition ${
                entry.disabled
                  ? 'cursor-not-allowed text-oc-muted/45'
                  : entry.danger
                    ? isActive
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                      : 'text-rose-600 hover:bg-rose-500/15 dark:text-rose-400'
                    : isActive
                      ? 'bg-oc-accent/15 text-oc-accent'
                      : 'text-oc-text hover:bg-oc-accent/15 hover:text-oc-accent'
              }`}
            >
              {Icon ? (
                <Icon className="h-3.5 w-3.5 shrink-0 opacity-85" />
              ) : (
                <span className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {hasSub ? (
                <ChevronRight className="ml-2 h-3.5 w-3.5 shrink-0 opacity-65" />
              ) : (
                entry.shortcut && (
                  <span className="ml-3 shrink-0 font-mono text-[10px] text-oc-muted/85">
                    {shortcutLabel(entry.shortcut)}
                  </span>
                )
              )}
            </button>
          );
        })}
      </div>

      {openSubmenu && (
        <div
          onMouseEnter={clearSubmenuTimer}
          className="contents"
        >
          <SubmenuPanel
            entries={openSubmenu.entries}
            anchorRect={openSubmenu.rect}
            onCloseAll={onClose}
            onRequestCloseSubmenu={() => setOpenSubmenu(null)}
          />
        </div>
      )}
    </>,
    document.body
  );
}
