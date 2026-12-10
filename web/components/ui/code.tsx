"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cx } from "./ui";

/** Tiny highlighter for JSON, curl, Python and SSE. Good enough for a mock. */
function highlight(code: string, lang: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re =
    lang === "json"
      ? /("(?:\\.|[^"\\])*")(\s*:)?|\b(-?\d+(?:\.\d+)?(?:e-?\d+)?)\b|\b(true|false|null)\b/g
      : /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\s-[A-Za-z]\b|\s--[a-z-]+)|\b(curl|POST|GET|import|from|for|in|print|const|await|new|event|data)\b|\b(\d+(?:\.\d+)?)\b/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(code))) {
    if (m.index > last) out.push(code.slice(last, m.index));
    if (lang === "json") {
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
    } else {
      if (m[1]) out.push(<span key={i++} className="text-[#7c84a8]">{m[1]}</span>);
      else if (m[2]) out.push(<span key={i++} className="text-[#ffd28a]">{m[2]}</span>);
      else if (m[3]) out.push(<span key={i++} className="text-[#9fb4ff]">{m[3]}</span>);
      else if (m[4]) out.push(<span key={i++} className="text-[#ff9ec4]">{m[4]}</span>);
      else if (m[5]) out.push(<span key={i++} className="text-[#7ee0b8]">{m[5]}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

export function CodeBlock({
  code,
  lang = "json",
  title,
  tabs,
  className,
  maxHeight,
  light,
}: {
  code: string;
  lang?: string;
  title?: ReactNode;
  tabs?: { label: string; code: string; lang: string }[];
  className?: string;
  maxHeight?: number;
  light?: boolean;
}) {
  const [tab, setTab] = useState(0);
  const [copied, setCopied] = useState(false);
  const active = tabs ? tabs[tab] : { code, lang, label: "" };
  return (
    <div className={cx("overflow-hidden rounded-lg", light ? "border border-line bg-wash" : "bg-[#121733]", className)}>
      {(title || tabs) && (
        <div className={cx("flex h-9 items-center justify-between border-b px-3", light ? "border-line" : "border-white/[0.07]")}>
          <div className="flex items-center gap-1">
            {title && <span className={cx("mr-2 text-[12px] font-medium", light ? "text-ink-2" : "text-white/60")}>{title}</span>}
            {tabs?.map((t, i) => (
              <button
                key={t.label}
                onClick={() => setTab(i)}
                className={cx(
                  "rounded px-2 py-0.5 text-[12px] font-medium",
                  i === tab ? (light ? "bg-white text-ink shadow-btn" : "bg-white/10 text-white") : light ? "text-ink-2 hover:text-ink" : "text-white/50 hover:text-white/80",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              try {
                navigator.clipboard?.writeText(active.code);
              } catch {
                /* ignore */
              }
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
            className={cx("rounded p-1", light ? "text-ink-3 hover:bg-white hover:text-ink" : "text-white/45 hover:bg-white/10 hover:text-white")}
            aria-label="Copy code"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </div>
      )}
      <pre
        className={cx("thin-scroll overflow-auto px-4 py-3 font-mono text-[12.5px] leading-[19px]", light ? "text-ink" : "text-[#e3e7ff]")}
        style={maxHeight ? { maxHeight } : undefined}
      >
        <code>{light ? active.code : highlight(active.code, active.lang)}</code>
      </pre>
    </div>
  );
}

export function json(v: unknown) {
  return JSON.stringify(v, null, 2);
}
