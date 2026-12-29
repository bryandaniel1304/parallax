import { motion, useSpring, useTransform } from 'framer-motion';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { tactile } from '../audio/tactileSound';

export interface DialProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  size?: number;
  /** Number of engraved detents around the sweep. */
  detents?: number;
}

const SWEEP = 270;
const START = -135;

function q(v: number, min: number, max: number, step: number): number {
  return Math.min(max, Math.max(min, Math.round((v - min) / step) * step + min));
}

/**
 * Precision rotary dial. Grab the rim and turn (circular), or grab the cap and drag
 * vertically. Shift = ×0.1 precision, double-click resets, arrows/Home/End for keyboard.
 */
export function Dial({ label, value, min, max, step, defaultValue, format, onChange, onGestureStart, onGestureEnd, size = 56, detents = 24 }: DialProps) {
  const span = max - min || 1;
  const frac = (value - min) / span;
  const spring = useSpring(frac, { stiffness: 700, damping: 42 });
  const [dragging, setDragging] = useState(false);
  const st = useRef<{ mode: 'rim' | 'cap'; y: number; angle: number; v: number; det: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (dragging) spring.jump(frac);
    else spring.set(frac);
  }, [frac, dragging, spring]);

  const rot = useTransform(spring, (f) => START + Math.min(1, Math.max(0, f)) * SWEEP);

  const angleAt = (x: number, y: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return 0;
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  };

  const commit = (raw: number) => {
    const v = q(raw, min, max, step);
    const s = st.current;
    if (s) {
      const det = Math.round(((v - min) / span) * detents);
      if (det !== s.det) {
        tactile.play('tick');
        s.det = det;
      }
    }
    if (v !== value) onChange(v);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const onRim = Math.hypot(dx, dy) > (r.width / 2) * 0.62;
    st.current = { mode: onRim ? 'rim' : 'cap', y: e.clientY, angle: angleAt(e.clientX, e.clientY), v: value, det: Math.round(frac * detents) };
    setDragging(true);
    onGestureStart?.();
    tactile.play('soft');
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = st.current;
    if (!s) return;
    const precision = e.shiftKey ? 0.1 : 1;
    if (s.mode === 'rim') {
      const a = angleAt(e.clientX, e.clientY);
      let d = a - s.angle;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      s.angle = a;
      s.v = Math.min(max, Math.max(min, s.v + (d / SWEEP) * span * precision));
    } else {
      s.v = Math.min(max, Math.max(min, s.v + ((s.y - e.clientY) / 160) * span * precision));
      s.y = e.clientY;
    }
    commit(s.v);
  };

  const end = () => {
    if (!st.current) return;
    st.current = null;
    setDragging(false);
    onGestureEnd?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const m = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = value + step * m;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = value - step * m;
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    if (next === null) return;
    e.preventDefault();
    tactile.play('tick');
    onChange(q(next, min, max, step));
  };

  const R = size / 2;
  const ticks = Array.from({ length: detents + 1 }, (_, i) => {
    const a = ((START + (i / detents) * SWEEP - 90) * Math.PI) / 180;
    const major = i % 6 === 0;
    const r1 = R + 3;
    const r2 = R + (major ? 8 : 6);
    return (
      <line
        key={i}
        x1={R + 10 + Math.cos(a) * r1}
        y1={R + 10 + Math.sin(a) * r1}
        x2={R + 10 + Math.cos(a) * r2}
        y2={R + 10 + Math.sin(a) * r2}
        stroke="var(--ink-3)"
        strokeOpacity={major ? 0.8 : 0.4}
        strokeWidth={1}
      />
    );
  });

  return (
    <div className="flex select-none flex-col items-center gap-1">
      <div className="relative" style={{ width: size + 20, height: size + 20 }}>
        <svg className="pointer-events-none absolute inset-0" width={size + 20} height={size + 20} aria-hidden="true">
          {ticks}
        </svg>
        <div
          ref={ref}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={format(value)}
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
          className="absolute left-[10px] top-[10px] cursor-grab touch-none rounded-full active:cursor-grabbing"
          style={{ width: size, height: size }}
        >
          <motion.div
            className="absolute inset-0 rounded-full"
            style={{
              rotate: rot,
              background: 'var(--knob)',
              boxShadow: `0 1px 0 var(--knob-edge) inset, 0 -2px 3px rgb(0 0 0 / 0.25) inset, 0 ${dragging ? 8 : 5}px ${dragging ? 16 : 10}px rgb(0 0 0 / 0.4)`,
            }}
          >
            {/* Knurled rim */}
            <div
              className="absolute inset-[3px] rounded-full opacity-40"
              style={{ background: 'repeating-conic-gradient(from 0deg, var(--knob-edge) 0deg 2deg, transparent 2deg 7deg)', mask: 'radial-gradient(circle, transparent 62%, #000 64%)', WebkitMask: 'radial-gradient(circle, transparent 62%, #000 64%)' }}
            />
            <span className="absolute left-1/2 top-[5px] h-[30%] w-[2px] -translate-x-1/2 rounded-full bg-amber" />
          </motion.div>
        </div>
      </div>
      <output className="fig text-[12px] text-ink">{format(value)}</output>
      <span className="text-[12px] leading-tight text-ink-2">{label}</span>
    </div>
  );
}
