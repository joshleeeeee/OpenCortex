import type { Messages } from '../../i18n/zh';
import type { BranchShape } from './types';

export function getBranchShapeLabel(
  shape: BranchShape,
  mw: Messages['mindmapWorkspace']
): string {
  switch (shape) {
    case 'rounded-elbow':
      return mw.branchShapeRoundedElbow;
    case 'elbow':
      return mw.branchShapeElbow;
    case 'straight':
      return mw.branchShapeStraight;
    case 'arc':
      return mw.branchShapeArc;
    case 'bight':
      return mw.branchShapeBight;
    case 'folded':
      return mw.branchShapeFolded;
    case 'curve':
      return mw.branchShapeCurve;
    case 'tapered':
      return mw.branchShapeTapered;
  }
}

/**
 * XMind-style 2-branch forked SVG preview icon (horizontal stem branching up and down).
 */
export function BranchShapeIcon({
  shape,
  className = 'h-4 w-5',
}: {
  shape: BranchShape;
  className?: string;
}) {
  return (
    <svg viewBox="0 0 24 18" fill="none" className={className} aria-hidden="true">
      {shape === 'rounded-elbow' && (
        <path
          d="M2 9 L9 9 M9 9 L9 5 Q9 2.5 11.5 2.5 L21 2.5 M9 9 L9 13 Q9 15.5 11.5 15.5 L21 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {shape === 'elbow' && (
        <path
          d="M2 9 L9 9 M9 2.5 L9 15.5 M9 2.5 L21 2.5 M9 15.5 L21 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="miter"
        />
      )}
      {shape === 'straight' && (
        <path
          d="M2 9 L9 9 L20.5 2.5 M9 9 L20.5 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {shape === 'arc' && (
        <path
          d="M2 9 L9 9 C9 4.5, 12.5 2.5, 21 2.5 M9 9 C9 13.5, 12.5 15.5, 21 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      )}
      {shape === 'bight' && (
        <path
          d="M2 9 L6 9 Q9.5 9 9.5 6 L9.5 5 Q9.5 2.5 12.5 2.5 L21 2.5 M6 9 Q9.5 9 9.5 12 L9.5 13 Q9.5 15.5 12.5 15.5 L21 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {shape === 'folded' && (
        <path
          d="M2 9 L8.5 9 L14.5 2.5 L21 2.5 M8.5 9 L14.5 15.5 L21 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {shape === 'curve' && (
        <path
          d="M2 9 L6 9 C11.5 9, 12.5 2.5, 21 2.5 M6 9 C11.5 9, 12.5 15.5, 21 15.5"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      )}
      {shape === 'tapered' && (
        <>
          <path
            d="M2 7.4 C10 7.4, 12 2.0, 21 2.1 L21 3.1 C12 3.8, 10 9.6, 2 9.6 Z"
            fill="currentColor"
          />
          <path
            d="M2 8.4 C10 8.4, 12 14.2, 21 14.9 L21 15.9 C12 16.0, 10 10.6, 2 10.6 Z"
            fill="currentColor"
          />
        </>
      )}
    </svg>
  );
}
