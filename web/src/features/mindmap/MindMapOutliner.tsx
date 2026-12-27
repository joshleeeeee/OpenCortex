import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import { useI18n } from '../../i18n';
import { resolveAssetUrl } from '../../services/api';
import { MarkerIcon } from './MarkerIcon';
import { getNodeEquation, renderEquationHtml } from './equation';
import { hasRichFormatting } from './richText';
import {
  addChildNode,
  addSiblingBeforeNode,
  addSiblingNode,
  deleteNode,
  indentNodeInOutliner,
  outdentNodeInOutliner,
  toggleCollapse,
  updateNode,
} from './treeOps';
import type { MindMapSheet, TopicNode } from './types';

interface MindMapOutlinerProps {
  sheet: MindMapSheet;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  onUpdateRoot: (
    nextRoot: TopicNode,
    historyMode?: 'push' | 'coalesce' | 'none',
    coalesceKey?: string
  ) => void;
  onOpenImage: (url: string, alt: string) => void;
}

interface FlatRow {
  node: TopicNode;
  depth: number;
  hasChildren: boolean;
}

function flattenVisible(root: TopicNode): FlatRow[] {
  const rows: FlatRow[] = [];
  const walk = (n: TopicNode, depth: number) => {
    const hasChildren = Boolean(n.children && n.children.length > 0);
    rows.push({ node: n, depth, hasChildren });
    if (hasChildren && !n.collapsed) {
      for (const c of n.children!) walk(c, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}

export function MindMapOutliner({
  sheet,
  selectedNodeId,
  onSelectNode,
  onUpdateRoot,
  onOpenImage,
}: MindMapOutlinerProps) {
  const { messages } = useI18n();
  const mw = messages.mindmapWorkspace;

  const inputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusIdRef = useRef<string | null>(null);

  const rows = useMemo(() => flattenVisible(sheet.rootTopic), [sheet.rootTopic]);

  const syncTextareaHeight = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useEffect(() => {
    inputRefs.current.forEach((el) => syncTextareaHeight(el));
    const onResize = () => {
      inputRefs.current.forEach((el) => syncTextareaHeight(el));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [rows, syncTextareaHeight]);

  const focusNodeInput = useCallback((nodeId: string, toEnd = true) => {
    const el = inputRefs.current.get(nodeId);
    if (!el) {
      pendingFocusIdRef.current = nodeId;
      return;
    }
    el.focus();
    if (toEnd) {
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, []);

  useEffect(() => {
    if (!pendingFocusIdRef.current) return;
    const id = pendingFocusIdRef.current;
    const el = inputRefs.current.get(id);
    if (el) {
      pendingFocusIdRef.current = null;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [rows]);

  const handleRowKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    row: FlatRow,
    rowIndex: number
  ) => {
    if (e.nativeEvent.isComposing) return;
    const { node } = row;

    if (e.key === 'Enter') {
      e.preventDefault();
      if (row.depth === 0) {
        const { root, newNodeId } = addChildNode(sheet.rootTopic, node.id, '');
        onUpdateRoot(root, 'push');
        onSelectNode(newNodeId);
        pendingFocusIdRef.current = newNodeId;
        return;
      }
      if (e.shiftKey) {
        const res = addSiblingBeforeNode(sheet.rootTopic, node.id, '');
        if (res) {
          onUpdateRoot(res.root, 'push');
          onSelectNode(res.newNodeId);
          pendingFocusIdRef.current = res.newNodeId;
        }
      } else {
        const res = addSiblingNode(sheet.rootTopic, node.id, '');
        if (res) {
          onUpdateRoot(res.root, 'push');
          onSelectNode(res.newNodeId);
          pendingFocusIdRef.current = res.newNodeId;
        }
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (row.depth === 0) return;
      const nextRoot = e.shiftKey
        ? outdentNodeInOutliner(sheet.rootTopic, node.id)
        : indentNodeInOutliner(sheet.rootTopic, node.id);
      if (nextRoot !== sheet.rootTopic) {
        onUpdateRoot(nextRoot, 'push');
        pendingFocusIdRef.current = node.id;
      }
      return;
    }

    if (e.key === 'Backspace' && node.title === '' && row.depth > 0) {
      e.preventDefault();
      const prevRow = rows[rowIndex - 1];
      const res = deleteNode(sheet.rootTopic, node.id);
      if (res) {
        onUpdateRoot(res.root, 'push');
        const nextId = prevRow?.node.id ?? res.nextSelectedId;
        onSelectNode(nextId);
        pendingFocusIdRef.current = nextId;
      }
      return;
    }

    if (e.key === 'ArrowUp' && rowIndex > 0) {
      e.preventDefault();
      const prevId = rows[rowIndex - 1].node.id;
      onSelectNode(prevId);
      focusNodeInput(prevId, true);
      return;
    }

    if (e.key === 'ArrowDown' && rowIndex < rows.length - 1) {
      e.preventDefault();
      const nextId = rows[rowIndex + 1].node.id;
      onSelectNode(nextId);
      focusNodeInput(nextId, true);
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-oc-bg">
      <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-8">
        <div className="mb-6 hidden rounded-xl border border-oc-border/70 bg-oc-sidebar/60 px-3.5 py-2 text-[11px] text-oc-muted md:block">
          {mw.outlinerHint}
        </div>

        <div className="space-y-1">
          {rows.map((row, idx) => {
            const { node, depth, hasChildren } = row;
            const isRoot = depth === 0;
            const isSelected = selectedNodeId === node.id;
            const thumbUrl = node.image?.assetHash
              ? resolveAssetUrl(`/api/assets/${node.image.assetHash}?type=thumb`)
              : '';
            const origUrl = node.image?.assetHash
              ? resolveAssetUrl(`/api/assets/${node.image.assetHash}?type=original`)
              : '';

            return (
              <div
                key={node.id}
                style={{ paddingLeft: `${isRoot ? 0 : (depth - 1) * 18 + 4}px` }}
                onClick={() => onSelectNode(node.id)}
                className={`group rounded-xl px-2 py-1.5 transition sm:px-2.5 ${
                  isRoot
                    ? 'mb-4 pb-3 border-b border-oc-border'
                    : isSelected
                      ? 'bg-oc-accent/10 ring-1 ring-oc-accent/35'
                      : 'hover:bg-oc-sidebar/80'
                }`}
              >
                <div className="flex items-start gap-2">
                  {/* Collapse Chevron / Bullet */}
                  {!isRoot && (
                    <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                      {hasChildren ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateRoot(toggleCollapse(sheet.rootTopic, node.id), 'none');
                          }}
                          className="rounded p-0.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
                        >
                          {node.collapsed ? (
                            <ChevronRight className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : (
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: node.style?.branchColor || 'var(--oc-muted)' }}
                        />
                      )}
                    </div>
                  )}

                  {/* Inline Markers */}
                  {node.markers && node.markers.length > 0 && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {node.markers.map((mid, i) => (
                        <MarkerIcon key={`${mid}-${i}`} markerId={mid} size={15} />
                      ))}
                    </div>
                  )}

                  {/* Editable Title (auto-wrapping so long nodes stay readable on mobile) */}
                  <textarea
                    ref={(el) => {
                      if (el) {
                        inputRefs.current.set(node.id, el);
                        syncTextareaHeight(el);
                      } else {
                        inputRefs.current.delete(node.id);
                      }
                    }}
                    rows={1}
                    value={node.title}
                    placeholder={mw.outlinerEmptyNote}
                    onFocus={() => onSelectNode(node.id)}
                    onChange={(e) => {
                      syncTextareaHeight(e.currentTarget);
                      const nextTitle = e.target.value;
                      const nextRoot = updateNode(sheet.rootTopic, node.id, (n) => {
                        const uniformRich =
                          n.richTitle &&
                          n.richTitle.length === 1 &&
                          hasRichFormatting(n.richTitle) &&
                          nextTitle
                            ? [{ ...n.richTitle[0], text: nextTitle }]
                            : undefined;
                        return { ...n, title: nextTitle, richTitle: uniformRich };
                      });
                      onUpdateRoot(nextRoot, 'coalesce', `outliner-title:${node.id}`);
                    }}
                    onKeyDown={(e) => handleRowKeyDown(e, row, idx)}
                    className={`min-w-0 flex-1 resize-none overflow-hidden whitespace-pre-wrap break-words bg-transparent leading-snug outline-none placeholder:text-oc-muted/60 ${
                      isRoot
                        ? 'text-2xl font-bold tracking-tight text-oc-text'
                        : depth === 1
                          ? 'text-[15px] font-semibold text-oc-text'
                          : 'text-[14px] text-oc-text'
                    }`}
                  />

                  {/* Labels */}
                  {node.labels && node.labels.length > 0 && (
                    <div className="hidden shrink-0 items-center gap-1 sm:flex">
                      {node.labels.map((lbl) => (
                        <span
                          key={lbl}
                          className="rounded-full border border-oc-border bg-oc-sidebar px-2 py-0.5 text-[10px] text-oc-muted"
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Hyperlink */}
                  {node.href && (
                    <a
                      href={node.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0 rounded p-1 text-oc-accent hover:bg-oc-accent/10"
                      title={mw.openLink}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                {/* Equation, Image Thumbnail & Notes Preview */}
                {(() => {
                  const eq = getNodeEquation(node);
                  if (!eq && !thumbUrl && !node.notes?.trim()) return null;
                  return (
                    <div className={`mt-1.5 space-y-1.5 ${isRoot ? '' : 'pl-7'}`}>
                      {eq && (
                        <div
                          className="inline-block max-w-full overflow-x-auto rounded-lg border border-oc-border bg-oc-sidebar px-2.5 py-1 text-oc-text [&_.katex-display]:!m-0"
                          dangerouslySetInnerHTML={{
                            __html: renderEquationHtml(eq, true),
                          }}
                        />
                      )}
                      {thumbUrl && (
                        <img
                          src={thumbUrl}
                          alt={node.image?.origName || node.title}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenImage(origUrl, node.image?.origName || node.title);
                          }}
                          className="max-h-28 cursor-zoom-in rounded-lg border border-oc-border bg-oc-sidebar object-contain"
                        />
                      )}
                      {node.notes?.trim() && (
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-oc-muted">
                          {node.notes}
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
