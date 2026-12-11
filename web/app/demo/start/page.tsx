"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createSession } from "@/lib/api";
import { companies } from "@/lib/company-workspaces";
import { tourSteps } from "@/lib/tour";
import { dismissOffer, setTour } from "@/lib/tour-state";

function Launch() {
  const params = useSearchParams();
  const slug = params.get("company");
  const task = params.get("task") === "1";
  const record = params.get("record") === "1";
  const step = params.get("step");
  const query = params.get("q")?.trim().slice(0, 2000);
  const mode = params.get("tour");
  const guided = mode !== "0" && (mode === "1" || record || step !== null || (!slug && !task));
  const pending = useRef<{ preset: string; session: ReturnType<typeof createSession> } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const company = slug ? companies.find((c) => c.slug === slug) : companies[0];
    if (!company) {
      window.location.replace("/demo");
      return;
    }
    let active = true;
    if (pending.current?.preset !== company.preset) {
      pending.current = { preset: company.preset, session: createSession({ preset: company.preset }) };
    }
    pending.current.session
      .then((session) => {
        if (!active) return;
        if (guided) {
          const kind = slug ? "company" : "product";
          const steps = tourSteps(kind, company);
          const index = Math.max(0, Math.min(steps.length - 1, (Math.trunc(Number(step)) || 1) - 1));
          setTour({ accountId: session.account_id, kind, step: index, spot: 0, record });
          window.location.replace(steps[index].href);
        } else {
          if (mode === "0") dismissOffer();
          setTour(null);
          window.location.replace(task ? "/ask?q=" + encodeURIComponent(query || company.analysisPrompts[0]) : "/");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [slug, task, guided, record, step, mode, query]);
  return (
    <main className="p-10">
      <p role="status">{error || "Opening company workspace…"}</p>
      <a href="/demo" className="text-accent">
        All workspaces
      </a>
    </main>
  );
}
export default function Start() {
  return (
    <Suspense>
      <Launch />
    </Suspense>
  );
}
