"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cx } from "./ui";

/** Tiny JSON highlighter: keys, strings, numbers, and literals. */
function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?(?:e-?\d+)?)\b|\b(true|false|null)\b/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(code.slice(last, m.index));
    if (m[1] && m[2]) {
      out.push(
        <span key={i++} className="text-[#9fb4ff]">
          {m[1]}
        </span>,
        m[2],
      );
    } else if (m[1]) out.push(<span key={i++} className="text-[#ffd28a]">{m[1]}</span>);
    else if (m[3]) out.push(<span key={i++} className="text-[#7ee0b8]">{m[3]}</span>);
    else if (m[4]) out.push(<span key={i++} className="text-[#ff9ec4]">{m[4]}</span>);
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

/** A dark JSON panel with an optional title bar and a copy button. */
export function CodeBlock({ code, title, className, maxHeight }: { code: string; title?: ReactNode; className?: string; maxHeight?: number }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={cx("overflow-hidden rounded-lg bg-[#121733]", className)}>
      {title && (
        <div className="flex h-9 items-center justify-between border-b border-white/[0.07] px-3">
          <span className="text-[12px] font-medium text-white/60">{title}</span>
          <button
            onClick={() => {
              try {
                navigator.clipboard?.writeText(code);
              } catch {
                /* ignore */
              }
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
            className="rounded p-1 text-white/45 hover:bg-white/10 hover:text-white"
            aria-label="Copy code"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </div>
      )}
      <pre className="thin-scroll overflow-auto px-4 py-3 font-mono text-[12.5px] leading-[19px] text-[#e3e7ff]" style={maxHeight ? { maxHeight } : undefined}>
        <code>{highlight(code)}</code>
      </pre>
    </div>
  );
}

export function json(v: unknown) {
  return JSON.stringify(v, null, 2);
}
