import { motion, useReducedMotion } from 'framer-motion';
import { memo } from 'react';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const Column = memo(function Column({ digit }: { digit: number }) {
  const reduce = useReducedMotion();
  return (
    <span className="relative inline-block h-[1em] w-[0.62em] overflow-hidden align-baseline" aria-hidden="true">
      <motion.span
        className="absolute left-0 top-0 flex flex-col"
        initial={false}
        animate={{ y: `${-digit * 10}%` }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 210, damping: 24, mass: 0.8 }}
      >
        {DIGITS.map((d) => (
          <span key={d} className="block h-[1em] leading-none">
            {d}
          </span>
        ))}
      </motion.span>
    </span>
  );
});

/**
 * Rolling odometer: every digit is a spring-driven drum. Columns are keyed from the
 * right so magnitude changes add or remove drums at the left without re-rolling the rest.
 */
export function Odometer({ text, className = '' }: { text: string; className?: string }) {
  const chars = text.split('');
  const n = chars.length;
  return (
    <span className={`fig inline-flex items-baseline leading-none ${className}`} aria-label={text} role="text">
      {chars.map((c, i) => {
        const key = `p${n - i}`;
        const d = c.charCodeAt(0) - 48;
        if (d >= 0 && d <= 9) return <Column key={key} digit={d} />;
        return (
          <span key={`${key}${c}`} aria-hidden="true" className="inline-block leading-none">
            {c}
          </span>
        );
      })}
    </span>
  );
}
