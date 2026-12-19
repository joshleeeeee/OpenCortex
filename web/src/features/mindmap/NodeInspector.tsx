import { useEffect, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ImagePlus,
  Loader2,
  Maximize2,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { resolveAssetUrl } from '../../services/api';
import { useAppStore } from '../../stores/useAppStore';
import { getThemePreset } from '../../themes/presets';
import { BranchShapeIcon, getBranchShapeLabel } from './BranchShapeIcon';
import { buildEquationPatch, getNodeEquation, renderEquationHtml } from './equation';
import { MarkerIcon } from './MarkerIcon';
import { getEffectiveRuns, hasRichFormatting } from './richText';
import {
  CANVAS_BG_SWATCHES,
  getMapThemePresetLabel,
  hasXMindNativeTheme,
  LINE_COLOR_SWATCHES,
  MINDMAP_THEME_PRESETS,
  resolveFollowAppTheme,
  resolveXMindNativePreviewTheme,
  ROOT_FILL_SWATCHES,
  type EffectiveSheetTheme,
} from './sheetThemes';
import { toggleTopicStyleFlag } from './treeOps';
import {
  BRANCH_COLOR_SWATCHES,
  BRANCH_SHAPES,
  NODE_FILL_SWATCHES,
  NODE_TEXT_SWATCHES,
  PRIORITY_MARKERS,
  PROGRESS_MARKERS,
  STATUS_MARKERS,
  type BranchShape,
  type MindMapLayout,
  type MindMapSheet,
  type SheetNodeStyleMode,
  type SheetTheme,
  type SheetThemePresetId,
  type TopicNode,
  type TopicStyle,
} from './types';

function ThemeCardPreview({
  canvasBg,
  rootFill,
  lineColor,
  subFill,
}: {
  canvasBg: string;
  rootFill: string;
  lineColor: string;
  subFill: string;
}) {
  return (
    <div
      style={{ backgroundColor: canvasBg }}
      className="relative flex h-10 w-full items-center justify-center overflow-hidden rounded-md border border-black/10"
    >
      <svg viewBox="0 0 80 34" className="h-full w-full" aria-hidden="true">
        <path
          d="M36 17 C45 17, 46 9, 55 9 M36 17 C45 17, 46 25, 55 25"
          fill="none"
          stroke={lineColor}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <rect x="10" y="11" width="26" height="12" rx="4" fill={rootFill} />
        <rect x="54" y="6" width="16" height="6" rx="2.5" fill={subFill} stroke={lineColor} strokeOpacity="0.35" strokeWidth="0.8" />
        <rect x="54" y="22" width="16" height="6" rx="2.5" fill={subFill} stroke={lineColor} strokeOpacity="0.35" strokeWidth="0.8" />
      </svg>
    </div>
  );
}

function cleanStyle(next: TopicStyle): TopicStyle | undefined {
  if (!next.fill) delete next.fill;
  if (!next.color) delete next.color;
  if (!next.branchColor) delete next.branchColor;
  if (!next.fontSize) delete next.fontSize;
  if (!next.width) delete next.width;
  if (!next.branchShape) delete next.branchShape;
  if (!next.textAlign) delete next.textAlign;
  return Object.keys(next).length > 0 ? next : undefined;
}

interface NodeInspectorProps {
  node: TopicNode | null;
  nodeDepth?: number;
  selectedNodes?: TopicNode[];
  sheet?: MindMapSheet | null;
  sheetTheme?: EffectiveSheetTheme | null;
  rainbowBranches?: boolean;
  width: number;
  uploading?: boolean;
  onUpdateNode: (patch: Partial<TopicNode>) => void;
  onUpdateTextField?: (patch: Partial<TopicNode>, coalesceKey: string) => void;
  onBatchUpdate?: (updater: (n: TopicNode) => TopicNode) => void;
  onBatchDelete?: () => void;
  onChangeLayout?: (layout: MindMapLayout) => void;
  onChangeBranchShape?: (shape: BranchShape | undefined) => void;
  onToggleRainbow?: () => void;
  onUpdateSheetTheme?: (updater: (prev: SheetTheme | undefined) => SheetTheme | undefined) => void;
  onUploadImage: () => void;
  onOpenImage: (url: string, alt: string) => void;
  onClose: () => void;
}

export function NodeInspector({
  node,
  nodeDepth,
  selectedNodes,
  sheet = null,
  sheetTheme = null,
  rainbowBranches = false,
  width,
  uploading = false,
  onUpdateNode,
  onUpdateTextField,
  onBatchUpdate,
  onBatchDelete,
  onChangeLayout,
  onChangeBranchShape,
  onToggleRainbow,
  onUpdateSheetTheme,
  onUploadImage,
  onOpenImage,
  onClose,
}: NodeInspectorProps) {
  const { messages, t } = useI18n();
  const mw = messages.mindmapWorkspace;
  const activePresetId = useAppStore((s) => s.activePresetId);
  const appPreset = getThemePreset(activePresetId);
  const [labelDraft, setLabelDraft] = useState('');
  const [manualTab, setManualTab] = useState<'node' | 'map' | null>(null);
  const [markersOpen, setMarkersOpen] = useState(false);

  useEffect(() => {
    setManualTab(null);
  }, [sheet?.id]);

  const isBatch = Boolean(selectedNodes && selectedNodes.length > 1 && onBatchUpdate);
  const activeTab: 'node' | 'map' =
    !sheet || !sheetTheme
      ? 'node'
      : manualTab ?? (node || isBatch ? 'node' : 'map');
  const updateText = (patch: Partial<TopicNode>, fieldKey: string) => {
    if (onUpdateTextField && node) {
      onUpdateTextField(patch, `inspector-${fieldKey}:${node.id}`);
    } else {
      onUpdateNode(patch);
    }
  };

  const batchToggleMarker = (markerId: string, groupPrefix?: 'priority-' | 'task-') => {
    if (!onBatchUpdate) return;
    onBatchUpdate((n) => {
      const current = n.markers ?? [];
      const has = current.includes(markerId);
      let next: string[];
      if (has) {
        next = current.filter((m) => m !== markerId);
      } else if (groupPrefix) {
        next = [...current.filter((m) => !m.startsWith(groupPrefix)), markerId];
      } else {
        next = [...current, markerId];
      }
      return { ...n, markers: next.length > 0 ? next : undefined };
    });
  };

  const batchAddLabel = () => {
    if (!onBatchUpdate) return;
    const trimmed = labelDraft.trim();
    if (!trimmed) return;
    onBatchUpdate((n) => {
      const current = n.labels ?? [];
      if (current.includes(trimmed)) return n;
      return { ...n, labels: [...current, trimmed] };
    });
    setLabelDraft('');
  };

  const batchUpdateStyle = (patch: Partial<TopicStyle>) => {
    if (!onBatchUpdate) return;
    onBatchUpdate((n) => ({
      ...n,
      style: cleanStyle({ ...(n.style ?? {}), ...patch }),
    }));
  };

  const toggleMarker = (markerId: string, groupPrefix?: 'priority-' | 'task-') => {
    if (!node) return;
    const current = node.markers ?? [];
    const has = current.includes(markerId);
    let next: string[];
    if (has) {
      next = current.filter((m) => m !== markerId);
    } else if (groupPrefix) {
      next = [...current.filter((m) => !m.startsWith(groupPrefix)), markerId];
    } else {
      next = [...current, markerId];
    }
    onUpdateNode({ markers: next.length > 0 ? next : undefined });
  };

  const addLabel = () => {
    if (!node) return;
    const trimmed = labelDraft.trim();
    if (!trimmed) return;
    const current = node.labels ?? [];
    if (!current.includes(trimmed)) {
      onUpdateNode({ labels: [...current, trimmed] });
    }
    setLabelDraft('');
  };

  const removeLabel = (lbl: string) => {
    if (!node) return;
    const next = (node.labels ?? []).filter((l) => l !== lbl);
    onUpdateNode({ labels: next.length > 0 ? next : undefined });
  };

  const updateStyle = (patch: Partial<TopicStyle>) => {
    if (!node) return;
    onUpdateNode({ style: cleanStyle({ ...(node.style ?? {}), ...patch }) });
  };

  const updateStyleCoalesced = (patch: Partial<TopicStyle>, fieldKey: string) => {
    if (!node) return;
    updateText({ style: cleanStyle({ ...(node.style ?? {}), ...patch }) }, fieldKey);
  };

  const defaultFontSize = nodeDepth === 0 ? 17 : nodeDepth === 1 ? 15 : 14;
  const currentFontSize = node?.style?.fontSize ?? defaultFontSize;

  const thumbUrl = node?.image?.assetHash
    ? resolveAssetUrl(`/api/assets/${node.image.assetHash}?type=thumb`)
    : '';
  const origUrl = node?.image?.assetHash
    ? resolveAssetUrl(`/api/assets/${node.image.assetHash}?type=original`)
    : '';

  return (
    <>
      <div className="absolute inset-0 z-20 bg-black/45 md:hidden" onClick={onClose} />
      <aside
        data-mindmap-inspector="true"
        style={{ '--mm-inspector-w': `${width}px` } as React.CSSProperties}
        className="absolute inset-y-0 right-0 z-30 flex w-80 max-w-[88vw] shrink-0 flex-col border-l border-oc-border bg-oc-sidebar shadow-2xl md:static md:z-auto md:w-[var(--mm-inspector-w)] md:shadow-none"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-oc-border px-3 py-2">
          {sheet && sheetTheme ? (
            <div className="flex items-center rounded-lg bg-oc-bg p-0.5 text-[11px]">
              <button
                type="button"
                data-inspector-tab="node"
                onClick={() => setManualTab('node')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  activeTab === 'node'
                    ? 'bg-oc-accent text-white shadow-sm'
                    : 'text-oc-muted hover:text-oc-text'
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>{mw.inspectorTabNode}</span>
              </button>
              <button
                type="button"
                data-inspector-tab="map"
                onClick={() => setManualTab('map')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  activeTab === 'map'
                    ? 'bg-oc-accent text-white shadow-sm'
                    : 'text-oc-muted hover:text-oc-text'
                }`}
              >
                <Palette className="h-3 w-3" />
                <span>{mw.inspectorTabMap}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs font-semibold text-oc-text">
              <SlidersHorizontal className="h-3.5 w-3.5 text-oc-accent" />
              <span>{mw.inspector}</span>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            aria-label={messages.actions.close}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5">
          {activeTab === 'map' && sheet && sheetTheme ? (
            <div data-inspector-map-panel="true" className="space-y-5">
              {/* Map Theme Presets */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.mapTheme}</span>
                  {sheetTheme.hasCustomOverrides && onUpdateSheetTheme && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSheetTheme((prev) => ({
                          preset: sheetTheme.presetId,
                          showGrid: prev?.showGrid,
                        }))
                      }
                      className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{mw.mapResetTheme}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(() => {
                    const followPreview = resolveFollowAppTheme(appPreset);
                    const nativeAvailable = hasXMindNativeTheme(sheet);
                    const nativePreview = nativeAvailable
                      ? resolveXMindNativePreviewTheme(sheet)
                      : null;
                    const cards: Array<{
                      id: SheetThemePresetId;
                      label: string;
                      canvasBg: string;
                      rootFill: string;
                      lineColor: string;
                      subFill: string;
                    }> = [
                      {
                        id: 'follow-app',
                        label: mw.mapThemeFollowApp,
                        canvasBg: followPreview.canvasBg,
                        rootFill: followPreview.rootFill,
                        lineColor: followPreview.lineColor,
                        subFill: followPreview.mainFill,
                      },
                      ...(nativePreview
                        ? [
                            {
                              id: 'xmind-native' as const,
                              label: mw.mapThemeXMindNative,
                              canvasBg: nativePreview.canvasBg,
                              rootFill: nativePreview.rootFill,
                              lineColor: nativePreview.lineColor,
                              subFill: nativePreview.mainFill,
                            },
                          ]
                        : []),
                      ...MINDMAP_THEME_PRESETS.map((p) => ({
                        id: p.id,
                        label: getMapThemePresetLabel(p.id, mw),
                        canvasBg: p.canvasBg,
                        rootFill: p.rootFill,
                        lineColor: p.lineColor,
                        subFill: p.mainFill,
                      })),
                    ];
                    return cards.map((card) => {
                      const active = sheetTheme.presetId === card.id;
                      return (
                        <button
                          key={card.id}
                          type="button"
                          data-map-theme-preset={card.id}
                          onClick={() =>
                            onUpdateSheetTheme?.((prev) => ({
                              preset: card.id,
                              showGrid: prev?.showGrid,
                            }))
                          }
                          className={`flex flex-col gap-1.5 rounded-xl border p-1.5 text-left transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/10 ring-1 ring-oc-accent/40'
                              : 'border-oc-border bg-oc-bg hover:border-oc-accent/60 hover:bg-oc-elevated'
                          }`}
                        >
                          <ThemeCardPreview
                            canvasBg={card.canvasBg}
                            rootFill={card.rootFill}
                            lineColor={card.lineColor}
                            subFill={card.subFill}
                          />
                          <span
                            className={`truncate px-0.5 text-[10px] font-medium ${
                              active ? 'text-oc-accent' : 'text-oc-text'
                            }`}
                          >
                            {card.label}
                          </span>
                        </button>
                      );
                    });
                  })()}
                </div>
              </section>

              {/* Canvas Colors */}
              {onUpdateSheetTheme && (
                <section className="space-y-3">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[10px]">
                      <span className="text-oc-muted">{mw.mapCanvasBg}</span>
                      <span className="font-mono text-oc-muted">{sheetTheme.canvasBg}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {CANVAS_BG_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() =>
                            onUpdateSheetTheme((prev) => ({
                              ...(prev ?? { preset: sheetTheme.presetId }),
                              canvasBg: hex,
                            }))
                          }
                          style={{ backgroundColor: hex }}
                          className={`h-5 w-5 rounded-full border transition ${
                            sheetTheme.canvasBg.toUpperCase() === hex.toUpperCase()
                              ? 'scale-110 border-oc-accent ring-2 ring-oc-accent/40'
                              : 'border-oc-border hover:scale-105'
                          }`}
                          title={hex}
                        />
                      ))}
                      <input
                        type="color"
                        data-map-canvas-bg-picker="true"
                        value={sheetTheme.canvasBg.slice(0, 7)}
                        onChange={(e) =>
                          onUpdateSheetTheme((prev) => ({
                            ...(prev ?? { preset: sheetTheme.presetId }),
                            canvasBg: e.target.value.toUpperCase(),
                          }))
                        }
                        className="h-5 w-6 cursor-pointer rounded border border-oc-border bg-transparent p-0"
                        title={mw.mapCanvasBg}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[10px]">
                      <span className="text-oc-muted">{mw.mapRootFill}</span>
                      <span className="font-mono text-oc-muted">{sheetTheme.rootFill}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ROOT_FILL_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() =>
                            onUpdateSheetTheme((prev) => ({
                              ...(prev ?? { preset: sheetTheme.presetId }),
                              rootFill: hex,
                            }))
                          }
                          style={{ backgroundColor: hex }}
                          className={`h-5 w-5 rounded-full border transition ${
                            sheetTheme.rootFill.toUpperCase() === hex.toUpperCase()
                              ? 'scale-110 border-oc-accent ring-2 ring-oc-accent/40'
                              : 'border-oc-border hover:scale-105'
                          }`}
                          title={hex}
                        />
                      ))}
                      <input
                        type="color"
                        value={sheetTheme.rootFill.slice(0, 7)}
                        onChange={(e) =>
                          onUpdateSheetTheme((prev) => ({
                            ...(prev ?? { preset: sheetTheme.presetId }),
                            rootFill: e.target.value.toUpperCase(),
                          }))
                        }
                        className="h-5 w-6 cursor-pointer rounded border border-oc-border bg-transparent p-0"
                        title={mw.mapRootFill}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[10px]">
                      <span className="text-oc-muted">{mw.mapLineColor}</span>
                      <span className="font-mono text-oc-muted">{sheetTheme.lineColor}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {LINE_COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() =>
                            onUpdateSheetTheme((prev) => ({
                              ...(prev ?? { preset: sheetTheme.presetId }),
                              lineColor: hex,
                            }))
                          }
                          style={{ backgroundColor: hex }}
                          className={`h-5 w-5 rounded-full border transition ${
                            sheetTheme.lineColor.toUpperCase() === hex.toUpperCase()
                              ? 'scale-110 border-oc-accent ring-2 ring-oc-accent/40'
                              : 'border-oc-border hover:scale-105'
                          }`}
                          title={hex}
                        />
                      ))}
                      <input
                        type="color"
                        value={sheetTheme.lineColor.slice(0, 7)}
                        onChange={(e) =>
                          onUpdateSheetTheme((prev) => ({
                            ...(prev ?? { preset: sheetTheme.presetId }),
                            lineColor: e.target.value.toUpperCase(),
                          }))
                        }
                        className="h-5 w-6 cursor-pointer rounded border border-oc-border bg-transparent p-0"
                        title={mw.mapLineColor}
                      />
                    </div>
                  </div>
                </section>
              )}

              {/* Node Style Mode */}
              {onUpdateSheetTheme && (
                <section className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-oc-muted">
                    {mw.mapNodeStyle}
                  </span>
                  <div className="grid grid-cols-3 rounded-lg bg-oc-bg p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'auto', label: mw.mapNodeStyleAuto },
                        { id: 'boxed', label: mw.mapNodeStyleBoxed },
                        { id: 'borderless', label: mw.mapNodeStyleBorderless },
                      ] as Array<{ id: SheetNodeStyleMode; label: string }>
                    ).map((opt) => {
                      const active = (sheet.theme?.nodeStyle ?? 'auto') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-map-node-style={opt.id}
                          onClick={() =>
                            onUpdateSheetTheme((prev) => {
                              const next: SheetTheme = {
                                ...(prev ?? { preset: sheetTheme.presetId }),
                              };
                              if (opt.id === 'auto') delete next.nodeStyle;
                              else next.nodeStyle = opt.id;
                              return next;
                            })
                          }
                          className={`rounded-md px-2 py-1 font-medium transition ${
                            active
                              ? 'bg-oc-accent text-white shadow-sm'
                              : 'text-oc-muted hover:text-oc-text'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Sheet Structure */}
              {onChangeLayout && (
                <section className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-oc-muted">
                    {mw.mapStructure}
                  </span>
                  <div className="grid grid-cols-3 rounded-lg bg-oc-bg p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'logic-right', label: mw.layoutLogicRight },
                        { id: 'mindmap', label: mw.layoutMindmap },
                        { id: 'org-down', label: mw.layoutOrgDown },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeLayout(opt.id)}
                        className={`truncate rounded-md px-1.5 py-1 font-medium transition ${
                          sheet.layout === opt.id
                            ? 'bg-oc-accent text-white shadow-sm'
                            : 'text-oc-muted hover:text-oc-text'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Sheet Branch Shape */}
              {onChangeBranchShape && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-oc-muted">{mw.branchShape}</span>
                    {sheet.branchShape && (
                      <button
                        type="button"
                        onClick={() => onChangeBranchShape(undefined)}
                        className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        <span>{mw.resetBranchShape}</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {BRANCH_SHAPES.map((shape) => {
                      const active = sheet.branchShape === shape;
                      return (
                        <button
                          key={shape}
                          type="button"
                          onClick={() => onChangeBranchShape(active ? undefined : shape)}
                          title={getBranchShapeLabel(shape, mw)}
                          className={`flex h-9 items-center justify-center rounded-lg border transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/15 text-oc-accent ring-1 ring-oc-accent/40'
                              : 'border-oc-border bg-oc-bg text-oc-text hover:border-oc-accent/60 hover:bg-oc-elevated'
                          }`}
                        >
                          <BranchShapeIcon shape={shape} className="h-4 w-5" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Branch Color Mode & Grid Toggle */}
              <section className="space-y-2 border-t border-oc-border pt-3">
                {onToggleRainbow && (
                  <button
                    type="button"
                    onClick={onToggleRainbow}
                    className="flex w-full items-center justify-between rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 text-xs text-oc-text transition hover:bg-oc-elevated"
                  >
                    <span>{mw.mapBranchColorMode}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        rainbowBranches
                          ? 'bg-oc-accent/15 text-oc-accent'
                          : 'bg-oc-elevated text-oc-muted'
                      }`}
                    >
                      {rainbowBranches ? mw.rainbowBranches : mw.monochromeBranches}
                    </span>
                  </button>
                )}

                {onUpdateSheetTheme && (
                  <button
                    type="button"
                    data-map-grid-toggle="true"
                    onClick={() =>
                      onUpdateSheetTheme((prev) => ({
                        ...(prev ?? { preset: sheetTheme.presetId }),
                        showGrid: !sheetTheme.showGrid,
                      }))
                    }
                    className="flex w-full items-center justify-between rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 text-xs text-oc-text transition hover:bg-oc-elevated"
                  >
                    <span>{mw.mapShowGrid}</span>
                    <span
                      className={`relative h-4 w-7 rounded-full transition ${
                        sheetTheme.showGrid ? 'bg-oc-accent' : 'bg-oc-border'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${
                          sheetTheme.showGrid ? 'left-3.5' : 'left-0.5'
                        }`}
                      />
                    </span>
                  </button>
                )}
              </section>
            </div>
          ) : isBatch && selectedNodes ? (
            <div className="space-y-5">
              <div className="rounded-xl border border-oc-accent/35 bg-oc-accent/10 px-3 py-2.5 text-xs font-semibold text-oc-accent">
                {t(mw.batchSelected, { count: selectedNodes.length })}
              </div>

              {/* Batch Markers (collapsed by default) */}
              <section className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                <button
                  type="button"
                  onClick={() => setMarkersOpen((v) => !v)}
                  aria-expanded={markersOpen}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.markers}</span>
                  {markersOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-oc-muted" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-oc-muted" />
                  )}
                </button>
                {markersOpen && (
                  <div className="mt-2.5 space-y-2.5">
                    <div>
                      <span className="mb-1 block text-[10px] text-oc-muted">{mw.markerPriority}</span>
                      <div className="flex flex-wrap gap-1">
                        {PRIORITY_MARKERS.map((mid) => (
                          <button
                            key={mid}
                            type="button"
                            onClick={() => batchToggleMarker(mid, 'priority-')}
                            className="rounded-md p-1 transition hover:bg-oc-elevated"
                            title={mid}
                          >
                            <MarkerIcon markerId={mid} size={18} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="mb-1 block text-[10px] text-oc-muted">{mw.markerProgress}</span>
                      <div className="flex flex-wrap gap-1">
                        {PROGRESS_MARKERS.map((mid) => (
                          <button
                            key={mid}
                            type="button"
                            onClick={() => batchToggleMarker(mid, 'task-')}
                            className="rounded-md p-1 transition hover:bg-oc-elevated"
                            title={mid}
                          >
                            <MarkerIcon markerId={mid} size={18} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="mb-1 block text-[10px] text-oc-muted">{mw.markerStatus}</span>
                      <div className="flex flex-wrap gap-1">
                        {STATUS_MARKERS.map((mid) => (
                          <button
                            key={mid}
                            type="button"
                            onClick={() => batchToggleMarker(mid)}
                            className="rounded-md p-1 transition hover:bg-oc-elevated"
                            title={mid}
                          >
                            <MarkerIcon markerId={mid} size={18} />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Batch Label */}
              <section>
                <span className="mb-1.5 block text-[11px] font-semibold text-oc-muted">
                  {mw.labels}
                </span>
                <input
                  type="text"
                  value={labelDraft}
                  onChange={(e) => setLabelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      batchAddLabel();
                    }
                  }}
                  placeholder={mw.addLabelPlaceholder}
                  className="w-full rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 text-xs text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
              </section>

              {/* Batch Node Size */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.nodeSize}</span>
                  <button
                    type="button"
                    onClick={() => batchUpdateStyle({ fontSize: undefined, width: undefined })}
                    className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>{mw.resetNodeSize}</span>
                  </button>
                </div>
                <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-oc-muted">{mw.fontSize}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          const base = selectedNodes[0]?.style?.fontSize ?? 15;
                          batchUpdateStyle({ fontSize: Math.max(11, base - 1) });
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded border border-oc-border text-xs text-oc-text hover:bg-oc-elevated"
                      >
                        −
                      </button>
                      <span className="min-w-[34px] text-center font-medium tabular-nums text-oc-text">
                        {selectedNodes[0]?.style?.fontSize ? `${selectedNodes[0].style.fontSize}px` : mw.nodeWidthAuto}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const base = selectedNodes[0]?.style?.fontSize ?? 15;
                          batchUpdateStyle({ fontSize: Math.min(32, base + 1) });
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded border border-oc-border text-xs text-oc-text hover:bg-oc-elevated"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                  <div className="mb-1 flex items-center justify-between text-[10px]">
                    <span className="text-oc-muted">{mw.nodeWidth}</span>
                    <span className="font-medium tabular-nums text-oc-text">
                      {selectedNodes[0]?.style?.width ? `${selectedNodes[0].style.width}px` : mw.nodeWidthAuto}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={64}
                    max={640}
                    step={8}
                    value={selectedNodes[0]?.style?.width ?? 180}
                    onChange={(e) => batchUpdateStyle({ width: Number(e.target.value) })}
                    className="h-1.5 w-full cursor-pointer accent-[var(--oc-accent)]"
                  />
                </div>
                <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                  <div className="mb-1.5 flex items-center justify-between text-[10px]">
                    <span className="text-oc-muted">{mw.textAlign}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'left', label: mw.alignLeft, Icon: AlignLeft },
                        { id: 'center', label: mw.alignCenter, Icon: AlignCenter },
                        { id: 'right', label: mw.alignRight, Icon: AlignRight },
                      ] as const
                    ).map(({ id, label, Icon }) => {
                      const active = selectedNodes.every((n) => n.style?.textAlign === id);
                      return (
                        <button
                          key={id}
                          type="button"
                          title={label}
                          onClick={() => batchUpdateStyle({ textAlign: active ? undefined : id })}
                          className={`flex items-center justify-center rounded-md border py-1.5 transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/15 text-oc-accent'
                              : 'border-oc-border bg-oc-sidebar text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Batch Branch Shape */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.branchShape}</span>
                  <button
                    type="button"
                    onClick={() => batchUpdateStyle({ branchShape: undefined })}
                    className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>{mw.resetBranchShape}</span>
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {BRANCH_SHAPES.map((shape) => (
                    <button
                      key={shape}
                      type="button"
                      onClick={() => batchUpdateStyle({ branchShape: shape })}
                      title={getBranchShapeLabel(shape, mw)}
                      className="flex h-9 items-center justify-center rounded-lg border border-oc-border bg-oc-bg text-oc-text transition hover:border-oc-accent hover:bg-oc-elevated"
                    >
                      <BranchShapeIcon shape={shape} className="h-4 w-5" />
                    </button>
                  ))}
                </div>
              </section>

              {/* Batch Colors */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.colors}</span>
                  <button
                    type="button"
                    onClick={() =>
                      batchUpdateStyle({
                        fill: undefined,
                        color: undefined,
                        branchColor: undefined,
                      })
                    }
                    className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>{mw.resetColor}</span>
                  </button>
                </div>
                <div>
                  <span className="mb-1 block text-[10px] text-oc-muted">{mw.fillColor}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {NODE_FILL_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => batchUpdateStyle({ fill: hex })}
                        style={{ backgroundColor: hex }}
                        className="h-5 w-5 rounded-full border border-oc-border transition hover:scale-110"
                        title={hex}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[10px] text-oc-muted">{mw.textColor}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {NODE_TEXT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => batchUpdateStyle({ color: hex })}
                        style={{ backgroundColor: hex }}
                        className="h-5 w-5 rounded-full border border-oc-border transition hover:scale-110"
                        title={hex}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[10px] text-oc-muted">{mw.branchColor}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {BRANCH_COLOR_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => batchUpdateStyle({ branchColor: hex })}
                        style={{ backgroundColor: hex }}
                        className="h-5 w-5 rounded-full border border-oc-border transition hover:scale-110"
                        title={hex}
                      />
                    ))}
                  </div>
                </div>
              </section>

              {onBatchDelete && (
                <button
                  type="button"
                  onClick={onBatchDelete}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 py-2 text-xs font-medium text-rose-500 transition hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{mw.batchDelete}</span>
                </button>
              )}
            </div>
          ) : !node ? (
            <div className="py-12 text-center text-xs text-oc-muted">{mw.inspectorEmpty}</div>
          ) : (
            <div className="space-y-5">
              {/* Node Title */}
              <section>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="block text-[11px] font-semibold text-oc-muted">
                    {mw.nodeTitle}
                  </label>
                  <div className="flex items-center gap-1">
                    {(() => {
                      const runs = getEffectiveRuns(node);
                      const nonEmpty = runs.filter((r) => r.text.length > 0);
                      const allBold = nonEmpty.length > 0 && nonEmpty.every((r) => Boolean(r.bold));
                      const allItalic = nonEmpty.length > 0 && nonEmpty.every((r) => Boolean(r.italic));
                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const next = toggleTopicStyleFlag(node, 'bold');
                              onUpdateNode({ richTitle: next.richTitle });
                            }}
                            title={mw.formatBold}
                            className={`flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold transition ${
                              allBold
                                ? 'bg-oc-accent text-white'
                                : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                            }`}
                          >
                            B
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = toggleTopicStyleFlag(node, 'italic');
                              onUpdateNode({ richTitle: next.richTitle });
                            }}
                            title={mw.formatItalic}
                            className={`flex h-5 w-5 items-center justify-center rounded text-[11px] italic transition ${
                              allItalic
                                ? 'bg-oc-accent text-white'
                                : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                            }`}
                          >
                            I
                          </button>
                        </>
                      );
                    })()}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={node.title}
                  onChange={(e) => {
                    const nextTitle = e.target.value;
                    let nextRich: TopicNode['richTitle'] = undefined;
                    if (node.richTitle && node.richTitle.length === 1 && hasRichFormatting(node.richTitle) && nextTitle) {
                      nextRich = [{ ...node.richTitle[0], text: nextTitle }];
                    }
                    updateText({ title: nextTitle, richTitle: nextRich }, 'title');
                  }}
                  className="w-full resize-none rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 text-xs text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
              </section>

              {/* LaTeX Equation (XMind org.xmind.ui.mathJax compatible) */}
              {(() => {
                const eqValue = getNodeEquation(node);
                return (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-semibold text-oc-muted">
                        {mw.equation}
                      </label>
                      {eqValue && (
                        <button
                          type="button"
                          onClick={() => onUpdateNode(buildEquationPatch(node, ''))}
                          className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-rose-500"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          <span>{mw.equationClear}</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={2}
                      data-inspector-equation="true"
                      value={eqValue}
                      onChange={(e) =>
                        updateText(buildEquationPatch(node, e.target.value), 'equation')
                      }
                      placeholder={mw.equationPlaceholder}
                      className="w-full resize-y rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 font-mono text-[11px] text-oc-text outline-none placeholder:font-sans placeholder:text-oc-muted/65 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                    />
                    {eqValue && (
                      <div
                        data-inspector-equation-preview="true"
                        className="overflow-x-auto rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 text-oc-text [&_.katex-display]:!m-0"
                        dangerouslySetInnerHTML={{
                          __html: renderEquationHtml(eqValue, true),
                        }}
                      />
                    )}
                  </section>
                );
              })()}

              {/* Lossless Single Image */}
              <section>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.nodeImage}</span>
                  {uploading && <Loader2 className="h-3.5 w-3.5 animate-spin text-oc-accent" />}
                </div>
                {node.image?.assetHash && !getNodeEquation(node) ? (
                  <div className="space-y-2">
                    <div
                      onClick={() => onOpenImage(origUrl, node.image?.origName || node.title)}
                      className="group relative cursor-zoom-in overflow-hidden rounded-lg border border-oc-border bg-oc-bg"
                    >
                      <img
                        src={thumbUrl}
                        alt={node.image.origName || node.title}
                        className="max-h-36 w-full object-contain"
                      />
                      <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100">
                        <span className="flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                          <Maximize2 className="h-2.5 w-2.5" />
                          {mw.viewOriginal}
                        </span>
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={onUploadImage}
                        disabled={uploading}
                        className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 text-[11px] text-oc-text hover:bg-oc-elevated disabled:opacity-50"
                      >
                        <ImagePlus className="h-3 w-3" />
                        <span>{mw.replaceImage}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateNode({ image: undefined })}
                        className="flex items-center justify-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>{mw.removeImage}</span>
                      </button>
                    </div>
                    {/* Canvas Image Display Width Slider */}
                    {(() => {
                      const img = node.image!;
                      const rw = img.width || 320;
                      const rh = img.height || 200;
                      const defaultW = Math.max(
                        64,
                        Math.round(rw * Math.min(1, 280 / Math.max(1, rw), 180 / Math.max(1, rh)))
                      );
                      const currentW = img.displayWidth ?? defaultW;
                      return (
                        <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                          <div className="mb-1 flex items-center justify-between text-[10px]">
                            <span className="text-oc-muted">
                              {mw.imageSize}: <span className="font-medium tabular-nums text-oc-text">{currentW}px</span>
                            </span>
                            {img.displayWidth && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateNode({
                                    image: {
                                      ...img,
                                      displayWidth: undefined,
                                      displayHeight: undefined,
                                    },
                                  })
                                }
                                className="flex items-center gap-0.5 text-oc-muted hover:text-oc-accent"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                <span>{mw.resetImageSize}</span>
                              </button>
                            )}
                          </div>
                          <input
                            type="range"
                            min={64}
                            max={800}
                            step={8}
                            value={Math.max(64, Math.min(800, currentW))}
                            onChange={(e) => {
                              const nextW = Number(e.target.value);
                              const nextH = Math.max(40, Math.round((rh / Math.max(1, rw)) * nextW));
                              updateText(
                                {
                                  image: {
                                    ...img,
                                    displayWidth: nextW,
                                    displayHeight: nextH,
                                  },
                                },
                                'image-size'
                              );
                            }}
                            className="h-1.5 w-full cursor-pointer accent-[var(--oc-accent)]"
                          />
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onUploadImage}
                    disabled={uploading}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-oc-border bg-oc-bg py-3 text-xs text-oc-muted transition hover:border-oc-accent hover:text-oc-accent disabled:opacity-50"
                  >
                    <ImagePlus className="h-4 w-4" />
                    <span>{uploading ? mw.uploadingImage : mw.uploadImage}</span>
                  </button>
                )}
                <p className="mt-1.5 text-[10px] leading-relaxed text-oc-muted/85">
                  {mw.nodeImageHint}
                </p>
              </section>

              {/* XMind Markers (collapsed by default) */}
              <section className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                <button
                  type="button"
                  onClick={() => setMarkersOpen((v) => !v)}
                  aria-expanded={markersOpen}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-oc-muted">{mw.markers}</span>
                    {!markersOpen && node.markers && node.markers.length > 0 && (
                      <span className="flex items-center gap-0.5">
                        {node.markers.slice(0, 4).map((mid, idx) => (
                          <MarkerIcon key={`${mid}-${idx}`} markerId={mid} size={14} />
                        ))}
                        {node.markers.length > 4 && (
                          <span className="text-[10px] text-oc-muted">+{node.markers.length - 4}</span>
                        )}
                      </span>
                    )}
                  </span>
                  {markersOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-oc-muted" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-oc-muted" />
                  )}
                </button>

                {markersOpen && (
                  <div className="mt-2.5 space-y-2.5">
                    <div>
                      <span className="mb-1 block text-[10px] text-oc-muted">{mw.markerPriority}</span>
                      <div className="flex flex-wrap gap-1">
                        {PRIORITY_MARKERS.map((mid) => {
                          const active = node.markers?.includes(mid);
                          return (
                            <button
                              key={mid}
                              type="button"
                              onClick={() => toggleMarker(mid, 'priority-')}
                              className={`rounded-md p-1 transition ${
                                active
                                  ? 'bg-oc-accent/20 ring-1 ring-oc-accent'
                                  : 'hover:bg-oc-elevated'
                              }`}
                              title={mid}
                            >
                              <MarkerIcon markerId={mid} size={18} />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[10px] text-oc-muted">{mw.markerProgress}</span>
                      <div className="flex flex-wrap gap-1">
                        {PROGRESS_MARKERS.map((mid) => {
                          const active = node.markers?.includes(mid);
                          return (
                            <button
                              key={mid}
                              type="button"
                              onClick={() => toggleMarker(mid, 'task-')}
                              className={`rounded-md p-1 transition ${
                                active
                                  ? 'bg-oc-accent/20 ring-1 ring-oc-accent'
                                  : 'hover:bg-oc-elevated'
                              }`}
                              title={mid}
                            >
                              <MarkerIcon markerId={mid} size={18} />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[10px] text-oc-muted">{mw.markerStatus}</span>
                      <div className="flex flex-wrap gap-1">
                        {STATUS_MARKERS.map((mid) => {
                          const active = node.markers?.includes(mid);
                          return (
                            <button
                              key={mid}
                              type="button"
                              onClick={() => toggleMarker(mid)}
                              className={`rounded-md p-1 transition ${
                                active
                                  ? 'bg-oc-accent/20 ring-1 ring-oc-accent'
                                  : 'hover:bg-oc-elevated'
                              }`}
                              title={mid}
                            >
                              <MarkerIcon markerId={mid} size={18} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Labels */}
              <section>
                <span className="mb-1.5 block text-[11px] font-semibold text-oc-muted">
                  {mw.labels}
                </span>
                {node.labels && node.labels.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {node.labels.map((lbl) => (
                      <span
                        key={lbl}
                        className="inline-flex items-center gap-1 rounded-full border border-oc-border bg-oc-bg px-2 py-0.5 text-[11px] text-oc-text"
                      >
                        <span>{lbl}</span>
                        <button
                          type="button"
                          onClick={() => removeLabel(lbl)}
                          className="text-oc-muted hover:text-rose-500"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={labelDraft}
                  onChange={(e) => setLabelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addLabel();
                    }
                  }}
                  placeholder={mw.addLabelPlaceholder}
                  className="w-full rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 text-xs text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
              </section>

              {/* Hyperlink */}
              <section>
                <label className="mb-1.5 block text-[11px] font-semibold text-oc-muted">
                  {mw.href}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    value={node.href ?? ''}
                    onChange={(e) =>
                      updateText(
                        { href: e.target.value.trim() ? e.target.value : undefined },
                        'href'
                      )
                    }
                    placeholder={mw.hrefPlaceholder}
                    className="min-w-0 flex-1 rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 text-xs text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                  />
                  {node.href && (
                    <a
                      href={node.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-oc-border bg-oc-bg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-accent"
                      title={mw.openLink}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </section>

              {/* Notes */}
              <section>
                <label className="mb-1.5 block text-[11px] font-semibold text-oc-muted">
                  {mw.notes}
                </label>
                <textarea
                  rows={4}
                  value={node.notes ?? ''}
                  onChange={(e) =>
                    updateText({ notes: e.target.value ? e.target.value : undefined }, 'notes')
                  }
                  placeholder={mw.notesPlaceholder}
                  className="w-full resize-y rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 text-xs leading-relaxed text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
              </section>

              {/* Node Size (Font Size + Custom Width) */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.nodeSize}</span>
                  {(node.style?.fontSize || node.style?.width) && (
                    <button
                      type="button"
                      onClick={() => updateStyle({ fontSize: undefined, width: undefined })}
                      className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{mw.resetNodeSize}</span>
                    </button>
                  )}
                </div>

                {/* Font Size */}
                <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-oc-muted">{mw.fontSize}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-inspector-font-dec="true"
                        onClick={() =>
                          updateStyle({ fontSize: Math.max(11, Math.round(currentFontSize) - 1) })
                        }
                        className="flex h-5 w-5 items-center justify-center rounded border border-oc-border text-xs text-oc-text hover:bg-oc-elevated"
                      >
                        −
                      </button>
                      <span
                        data-inspector-font-value="true"
                        className="min-w-[34px] text-center font-medium tabular-nums text-oc-text"
                      >
                        {`${Math.round(currentFontSize)}px`}
                      </span>
                      <button
                        type="button"
                        data-inspector-font-inc="true"
                        onClick={() =>
                          updateStyle({ fontSize: Math.min(32, Math.round(currentFontSize) + 1) })
                        }
                        className="flex h-5 w-5 items-center justify-center rounded border border-oc-border text-xs text-oc-text hover:bg-oc-elevated"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={11}
                    max={32}
                    step={1}
                    value={Math.max(11, Math.min(32, Math.round(currentFontSize)))}
                    onChange={(e) =>
                      updateStyleCoalesced({ fontSize: Number(e.target.value) }, 'font-size')
                    }
                    className="h-1.5 w-full cursor-pointer accent-[var(--oc-accent)]"
                  />
                </div>

                {/* Node Custom Width */}
                <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                  <div className="mb-1 flex items-center justify-between text-[10px]">
                    <span className="text-oc-muted">
                      {mw.nodeWidth}:{' '}
                      <span
                        data-inspector-width-value="true"
                        className="font-medium tabular-nums text-oc-text"
                      >
                        {node.style?.width ? `${node.style.width}px` : mw.nodeWidthAuto}
                      </span>
                    </span>
                    {node.style?.width && (
                      <button
                        type="button"
                        onClick={() => updateStyle({ width: undefined })}
                        className="flex items-center gap-0.5 text-oc-muted hover:text-oc-accent"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        <span>{mw.nodeWidthAuto}</span>
                      </button>
                    )}
                  </div>
                  <input
                    type="range"
                    data-inspector-width-slider="true"
                    min={64}
                    max={640}
                    step={8}
                    value={Math.max(64, Math.min(640, node.style?.width ?? 180))}
                    onChange={(e) =>
                      updateStyleCoalesced({ width: Number(e.target.value) }, 'node-width')
                    }
                    className="h-1.5 w-full cursor-pointer accent-[var(--oc-accent)]"
                  />
                </div>

                {/* Text Alignment (Left / Center / Right) */}
                <div className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2">
                  <div className="mb-1.5 flex items-center justify-between text-[10px]">
                    <span className="text-oc-muted">{mw.textAlign}</span>
                    {node.style?.textAlign && (
                      <button
                        type="button"
                        onClick={() => updateStyle({ textAlign: undefined })}
                        className="flex items-center gap-0.5 text-oc-muted hover:text-oc-accent"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        <span>{mw.nodeWidthAuto}</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'left', label: mw.alignLeft, Icon: AlignLeft },
                        { id: 'center', label: mw.alignCenter, Icon: AlignCenter },
                        { id: 'right', label: mw.alignRight, Icon: AlignRight },
                      ] as const
                    ).map(({ id, label, Icon }) => {
                      const active = node.style?.textAlign === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          title={label}
                          data-inspector-align={id}
                          onClick={() => updateStyle({ textAlign: active ? undefined : id })}
                          className={`flex items-center justify-center rounded-md border py-1.5 transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/15 text-oc-accent'
                              : 'border-oc-border bg-oc-sidebar text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Branch Shape Override */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.branchShape}</span>
                  {node.style?.branchShape && (
                    <button
                      type="button"
                      onClick={() => updateStyle({ branchShape: undefined })}
                      className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{mw.resetBranchShape}</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {BRANCH_SHAPES.map((shape) => {
                    const active = node.style?.branchShape === shape;
                    return (
                      <button
                        key={shape}
                        type="button"
                        data-inspector-branch-shape={shape}
                        onClick={() =>
                          updateStyle({
                            branchShape: active ? undefined : shape,
                          })
                        }
                        title={getBranchShapeLabel(shape, mw)}
                        className={`flex h-9 items-center justify-center rounded-lg border transition ${
                          active
                            ? 'border-oc-accent bg-oc-accent/15 text-oc-accent ring-1 ring-oc-accent/40'
                            : 'border-oc-border bg-oc-bg text-oc-text hover:border-oc-accent/60 hover:bg-oc-elevated'
                        }`}
                      >
                        <BranchShapeIcon shape={shape} className="h-4 w-5" />
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Style Colors */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-oc-muted">{mw.colors}</span>
                  {(node.style?.fill || node.style?.color || node.style?.branchColor) && (
                    <button
                      type="button"
                      onClick={() =>
                        updateStyle({
                          fill: undefined,
                          color: undefined,
                          branchColor: undefined,
                        })
                      }
                      className="flex items-center gap-1 text-[10px] text-oc-muted hover:text-oc-accent"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{mw.resetColor}</span>
                    </button>
                  )}
                </div>

                <div>
                  <span className="mb-1 block text-[10px] text-oc-muted">{mw.fillColor}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {NODE_FILL_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() =>
                          updateStyle({ fill: node.style?.fill === hex ? undefined : hex })
                        }
                        style={{ backgroundColor: hex }}
                        className={`h-5 w-5 rounded-full border transition ${
                          node.style?.fill === hex
                            ? 'border-oc-accent ring-2 ring-oc-accent/40 scale-110'
                            : 'border-oc-border hover:scale-105'
                        }`}
                        title={hex}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-[10px] text-oc-muted">{mw.textColor}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {NODE_TEXT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() =>
                          updateStyle({ color: node.style?.color === hex ? undefined : hex })
                        }
                        style={{ backgroundColor: hex }}
                        className={`h-5 w-5 rounded-full border transition ${
                          node.style?.color === hex
                            ? 'border-oc-accent ring-2 ring-oc-accent/40 scale-110'
                            : 'border-oc-border hover:scale-105'
                        }`}
                        title={hex}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-[10px] text-oc-muted">{mw.branchColor}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {BRANCH_COLOR_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() =>
                          updateStyle({
                            branchColor: node.style?.branchColor === hex ? undefined : hex,
                          })
                        }
                        style={{ backgroundColor: hex }}
                        className={`h-5 w-5 rounded-full border transition ${
                          node.style?.branchColor === hex
                            ? 'border-oc-accent ring-2 ring-oc-accent/40 scale-110'
                            : 'border-oc-border hover:scale-105'
                        }`}
                        title={hex}
                      />
                    ))}
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
