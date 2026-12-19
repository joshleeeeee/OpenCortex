export type MindMapLayout = 'logic-right' | 'mindmap' | 'org-down';

export type BranchShape =
  | 'rounded-elbow'
  | 'elbow'
  | 'straight'
  | 'arc'
  | 'bight'
  | 'folded'
  | 'curve'
  | 'tapered';

export const BRANCH_SHAPES: readonly BranchShape[] = [
  'rounded-elbow',
  'elbow',
  'straight',
  'arc',
  'bight',
  'folded',
  'curve',
  'tapered',
] as const;

export interface TopicImage {
  assetHash: string;
  width?: number;
  height?: number;
  displayWidth?: number;
  displayHeight?: number;
  origName?: string;
}

export interface TopicStyle {
  fill?: string;
  color?: string;
  branchColor?: string;
  fontSize?: number;
  width?: number;
  branchShape?: BranchShape;
  textAlign?: 'left' | 'center' | 'right';
}

export interface TopicTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
}

export interface TopicNode {
  id: string;
  title: string;
  richTitle?: TopicTextRun[];
  equation?: string;
  side?: 'left' | 'right';
  notes?: string;
  labels?: string[];
  href?: string;
  markers?: string[];
  image?: TopicImage;
  style?: TopicStyle;
  collapsed?: boolean;
  children?: TopicNode[];
  xmindRaw?: Record<string, unknown>;
}

export type SheetThemePresetId =
  | 'follow-app'
  | 'xmind-native'
  | 'business-blue'
  | 'rainbow-cream'
  | 'minimal-ink'
  | 'forest-paper'
  | 'midnight-neon'
  | 'oled-mono';

export type SheetNodeStyleMode = 'auto' | 'boxed' | 'borderless';

export interface SheetTheme {
  preset?: SheetThemePresetId;
  canvasBg?: string;
  rootFill?: string;
  lineColor?: string;
  showGrid?: boolean;
  nodeStyle?: SheetNodeStyleMode;
  palette?: string[];
}

export interface MindMapSheet {
  id: string;
  title: string;
  layout: MindMapLayout;
  branchShape?: BranchShape;
  rainbowBranches?: boolean;
  theme?: SheetTheme;
  rootTopic: TopicNode;
  xmindRaw?: Record<string, unknown>;
}

export interface MindMapDoc {
  version: number;
  activeSheetId?: string;
  sheets: MindMapSheet[];
}

export interface MindMapTreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  mtime: number;
  size?: number;
  children?: MindMapTreeNode[];
}

export interface MindMapFileResponse {
  path: string;
  name: string;
  doc: MindMapDoc;
  mtime: number;
  size: number;
}

export interface ImportXMindResponse extends MindMapFileResponse {
  importedAssets: number;
}

export const PRIORITY_MARKERS = [
  'priority-1',
  'priority-2',
  'priority-3',
  'priority-4',
  'priority-5',
  'priority-6',
  'priority-7',
  'priority-8',
  'priority-9',
] as const;

export const PROGRESS_MARKERS = [
  'task-start',
  'task-oct',
  'task-quarter',
  'task-3oct',
  'task-half',
  'task-5oct',
  'task-3quar',
  'task-7oct',
  'task-done',
] as const;

export const STATUS_MARKERS = [
  'star-red',
  'flag-red',
  'symbol-right',
  'symbol-wrong',
  'symbol-question',
  'symbol-exclam',
  'symbol-info',
  'c_symbol_like',
] as const;

export const NODE_FILL_SWATCHES = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#1e293b',
  '#ffffff',
] as const;

export const NODE_TEXT_SWATCHES = [
  '#ffffff',
  '#f4f4f5',
  '#0f172a',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#38bdf8',
  '#a78bfa',
] as const;

export const BRANCH_COLOR_SWATCHES = [
  '#38bdf8',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#94a3b8',
] as const;
