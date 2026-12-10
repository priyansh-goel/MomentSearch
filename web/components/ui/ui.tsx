"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Check, Copy, X } from "lucide-react";
import Link from "next/link";
import { METER, type MeterKey } from "@/lib/meters";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/* ---------------- Button ---------------- */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "dark";
  size?: "sm" | "md" | "lg";
  icon?: ReactNode;
  iconRight?: ReactNode;
  loading?: boolean;
  href?: string;
};

const btnBase =
  "inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background,box-shadow,color] duration-100 disabled:cursor-not-allowed disabled:opacity-50";
const btnVariant = {
  primary: "bg-accent text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_1px_rgb(26_29_43/0.12)] hover:bg-accent-hover",
  secondary: "bg-white text-ink shadow-btn hover:bg-wash",
  ghost: "text-ink-2 hover:bg-wash hover:text-ink",
  danger: "bg-white text-bad shadow-btn hover:bg-bad-bg",
  dark: "bg-ink text-white hover:bg-[#2a2e40]",
};
const btnSize = {
  sm: "h-7 px-2.5 text-[13px]",
  md: "h-8 px-3 text-[14px]",
  lg: "h-10 px-4 text-[15px]",
};

export function Button({ variant = "secondary", size = "md", icon, iconRight, loading, className, children, href, ...rest }: BtnProps) {
  const cls = cx(btnBase, btnVariant[variant], btnSize[size], className);
  const inner = (
    <>
      {loading ? <Spinner className={variant === "primary" || variant === "dark" ? "text-white" : "text-ink-3"} /> : icon}
      {children}
      {iconRight}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={cls}>
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" className={cls} {...rest} disabled={rest.disabled || loading}>
      {inner}
    </button>
  );
}

export function Spinner({ className, size = 14 }: { className?: string; size?: number }) {
  return (
    <svg className={cx("animate-spin", className)} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14.5 8A6.5 6.5 0 0 0 8 1.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/* ---------------- Badge ---------------- */

const badgeTone = {
  ok: "bg-ok-bg text-ok",
  warn: "bg-warn-bg text-warn",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-wash-2 text-ink-2",
  accent: "bg-accent-tint text-accent-ink",
  info: "bg-[#e6f0fd] text-[#1d5fb3]",
};

export function Badge({ tone = "neutral", children, icon, className }: { tone?: keyof typeof badgeTone; children: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-5 items-center gap-1 rounded-[5px] px-1.5 text-[12px] font-medium leading-none whitespace-nowrap", badgeTone[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

/* ---------------- Meter dot & label ---------------- */

export function MeterDot({ meter, size = 8 }: { meter: MeterKey; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: METER[meter].color }} />;
}

export function MeterLabel({ meter, code }: { meter: MeterKey; code?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <MeterDot meter={meter} />
      {code ? <span className="font-mono text-[12.5px]">{meter}</span> : METER[meter].label}
    </span>
  );
}

/* ---------------- Copyable ID ---------------- */

export function CopyId({ value, className, display, mono = true }: { value: string; className?: string; display?: string; mono?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        try {
          navigator.clipboard?.writeText(value);
        } catch {
          /* ignore */
        }
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      title={`Copy ${value}`}
      className={cx(
        "group inline-flex max-w-full items-center gap-1 rounded px-1 -mx-1 text-left text-ink-2 hover:bg-wash hover:text-ink",
        mono ? "font-mono text-[12.5px]" : "",
        className,
      )}
    >
      <span className="truncate">{display ?? value}</span>
      {done ? <Check size={12} className="shrink-0 text-ok" /> : <Copy size={12} className="shrink-0 opacity-0 group-hover:opacity-60" />}
    </button>
  );
}

/* ---------------- Page header & sections ---------------- */

export function PageHeader({ title, description, actions, meta }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-6">
      <div className="min-w-0">
        <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em] text-ink">{title}</h1>
        {description && <p className="mt-1 max-w-[680px] text-[14px] leading-5 text-ink-2">{description}</p>}
        {meta && <div className="mt-2">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Section({ title, description, actions, children, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("mb-10", className)}>
      {(title || actions) && (
        <div className="mb-3 flex items-end justify-between gap-4">
          <div>
            {title && <h2 className="text-[15px] font-semibold leading-[22px] text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-[13px] leading-[18px] text-ink-2">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/* ---------------- Tabs (route or local) ---------------- */

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { value: T; label: ReactNode; href?: string; count?: number }[];
  value: T;
  onChange?: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cx("mb-6 flex gap-6 border-b border-line", className)} role="tablist">
      {tabs.map((t) => {
        const active = t.value === value;
        const cls = cx(
          "relative -mb-px flex h-10 items-center gap-1.5 border-b-2 text-[14px] font-medium transition-colors",
          active ? "border-accent text-accent-ink" : "border-transparent text-ink-2 hover:text-ink",
        );
        const inner = (
          <>
            {t.label}
            {t.count !== undefined && (
              <span className={cx("rounded px-1 text-[11.5px] tnum", active ? "bg-accent-tint text-accent-ink" : "bg-wash-2 text-ink-2")}>{t.count}</span>
            )}
          </>
        );
        return t.href ? (
          <Link key={t.value} href={t.href} className={cls} role="tab" aria-selected={active}>
            {inner}
          </Link>
        ) : (
          <button type="button" key={t.value} className={cls} role="tab" aria-selected={active} onClick={() => onChange?.(t.value)}>
            {inner}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- Segmented control ---------------- */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "md",
}: {
  options: { value: T; label: ReactNode; hint?: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex rounded-md bg-wash-2 p-0.5" role="radiogroup">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            type="button"
            key={o.value}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cx(
              "inline-flex items-center gap-1.5 rounded-[5px] font-medium transition-[background,color,box-shadow]",
              size === "sm" ? "h-6 px-2 text-[12.5px]" : "h-7 px-2.5 text-[13px]",
              active ? "bg-white text-ink shadow-[0_1px_2px_rgb(26_29_43/0.12),0_0_0_1px_rgb(26_29_43/0.06)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {o.label}
            {o.hint && <span className={cx("tnum", active ? "text-ink-3" : "text-ink-3")}>{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- Kbd ---------------- */

export function Kbd({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return (
    <kbd
      className={cx(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border px-1 font-sans text-[11px] font-medium",
        dark ? "border-white/20 text-white/70" : "border-line bg-white text-ink-3",
      )}
    >
      {children}
    </kbd>
  );
}

/* ---------------- Overlays ---------------- */

export function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = 560,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60]">
      <div className="fade-in absolute inset-0 bg-[#1a1d2b]/20" onClick={onClose} />
      <aside
        className="drawer-in absolute right-0 top-0 flex h-full flex-col bg-white shadow-pop"
        style={{ width }}
        role="dialog"
        aria-modal="true"
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <div className="text-[17px] font-semibold leading-6 text-ink">{title}</div>
            {subtitle && <div className="mt-0.5 text-[13px] text-ink-2">{subtitle}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-ink-3 hover:bg-wash hover:text-ink">
            <X size={16} />
          </button>
        </header>
        <div className="thin-scroll flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <footer className="flex items-center justify-end gap-2 border-t border-line px-6 py-3">{footer}</footer>}
      </aside>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 520,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEscape(open, onClose);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>("input,textarea,button[data-autofocus]")?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto pt-[12vh]">
      <div className="fade-in fixed inset-0 bg-[#1a1d2b]/30" onClick={onClose} />
      <div ref={ref} className="pop-in relative mb-10 rounded-xl bg-white shadow-pop" style={{ width }} role="dialog" aria-modal="true">
        <div className="flex items-start justify-between gap-4 px-6 pt-5">
          <div>
            <div className="text-[17px] font-semibold leading-6 text-ink">{title}</div>
            {description && <div className="mt-1 text-[13.5px] leading-5 text-ink-2">{description}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 rounded p-1 text-ink-3 hover:bg-wash hover:text-ink">
            <X size={16} />
          </button>
        </div>
        {children && <div className="px-6 pb-5 pt-4">{children}</div>}
        {footer && <div className="flex items-center justify-end gap-2 rounded-b-xl border-t border-line bg-wash/60 px-6 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------- Key/value list (Stripe "Details") ---------------- */

export function KV({ rows, labelWidth = 160 }: { rows: [ReactNode, ReactNode][]; labelWidth?: number }) {
  return (
    <dl className="text-[13.5px]">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex gap-4 py-[7px]">
          <dt className="shrink-0 text-ink-2" style={{ width: labelWidth }}>
            {k}
          </dt>
          <dd className="min-w-0 flex-1 text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------------- Table primitives ---------------- */

export function Th({ children, className, align = "left" }: { children?: ReactNode; className?: string; align?: "left" | "right" | "center" }) {
  return (
    <th
      className={cx(
        "h-9 border-b border-line px-3 text-[12px] font-medium text-ink-2 first:pl-0 last:pr-0",
        align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, className, align = "left" }: { children?: ReactNode; className?: string; align?: "left" | "right" | "center" }) {
  return (
    <td
      className={cx(
        "h-11 border-b border-line px-3 text-[13px] first:pl-0 last:pr-0",
        align === "right" ? "text-right tnum" : align === "center" ? "text-center" : "",
        className,
      )}
    >
      {children}
    </td>
  );
}

/* ---------------- Empty state ---------------- */

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start rounded-lg border border-dashed border-line-2 px-8 py-10">
      {icon && <div className="mb-3 text-ink-3">{icon}</div>}
      <div className="text-[15px] font-semibold text-ink">{title}</div>
      {body && <div className="mt-1 max-w-[520px] text-[13.5px] leading-5 text-ink-2">{body}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ---------------- Inline status dot ---------------- */

export function StatusDot({ tone, pulse }: { tone: "ok" | "warn" | "bad" | "neutral"; pulse?: boolean }) {
  const c = { ok: "bg-[#21a453]", warn: "bg-[#e08a1e]", bad: "bg-bad", neutral: "bg-ink-3" }[tone];
  return <span className={cx("inline-block h-2 w-2 shrink-0 rounded-full", c, pulse && "pulse-dot")} aria-hidden />;
}

/* ---------------- Progress bar ---------------- */

export function Progress({ value, tone = "accent", indeterminate }: { value: number; tone?: "accent" | "ok" | "warn"; indeterminate?: boolean }) {
  const c = { accent: "bg-accent", ok: "bg-[#21a453]", warn: "bg-[#e08a1e]" }[tone];
  return (
    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-wash-2">
      {indeterminate ? (
        <div className={cx("indeterminate absolute inset-y-0 w-1/3 rounded-full", c)} />
      ) : (
        <div className={cx("h-full rounded-full transition-[width] duration-300", c)} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      )}
    </div>
  );
}

/* ---------------- Input ---------------- */

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12.5px] text-ink-2">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "h-9 w-full rounded-md bg-white px-3 text-[14px] text-ink shadow-btn outline-none placeholder:text-ink-3 focus:shadow-[0_0_0_1px_var(--color-accent),0_0_0_4px_rgb(85_70_255/0.15)]";

/* ---------------- Tooltip ---------------- */

/** Hover or focus to show a small note. Keeps explanations off the page until someone asks. */
export function Tip({ tip, children, align = "left", className }: { tip: ReactNode; children: ReactNode; align?: "left" | "right"; className?: string }) {
  return (
    <span className={cx("group/tip relative inline-flex", className)} tabIndex={0}>
      {children}
      <span
        role="tooltip"
        className={cx(
          "pointer-events-none invisible absolute top-[calc(100%+6px)] z-50 w-max max-w-[300px] rounded-md bg-white px-3 py-2 text-left text-[12.5px] font-normal leading-[18px] text-ink-2 opacity-0 shadow-pop transition-opacity duration-100 group-hover/tip:visible group-hover/tip:opacity-100 group-focus/tip:visible group-focus/tip:opacity-100",
          align === "right" ? "right-0" : "left-0",
        )}
      >
        {tip}
      </span>
    </span>
  );
}

/* ---------------- Stripe tag ---------------- */

/** Names the Stripe feature behind a billing section. Hover for how it's used. */
export function StripeTag({ children, tip, align }: { children: ReactNode; tip?: ReactNode; align?: "left" | "right" }) {
  const tag = (
    <span className="inline-flex h-[22px] cursor-default items-center gap-1 whitespace-nowrap rounded-full bg-accent-tint px-2 text-[11.5px] font-medium text-accent-ink">
      <span className="font-semibold">Stripe</span>
      <span className="text-accent-ink/80">{children}</span>
    </span>
  );
  return tip ? (
    <Tip tip={tip} align={align}>
      {tag}
    </Tip>
  ) : (
    tag
  );
}
