"use client";

import { useSyncExternalStore } from "react";
import type { TourKind } from "./tour";

/**
 * Where someone is in the guided demo. Kept in localStorage so it survives page loads; null when off.
 * `spot` is the stop inside the step (spots.length means the step is done); a step past the last means finished.
 */
export type TourState = { step: number; spot?: number; record?: boolean; hidden?: boolean; accountId?: string; kind?: TourKind };

const KEY = "momentsearch:tour";
const OFFER_KEY = "momentsearch:tour-offer-dismissed";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: TourState | null } = { raw: null, value: null };

function read(): TourState | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return cache.value; // storage blocked: the tour lives in memory only
  }
  if (raw === cache.raw) return cache.value;
  let value: TourState | null = null;
  try {
    const v = raw ? JSON.parse(raw) : null;
    value = v && Number.isInteger(v.step) && v.step >= 0 && (v.spot == null || (Number.isInteger(v.spot) && v.spot >= 0)) ? v : null;
  } catch {
    value = null;
  }
  cache = { raw, value };
  return value;
}

export function setTour(next: TourState | null) {
  const raw = next ? JSON.stringify(next) : null;
  try {
    if (raw) localStorage.setItem(KEY, raw);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
  cache = { raw, value: next };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useTour(): TourState | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export function offerDismissed(): boolean {
  try {
    return localStorage.getItem(OFFER_KEY) === "1";
  } catch {
    return true;
  }
}

export function dismissOffer() {
  try {
    localStorage.setItem(OFFER_KEY, "1");
  } catch {
    /* storage blocked */
  }
}
