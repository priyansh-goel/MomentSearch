"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Clapperboard, CornerDownLeft, FastForward, Film, MessageSquareText, Receipt, Scissors, Search, Wifi, WifiOff } from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { cx, Kbd } from "@/components/ui/ui";
import { toast } from "@/components/ui/toast";

const listeners = new Set<() => void>();
export function openPalette() {
  listeners.forEach((l) => l());
}

type Item = { id: string; label: string; hint?: string; icon: React.ReactNode; run: () => void; group: string };

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const router = useRouter();
  const { state, setOnline, topUp } = useStore();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const o = () => {
      setOpen(true);
      setQ("");
      setSel(0);
    };
    listeners.add(o);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        o();
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      listeners.delete(o);
      window.removeEventListener("keydown", key);
    };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => router.push(href);
    const pages: Item[] = [
      { id: "home", label: "Home", icon: <Search size={15} />, run: go("/"), group: "Pages" },
      { id: "ask", label: "Ask", icon: <MessageSquareText size={15} />, run: go("/ask"), group: "Pages" },
      { id: "library", label: "Library", icon: <Clapperboard size={15} />, run: go("/library"), group: "Pages" },
      { id: "clips", label: "Clips", icon: <Scissors size={15} />, run: go("/clips"), group: "Pages" },
      { id: "billing", label: "Billing", icon: <Receipt size={15} />, run: go("/billing"), group: "Pages" },
      { id: "ledger", label: "Usage ledger", icon: <Receipt size={15} />, run: go("/billing/ledger"), group: "Pages" },
      { id: "invoices", label: "Invoices", icon: <Receipt size={15} />, run: go("/billing/invoices"), group: "Pages" },
      { id: "events", label: "Billing events", icon: <Receipt size={15} />, run: go("/billing/events"), group: "Pages" },
      { id: "keys", label: "API keys", icon: <ArrowUpRight size={15} />, run: go("/developers"), group: "Pages" },
      { id: "docs", label: "API docs", icon: <ArrowUpRight size={15} />, run: go("/developers/docs"), group: "Pages" },
      { id: "logs", label: "Request logs", icon: <ArrowUpRight size={15} />, run: go("/developers/logs"), group: "Pages" },
      { id: "settings", label: "Settings", icon: <ArrowUpRight size={15} />, run: go("/settings"), group: "Pages" },
    ];
    const actions: Item[] = [
      { id: "add", label: "Add a video", icon: <Film size={15} />, run: go("/library?add=1"), group: "Actions" },
      { id: "topup", label: "Top up $10 credit", icon: <Receipt size={15} />, run: () => void topUp(10, "/billing"), group: "Actions" },
      { id: "ff", label: "Fast-forward test clock to month end", icon: <FastForward size={15} />, run: go("/billing?ff=1"), group: "Actions" },
      {
        id: "net",
        label: state.online ? "Simulate network off" : "Reconnect network",
        icon: state.online ? <WifiOff size={15} /> : <Wifi size={15} />,
        run: () => {
          const next = !state.online;
          setOnline(next).then(
            () => toast({ title: next ? "Back online. Flushing queued usage to Stripe." : "Network off. Usage will queue locally." }),
            (e) => toastError(e, "Couldn't change the network setting"),
          );
        },
        group: "Actions",
      },
    ];
    const term = q.trim();
    const filtered = [...pages, ...actions].filter((i) => !term || i.label.toLowerCase().includes(term.toLowerCase()));
    if (term.length > 2) {
      return [
        { id: "ask-q", label: `Ask “${term}”`, icon: <MessageSquareText size={15} />, run: go(`/ask?q=${encodeURIComponent(term)}`), group: "Your videos" },
        { id: "clips-q", label: `Find clips for “${term}”`, icon: <Scissors size={15} />, run: go(`/ask?mode=clips&q=${encodeURIComponent(term)}`), group: "Your videos" },
        ...filtered,
      ];
    }
    return filtered;
  }, [q, router, state.online, setOnline, topUp]);

  if (!open) return null;

  const run = (i: Item) => {
    setOpen(false);
    i.run();
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center pt-[14vh]">
      <div className="fade-in fixed inset-0 bg-[#1a1d2b]/30" onClick={() => setOpen(false)} />
      <div className="pop-in relative w-[620px] overflow-hidden rounded-xl bg-white shadow-pop" role="dialog" aria-label="Command menu">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={16} className="text-ink-3" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              }
              if (e.key === "Enter" && items[sel]) run(items[sel]);
            }}
            placeholder="Search pages, or type a question about your videos"
            className="h-12 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
          />
          <Kbd>esc</Kbd>
        </div>
        <div className="thin-scroll max-h-[380px] overflow-y-auto p-1.5">
          {items.length === 0 && <div className="px-3 py-6 text-center text-[13.5px] text-ink-3">Nothing matches. Type at least 3 letters to ask your videos.</div>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id}>
                {header && <div className="px-2.5 pb-1 pt-2 text-[12px] font-medium text-ink-3">{header}</div>}
                <button
                  onMouseEnter={() => setSel(i)}
                  onClick={() => run(it)}
                  className={cx("flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left text-[14px]", i === sel ? "bg-wash text-ink" : "text-ink-2")}
                >
                  <span className="text-ink-3">{it.icon}</span>
                  <span className="flex-1 truncate">{it.label}</span>
                  {it.hint && <span className="font-mono text-[12px] text-ink-3">{it.hint}</span>}
                  {i === sel && <CornerDownLeft size={13} className="text-ink-3" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
