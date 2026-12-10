"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "./ui";

/**
 * Mechanical counter: each digit is a reel of 0-9 that rolls to its value.
 * Uses the UI font's tabular figures, so punctuation keeps its natural width
 * ("$0.039", not "$0 . 039"). An invisible in-flow digit sets each reel's
 * width and baseline, so the counter lines up with any text beside it.
 */
export function Odometer({ value, className }: { value: string; className?: string }) {
  const chars = value.split("");
  return (
    <span className={cx("inline-flex items-baseline whitespace-nowrap tnum", className)} style={{ lineHeight: 1.15 }} aria-label={value} role="text">
      {chars.map((ch, i) => {
        const key = chars.length - i; // stable from the right, so reels persist when length changes
        if (!/\d/.test(ch)) {
          return (
            <span key={`s${key}`} aria-hidden>
              {ch}
            </span>
          );
        }
        const d = Number(ch);
        return (
          <span key={`d${key}`} aria-hidden className="relative inline-block">
            <span className="invisible">{ch}</span>
            <span className="absolute inset-0 overflow-hidden">
              <span className="odo-reel absolute inset-x-0 top-0 flex flex-col" style={{ transform: `translateY(${-d * 1.15}em)` }}>
                {Array.from({ length: 10 }, (_, n) => (
                  <span key={n} className="block text-center" style={{ height: "1.15em" }}>
                    {n}
                  </span>
                ))}
              </span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Returns a counter that bumps whenever `value` changes (after first render), plus the last delta. */
export function useChange(value: number, holdMs = 1500) {
  const prev = useRef(value);
  const [state, setState] = useState({ n: 0, delta: 0, recent: false });
  useEffect(() => {
    if (prev.current !== value) {
      const delta = value - prev.current;
      prev.current = value;
      setState((s) => ({ n: s.n + 1, delta, recent: true }));
      const t = setTimeout(() => setState((s) => ({ ...s, recent: false })), holdMs);
      return () => clearTimeout(t);
    }
  }, [value, holdMs]);
  return state;
}
