import { HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';

export type CodeThemeId =
  | 'monokai'
  | 'dracula'
  | 'tokyo-night'
  | 'one-dark'
  | 'github-light';

export interface CodeThemeSpec {
  id: CodeThemeId;
  name: string;
  isDark: boolean;
  bg: string;
  gutterBg: string;
  gutterText: string;
  border: string;
  text: string;
  keyword: string;
  string: string;
  comment: string;
  number: string;
  func: string;
  type: string;
  badgeBg: string;
  badgeText: string;
  activeLine: string;
  selection: string;
}

export const CODE_THEMES: readonly CodeThemeSpec[] = [
  {
    id: 'monokai',
    name: 'Monokai',
    isDark: true,
    bg: '#272822',
    gutterBg: '#22231e',
    gutterText: '#75715e',
    border: 'rgba(255, 255, 255, 0.14)',
    text: '#f8f8f2',
    keyword: '#f92672',
    string: '#e6db74',
    comment: '#75715e',
    number: '#ae81ff',
    func: '#a6e22e',
    type: '#66d9ef',
    badgeBg: 'rgba(255, 255, 255, 0.09)',
    badgeText: '#cfcfc2',
    activeLine: 'rgba(255, 255, 255, 0.06)',
    selection: 'rgba(73, 72, 62, 0.85)',
  },
  {
    id: 'dracula',
    name: 'Dracula',
    isDark: true,
    bg: '#282a36',
    gutterBg: '#21222c',
    gutterText: '#6272a4',
    border: 'rgba(189, 147, 249, 0.25)',
    text: '#f8f8f2',
    keyword: '#ff79c6',
    string: '#f1fa8c',
    comment: '#6272a4',
    number: '#bd93f9',
    func: '#50fa7b',
    type: '#8be9fd',
    badgeBg: 'rgba(189, 147, 249, 0.14)',
    badgeText: '#d6acff',
    activeLine: 'rgba(68, 71, 90, 0.45)',
    selection: 'rgba(68, 71, 90, 0.85)',
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    isDark: true,
    bg: '#1a1b26',
    gutterBg: '#16161e',
    gutterText: '#565f89',
    border: 'rgba(122, 162, 247, 0.24)',
    text: '#c0caf5',
    keyword: '#bb9af7',
    string: '#9ece6a',
    comment: '#565f89',
    number: '#ff9e64',
    func: '#7aa2f7',
    type: '#2ac3de',
    badgeBg: 'rgba(122, 162, 247, 0.14)',
    badgeText: '#a9b1d6',
    activeLine: 'rgba(41, 46, 66, 0.55)',
    selection: 'rgba(51, 70, 124, 0.72)',
  },
  {
    id: 'one-dark',
    name: 'One Dark',
    isDark: true,
    bg: '#282c34',
    gutterBg: '#21252b',
    gutterText: '#5c6370',
    border: 'rgba(171, 178, 191, 0.2)',
    text: '#abb2bf',
    keyword: '#c678dd',
    string: '#98c379',
    comment: '#5c6370',
    number: '#d19a66',
    func: '#61afef',
    type: '#56b6c2',
    badgeBg: 'rgba(171, 178, 191, 0.12)',
    badgeText: '#c8ccd4',
    activeLine: 'rgba(255, 255, 255, 0.05)',
    selection: 'rgba(62, 68, 81, 0.85)',
  },
  {
    id: 'github-light',
    name: 'GitHub Light',
    isDark: false,
    bg: '#f6f8fa',
    gutterBg: '#eef1f4',
    gutterText: '#6e7781',
    border: 'rgba(31, 35, 40, 0.15)',
    text: '#1f2328',
    keyword: '#cf222e',
    string: '#0a3069',
    comment: '#6e7781',
    number: '#0550ae',
    func: '#8250df',
    type: '#0f766e',
    badgeBg: 'rgba(31, 35, 40, 0.07)',
    badgeText: '#57606a',
    activeLine: 'rgba(234, 238, 242, 0.65)',
    selection: 'rgba(9, 105, 218, 0.18)',
  },
] as const;

export function getCodeTheme(id: string | undefined): CodeThemeSpec {
  return CODE_THEMES.find((t) => t.id === id) ?? CODE_THEMES[0];
}

const highlightCache = new Map<CodeThemeId, HighlightStyle>();

export function getCodeMirrorHighlightStyle(theme: CodeThemeSpec): HighlightStyle {
  const cached = highlightCache.get(theme.id);
  if (cached) return cached;
  const style = HighlightStyle.define([
    { tag: [tags.comment, tags.meta], color: theme.comment, fontStyle: 'italic' },
    {
      tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword],
      color: theme.keyword,
      fontWeight: '600',
    },
    { tag: [tags.string, tags.special(tags.string)], color: theme.string },
    { tag: [tags.number, tags.bool, tags.atom], color: theme.number },
    { tag: [tags.function(tags.variableName), tags.labelName], color: theme.func },
    { tag: [tags.className, tags.typeName, tags.namespace], color: theme.type, fontStyle: 'italic' },
    { tag: [tags.propertyName, tags.attributeName], color: theme.func },
    { tag: [tags.operator, tags.punctuation], color: theme.text },
  ]);
  highlightCache.set(theme.id, style);
  return style;
}
