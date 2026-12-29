import { AnimatePresence, motion } from 'framer-motion';
import { Icon } from '../../design/icons';
import { useStore } from '../../store/useStore';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(360px,calc(100vw-2rem))] flex-col items-end gap-2" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 16, transition: { duration: 0.14 } }}
            transition={{ type: 'spring', stiffness: 520, damping: 38 }}
            className="slab-raised pointer-events-auto flex max-w-full items-center gap-3 rounded-xl py-2 pl-3 pr-1.5 text-[13px]"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: t.tone === 'good' ? 'var(--emerald)' : t.tone === 'bad' ? 'var(--crimson)' : 'var(--ink-3)' }} />
            <span className="min-w-0 flex-1 text-ink">{t.text}</span>
            {t.action && (
              <button
                type="button"
                className="h-8 shrink-0 rounded-md px-2.5 text-[12.5px] font-medium text-signal hover:bg-[var(--line)]"
                onClick={() => {
                  t.action?.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button type="button" aria-label="Dismiss" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-3 hover:text-ink" onClick={() => dismiss(t.id)}>
              <Icon.Close size={13} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
