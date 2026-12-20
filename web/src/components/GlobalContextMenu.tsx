import { useEffect, useState } from 'react';
import {
  CalendarCheck2,
  ClipboardPaste,
  Copy,
  FileText,
  Moon,
  Network,
  RefreshCw,
  Scissors,
  Sun,
  TextSelect,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useAppStore } from '../stores/useAppStore';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';

function isEditableElement(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset'].includes(type);
  }
  return el.isContentEditable;
}

/**
 * Root fallback context menu that suppresses the browser's default context menu
 * anywhere a module-specific menu didn't already call `e.preventDefault()`.
 *
 * - Editable inputs / selected text -> styled Cut / Copy / Paste / Select All menu
 * - App chrome / blank space       -> compact module switcher, theme toggle, reload
 */
export function GlobalContextMenu() {
  const { messages } = useI18n();
  const gm = messages.globalMenu;
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);

  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    entries: ContextMenuEntry[];
  } | null>(null);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      // Let specialized menus (Notes editor, FileTree, MindMapCanvas, Todo) take precedence
      if (e.defaultPrevented) return;
      // Allow Ctrl+Shift+Right-Click as an escape hatch for dev inspection
      if (e.ctrlKey && e.shiftKey) return;

      e.preventDefault();

      const target = e.target;
      const editable = isEditableElement(target);
      const selectionText = window.getSelection()?.toString() ?? '';
      const hasInputSelection =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
          ? target.selectionStart !== target.selectionEnd
          : false;
      const hasSelection = hasInputSelection || selectionText.trim().length > 0;

      if (editable || hasSelection) {
        const entries: ContextMenuEntry[] = [];
        if (editable) {
          entries.push({
            id: 'cut',
            label: gm.cut,
            icon: Scissors,
            shortcut: 'Ctrl+X',
            disabled: !hasSelection,
            onSelect: () => {
              if (target instanceof HTMLElement) target.focus();
              document.execCommand('cut');
            },
          });
        }
        entries.push({
          id: 'copy',
          label: gm.copy,
          icon: Copy,
          shortcut: 'Ctrl+C',
          disabled: !hasSelection,
          onSelect: () => {
            if (hasInputSelection && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
              const slice = target.value.slice(target.selectionStart ?? 0, target.selectionEnd ?? 0);
              void navigator.clipboard?.writeText(slice);
            } else if (selectionText) {
              void navigator.clipboard?.writeText(selectionText);
            } else {
              document.execCommand('copy');
            }
          },
        });
        if (editable) {
          entries.push({
            id: 'paste',
            label: gm.paste,
            icon: ClipboardPaste,
            shortcut: 'Ctrl+V',
            onSelect: () => {
              void navigator.clipboard?.readText().then((txt) => {
                if (!txt) return;
                target.focus();
                document.execCommand('insertText', false, txt);
              });
            },
          });
          entries.push({ type: 'separator', id: 'sep-edit' });
          entries.push({
            id: 'select-all',
            label: gm.selectAll,
            icon: TextSelect,
            shortcut: 'Ctrl+A',
            onSelect: () => {
              if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                target.focus();
                target.select();
              } else {
                target.focus();
                document.execCommand('selectAll');
              }
            },
          });
        }
        setMenu({ x: e.clientX, y: e.clientY, entries });
        return;
      }

      const entries: ContextMenuEntry[] = [
        {
          id: 'nav-notes',
          label: `${activeTab === 'notes' ? '• ' : ''}${gm.notes}`,
          icon: FileText,
          onSelect: () => setActiveTab('notes'),
        },
        {
          id: 'nav-mindmap',
          label: `${activeTab === 'mindmap' ? '• ' : ''}${gm.mindmap}`,
          icon: Network,
          onSelect: () => setActiveTab('mindmap'),
        },
        {
          id: 'nav-todo',
          label: `${activeTab === 'todo' ? '• ' : ''}${gm.todo}`,
          icon: CalendarCheck2,
          onSelect: () => setActiveTab('todo'),
        },
        { type: 'separator', id: 'sep-global' },
        {
          id: 'toggle-theme',
          label: resolvedTheme === 'dark' ? gm.lightMode : gm.darkMode,
          icon: resolvedTheme === 'dark' ? Sun : Moon,
          onSelect: () => toggleTheme(),
        },
        {
          id: 'reload',
          label: gm.reload,
          icon: RefreshCw,
          onSelect: () => window.location.reload(),
        },
      ];
      setMenu({ x: e.clientX, y: e.clientY, entries });
    };

    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [activeTab, gm, resolvedTheme, setActiveTab, toggleTheme]);

  return (
    <ContextMenu
      open={menu !== null}
      x={menu?.x ?? 0}
      y={menu?.y ?? 0}
      entries={menu?.entries ?? []}
      onClose={() => setMenu(null)}
    />
  );
}
