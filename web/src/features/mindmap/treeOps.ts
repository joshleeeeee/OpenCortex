import type { MindMapLayout, MindMapSheet, TopicNode, TopicTextRun } from './types';
import { getEffectiveRuns, hasRichFormatting, normalizeRuns } from './richText';

export function genId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
}

export function cloneTopic(node: TopicNode): TopicNode {
  return {
    ...node,
    richTitle: node.richTitle ? node.richTitle.map((r) => ({ ...r })) : undefined,
    labels: node.labels ? [...node.labels] : undefined,
    markers: node.markers ? [...node.markers] : undefined,
    image: node.image ? { ...node.image } : undefined,
    style: node.style ? { ...node.style } : undefined,
    children: node.children ? node.children.map(cloneTopic) : undefined,
  };
}

export function toggleTopicStyleFlag(
  node: TopicNode,
  flag: 'bold' | 'italic'
): TopicNode {
  const runs = getEffectiveRuns(node);
  const nonEmpty = runs.filter((r) => r.text.length > 0);
  const allSet = nonEmpty.length > 0 && nonEmpty.every((r) => Boolean(r[flag]));
  const nextVal = !allSet;
  const nextRuns: TopicTextRun[] = runs.map((r) => ({
    ...r,
    [flag]: nextVal ? true : undefined,
  }));
  const norm = normalizeRuns(nextRuns);
  return {
    ...node,
    richTitle: hasRichFormatting(norm) ? norm : undefined,
  };
}

export function cloneSheetWithNewIds(sheet: MindMapSheet, newTitle: string): MindMapSheet {
  const reId = (n: TopicNode): TopicNode => ({
    ...cloneTopic(n),
    id: genId(),
    children: n.children ? n.children.map(reId) : undefined,
  });
  return {
    ...sheet,
    id: genId(),
    title: newTitle,
    rootTopic: reId(sheet.rootTopic),
  };
}

export function createDefaultSheet(title: string, layout: MindMapLayout = 'logic-right'): MindMapSheet {
  return {
    id: genId(),
    title,
    layout,
    rootTopic: {
      id: genId(),
      title,
      children: [
        { id: genId(), title: 'Branch 1' },
        { id: genId(), title: 'Branch 2' },
      ],
    },
  };
}

export function findNode(root: TopicNode, id: string): TopicNode | null {
  if (root.id === id) return root;
  if (!root.children) return null;
  for (const child of root.children) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function findParent(
  root: TopicNode,
  targetId: string
): { parent: TopicNode; index: number } | null {
  if (!root.children) return null;
  for (let i = 0; i < root.children.length; i++) {
    const child = root.children[i];
    if (child.id === targetId) {
      return { parent: root, index: i };
    }
    const nested = findParent(child, targetId);
    if (nested) return nested;
  }
  return null;
}

export function isDescendant(root: TopicNode, ancestorId: string, candidateId: string): boolean {
  const anc = findNode(root, ancestorId);
  if (!anc) return false;
  if (anc.id === candidateId) return true;
  return findNode(anc, candidateId) !== null;
}

export function countDescendants(node: TopicNode): number {
  if (!node.children || node.children.length === 0) return 0;
  let total = 0;
  for (const c of node.children) {
    total += 1 + countDescendants(c);
  }
  return total;
}

export function collectNodes(root: TopicNode, out: TopicNode[] = []): TopicNode[] {
  out.push(root);
  if (root.children) {
    for (const c of root.children) {
      collectNodes(c, out);
    }
  }
  return out;
}

export function searchNodes(root: TopicNode, query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: string[] = [];
  const walk = (n: TopicNode) => {
    const inTitle = n.title.toLowerCase().includes(q);
    const inNotes = n.notes ? n.notes.toLowerCase().includes(q) : false;
    const inLabels = n.labels ? n.labels.some((l) => l.toLowerCase().includes(q)) : false;
    if (inTitle || inNotes || inLabels) {
      hits.push(n.id);
    }
    if (n.children) {
      for (const c of n.children) walk(c);
    }
  };
  walk(root);
  return hits;
}

export function updateNode(
  root: TopicNode,
  targetId: string,
  updater: (node: TopicNode) => TopicNode
): TopicNode {
  if (root.id === targetId) {
    return updater(root);
  }
  if (!root.children) return root;
  let changed = false;
  const nextChildren = root.children.map((c) => {
    const updated = updateNode(c, targetId, updater);
    if (updated !== c) changed = true;
    return updated;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

export function cloneSubtreeWithNewIds(node: TopicNode): TopicNode {
  const reId = (n: TopicNode, isSubtreeRoot: boolean): TopicNode => ({
    ...cloneTopic(n),
    id: genId(),
    side: isSubtreeRoot ? undefined : n.side,
    children: n.children ? n.children.map((c) => reId(c, false)) : undefined,
  });
  return reId(node, true);
}

export function addChildNode(
  root: TopicNode,
  parentId: string,
  title: string,
  side?: 'left' | 'right'
): { root: TopicNode; newNodeId: string } {
  const newNode: TopicNode = side ? { id: genId(), title, side } : { id: genId(), title };
  const nextRoot = updateNode(root, parentId, (parent) => ({
    ...parent,
    collapsed: false,
    children: [...(parent.children ?? []), newNode],
  }));
  return { root: nextRoot, newNodeId: newNode.id };
}

export function addSiblingNode(
  root: TopicNode,
  targetId: string,
  title: string
): { root: TopicNode; newNodeId: string } | null {
  if (root.id === targetId) return null;
  const info = findParent(root, targetId);
  if (!info) return null;
  const target = info.parent.children![info.index];
  const newNode: TopicNode = target.side
    ? { id: genId(), title, side: target.side }
    : { id: genId(), title };
  const nextRoot = updateNode(root, info.parent.id, (parent) => {
    const list = [...(parent.children ?? [])];
    list.splice(info.index + 1, 0, newNode);
    return { ...parent, children: list };
  });
  return { root: nextRoot, newNodeId: newNode.id };
}

export function addSiblingBeforeNode(
  root: TopicNode,
  targetId: string,
  title: string
): { root: TopicNode; newNodeId: string } | null {
  if (root.id === targetId) return null;
  const info = findParent(root, targetId);
  if (!info) return null;
  const target = info.parent.children![info.index];
  const newNode: TopicNode = target.side
    ? { id: genId(), title, side: target.side }
    : { id: genId(), title };
  const nextRoot = updateNode(root, info.parent.id, (parent) => {
    const list = [...(parent.children ?? [])];
    list.splice(info.index, 0, newNode);
    return { ...parent, children: list };
  });
  return { root: nextRoot, newNodeId: newNode.id };
}

export function wrapWithParentNode(
  root: TopicNode,
  targetId: string,
  title: string
): { root: TopicNode; newNodeId: string } | null {
  if (root.id === targetId) return null;
  const info = findParent(root, targetId);
  if (!info) return null;
  const target = info.parent.children![info.index];
  const wrappedChild: TopicNode = target.side ? { ...target, side: undefined } : target;
  const wrapper: TopicNode = {
    id: genId(),
    title,
    side: target.side,
    children: [wrappedChild],
  };
  const nextRoot = updateNode(root, info.parent.id, (parent) => {
    const list = [...(parent.children ?? [])];
    list.splice(info.index, 1, wrapper);
    return { ...parent, children: list };
  });
  return { root: nextRoot, newNodeId: wrapper.id };
}

export function moveSiblingStep(
  root: TopicNode,
  targetId: string,
  delta: -1 | 1,
  sameSideOnly = false
): TopicNode {
  if (root.id === targetId) return root;
  const info = findParent(root, targetId);
  if (!info) return root;
  const siblings = info.parent.children ?? [];
  const target = siblings[info.index];
  let swapIdx = -1;
  if (sameSideOnly && info.parent.id === root.id && target.side) {
    for (let i = info.index + delta; i >= 0 && i < siblings.length; i += delta) {
      if (siblings[i].side === target.side) {
        swapIdx = i;
        break;
      }
    }
  } else {
    const candidate = info.index + delta;
    if (candidate >= 0 && candidate < siblings.length) swapIdx = candidate;
  }
  if (swapIdx < 0) return root;
  return updateNode(root, info.parent.id, (parent) => {
    const list = [...(parent.children ?? [])];
    const tmp = list[info.index];
    list[info.index] = list[swapIdx];
    list[swapIdx] = tmp;
    return { ...parent, children: list };
  });
}

export function duplicateNode(
  root: TopicNode,
  targetId: string
): { root: TopicNode; newNodeId: string } | null {
  if (root.id === targetId) return null;
  const info = findParent(root, targetId);
  if (!info) return null;
  const target = info.parent.children![info.index];
  const copy = cloneSubtreeWithNewIds(target);
  if (target.side) copy.side = target.side;
  const nextRoot = updateNode(root, info.parent.id, (parent) => {
    const list = [...(parent.children ?? [])];
    list.splice(info.index + 1, 0, copy);
    return { ...parent, children: list };
  });
  return { root: nextRoot, newNodeId: copy.id };
}

export function insertSubtreeAsChild(
  root: TopicNode,
  parentId: string,
  subtree: TopicNode,
  side?: 'left' | 'right'
): { root: TopicNode; newNodeId: string } {
  const copy = cloneSubtreeWithNewIds(subtree);
  if (parentId === root.id && side) {
    copy.side = side;
  }
  const nextRoot = updateNode(root, parentId, (parent) => ({
    ...parent,
    collapsed: false,
    children: [...(parent.children ?? []), copy],
  }));
  return { root: nextRoot, newNodeId: copy.id };
}

export function updateNodes(
  root: TopicNode,
  targetIds: Set<string>,
  updater: (node: TopicNode) => TopicNode
): TopicNode {
  if (targetIds.size === 0) return root;
  const walk = (n: TopicNode): TopicNode => {
    let changed = false;
    let nextChildren = n.children;
    if (n.children) {
      nextChildren = n.children.map((c) => {
        const updated = walk(c);
        if (updated !== c) changed = true;
        return updated;
      });
    }
    const base = changed ? { ...n, children: nextChildren } : n;
    if (targetIds.has(n.id)) {
      return updater(base);
    }
    return base;
  };
  return walk(root);
}

export function deleteNodes(
  root: TopicNode,
  targetIds: Set<string>
): { root: TopicNode; nextSelectedId: string } | null {
  const filtered = new Set<string>();
  targetIds.forEach((id) => {
    if (id !== root.id) filtered.add(id);
  });
  if (filtered.size === 0) return null;

  // Determine fallback selection from the first removable target
  let nextSelectedId = root.id;
  for (const id of filtered) {
    const info = findParent(root, id);
    if (info) {
      const siblings = (info.parent.children ?? []).filter((c) => !filtered.has(c.id));
      nextSelectedId = siblings[0]?.id ?? info.parent.id;
      break;
    }
  }

  let removedAny = false;
  const walk = (n: TopicNode): TopicNode => {
    if (!n.children || n.children.length === 0) return n;
    let changed = false;
    const nextChildren: TopicNode[] = [];
    for (const c of n.children) {
      if (filtered.has(c.id)) {
        changed = true;
        removedAny = true;
        continue;
      }
      const walked = walk(c);
      if (walked !== c) changed = true;
      nextChildren.push(walked);
    }
    return changed ? { ...n, children: nextChildren } : n;
  };
  const nextRoot = walk(root);
  if (!removedAny) return null;
  if (!findNode(nextRoot, nextSelectedId)) nextSelectedId = nextRoot.id;
  return { root: nextRoot, nextSelectedId };
}

export function reparentNodes(
  root: TopicNode,
  dragIds: string[],
  newParentId: string,
  side?: 'left' | 'right'
): TopicNode {
  const idSet = new Set(dragIds.filter((id) => id !== root.id && id !== newParentId));
  if (idSet.size === 0) return root;

  // Keep only top-level IDs (drop any node whose ancestor is also in idSet)
  // and skip any node of which newParentId is a descendant.
  const topIds: string[] = [];
  for (const id of idSet) {
    if (isDescendant(root, id, newParentId)) continue;
    let hasSelectedAncestor = false;
    for (const other of idSet) {
      if (other !== id && isDescendant(root, other, id)) {
        hasSelectedAncestor = true;
        break;
      }
    }
    if (!hasSelectedAncestor) topIds.push(id);
  }
  if (topIds.length === 0) return root;

  let curRoot = root;
  const extracted: TopicNode[] = [];
  for (const id of topIds) {
    const res = removeNodeById(curRoot, id);
    if (res.removed) {
      const prepared: TopicNode =
        newParentId === root.id
          ? side
            ? { ...res.removed, side }
            : res.removed
          : res.removed.side
            ? { ...res.removed, side: undefined }
            : res.removed;
      extracted.push(prepared);
      curRoot = res.root;
    }
  }
  if (extracted.length === 0) return root;

  return updateNode(curRoot, newParentId, (parent) => ({
    ...parent,
    collapsed: false,
    children: [...(parent.children ?? []), ...extracted],
  }));
}

export function indentNodeInOutliner(root: TopicNode, targetId: string): TopicNode {
  if (root.id === targetId) return root;
  const info = findParent(root, targetId);
  if (!info || info.index === 0) return root;
  const prevSibling = info.parent.children![info.index - 1];
  return reparentNode(root, targetId, prevSibling.id);
}

export function outdentNodeInOutliner(root: TopicNode, targetId: string): TopicNode {
  if (root.id === targetId) return root;
  const info = findParent(root, targetId);
  if (!info || info.parent.id === root.id) return root;
  const grandInfo = findParent(root, info.parent.id);
  if (!grandInfo) return root;
  const parentSide = info.parent.side;
  const { root: stripped, removed } = removeNodeById(root, targetId);
  if (!removed) return root;
  const prepared: TopicNode =
    grandInfo.parent.id === root.id && parentSide
      ? { ...removed, side: parentSide }
      : { ...removed, side: undefined };
  return updateNode(stripped, grandInfo.parent.id, (grand) => {
    const list = [...(grand.children ?? [])];
    list.splice(grandInfo.index + 1, 0, prepared);
    return { ...grand, children: list };
  });
}

export function pinMindMapSides(root: TopicNode): TopicNode {
  if (!root.children || root.children.length === 0) return root;
  const half = Math.ceil(root.children.length / 2);
  let changed = false;
  const nextChildren = root.children.map((c, idx) => {
    if (c.side === 'left' || c.side === 'right') return c;
    changed = true;
    return { ...c, side: (idx < half ? 'right' : 'left') as 'left' | 'right' };
  });
  return changed ? { ...root, children: nextChildren } : root;
}

export function pickBalancedSide(root: TopicNode): 'left' | 'right' {
  const children = root.children ?? [];
  const half = Math.ceil(children.length / 2);
  let rightCount = 0;
  let leftCount = 0;
  children.forEach((c, idx) => {
    const s = c.side === 'left' || c.side === 'right' ? c.side : idx < half ? 'right' : 'left';
    if (s === 'right') rightCount++;
    else leftCount++;
  });
  return rightCount <= leftCount ? 'right' : 'left';
}

export function deleteNode(
  root: TopicNode,
  targetId: string
): { root: TopicNode; nextSelectedId: string } | null {
  if (root.id === targetId) return null;
  const info = findParent(root, targetId);
  if (!info) return null;
  const siblings = info.parent.children ?? [];
  let nextSelectedId = info.parent.id;
  if (siblings.length > 1) {
    const neighbor = siblings[info.index + 1] ?? siblings[info.index - 1];
    if (neighbor) nextSelectedId = neighbor.id;
  }
  const nextRoot = updateNode(root, info.parent.id, (parent) => ({
    ...parent,
    children: (parent.children ?? []).filter((c) => c.id !== targetId),
  }));
  return { root: nextRoot, nextSelectedId };
}

export function toggleCollapse(root: TopicNode, targetId: string): TopicNode {
  return updateNode(root, targetId, (n) => {
    if (!n.children || n.children.length === 0) return n;
    return { ...n, collapsed: !n.collapsed };
  });
}

export function expandAncestors(root: TopicNode, targetId: string): TopicNode {
  const pathIds = new Set<string>();
  const walk = (n: TopicNode): boolean => {
    if (n.id === targetId) return true;
    if (!n.children) return false;
    for (const c of n.children) {
      if (walk(c)) {
        pathIds.add(n.id);
        return true;
      }
    }
    return false;
  };
  if (!walk(root) || pathIds.size === 0) return root;
  const apply = (n: TopicNode): TopicNode => {
    const nextChildren = n.children?.map(apply);
    if (pathIds.has(n.id) && n.collapsed) {
      return { ...n, collapsed: false, children: nextChildren };
    }
    return nextChildren ? { ...n, children: nextChildren } : n;
  };
  return apply(root);
}

export function setAllCollapsed(root: TopicNode, collapsed: boolean): TopicNode {
  const walk = (n: TopicNode, isRoot: boolean): TopicNode => {
    if (!n.children || n.children.length === 0) return n;
    return {
      ...n,
      collapsed: isRoot ? false : collapsed,
      children: n.children.map((c) => walk(c, false)),
    };
  };
  return walk(root, true);
}

function removeNodeById(root: TopicNode, targetId: string): { root: TopicNode; removed: TopicNode | null } {
  if (!root.children) return { root, removed: null };
  const idx = root.children.findIndex((c) => c.id === targetId);
  if (idx >= 0) {
    const removed = root.children[idx];
    const nextChildren = root.children.filter((_, i) => i !== idx);
    return { root: { ...root, children: nextChildren }, removed };
  }
  let removed: TopicNode | null = null;
  const nextChildren = root.children.map((c) => {
    if (removed) return c;
    const res = removeNodeById(c, targetId);
    if (res.removed) {
      removed = res.removed;
      return res.root;
    }
    return c;
  });
  return { root: removed ? { ...root, children: nextChildren } : root, removed };
}

export function reparentNode(
  root: TopicNode,
  dragId: string,
  newParentId: string,
  insertIndex?: number,
  side?: 'left' | 'right'
): TopicNode {
  if (dragId === root.id || dragId === newParentId) return root;
  if (isDescendant(root, dragId, newParentId)) return root;

  const { root: stripped, removed } = removeNodeById(root, dragId);
  if (!removed) return root;

  const prepared: TopicNode =
    newParentId === root.id
      ? side
        ? { ...removed, side }
        : removed
      : removed.side
        ? { ...removed, side: undefined }
        : removed;

  return updateNode(stripped, newParentId, (parent) => {
    const list = [...(parent.children ?? [])];
    const clampedIdx =
      insertIndex === undefined
        ? list.length
        : Math.max(0, Math.min(list.length, insertIndex));
    list.splice(clampedIdx, 0, prepared);
    return { ...parent, collapsed: false, children: list };
  });
}

export function moveSiblingRelative(
  root: TopicNode,
  dragId: string,
  targetSiblingId: string,
  position: 'before' | 'after'
): TopicNode {
  if (dragId === root.id || targetSiblingId === root.id || dragId === targetSiblingId) {
    return root;
  }
  if (isDescendant(root, dragId, targetSiblingId)) return root;

  const targetInfoBefore = findParent(root, targetSiblingId);
  if (!targetInfoBefore) return root;
  const targetSide = targetInfoBefore.parent.children?.[targetInfoBefore.index]?.side;

  const { root: stripped, removed } = removeNodeById(root, dragId);
  if (!removed) return root;

  const targetInfoAfter = findParent(stripped, targetSiblingId);
  if (!targetInfoAfter) return root;

  const prepared: TopicNode =
    targetInfoAfter.parent.id === root.id && targetSide
      ? { ...removed, side: targetSide }
      : { ...removed, side: undefined };

  const insertIdx = position === 'before' ? targetInfoAfter.index : targetInfoAfter.index + 1;
  return updateNode(stripped, targetInfoAfter.parent.id, (parent) => {
    const list = [...(parent.children ?? [])];
    list.splice(insertIdx, 0, prepared);
    return { ...parent, children: list };
  });
}

export function exportSheetToMarkdown(sheet: MindMapSheet): string {
  const lines: string[] = [];
  const walk = (n: TopicNode, depth: number) => {
    if (depth === 0) {
      lines.push(`# ${n.title}`);
      if (n.notes) lines.push('', n.notes);
      lines.push('');
    } else {
      const indent = '  '.repeat(depth - 1);
      const tags = n.labels && n.labels.length > 0 ? ` \`${n.labels.join('` `')}\`` : '';
      const link = n.href ? ` ([link](${n.href}))` : '';
      lines.push(`${indent}- ${n.title}${tags}${link}`);
      if (n.notes) {
        for (const nl of n.notes.split('\n')) {
          lines.push(`${indent}  > ${nl}`);
        }
      }
    }
    if (n.children) {
      for (const c of n.children) walk(c, depth + 1);
    }
  };
  walk(sheet.rootTopic, 0);
  return lines.join('\n').trim() + '\n';
}
