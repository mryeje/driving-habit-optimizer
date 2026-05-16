import { useSyncExternalStore } from "react";
import { sampleTrips, type Trip, type RouteType } from "./sample-data";

const KEY = "dho-trips-v1";

let userTrips: Trip[] = [];
let hydrated = false;
const listeners = new Set<() => void>();
const EMPTY: Trip[] = [];

function load(): Trip[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Trip[]) : [];
  } catch {
    return [];
  }
}

function ensureHydrated() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  userTrips = load();
  queueMicrotask(emit);
}

export function loadDemoData() {
  ensureHydrated();
  userTrips = [...sampleTrips];
  persist();
  emit();
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(userTrips));
  } catch {}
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

function snapshot(): Trip[] {
  return userTrips;
}

function serverSnapshot(): Trip[] {
  return EMPTY;
}


const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function weekdayFromDate(date: string): string {
  const d = new Date(date + "T00:00:00");
  return WEEKDAYS[d.getDay()] ?? "";
}

export function durationFromTimes(departure: string, arrival: string): number {
  const [dh, dm] = departure.split(":").map(Number);
  const [ah, am] = arrival.split(":").map(Number);
  const diff = ah * 60 + am - (dh * 60 + dm);
  return diff < 0 ? diff + 24 * 60 : diff;
}

export interface NewTripInput {
  date: string;
  startLabel: string;
  endLabel: string;
  departure: string;
  arrival: string;
  distanceKm: number;
  routeType: RouteType;

  // Optional richer import metadata
  startLat?: number;
  startLon?: number;
  endLat?: number;
  endLon?: number;
  startClusterId?: string;
  endClusterId?: string;
  startPurpose?: RouteType;
  endPurpose?: RouteType;
  startConfidence?: "high" | "medium" | "low";
  endConfidence?: "high" | "medium" | "low";
  startSource?: string;
  endSource?: string;
}

function buildTrip(input: NewTripInput): Trip {
  return {
    id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: input.date,
    weekday: weekdayFromDate(input.date),
    startLabel: input.startLabel,
    endLabel: input.endLabel,
    departure: input.departure,
    arrival: input.arrival,
    distanceKm: input.distanceKm,
    durationMin: durationFromTimes(input.departure, input.arrival),
    routeType: input.routeType,

    startLat: input.startLat,
    startLon: input.startLon,
    endLat: input.endLat,
    endLon: input.endLon,
    startClusterId: input.startClusterId,
    endClusterId: input.endClusterId,
    startPurpose: input.startPurpose,
    endPurpose: input.endPurpose,
    startConfidence: input.startConfidence,
    endConfidence: input.endConfidence,
    startSource: input.startSource,
    endSource: input.endSource,
  };
}

export function addTrip(input: NewTripInput) {
  ensureHydrated();
  userTrips = [...userTrips, buildTrip(input)];
  persist();
  emit();
}

function tripKey(t: {
  date: string;
  departure: string;
  startLabel: string;
  endLabel: string;
  distanceKm: number;
  startLat?: number;
  startLon?: number;
  endLat?: number;
  endLon?: number;
}) {
  const start =
    Number.isFinite(t.startLat) && Number.isFinite(t.startLon)
      ? `${t.startLat?.toFixed(5)},${t.startLon?.toFixed(5)}`
      : t.startLabel.toLowerCase();

  const end =
    Number.isFinite(t.endLat) && Number.isFinite(t.endLon)
      ? `${t.endLat?.toFixed(5)},${t.endLon?.toFixed(5)}`
      : t.endLabel.toLowerCase();

  return `${t.date}|${t.departure}|${start}|${end}|${t.distanceKm.toFixed(2)}`;
}

export function addTrips(inputs: NewTripInput[]): { added: number; duplicates: number } {
  if (!inputs.length) return { added: 0, duplicates: 0 };
  ensureHydrated();
  const existing = new Set(userTrips.map(tripKey));
  const built: Trip[] = [];
  let duplicates = 0;
  inputs.forEach((i, idx) => {
    const key = tripKey(i);
    if (existing.has(key)) {
      duplicates += 1;
      return;
    }
    existing.add(key);
    built.push({
      ...buildTrip(i),
      id: `u-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    });
  });
  if (built.length) {
    userTrips = [...userTrips, ...built];
    persist();
    emit();
  }
  return { added: built.length, duplicates };
}

export function clearTrips() {
  ensureHydrated();
  if (userTrips.length === 0) return;
  userTrips = [];
  persist();
  emit();
}

export function useUserTrips(): Trip[] {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

export function useAllTrips(): Trip[] {
  return useUserTrips();
}

export function getAllTripsSnapshot(): Trip[] {
  return [...userTrips];
}


