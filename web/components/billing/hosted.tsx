"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, FlaskConical } from "lucide-react";
import { errorMessage } from "@/lib/store";
import { Button, Spinner, cx } from "@/components/ui/ui";

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] text-ink", className)}>
      <span className="relative flex h-6 w-6 items-center justify-center rounded-md bg-ink">
        <span className="absolute left-[6px] top-[6px] h-3 w-[3px] rounded-full bg-white/50" />
        <span className="absolute left-[11px] top-[6px] h-3 w-[3px] rounded-full bg-white" />
        <span className="absolute left-[16px] top-[9px] h-[6px] w-[3px] rounded-full bg-[#ffc65c]" />
      </span>
      MomentSearch
    </span>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="group inline-flex items-center gap-1.5 text-[13.5px] font-medium text-ink-2 hover:text-ink">
      <ChevronLeft size={16} className="text-ink-3 transition-transform group-hover:-translate-x-0.5" />
      {children}
    </Link>
  );
}

export function TestNote({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-start gap-2 text-[12.5px] leading-[18px] text-ink-3", className)}>
      <FlaskConical size={14} className="mt-0.5 shrink-0" />
      <span>{children ?? "Test payment, no real charge."}</span>
    </div>
  );
}

/**
 * Old in-console payment pages now hand straight off to Stripe's hosted pages.
 * `go` redirects (and resolves true) or throws; false means nothing to open.
 */
export function Handoff({ title, go, backHref, backLabel = "Back to MomentSearch" }: { title: string; go: () => Promise<boolean>; backHref: string; backLabel?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);

  useEffect(() => {
    if (started.current === attempt) return; // StrictMode runs effects twice: one session per attempt
    started.current = attempt;
    setError(null);
    go()
      .then((ok) => !ok && setError("There's nothing to open here."))
      .catch((e) => setError(errorMessage(e, "Couldn't reach Stripe. Try again.")));
  }, [attempt, go]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-wash px-6">
      <div className="w-full max-w-[420px] rounded-xl bg-white px-8 py-8 shadow-btn">
        <Wordmark />
        <div className="mt-6 flex items-center gap-2.5 text-[17px] font-semibold text-ink">
          {!error && <Spinner size={15} />}
          {error ? "That didn't work" : title}
        </div>
        <p className="mt-1.5 text-[14px] leading-5 text-ink-2">{error ?? "Taking you to Stripe. This takes a second."}</p>
        <div className="mt-6 flex items-center gap-3">
          {error && (
            <Button size="sm" variant="primary" onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </Button>
          )}
          <BackLink href={backHref}>{backLabel}</BackLink>
        </div>
      </div>
    </div>
  );
}
