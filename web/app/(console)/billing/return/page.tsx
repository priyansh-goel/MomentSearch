"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { errorMessage, useStore } from "@/lib/store";
import { Button, Spinner } from "@/components/ui/ui";
import { toast } from "@/components/ui/toast";
import { BackLink } from "@/components/billing/hosted";
import { safeReturn, withParam } from "@/components/billing/helpers";

// Stripe Checkout's success_url lands here: /billing/return?session_id=cs_...&return=/path
type Confirm = {
  status: "fulfilled" | "unpaid" | "incomplete" | "ignored";
  kind?: "topup" | "card_setup";
  account_id?: string;
  grant?: { amount_micro?: number } | null;
  reason?: string;
};

export default function BillingReturnPage() {
  return (
    <Suspense>
      <BillingReturn />
    </Suspense>
  );
}

function BillingReturn() {
  const params = useSearchParams();
  const router = useRouter();
  const { state, confirmCheckout, switchAccount } = useStore();
  const sessionId = params.get("session_id") ?? "";
  const returnTo = safeReturn(params.get("return"));
  const [problem, setProblem] = useState<{ title: string; body: string; retry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);
  const accountId = state.account.id;

  const run = useCallback(async () => {
    if (!sessionId) return setProblem({ title: "Nothing to confirm", body: "This link has no Checkout session. Your balance hasn't changed.", retry: false });
    setProblem(null);
    try {
      const out = (await confirmCheckout(sessionId)) as Confirm;
      if (out.status !== "fulfilled") {
        const unpaid = out.status === "unpaid" || out.status === "incomplete";
        return setProblem({
          title: unpaid ? "Stripe hasn't finished yet" : "Nothing was added",
          body: unpaid ? "The payment isn't complete yet. Check again in a moment. You won't be charged twice." : "Stripe didn't match this payment to your account.",
          retry: unpaid,
        });
      }
      // The money went to the account that started Checkout. Show that one.
      if (out.account_id && out.account_id !== accountId) await switchAccount(out.account_id);
      const card = out.kind === "card_setup";
      const usd = Math.round((out.grant?.amount_micro ?? 0) / 10_000) / 100;
      // Pages that resume a paused action (indexing, a question) send their own toast.
      if (!/resume=1|[?&](q|history)=/.test(returnTo)) {
        toast(
          card
            ? { tone: "success", title: "Card saved. Spend cap lifted.", description: "Usage past your credit now goes on the monthly invoice." }
            : { tone: "success", title: "Credit added", description: "It's ready to use." },
        );
      }
      router.replace(card ? withParam(returnTo, "card", "1") : withParam(returnTo, "topup", String(usd || 1)));
    } catch (e) {
      setProblem({ title: "Couldn't confirm with Stripe", body: errorMessage(e, "Try again. You won't be charged twice."), retry: true });
    }
  }, [sessionId, confirmCheckout, accountId, switchAccount, returnTo, router]);

  useEffect(() => {
    if (started.current === attempt) return; // StrictMode runs effects twice: confirm once per attempt
    started.current = attempt;
    void run();
  }, [attempt, run]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="w-full max-w-[420px] text-center">
        {problem ? (
          <>
            <div className="text-[17px] font-semibold text-ink">{problem.title}</div>
            <p className="mt-1.5 text-[14px] leading-5 text-ink-2">{problem.body}</p>
            <div className="mt-5 flex items-center justify-center gap-4">
              {problem.retry && (
                <Button size="sm" variant="primary" onClick={() => setAttempt((a) => a + 1)}>
                  Check again
                </Button>
              )}
              <BackLink href={returnTo}>Back to MomentSearch</BackLink>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-center gap-2.5 text-[17px] font-semibold text-ink">
              <Spinner size={15} />
              Adding your credit
            </div>
            <p className="mt-1.5 text-[14px] leading-5 text-ink-2">Confirming with Stripe. This takes a second.</p>
          </>
        )}
      </div>
    </div>
  );
}
