import { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';

export interface ThemeColors {
  base: string;
  elev: string;
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  signal: string;
  amber: string;
  emerald: string;
  crimson: string;
}

function read(): ThemeColors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, fb: string) => cs.getPropertyValue(n).trim() || fb;
  return {
    base: v('--base', '#09090b'),
    elev: v('--elev', '#111114'),
    ink: v('--ink', '#ededef'),
    ink2: v('--ink-2', '#a1a1aa'),
    ink3: v('--ink-3', '#7c7c86'),
    line: v('--line-strong', 'rgba(255,255,255,0.13)'),
    signal: v('--signal', '#3ee6f2'),
    amber: v('--amber', '#ff9f1c'),
    emerald: v('--emerald', '#34d399'),
    crimson: v('--crimson', '#ff4d5e'),
  };
}

/** Resolved theme colours for canvases (WebGL / SVG) that cannot read CSS variables directly. */
export function useThemeColors(): ThemeColors {
  const theme = useStore((s) => s.theme);
  const [c, setC] = useState<ThemeColors>(() => read());
  useEffect(() => {
    // Wait a frame so the data-theme attribute has been applied.
    const id = requestAnimationFrame(() => setC(read()));
    return () => cancelAnimationFrame(id);
  }, [theme]);
  return c;
}
