import { useAppStore } from '../stores/useAppStore';

interface AppLogoProps {
  className?: string;
  title?: string;
}

/**
 * Renders the OpenCortex app icon with automatic light/dark polarity adaptation:
 * - Dark themes: original brushed-silver mark on dark obsidian squircle
 * - Light themes: pearl-light squircle with dark titanium mark so it blends naturally
 */
export function AppLogo({ className = 'h-10 w-10 rounded-xl', title }: AppLogoProps) {
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const isLight = resolvedTheme === 'light';

  return (
    <img
      src="/appicon.png"
      alt="OpenCortex"
      title={title}
      draggable={false}
      style={
        isLight
          ? {
              filter: 'invert(0.93) contrast(1.08) saturate(0.85)',
            }
          : undefined
      }
      className={`object-contain transition-[filter] duration-150 ${
        isLight ? 'ring-1 ring-oc-border/70 shadow-sm' : 'shadow-sm'
      } ${className}`}
    />
  );
}
