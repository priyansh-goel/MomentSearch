"use client";

import Link from "next/link";
import { companies, companyForPreset } from "@/lib/company-workspaces";
import { setTour } from "@/lib/tour-state";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Building2,
  Cctv,
  Check,
  ChevronsUpDown,
  Clapperboard,
  Compass,
  House,
  Menu,
  X,
  MessageSquareText,
  Receipt,
  Scissors,
  Settings,
  Users,
} from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { cx, Spinner } from "@/components/ui/ui";
import { toast } from "@/components/ui/toast";

type NavItem = { href: string; label: string; icon: React.ReactNode; match?: (p: string) => boolean; children?: NavItem[] };

export function Sidebar() {
  const { state } = useStore();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMobileOpen(false); toggle.current?.focus(); }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [mobileOpen]);
  const agency = state.account.kind === "agency";
  const indexing = state.videos.filter((v) => v.status === "queued" || v.status === "downloading" || v.status === "indexing").length;
  const liveNow = state.liveSessions ?? [];
  const liveAlerts = liveNow.reduce((n, s) => n + s.openIncidents, 0);

  const workspace = companyForPreset(state.preset);
  const items: NavItem[] = [
    { href: "/", label: "Home", icon: <House size={16} />, match: (p) => p === "/" },
    { href: "/ask", label: "Ask", icon: <MessageSquareText size={16} /> },
    { href: "/library", label: "Library", icon: <Clapperboard size={16} /> },
    { href: "/clips", label: "Clips", icon: <Scissors size={16} /> },
    { href: "/live", label: "Live", icon: <Cctv size={16} /> },
    ...(agency ? [{ href: "/clients", label: "Clients", icon: <Users size={16} /> }] : []),
    { href: "/billing", label: "Billing", icon: <Receipt size={16} /> },
  ];

  const isActive = (it: NavItem) => (it.match ? it.match(pathname) : pathname === it.href || pathname.startsWith(it.href + "/"));

  return (
    <>
    {pathname === "/ask" && <button ref={toggle} type="button" className="ask-mobile-menu" aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
      aria-controls="console-sidebar" aria-expanded={mobileOpen} onClick={() => setMobileOpen(v => !v)}>
      {mobileOpen ? <X size={19} /> : <Menu size={19} />}
    </button>}
    {pathname === "/ask" && mobileOpen && <button className="ask-mobile-backdrop" aria-label="Dismiss navigation" onClick={() => { setMobileOpen(false); toggle.current?.focus(); }} />}
    <aside id="console-sidebar" data-mobile-open={mobileOpen && pathname === "/ask"} className="fixed inset-y-0 left-0 z-40 flex w-[232px] flex-col border-r border-line bg-white">
      <AccountSwitcher />
      <nav className="thin-scroll flex-1 overflow-y-auto px-3 pt-2">
        {items.map((it) => {
          const active = isActive(it);
          return (
            <div key={it.href}>
              <Link
                href={it.href}
                onClick={() => setMobileOpen(false)}
                data-tour={`nav-${it.label.toLowerCase()}`}
                className={cx(
                  "mb-px flex h-8 items-center gap-2.5 rounded-md px-2 text-[14px] font-medium transition-colors",
                  active && !it.children ? "bg-accent-tint text-accent-ink" : active ? "text-accent-ink" : "text-ink-2 hover:bg-wash hover:text-ink",
                )}
              >
                <span className={cx(active ? "text-accent" : "text-ink-3")}>{it.icon}</span>
                {it.label}
                {it.href === "/live" && liveNow.length > 0 && (
                  <span className={cx("ml-auto flex items-center gap-1 text-[11.5px] font-medium", liveAlerts ? "text-bad" : "text-ink-2")}>
                    <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-bad" />
                    {liveAlerts ? `${liveAlerts} alert${liveAlerts === 1 ? "" : "s"}` : "Live"}
                  </span>
                )}
                {it.href === "/library" && indexing > 0 && (
                  <span className="ml-auto flex items-center gap-1 text-[11.5px] font-medium text-accent-ink">
                    <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent" />
                    {indexing}
                  </span>
                )}
              </Link>
              {it.children && active && (
                <div className="mb-1 ml-[18px] border-l border-line pl-2">
                  {it.children.map((c) => {
                    const ca = isActive(c);
                    return (
                      <Link
                        key={c.href}
                        href={c.href}
                        className={cx(
                          "mb-px flex h-7 items-center gap-2 rounded-md px-2 text-[13px] font-medium",
                          ca ? "bg-accent-tint text-accent-ink" : "text-ink-2 hover:bg-wash hover:text-ink",
                        )}
                      >
                        {c.label}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      <div className="px-3 pb-4">
        {(workspace || state.preset === "reviewer") && (
          <button
            type="button"
            data-testid="sidebar-guided-demo"
            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[14px] font-medium text-ink-2 hover:bg-wash hover:text-ink"
            onClick={() => {
              setTour({ accountId: state.account.id, kind: workspace ? "company" : "product", step: 0, spot: 0 });
              router.push("/");
            }}
          >
            <Compass size={16} className="text-ink-3" />
            Guided demo
          </button>
        )}
        <Link
          href="/demo"
          className="flex h-8 items-center gap-2.5 rounded-md px-2 text-[14px] font-medium text-ink-2 hover:bg-wash hover:text-ink"
        >
          <Building2 size={16} className="text-ink-3" />
          Company workspaces
        </Link>
        <Link
          href="/settings"
          className={cx(
            "flex h-8 items-center gap-2.5 rounded-md px-2 text-[14px] font-medium",
            pathname.startsWith("/settings") ? "bg-accent-tint text-accent-ink" : "text-ink-2 hover:bg-wash hover:text-ink",
          )}
        >
          <Settings size={16} className={pathname.startsWith("/settings") ? "text-accent" : "text-ink-3"} />
          Settings
        </Link>
      </div>
    </aside>
    </>
  );
}

function AccountSwitcher() {
  const { state, accounts, switchAccount } = useStore();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [open]);

  const initialsOf = (name: string) =>
    name
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  const initials = initialsOf(state.account.name);
  const agency = state.account.kind === "agency";
  const creators = (n: number) => `Agency · ${n} ${n === 1 ? "Creator" : "Creators"}`;
  const kindOf = (a: { id: string; kind: string }) =>
    a.kind === "agency" ? creators(accounts.filter((x) => x.parent === a.id).length) : a.kind === "business" ? "Business" : "Creator";
  const colorOf = (a: { kind: string; preset?: string | null }) =>
    a.kind === "agency" ? "#7a3fb0" : a.kind === "business" ? "#8a6200" : a.preset === "demo" ? "#1f6f5c" : "#5546ff";

  const list = companies.flatMap(company => accounts.filter(a => a.preset === company.preset));
  if (!state.account.isDemo) list.push(...accounts.filter(a => !a.demo && !a.preset && !a.parent));
  if (!list.some((a) => a.id === state.account.id)) list.push({ id: state.account.id, name: state.account.name, kind: state.account.kind, demo: !!state.account.isDemo, preset: state.preset });

  const pick = async (a: (typeof list)[number]) => {
    if (a.id === state.account.id) return setOpen(false);
    setSwitching(a.id);
    try {
      await switchAccount(a.id);
      setOpen(false);
      router.push(a.kind === "agency" ? "/clients" : "/");
      toast({ title: `Switched to ${a.name}` });
    } catch (e) {
      toastError(e, "Couldn't switch accounts");
    } finally {
      setSwitching(null);
    }
  };

  return (
    <div ref={ref} className="relative px-3 pb-2 pt-3">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-full items-center gap-2.5 rounded-md px-2 text-left hover:bg-wash"
        aria-expanded={open}
      >
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11.5px] font-semibold text-white"
          style={{ background: colorOf({ kind: state.account.kind, preset: state.preset }) }}
        >
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold leading-[18px] text-ink">{state.account.name}</span>
          <span className="block truncate text-[12px] leading-4 text-ink-3">{agency ? creators(state.account.children.length) : kindOf(state.account)}</span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-ink-3" />
      </button>
      {open && (
        <div className="pop-in absolute left-3 right-3 top-[58px] z-50 rounded-lg bg-white p-1 shadow-pop">
          <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-ink-3">Accounts</div>
          {list.map((a) => {
            const current = a.id === state.account.id;
            return (
              <button
                key={a.id}
                disabled={!!switching}
                onClick={() => void pick(a)}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-wash disabled:cursor-default"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[10.5px] font-semibold text-white" style={{ background: colorOf(a) }}>
                  {initialsOf(a.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-ink">{a.name}</span>
                  <span className="block text-[12px] text-ink-3">{current ? (agency ? creators(state.account.children.length) : kindOf(state.account)) : kindOf(a)}</span>
                </span>
                {switching === a.id ? <Spinner size={13} className="text-accent" /> : current && <Check size={14} className="text-accent" />}
              </button>
            );
          })}
          <div className="my-1 h-px bg-line" />
          <Link href="/settings#demo" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13.5px] font-medium text-ink-2 hover:bg-wash hover:text-ink">
            <Building2 size={15} /> Demo controls
          </Link>
        </div>
      )}
    </div>
  );
}
