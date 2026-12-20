import { dayKey, endOfDayMs, startOfDayMs, taskAnchorMs } from './dateUtils';
import type { TodoItem } from './types';

export const HOUR_HEIGHT = 56; // px per hour (14px per 15-minute slot)
export const SNAP_MINUTES = 15;
export const TOTAL_HOURS = 24;
export const GRID_HEIGHT = TOTAL_HOURS * HOUR_HEIGHT;

export interface CalendarOccurrence {
  key: string; // unique render key (item.id or item.id@YYYY-MM-DD for virtual recurrence)
  item: TodoItem;
  isVirtual: boolean;
  isAllDay: boolean;
  dayStartMs: number;
  startMs: number;
  endMs: number;
}

export interface PositionedOccurrence extends CalendarOccurrence {
  topPx: number;
  heightPx: number;
  col: number;
  colCount: number;
}

/**
 * Returns Monday 00:00:00 local time for the week containing `date`.
 */
export function startOfWeekMonday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const dow = d.getDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  return d;
}

/**
 * Returns the 7 Date objects (Monday..Sunday) for the week containing `anchorDate`.
 */
export function buildWeekDays(anchorDate: Date): Date[] {
  const mon = startOfWeekMonday(anchorDate);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);
    return d;
  });
}

/**
 * Returns a 42-cell (6x7) Monday-first month grid.
 */
export function buildMonthGridMonday(
  year: number,
  month: number
): Array<{ date: Date; inMonth: boolean }> {
  const firstOfMonth = new Date(year, month, 1);
  const dow = firstOfMonth.getDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? 6 : dow - 1; // Mon=0..Sun=6
  const days: Array<{ date: Date; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month, 1 - offset + i);
    days.push({ date: d, inMonth: d.getMonth() === month });
  }
  return days;
}

export function snapMinutes(mins: number): number {
  return Math.max(0, Math.min(24 * 60, Math.round(mins / SNAP_MINUTES) * SNAP_MINUTES));
}

export function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function formatTimeRange(startMs: number, endMs: number): string {
  const fmt = (ms: number) => {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return `${fmt(startMs)}–${fmt(endMs)}`;
}

export function formatWeekRangeTitle(days: Date[], locale: string): string {
  if (days.length === 0) return '';
  const first = days[0];
  const last = days[days.length - 1];
  const isZh = locale.startsWith('zh');
  if (isZh) {
    if (first.getFullYear() === last.getFullYear() && first.getMonth() === last.getMonth()) {
      return `${first.getFullYear()}年${first.getMonth() + 1}月`;
    }
    if (first.getFullYear() === last.getFullYear()) {
      return `${first.getFullYear()}年${first.getMonth() + 1}月 – ${last.getMonth() + 1}月`;
    }
    return `${first.getFullYear()}年${first.getMonth() + 1}月 – ${last.getFullYear()}年${last.getMonth() + 1}月`;
  }
  const fStr = first.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const lStr = last.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  return fStr === lStr ? fStr : `${fStr} – ${lStr}`;
}

function daysBetweenCalendar(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((ub - ua) / 86_400_000);
}

function matchesRecurrenceOnDay(rrule: string, baseDate: Date, targetDate: Date): boolean {
  const diff = daysBetweenCalendar(baseDate, targetDate);
  if (diff < 0) return false;
  if (diff === 0) return true;
  const upper = rrule.toUpperCase();
  if (upper.includes('FREQ=DAILY')) {
    return true;
  }
  if (upper.includes('FREQ=WEEKLY')) {
    return diff % 7 === 0;
  }
  if (upper.includes('FREQ=MONTHLY')) {
    const baseDom = baseDate.getDate();
    const targetLast = new Date(targetDate.getFullYear(), targetDate.getMonth() + 1, 0).getDate();
    const effectiveDom = Math.min(baseDom, targetLast);
    return targetDate.getDate() === effectiveDom;
  }
  return false;
}

/**
 * Expands todos (including simple FREQ=DAILY|WEEKLY|MONTHLY rrules) into concrete
 * occurrences for the provided list of calendar days.
 */
export function expandOccurrencesForDays(
  todos: TodoItem[],
  days: Date[]
): {
  allDayByDay: Map<string, CalendarOccurrence[]>;
  timedByDay: Map<string, CalendarOccurrence[]>;
} {
  const allDayByDay = new Map<string, CalendarOccurrence[]>();
  const timedByDay = new Map<string, CalendarOccurrence[]>();
  for (const d of days) {
    const k = dayKey(d);
    allDayByDay.set(k, []);
    timedByDay.set(k, []);
  }

  for (const item of todos) {
    const isTimed = Boolean(item.startAt);
    const anchor = taskAnchorMs(item);
    if (anchor === null) continue;
    const baseDate = new Date(anchor);
    const baseStartOfDay = startOfDayMs(baseDate);
    const baseDurationMs =
      isTimed && item.endAt && item.endAt > item.startAt!
        ? item.endAt - item.startAt!
        : 60 * 60 * 1000;
    const offsetFromMidnight = isTimed ? Math.max(0, item.startAt! - baseStartOfDay) : 0;

    for (const d of days) {
      const k = dayKey(d);
      const isBaseDay = daysBetweenCalendar(baseDate, d) === 0;
      const matches = isBaseDay
        ? true
        : Boolean(item.rrule && matchesRecurrenceOnDay(item.rrule, baseDate, d));
      if (!matches) continue;

      const dStart = startOfDayMs(d);
      const dEnd = endOfDayMs(d);
      const occStart = isTimed ? dStart + offsetFromMidnight : dStart;
      const occEnd = isTimed ? Math.min(dEnd, occStart + baseDurationMs) : dEnd;
      const occ: CalendarOccurrence = {
        key: isBaseDay ? item.id : `${item.id}@${k}`,
        item,
        isVirtual: !isBaseDay,
        isAllDay: !isTimed,
        dayStartMs: dStart,
        startMs: occStart,
        endMs: Math.max(occStart + 15 * 60 * 1000, occEnd),
      };
      if (isTimed) {
        timedByDay.get(k)?.push(occ);
      } else {
        allDayByDay.get(k)?.push(occ);
      }
    }
  }

  return { allDayByDay, timedByDay };
}

/**
 * macOS Calendar-style side-by-side column packer for overlapping timed events on a single day.
 */
export function layoutDayOccurrences(occs: CalendarOccurrence[]): PositionedOccurrence[] {
  if (occs.length === 0) return [];
  const sorted = [...occs].sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);

  // Group into connected overlap clusters
  const clusters: CalendarOccurrence[][] = [];
  let current: CalendarOccurrence[] = [];
  let clusterEnd = -1;

  for (const occ of sorted) {
    if (current.length === 0 || occ.startMs < clusterEnd) {
      current.push(occ);
      if (occ.endMs > clusterEnd) clusterEnd = occ.endMs;
    } else {
      clusters.push(current);
      current = [occ];
      clusterEnd = occ.endMs;
    }
  }
  if (current.length > 0) clusters.push(current);

  const positioned: PositionedOccurrence[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assigned: Array<{ occ: CalendarOccurrence; col: number }> = [];

    for (const occ of cluster) {
      let col = colEnds.findIndex((endMs) => endMs <= occ.startMs);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(occ.endMs);
      } else {
        colEnds[col] = occ.endMs;
      }
      assigned.push({ occ, col });
    }

    const colCount = Math.max(1, colEnds.length);
    for (const { occ, col } of assigned) {
      const startMins = Math.max(0, (occ.startMs - occ.dayStartMs) / 60_000);
      const endMins = Math.min(24 * 60, (occ.endMs - occ.dayStartMs) / 60_000);
      const topPx = (startMins / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(20, ((endMins - startMins) / 60) * HOUR_HEIGHT);
      positioned.push({
        ...occ,
        topPx,
        heightPx,
        col,
        colCount,
      });
    }
  }

  return positioned;
}
