"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, ChevronUp, Minus, X } from "lucide-react";
import { useStore } from "@/lib/store";
import { tourSteps, type TourSpot } from "@/lib/tour";
import { companyForPreset } from "@/lib/company-workspaces";
import { dismissOffer, offerDismissed, setTour, useTour, type TourState } from "@/lib/tour-state";
import { cx, Spinner } from "@/components/ui/ui";

const GAP = 14; // between the highlighted element and the card
const EDGE = 12; // from the window's edges
const TOP = 64; // below the top bar
const PAD = 6; // the spotlight's breathing room around its element

type Box = { top: number; left: number; width: number; height: number };

const pathOf = (href: string) => href.split("?")[0].split("#")[0] || "/";
const onStep = (pathname: string, href: string) => {
  const p = pathOf(href);
  return p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(p + "/");
};

function findTarget(name: string): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/**
 * Follows an element's box on screen so the spotlight keeps up with scrolling and layout: every frame, on scroll
 * and resize, and on a slow timer for tabs in the background (where browsers pause animation frames).
 */
function useTargetBox(name: string | null): Box | null {
  const [measured, setMeasured] = useState<{ name: string; box: Box | null } | null>(null);
  useEffect(() => {
    if (!name) return;
    let raf = 0;
    let last = "-";
    const measure = () => {
      const r = findTarget(name)?.getBoundingClientRect();
      const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      const key = next ? [next.top, next.left, next.width, next.height].map(Math.round).join() : "";
      if (key !== last) {
        last = key;
        setMeasured({ name, box: next });
      }
    };
    const frame = () => {
      measure();
      raf = requestAnimationFrame(frame);
    };
    frame();
    const timer = window.setInterval(measure, 300);
    window.addEventListener("scroll", measure, { capture: true, passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
      window.removeEventListener("scroll", measure, { capture: true });
      window.removeEventListener("resize", measure);
    };
  }, [name]);
  return name && measured?.name === name ? measured.box : null;
}

/** Where the card goes next to the highlighted element: below, above, or beside it, else docked bottom right. */
function placeCard(box: Box | null, w: number, h: number): { top: number; left: number } | null {
  if (!box || typeof window === "undefined") return null;
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (W < 640 || box.top + box.height < TOP || box.top > H) return null;
  const x = (v: number) => Math.min(Math.max(v, EDGE), W - w - EDGE);
  const y = (v: number) => Math.min(Math.max(v, TOP), H - h - EDGE);
  const b = { top: box.top - PAD, left: box.left - PAD, right: box.left + box.width + PAD, bottom: box.top + box.height + PAD };
  const below = b.bottom + GAP + h <= H - EDGE ? { top: b.bottom + GAP, left: x(box.left + box.width / 2 - w / 2) } : null;
  const above = b.top - GAP - h >= TOP ? { top: b.top - GAP - h, left: x(box.left + box.width / 2 - w / 2) } : null;
  const right = b.right + GAP + w <= W - EDGE ? { top: y(box.top + box.height / 2 - h / 2), left: b.right + GAP } : null;
  const left = b.left - GAP - w >= EDGE ? { top: y(box.top + box.height / 2 - h / 2), left: b.left - GAP - w } : null;
  const sideFirst = box.width < W * 0.25 && box.left < W * 0.25; // a sidebar item: talk from its right
  return (sideFirst ? [right, below, above, left] : [below, above, right, left]).find(Boolean) ?? null;
}

/**
 * The guided demo as a product tour. Each step has a few spots: a spotlight on the real element, a card beside it
 * that says what it is and what to do, and the tour moves on when you click what it points at (Next works too).
 * The step counter opens the checklist. Skip tour is always one click away.
 * Keys: Alt+→ next, Alt+← back, Alt+H hide (in recording mode, hiding removes it from the shot entirely).
 * On the shared reviewer account, a first visit that didn't come through /demo gets a small offer instead.
 */
export function TourPanel() {
  const stored = useTour();
  const pathname = usePathname();
  const router = useRouter();
  const { state } = useStore();
  const company = companyForPreset(state.preset);
  // Before company workspaces, the reviewer was the only account with a tour.
  const tour = (stored?.accountId ? stored.accountId === state.account.id : state.preset === "reviewer") ? stored : null;
  const kind = tour?.kind ?? "product";
  const steps = useMemo(() => tourSteps(kind, company), [kind, company]);
  const [offer, setOffer] = useState(false);
  const [list, setList] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState({ w: 340, h: 220 });
  const tourRef = useRef<TourState | null>(tour);
  const scrolledFor = useRef("");
  const [gliding, setGliding] = useState(false); // slide to a new spot, but stick to the element while scrolling

  useEffect(() => {
    tourRef.current = tour;
  }, [tour]);

  useEffect(() => {
    setOffer(!tour && state?.preset === "reviewer" && !offerDismissed());
  }, [tour, state?.preset]);

  const finished = !!tour && tour.step >= steps.length;
  const step = tour && !finished ? steps[tour.step] : null;
  const spotIdx = tour?.spot ?? 0;
  const spot: TourSpot | null = step && spotIdx < step.spots.length ? step.spots[spotIdx] : null;
  const stepDone = !!step && !spot;
  const showing = !!step && !tour?.hidden;
  const box = useTargetBox(showing && spot && !list ? spot.target : null);
  const here = step ? onStep(pathname, step.href) : false;
  const spotKey = tour && spot ? `${state.account.id}:${tour.step}:${spotIdx}:${spot.target}` : "";

  const go = (n: number) => {
    const t = tourRef.current;
    if (!t) return;
    setList(false);
    if (n >= steps.length) {
      setTour({ ...t, step: steps.length, spot: 0, hidden: false });
      return;
    }
    const i = Math.max(0, n);
    setTour({ ...t, step: i, spot: 0, hidden: t.record ? t.hidden : false });
    const href = steps[i].href;
    if (window.location.pathname + window.location.search === href) return;
    // Ask consumes a new question once per mount. Other steps can navigate in place.
    if (pathname === "/ask" && pathOf(href) === "/ask") window.location.assign(href);
    else router.push(href);
  };

  const setSpot = (s: number) => {
    const t = tourRef.current;
    if (t) setTour({ ...t, spot: s });
  };

  const next = () => {
    if (!tour || !step) return;
    if (spot && spotIdx < step.spots.length - 1) setSpot(spotIdx + 1);
    else go(tour.step + 1);
  };

  const back = () => {
    if (!tour || !step) return;
    if (spotIdx > 0) setSpot(Math.min(spotIdx, step.spots.length) - 1);
    else if (tour.step > 0) go(tour.step - 1);
  };

  const skip = () => {
    dismissOffer();
    setTour(null);
  };

  // Measure the card so it can sit beside its element without spilling off screen.
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.offsetWidth, h = el.offsetHeight;
      setCard(previous => previous.w === w && previous.h === h ? previous : { w, h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [showing, finished]);

  useEffect(() => {
    if (!spotKey) return;
    setGliding(true);
    const t = window.setTimeout(() => setGliding(false), 260);
    return () => window.clearTimeout(t);
  }, [spotKey]);

  // Bring each new spot's element into view once.
  useEffect(() => {
    if (!spotKey || !box || scrolledFor.current === spotKey) return;
    scrolledFor.current = spotKey;
    const H = window.innerHeight;
    const fits = box.top >= TOP + 60 && box.top + Math.min(box.height, H * 0.5) <= H - 24;
    if (fits) return;
    const offset = box.height > H * 0.55 ? 140 : (H - box.height) / 2;
    const smooth = !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: Math.max(0, window.scrollY + box.top - offset), behavior: smooth ? "smooth" : "auto" });
  }, [spotKey, box]);

  // A "click" spot moves on when its element is clicked, like a real product tour.
  useEffect(() => {
    if (!showing || !spot || spot.advance !== "click" || !tour) return;
    const event = spot.completeOn;
    if (event) {
      const complete = () => setSpot(spotIdx + 1);
      window.addEventListener(event, complete);
      return () => window.removeEventListener(event, complete);
    }
    const want = spot.clickOn ?? spot.target;
    const at = `${tour.step}:${spotIdx}`;
    const onClick = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (!el || el.closest("[data-tour-ui]") || !el.closest(`[data-tour="${want}"]`)) return;
      if (spot.opensNext) {
        e.preventDefault();
        e.stopPropagation();
        go(tour.step + 1);
        return;
      }
      // Let the click do its own thing first (play, open, add a camera), then move on.
      window.setTimeout(() => {
        const t = tourRef.current;
        if (t && t.accountId === tour.accountId && t.kind === tour.kind && `${t.step}:${t.spot ?? 0}` === at) setTour({ ...t, spot: spotIdx + 1 });
      }, 450);
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showing, spot, tour?.step, spotIdx, pathname]);

  useEffect(() => {
    if (!tour || finished) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") back();
      else if (e.code === "KeyH") setTour({ ...tour, hidden: !tour.hidden });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour, pathname, finished]);

  const btn = "inline-flex h-8 items-center rounded-md px-3 text-[14px] font-medium";
  const primary = cx(btn, "bg-accent text-white hover:bg-accent-hover");
  const secondary = cx(btn, "bg-white text-ink shadow-btn hover:bg-wash");
  const quiet = cx(btn, "px-2 text-ink-2 hover:bg-wash hover:text-ink");

  if (!tour) {
    if (!offer) return null;
    return (
      <div data-tour-ui role="region" aria-label="Guided tour" data-testid="tour-offer" className="pop-in fixed bottom-4 right-4 z-[58] w-[min(340px,calc(100vw-24px))] rounded-lg bg-white p-4 shadow-pop">
        <p className="text-[15px] font-semibold text-ink">Take the 3-minute tour?</p>
        <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
          Try a question about the sample videos, play a cited moment, and watch a live camera alert.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            data-testid="tour-start"
            onClick={() => {
              setTour({ step: 0, spot: 0, accountId: state.account.id, kind: "product" });
              router.push(steps[0].href);
            }}
            className={primary}
          >
            Start the tour
          </button>
          <button
            type="button"
            data-testid="tour-skip"
            onClick={() => {
              dismissOffer();
              setOffer(false);
            }}
            className={quiet}
          >
            Skip
          </button>
        </div>
      </div>
    );
  }

  if (finished) {
    return (
      <div data-tour-ui role="region" aria-label="Guided tour" data-testid="tour-finished" className="pop-in fixed bottom-4 right-4 z-[58] w-[min(340px,calc(100vw-24px))] rounded-lg bg-white p-4 shadow-pop">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ok-bg text-ok">
          <Check size={17} strokeWidth={2.5} />
        </span>
        <p className="mt-2.5 text-[15px] font-semibold text-ink">That&apos;s the tour</p>
        <p className="mt-1 text-[13.5px] leading-5 text-ink-2">
          {kind === "company" && company ? `Continue reviewing evidence in ${company.navigation}.` : "Describe another scene or ask a question about your videos."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" data-testid="tour-explore" onClick={() => { dismissOffer(); setTour(null); router.push("/ask"); }} className={primary}>
            {kind === "company" ? "Back to workspace" : "Ask your library"}
          </button>
        </div>
      </div>
    );
  }

  if (!step) return null;
  const n = tour.step + 1;
  const last = n === steps.length;
  const after = steps[tour.step + 1];

  if (tour.hidden) {
    if (tour.record) return null; // recording: out of the shot; Alt+H brings it back
    return (
      <button
        type="button"
        data-tour-ui
        data-testid="tour-show"
        onClick={() => setTour({ ...tour, hidden: false })}
        className="fixed bottom-4 right-4 z-[58] inline-flex h-9 items-center gap-2 rounded-full bg-white px-3.5 text-[13px] font-medium text-ink shadow-pop hover:bg-wash"
      >
        Tour, step {n} of {steps.length}
        <ChevronUp size={14} className="text-ink-3" />
      </button>
    );
  }

  const pos = list || stepDone ? null : placeCard(box, card.w, card.h);
  const waiting = spot && !box;
  const nextLabel = spot && spotIdx < step.spots.length - 1 ? "Next" : last ? "Finish" : "Next step";

  return (
    <>
      {box && spot && !list && (
        <div
          aria-hidden
          data-tour-ui
          className={cx("pointer-events-none fixed z-[55] rounded-[10px]", gliding && "transition-[top,left,width,height] duration-200 ease-out")}
          style={{
            top: box.top - PAD,
            left: box.left - PAD,
            width: box.width + PAD * 2,
            height: box.height + PAD * 2,
            boxShadow: "0 0 0 2px var(--color-accent), 0 0 0 9999px rgb(26 29 43 / 0.2)",
          }}
        >
          {spot.advance === "click" && <div className="tour-pulse absolute inset-0 rounded-[10px]" />}
        </div>
      )}

      <div
        ref={cardRef}
        data-tour-ui
        role="dialog"
        aria-modal="false"
        aria-label={`Guided tour, step ${n} of ${steps.length}, ${step.title}`}
        data-testid="tour-panel"
        data-step={n}
        data-step-id={step.id}
        data-spot={spot ? spotIdx + 1 : "done"}
        data-target={spot?.target}
        className={cx(
          "fixed z-[58] flex max-h-[calc(100vh-96px)] w-[min(340px,calc(100vw-24px))] flex-col rounded-lg bg-white shadow-pop",
          pos ? gliding && "transition-[top,left] duration-200 ease-out" : "bottom-4 right-4",
        )}
        style={pos ? { top: pos.top, left: pos.left } : undefined}
      >
        {/* progress: one bar per step, the current one fills spot by spot */}
        <div className="flex gap-1 px-4 pt-3.5" aria-hidden>
          {steps.map((s, i) => {
            const fill = i < tour.step ? 1 : i > tour.step ? 0 : Math.min(1, spotIdx / s.spots.length);
            return (
              <span key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-wash-2">
                <span className="block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${fill * 100}%` }} />
              </span>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 px-4 pt-2">
          <button
            type="button"
            data-testid="tour-checklist"
            aria-expanded={list}
            onClick={() => setList((v) => !v)}
            className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-[12.5px] font-medium text-ink-3 hover:bg-wash hover:text-ink"
          >
            <span aria-live="polite">
              Step {n} of {steps.length}
            </span>
            <ChevronDown size={13} className={cx("transition-transform", list && "rotate-180")} />
          </button>
          <div className="flex items-center">
            <button type="button" aria-label="Hide the tour" title="Hide (Alt+H)" onClick={() => setTour({ ...tour, hidden: true })} className="rounded p-1 text-ink-3 hover:bg-wash hover:text-ink">
              <Minus size={15} />
            </button>
            <button type="button" aria-label="End the tour" data-testid="tour-exit" onClick={skip} className="rounded p-1 text-ink-3 hover:bg-wash hover:text-ink">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="thin-scroll min-h-0 overflow-y-auto px-4 pb-3">
          {list ? (
            <ol className="mt-1.5 space-y-0.5" data-testid="tour-steps">
              {steps.map((s, i) => {
                const done = i < tour.step;
                const current = i === tour.step;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => go(i)}
                      className={cx(
                        "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13.5px] hover:bg-wash",
                        current ? "font-semibold text-ink" : done ? "text-ink-2" : "text-ink-2",
                      )}
                    >
                      <span
                        className={cx(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                          done ? "bg-accent text-white" : current ? "bg-accent-tint text-accent-ink" : "bg-wash-2 text-ink-3",
                        )}
                      >
                        {done ? <Check size={12} strokeWidth={3} /> : i + 1}
                      </span>
                      {s.title}
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : stepDone ? (
            <div className="pt-1.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ok-bg text-ok">
                <Check size={15} strokeWidth={2.5} />
              </span>
              <h2 className="mt-2 text-[16px] font-semibold leading-6 text-ink">{last ? "Last step done" : "Nice, step done"}</h2>
              <p className="mt-1 text-[13.5px] leading-5 text-ink-2">{after ? `Up next: ${after.title}. ${after.summary}` : "One click to wrap up."}</p>
            </div>
          ) : (
            spot && (
              <div className="pt-1.5">
                <h2 className="text-[16px] font-semibold leading-6 text-ink">{spot.title}</h2>
                <p className="mt-1 text-[13.5px] leading-5 text-ink-2">{spot.body}</p>
                {waiting && (
                  <p className="mt-2.5 flex items-center gap-2 text-[13px] text-ink-3" role="status">
                    {here ? (
                      <>
                        <Spinner size={13} />
                        {spot.waiting ?? "Loading…"}
                      </>
                    ) : (
                      "This happens on another page. Open this step to go there."
                    )}
                  </p>
                )}
              </div>
            )
          )}
          {tour.record && !list && (
            <div className="mt-3 rounded-md bg-accent-tint px-3 py-2.5">
              <h3 className="text-[12.5px] font-semibold text-accent-ink">Say</h3>
              <p className="mt-0.5 text-[13.5px] leading-5 text-ink">{step.say}</p>
              <p className="mt-2 text-[12px] leading-4 text-ink-3">Alt+H hides the tour for the take. Alt+→ moves on.</p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2.5">
          <button type="button" data-testid="tour-skip" onClick={skip} className={quiet}>
            Skip tour
          </button>
          <div className="flex items-center gap-1.5">
            {(tour.step > 0 || spotIdx > 0) && (
              <button type="button" data-testid="tour-back" onClick={back} className={quiet}>
                Back
              </button>
            )}
            {stepDone ? (
              <button type="button" data-testid="tour-next" onClick={() => go(tour.step + 1)} className={primary}>
                {last ? "Finish" : "Next step"}
              </button>
            ) : waiting && !here ? (
              <button type="button" data-testid="tour-open-step" onClick={() => go(tour.step)} className={primary}>
                Open this step
              </button>
            ) : (
              <button type="button" data-testid="tour-next" onClick={next} className={spot?.advance === "click" && box ? secondary : primary}>
                {nextLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
