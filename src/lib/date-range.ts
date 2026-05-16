import { useSyncExternalStore } from "react";
import type { Trip } from "./sample-data";

export type DateRangePreset = "week" | "month" | "all" | "custom";

export interface DateRange {
  preset: DateRangePreset;
  /** ISO yyyy-mm-dd, only used when preset === "custom" */
  from?: string;
  /** ISO yyyy-mm-dd, only used when preset === "custom" */
  to?: string;
}

const KEY = "dho-date-range-v1";
const DEFAULT: DateRange = { preset: "week" };

let current: DateRange = DEFAULT;
let hydrated = false;
const listeners = new Set<() => void>();

function load(): DateRange {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const parsed = JSON.parse(raw) as DateRange;
    if (!parsed || !parsed.preset) return DEFAULT;
    return parsed;
  } catch {
    return DEFAULT;
  }
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {}
}

function ensureHydrated() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  current = load();
  queueMicrotask(emit);
}

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  ensureHydrated();
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function snapshot(): DateRange {
  return current;
}

function serverSnapshot(): DateRange {
  return DEFAULT;
}

export function setDateRange(next: DateRange) {
  ensureHydrated();
  current = next;
  persist();
  emit();
}

export function useDateRange(): DateRange {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

// ---------- range resolution ----------

function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Resolve a preset to inclusive [from, to] ISO strings, or null for "all". */
export function resolveRange(range: DateRange, now: Date = new Date()): { from: string; to: string } | null {
  if (range.preset === "all") return null;
  if (range.preset === "custom") {
    if (!range.from || !range.to) return null;
    const [from, to] = range.from <= range.to ? [range.from, range.to] : [range.to, range.from];
    return { from, to };
  }
  if (range.preset === "week") {
    // Last 7 days including today
    const end = new Date(now);
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { from: toISO(start), to: toISO(end) };
  }
  // month: last 30 days including today
  const end = new Date(now);
  const start = new Date(now);
  start.setDate(start.getDate() - 29);
  return { from: toISO(start), to: toISO(end) };
}

export function filterTripsByRange(trips: Trip[], range: DateRange): Trip[] {
  const r = resolveRange(range);
  if (!r) return trips;
  return trips.filter((t) => t.date >= r.from && t.date <= r.to);
}

export function formatRangeLabel(range: DateRange): string {
  const r = resolveRange(range);
  if (!r) return "All time";
  if (range.preset === "week") return `This week · ${r.from} → ${r.to}`;
  if (range.preset === "month") return `This month · ${r.from} → ${r.to}`;
  return `Custom · ${r.from} → ${r.to}`;
}
