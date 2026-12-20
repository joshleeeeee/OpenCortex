export function startOfDayMs(date: Date = new Date()): number {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  return d.getTime();
}

export function endOfDayMs(date: Date = new Date()): number {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
  return d.getTime();
}

export function isSameDayMs(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

export function isTodayMs(ms: number): boolean {
  return isSameDayMs(ms, Date.now());
}

export function isOverdueMs(ms: number): boolean {
  return ms < startOfDayMs();
}

export function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(ms: number, locale: string): string {
  const d = new Date(ms);
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (isSameDayMs(ms, now.getTime())) {
    return locale.startsWith('zh') ? '今天' : 'Today';
  }
  if (isSameDayMs(ms, tomorrow.getTime())) {
    return locale.startsWith('zh') ? '明天' : 'Tomorrow';
  }
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  if (d.getFullYear() === now.getFullYear()) {
    return `${mm}/${dd}`;
  }
  return `${d.getFullYear()}/${mm}/${dd}`;
}

export function formatMonthTitle(year: number, month: number, locale: string): string {
  const d = new Date(year, month, 1);
  return d.toLocaleDateString(locale.startsWith('zh') ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: 'long',
  });
}

export function toDatetimeLocalValue(ms?: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

export function fromDatetimeLocalValue(raw: string): number | null {
  if (!raw.trim()) return null;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export function buildMonthGrid(year: number, month: number): Array<{ date: Date; inMonth: boolean }> {
  const firstOfMonth = new Date(year, month, 1);
  const startOffset = firstOfMonth.getDay(); // 0=Sun..6=Sat
  const days: Array<{ date: Date; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month, 1 - startOffset + i);
    days.push({ date: d, inMonth: d.getMonth() === month });
  }
  return days;
}

export function taskAnchorMs(item: { dueAt?: number | null; startAt?: number | null }): number | null {
  return item.startAt ?? item.dueAt ?? null;
}
