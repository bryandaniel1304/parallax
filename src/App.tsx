import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { useEffect, type ComponentType } from 'react';
import { tactile } from './audio/tactileSound';
import { DecisionModal } from './components/DecisionModal';
import { Report } from './components/Report';
import { CommandPalette } from './components/shell/CommandPalette';
import { Dock } from './components/shell/Dock';
import { Header } from './components/shell/Header';
import { Toasts } from './components/shell/Toasts';
import { isTyping } from './store/hooks';
import { VIEWS, type ViewKey } from './store/types';
import { useSimulationDriver } from './store/useSim';
import { useStore } from './store/useStore';
import { CausalView } from './views/CausalView';
import { HorizonView } from './views/HorizonView';
import { MultiverseView } from './views/MultiverseView';
import { PulseView } from './views/PulseView';
import { StressView } from './views/StressView';

const VIEW_COMPONENTS: Record<ViewKey, ComponentType> = {
  horizon: HorizonView,
  causal: CausalView,
  multiverse: MultiverseView,
  pulse: PulseView,
  stress: StressView,
};

function useGlobalHotkeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'k') {
        e.preventDefault();
        s.openPalette(!s.paletteOpen);
        return;
      }
      if (mod && k === 'j') {
        e.preventDefault();
        s.openDecision(!s.decisionOpen);
        return;
      }
      const typing = isTyping(document.activeElement);
      if (mod && k === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && k === 'y' && !typing) {
        e.preventDefault();
        s.redo();
        return;
      }
      if (mod || e.altKey || typing || s.paletteOpen || s.decisionOpen || s.reportOpen) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= VIEWS.length) {
        const v = VIEWS[n - 1].key;
        if (v !== s.view) tactile.play('tick');
        s.setView(v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const theme = useStore((s) => s.theme);
  const muted = useStore((s) => s.muted);
  const init = useStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'obsidian' ? '#09090b' : '#f4f3ef');
  }, [theme]);
  useEffect(() => {
    tactile.setMuted(muted);
  }, [muted]);

  useSimulationDriver();
  useGlobalHotkeys();

  const View = VIEW_COMPONENTS[view];

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-elev focus:px-3 focus:py-2">
          Skip to workspace
        </a>
        <Header />
        <main id="main" className="relative min-h-0 flex-1 pb-[76px] lg:pb-0">
          {ready ? (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={view} className="h-full" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}>
                <View />
              </motion.div>
            </AnimatePresence>
          ) : (
            <div className="flex h-full items-center justify-center text-[12.5px] text-ink-3">Opening your workspace…</div>
          )}
        </main>
        <div className="no-print pointer-events-none fixed inset-x-0 bottom-3 z-30 flex justify-center lg:hidden">
          <div className="pointer-events-auto">
          <Dock compact />
          </div>
        </div>
      </div>
      <CommandPalette />
      <DecisionModal />
      <Report />
      <Toasts />
    </MotionConfig>
  );
}
