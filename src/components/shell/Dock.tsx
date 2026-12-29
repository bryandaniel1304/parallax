import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { tactile } from '../../audio/tactileSound';
import { Icon } from '../../design/icons';
import { VIEWS, type ViewKey } from '../../store/types';
import { useStore } from '../../store/useStore';

const ICONS: Record<ViewKey, ReactNode> = {
  horizon: <Icon.Horizon size={15} />,
  causal: <Icon.Causal size={15} />,
  multiverse: <Icon.Multiverse size={15} />,
  pulse: <Icon.Pulse size={15} />,
  stress: <Icon.Stress size={15} />,
};

/** Floating glass pill that switches the five workspaces (also keys 1–5). */
export function Dock({ compact = false }: { compact?: boolean }) {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  return (
    <nav aria-label="Workspaces" className="slab-raised flex items-center gap-0.5 rounded-full p-1">
      {VIEWS.map((v, i) => {
        const on = v.key === view;
        return (
          <button
            key={v.key}
            type="button"
            aria-current={on ? 'page' : undefined}
            title={`${v.label} (${i + 1})`}
            onClick={() => {
              if (!on) tactile.play('tick');
              setView(v.key);
            }}
            className={`relative flex items-center gap-2 rounded-full transition-colors ${compact ? 'h-11 w-12 justify-center' : 'h-10 px-3.5'} ${on ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}
          >
            {on && <motion.span layoutId={`dock-pill-${compact ? 'c' : 'w'}`} className="absolute inset-0 rounded-full bg-elev shadow-[var(--shadow-1)]" transition={{ type: 'spring', stiffness: 480, damping: 36 }} />}
            <span className={`relative ${on ? 'text-signal' : ''}`}>{ICONS[v.key]}</span>
            <span className={`relative text-[13px] font-medium ${compact ? 'sr-only' : 'hidden 2xl:inline'}`}>{v.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
