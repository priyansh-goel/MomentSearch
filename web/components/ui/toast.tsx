"use client";

import { useEffect, useState } from "react";
import { Check, CircleAlert, Info, X } from "lucide-react";

export type ToastInput = {
  title: string;
  description?: string;
  tone?: "default" | "success" | "warn" | "error";
  action?: { label: string; onClick: () => void };
  duration?: number;
};

type ToastItem = ToastInput & { id: number };

let counter = 0;
const listeners = new Set<(t: ToastItem) => void>();

export function toast(t: ToastInput) {
  const item = { ...t, id: ++counter };
  listeners.forEach((l) => l(item));
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const add = (t: ToastItem) => {
      setItems((cur) => [...cur.slice(-3), t]);
      setTimeout(() => setItems((cur) => cur.filter((x) => x.id !== t.id)), t.duration ?? 4800);
    };
    listeners.add(add);
    return () => {
      listeners.delete(add);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed bottom-5 left-5 z-[80] flex w-[380px] flex-col gap-2" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          className="pop-in pointer-events-auto flex items-start gap-3 rounded-lg bg-[#1f2333] px-4 py-3 text-white shadow-pop"
          role="status"
        >
          <span className="mt-0.5 shrink-0">
            {t.tone === "success" ? (
              <Check size={16} className="text-[#7be3a1]" />
            ) : t.tone === "error" ? (
              <CircleAlert size={16} className="text-[#ff9aa0]" />
            ) : t.tone === "warn" ? (
              <CircleAlert size={16} className="text-flash" />
            ) : (
              <Info size={16} className="text-[#b6bdf0]" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-medium leading-5">{t.title}</div>
            {t.description && <div className="mt-0.5 text-[12.5px] leading-[18px] text-[#b9bfd6]">{t.description}</div>}
          </div>
          {t.action && (
            <button
              className="shrink-0 rounded px-1.5 py-0.5 text-[13px] font-medium text-[#b6adff] hover:bg-white/10"
              onClick={() => {
                t.action!.onClick();
                setItems((cur) => cur.filter((x) => x.id !== t.id));
              }}
            >
              {t.action.label}
            </button>
          )}
          <button
            aria-label="Dismiss"
            className="shrink-0 rounded p-0.5 text-[#8d93ad] hover:bg-white/10 hover:text-white"
            onClick={() => setItems((cur) => cur.filter((x) => x.id !== t.id))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
