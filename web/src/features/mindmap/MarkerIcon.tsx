const PRIORITY_COLORS: Record<string, string> = {
  'priority-1': '#ef4444',
  'priority-2': '#f97316',
  'priority-3': '#eab308',
  'priority-4': '#3b82f6',
  'priority-5': '#8b5cf6',
  'priority-6': '#06b6d4',
  'priority-7': '#10b981',
  'priority-8': '#64748b',
  'priority-9': '#94a3b8',
};

const PROGRESS_FRACTION: Record<string, number> = {
  'task-start': 0,
  'task-oct': 0.125,
  'task-quarter': 0.25,
  'task-3oct': 0.375,
  'task-half': 0.5,
  'task-5oct': 0.625,
  'task-3quar': 0.75,
  'task-7oct': 0.875,
  'task-done': 1,
};

function piePath(cx: number, cy: number, r: number, frac: number): string {
  const angle = frac * Math.PI * 2 - Math.PI / 2;
  const x = cx + r * Math.cos(angle);
  const y = cy + r * Math.sin(angle);
  const large = frac > 0.5 ? 1 : 0;
  return `M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${x} ${y} Z`;
}

/**
 * Renders a crisp 16×16 SVG badge for an XMind markerId.
 * Works identically both inside HTML UI (Inspector) and inside `<svg>` canvas nodes.
 */
export function MarkerIcon({ markerId, size = 16 }: { markerId: string; size?: number }) {
  if (markerId.startsWith('priority-')) {
    const num = markerId.slice('priority-'.length);
    const bg = PRIORITY_COLORS[markerId] ?? '#64748b';
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
        <circle cx="8" cy="8" r="7" fill={bg} />
        <text
          x="8"
          y="11.3"
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="700"
          fill="#ffffff"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {num}
        </text>
      </svg>
    );
  }

  if (markerId in PROGRESS_FRACTION) {
    const frac = PROGRESS_FRACTION[markerId];
    if (frac === 1) {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="7" fill="#22c55e" />
          <path
            d="M4.6 8.2L7 10.6L11.6 5.6"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    }
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="#38bdf8" strokeWidth="1.6" />
        {frac > 0 && <path d={piePath(8, 8, 5, frac)} fill="#38bdf8" />}
      </svg>
    );
  }

  switch (markerId) {
    case 'star-red':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <path
            d="M8 1.5l1.9 4 4.4.5-3.3 3 .9 4.4L8 11.2 4.1 13.4l.9-4.4-3.3-3 4.4-.5z"
            fill="#f59e0b"
          />
        </svg>
      );
    case 'flag-red':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <path d="M3.5 2v12" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M4 2.5h8.2l-1.9 3 1.9 3H4z" fill="#ef4444" />
        </svg>
      );
    case 'symbol-right':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="7" fill="#10b981" />
          <path
            d="M4.6 8.2L7 10.6L11.6 5.6"
            fill="none"
            stroke="#fff"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'symbol-wrong':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="7" fill="#ef4444" />
          <path
            d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6"
            stroke="#fff"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'symbol-question':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="7" fill="#a855f7" />
          <text x="8" y="11.4" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
            ?
          </text>
        </svg>
      );
    case 'symbol-exclam':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="7" fill="#f97316" />
          <text x="8" y="11.4" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#fff">
            !
          </text>
        </svg>
      );
    case 'symbol-info':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="7" fill="#3b82f6" />
          <text x="8" y="11.3" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
            i
          </text>
        </svg>
      );
    case 'c_symbol_like':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <path
            d="M8 13.6s-5.5-3.2-5.5-7a3 3 0 0 1 5.5-1.7A3 3 0 0 1 13.5 6.6c0 3.8-5.5 7-5.5 7z"
            fill="#f43f5e"
          />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" aria-label={markerId}>
          <circle cx="8" cy="8" r="6" fill="#64748b" />
          <circle cx="8" cy="8" r="2.2" fill="#ffffff" />
        </svg>
      );
  }
}
