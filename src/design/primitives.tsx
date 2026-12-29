import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import { useRef, type ButtonHTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { tactile } from '../audio/tactileSound';

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="fig inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-line-strong px-1 text-[10.5px] leading-none text-ink-2">{children}</kbd>;
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'plain' | 'primary' | 'danger' | 'ghost'; size?: 'sm' | 'md' };

export function Button({ tone = 'plain', size = 'md', className = '', onClick, children, ...rest }: BtnProps) {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-[background-color,border-color,color,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40';
  const sz = size === 'sm' ? 'h-8 px-2.5 text-[12.5px]' : 'h-9 px-3.5 text-[13px]';
  const tones = {
    plain: 'border border-line bg-elev text-ink shadow-[var(--shadow-1)] hover:border-line-strong',
    primary: 'border border-transparent bg-ink text-base hover:opacity-90',
    danger: 'border border-transparent bg-crimson text-white hover:opacity-90',
    ghost: 'border border-transparent text-ink-2 hover:bg-[var(--line)] hover:text-ink',
  } as const;
  return (
    <button
      type="button"
      className={`${base} ${sz} ${tones[tone]} ${className}`}
      onClick={(e) => {
        tactile.play('soft');
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-[var(--line)] hover:text-ink pointer-coarse:h-11 pointer-coarse:w-11 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="well inline-flex rounded-lg p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              tactile.play('tick');
              onChange(o.value);
            }}
            className={`relative h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors pointer-coarse:h-10 ${on ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}
          >
            {on && <motion.span layoutId={`seg-${label}`} className="absolute inset-0 rounded-md bg-elev shadow-[var(--shadow-1)]" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Instrument slab with calibrated spring tilt (≤2.2°) and a specular sheen that tracks the pointer.
 */
export function TiltCard({ children, className = '', max = 2.2, as = 'div' }: { children: ReactNode; className?: string; max?: number; as?: 'div' | 'section' }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const cfg = { stiffness: 170, damping: 22, mass: 0.6 };
  const rx = useSpring(useTransform(py, [0, 1], [max, -max]), cfg);
  const ry = useSpring(useTransform(px, [0, 1], [-max, max]), cfg);
  const sheen = useTransform([px, py], ([x, y]: number[]) => `radial-gradient(420px circle at ${x * 100}% ${y * 100}%, var(--spec), transparent 46%)`);
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (reduce || e.pointerType !== 'mouse') return;
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    px.set((e.clientX - r.left) / r.width);
    py.set((e.clientY - r.top) / r.height);
  };
  const reset = () => {
    px.set(0.5);
    py.set(0.5);
  };
  const Comp = as === 'section' ? motion.section : motion.div;
  return (
    <div style={{ perspective: 1100 }} className="h-full">
      <Comp ref={ref} onPointerMove={onMove} onPointerLeave={reset} style={reduce ? undefined : { rotateX: rx, rotateY: ry, transformStyle: 'preserve-3d' }} className={`slab relative h-full rounded-2xl ${className}`}>
        {!reduce && <motion.div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-2xl" style={{ background: sheen, opacity: 0.5 }} />}
        {children}
      </Comp>
    </div>
  );
}

/** Small labelled readout block. */
export function Readout({ label, value, tone, sub }: { label: string; value: ReactNode; tone?: 'good' | 'bad' | 'signal' | 'amber'; sub?: ReactNode }) {
  const color = tone === 'good' ? 'text-emerald' : tone === 'bad' ? 'text-crimson' : tone === 'signal' ? 'text-signal' : tone === 'amber' ? 'text-amber' : 'text-ink';
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-ink-2">{label}</div>
      <div className={`fig mt-0.5 truncate text-[17px] font-medium ${color}`}>{value}</div>
      {sub && <div className="fig mt-0.5 text-[12px] text-ink-3">{sub}</div>}
    </div>
  );
}

/** Physical illuminated toggle (black swans). */
export function ToggleSwitch({ on, onChange, label, detail }: { on: boolean; onChange: (v: boolean) => void; label: string; detail: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => {
        tactile.play('clack');
        onChange(!on);
      }}
      className={`group relative flex w-full items-center gap-4 rounded-xl border p-3 text-left transition-colors ${on ? 'border-[color-mix(in_srgb,var(--crimson)_45%,transparent)] bg-[var(--crimson-dim)]' : 'border-line bg-elev hover:border-line-strong'}`}
    >
      {/* Housing */}
      <span className="well relative flex h-[52px] w-[30px] shrink-0 items-center justify-center rounded-[7px]" style={{ perspective: 120 }}>
        <motion.span
          className="absolute left-1/2 h-[26px] w-[12px] -translate-x-1/2 rounded-[4px]"
          initial={false}
          animate={{ rotateX: on ? -38 : 38, y: on ? -7 : 7 }}
          transition={{ type: 'spring', stiffness: 700, damping: 26 }}
          style={{ background: 'var(--knob)', boxShadow: '0 1px 0 var(--knob-edge) inset, 0 3px 6px rgb(0 0 0 / .4)' }}
        />
        {/* LED */}
        <span
          className="absolute -right-[11px] top-1/2 h-[7px] w-[7px] -translate-y-1/2 rounded-full transition-all duration-200"
          style={{ background: on ? 'var(--crimson)' : 'var(--line-strong)', boxShadow: on ? '0 0 10px 2px var(--crimson)' : 'none' }}
        />
      </span>
      <span className="min-w-0 pl-1">
        <span className="block text-[13.5px] font-medium text-ink">{label}</span>
        <span className="mt-0.5 block text-[12px] leading-snug text-ink-2">{detail}</span>
      </span>
    </button>
  );
}

export function Section({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
