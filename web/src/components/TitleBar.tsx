import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import {
  isDesktopApp,
  windowClose,
  windowIsMaximised,
  windowMinimise,
  windowToggleMaximise,
} from '../services/desktop';

export function TitleBar() {
  // Only Windows uses a frameless Wails window.
  const desktop = isDesktopApp() && navigator.platform.startsWith('Win');
  const [maximised, setMaximised] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const sync = () => {
      void windowIsMaximised()
        .then((val) => {
          if (active) setMaximised(val);
        })
        .catch(() => {});
    };
    sync();
    window.addEventListener('resize', sync);
    return () => {
      active = false;
      window.removeEventListener('resize', sync);
    };
  }, [desktop]);

  if (!desktop) return null;

  const handleToggleMax = () => {
    void windowToggleMaximise()
      .then((val) => setMaximised(val))
      .catch(() => {});
  };

  return (
    <div
      style={{ ['--wails-draggable' as string]: 'drag' }}
      onDoubleClick={handleToggleMax}
      className="flex h-8 shrink-0 select-none items-center justify-between border-b border-oc-border/70 bg-oc-rail pl-3 text-oc-text"
    >
      <div className="flex items-center gap-2">
        <img
          src="/appicon.png"
          alt="OpenCortex"
          className="h-[18px] w-[18px] shrink-0 rounded-[4px] object-contain"
          draggable={false}
        />
        <span className="text-xs font-medium tracking-tight text-oc-muted">OpenCortex</span>
      </div>

      <div
        style={{ ['--wails-draggable' as string]: 'no-drag' }}
        className="flex h-full items-stretch"
      >
        <button
          type="button"
          onClick={() => void windowMinimise()}
          aria-label="Minimize"
          className="flex w-11 items-center justify-center text-oc-muted transition-colors hover:bg-oc-elevated hover:text-oc-text"
        >
          <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          onClick={handleToggleMax}
          aria-label={maximised ? 'Restore' : 'Maximize'}
          className="flex w-11 items-center justify-center text-oc-muted transition-colors hover:bg-oc-elevated hover:text-oc-text"
        >
          {maximised ? (
            <Copy className="h-3 w-3 rotate-180" strokeWidth={1.75} />
          ) : (
            <Square className="h-3 w-3" strokeWidth={1.75} />
          )}
        </button>
        <button
          type="button"
          onClick={() => void windowClose()}
          aria-label="Close"
          className="flex w-11 items-center justify-center text-oc-muted transition-colors hover:bg-rose-500 hover:text-white"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}
