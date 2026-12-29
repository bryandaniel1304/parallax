import { motion, useSpring, useTransform } from 'framer-motion';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { tactile } from '../audio/tactileSound';

export interface FaderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Value restored on double-click and magnetically snapped to. */
  defaultValue: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  /** Accent for the index line; defaults to amber (hardware). */
  accent?: string;
  /** Marks the value as overridden relative to the reference scenario. */
  modified?: boolean;
  height?: number;
}

const DETENTS = 20;

function quantize(v: number, min: number, max: number, step: number): number {
  const q = Math.round((v - min) / step) * step + min;
  const clamped = Math.min(max, Math.max(min, q));
  // Avoid 0.30000000000000004-style drift.
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  return Number(clamped.toFixed(Math.min(10, decimals)));
}

/**
 * Detented linear fader. Drag vertically (Shift = ×0.1 precision), double-click to reset,
 * arrow keys / PageUp / PageDown / Home / End for keyboard control. Snaps magnetically
 * to its reference value and clicks on each of ~20 detents.
 */
export function Fader({ label, value, min, max, step, defaultValue, format, onChange, onGestureStart, onGestureEnd, accent = 'var(--amber)', modified, height = 148 }: FaderProps) {
  const id = useId();
  const span = max - min || 1;
  const frac = (value - min) / span;
  const spring = useSpring(frac, { stiffness: 900, damping: 48, mass: 0.6 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ y: number; v: number; lastDetent: number; snapped: boolean } | null>(null);
  const track = height - 28;

  useEffect(() => {
    if (dragging) spring.jump(frac);
    else spring.set(frac);
  }, [frac, dragging, spring]);

  const thumbY = useTransform(spring, (f) => (1 - Math.min(1, Math.max(0, f))) * track);
  const fillH = useTransform(spring, (f) => Math.min(1, Math.max(0, f)) * track);

  const emit = useCallback(
    (raw: number, fromDrag: boolean) => {
      let v = quantize(raw, min, max, step);
      const st = drag.current;
      // Magnetic snap to the reference value within 1.5% of the range.
      if (Math.abs(v - defaultValue) < span * 0.015 && v !== defaultValue) v = defaultValue;
      if (fromDrag && st) {
        const det = Math.round(((v - min) / span) * DETENTS);
        if (det !== st.lastDetent) {
          tactile.play('tick');
          st.lastDetent = det;
        }
        const isSnap = v === defaultValue;
        if (isSnap && !st.snapped) tactile.play('soft');
        st.snapped = isSnap;
      }
      if (v !== value) onChange(v);
    },
    [min, max, step, defaultValue, span, value, onChange],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const target = e.target as HTMLElement;
    let start = value;
    // Clicking the bare track jumps the cap there; grabbing the cap keeps relative motion.
    if (!target.dataset.thumb) {
      const f = 1 - (e.clientY - rect.top - 14) / track;
      start = quantize(min + Math.min(1, Math.max(0, f)) * span, min, max, step);
      onGestureStart?.();
      onChange(start);
    } else onGestureStart?.();
    drag.current = { y: e.clientY, v: start, lastDetent: Math.round(((start - min) / span) * DETENTS), snapped: start === defaultValue };
    setDragging(true);
    tactile.play('soft');
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const st = drag.current;
    if (!st) return;
    const precision = e.shiftKey ? 0.1 : 1;
    const dv = ((st.y - e.clientY) / track) * span * precision;
    if (e.shiftKey) {
      // Re-base so toggling Shift mid-drag never jumps.
      st.v += dv;
      st.y = e.clientY;
      emit(st.v, true);
    } else emit(st.v + dv, true);
  };

  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    onGestureEnd?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const big = Math.max(step, span / 10);
    const mult = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = value + step * mult;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = value - step * mult;
    else if (e.key === 'PageUp') next = value + big;
    else if (e.key === 'PageDown') next = value - big;
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    if (next === null) return;
    e.preventDefault();
    tactile.play('tick');
    onChange(quantize(next, min, max, step));
  };

  const ticks = Array.from({ length: DETENTS + 1 }, (_, i) => i);
  const defaultFrac = (defaultValue - min) / span;

  return (
    <div className="flex w-[78px] shrink-0 select-none flex-col items-center gap-1.5">
      <output htmlFor={id} className="fig h-5 text-[13px] font-medium text-ink" aria-live="off">
        {format(value)}
      </output>
      <div
        id={id}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        aria-orientation="vertical"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={onKeyDown}
        onDoubleClick={() => {
          tactile.play('thock');
          onGestureStart?.();
          onChange(defaultValue);
          onGestureEnd?.();
        }}
        className="relative cursor-ns-resize touch-none rounded-lg outline-offset-4"
        style={{ height, width: 56 }}
      >
        {/* Tick ladder */}
        <svg className="pointer-events-none absolute inset-0" width={56} height={height} aria-hidden="true">
          {ticks.map((i) => {
            const y = 14 + (1 - i / DETENTS) * track;
            const major = i % 5 === 0;
            return (
              <g key={i} stroke="var(--ink-3)" strokeOpacity={major ? 0.75 : 0.35} strokeWidth={1}>
                <line x1={major ? 6 : 10} x2={18} y1={y} y2={y} />
                <line x1={38} x2={major ? 50 : 46} y1={y} y2={y} />
              </g>
            );
          })}
          {/* Reference notch */}
          <path d={`M2 ${14 + (1 - defaultFrac) * track - 3.5} l4 3.5 -4 3.5z`} fill="var(--ink-2)" opacity={0.8} />
        </svg>
        {/* Slot */}
        <div className="well absolute left-1/2 top-[12px] w-[6px] -translate-x-1/2 rounded-full" style={{ height: track + 4 }} />
        <motion.div className="absolute bottom-[14px] left-1/2 w-[2px] -translate-x-1/2 rounded-full" style={{ height: fillH, background: accent, opacity: 0.85 }} />
        {/* Cap */}
        <motion.div
          data-thumb="1"
          className="absolute left-1/2 top-[3px] h-[22px] w-[40px] -translate-x-1/2 cursor-grab rounded-[5px] active:cursor-grabbing"
          style={{
            y: thumbY,
            background: 'var(--knob)',
            boxShadow: `0 1px 0 var(--knob-edge) inset, 0 -1px 0 rgb(0 0 0 / 0.25) inset, 0 ${dragging ? 8 : 4}px ${dragging ? 14 : 8}px rgb(0 0 0 / ${dragging ? 0.45 : 0.35})`,
            scale: dragging ? 1.04 : 1,
          }}
        >
          <span data-thumb="1" className="absolute inset-x-[6px] top-1/2 h-[2px] -translate-y-1/2 rounded-full" style={{ background: accent }} />
          <span data-thumb="1" className="absolute inset-x-[10px] top-[5px] h-px rounded-full bg-[var(--knob-edge)]" />
        </motion.div>
      </div>
      <span className="line-clamp-2 min-h-[2.5em] text-center text-[12px] leading-tight text-ink-2">
        {modified && <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: accent }} aria-label="changed on this branch" />}
        {label}
      </span>
    </div>
  );
}
