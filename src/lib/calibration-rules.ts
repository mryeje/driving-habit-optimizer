import type { RouteType } from "./sample-data";
import type { NewTripInput } from "./trips-store";

const CALIBRATION_KEY = "dho-calibration-examples-v1";

type CorrectionType =
  | "label_purpose"
  | "physical_location"
  | "walking"
  | "pass_through"
  | "bad_record"
  | "wrong_purpose";

interface CalibrationExample {
  correctionType?: CorrectionType;
  detectedLat: number;
  detectedLon: number;
  detectedLabel: string;
  detectedPurpose: RouteType;
  detectedConfidence: "high" | "medium" | "low";
  detectedSource: string;
  correctedLat: number;
  correctedLon: number;
  correctedLabel: string;
  correctedPurpose: RouteType;
  offsetM: number;
}

export interface CalibrationApplyResult {
  trips: NewTripInput[];
  excluded: number;
  correctedLocations: number;
  snappedLocations: number;
}

const EXCLUDE_MATCH_RADIUS_M = 300;
const CORRECTION_MATCH_RADIUS_M = 240;

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const d1 = ((lat2 - lat1) * Math.PI) / 180;
  const d2 = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(d1 / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(d2 / 2) ** 2;

  return 2 * r * Math.asin(Math.sqrt(a));
}

function minutesBetweenTimes(start: string | undefined, end: string | undefined) {
  if (!start || !end) return null;

  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);

  if (![sh, sm, eh, em].every(Number.isFinite)) return null;

  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff < 0) diff += 24 * 60;

  return diff;
}

function avgSpeedKmh(trip: NewTripInput) {
  const durationMin = minutesBetweenTimes(trip.departure, trip.arrival);

  if (!durationMin || durationMin <= 0) return null;
  if (!Number.isFinite(trip.distanceKm) || trip.distanceKm <= 0) return null;

  return trip.distanceKm / (durationMin / 60);
}

function isSuspiciousLocalTrip(trip: NewTripInput) {
  const speed = avgSpeedKmh(trip);
  const durationMin = minutesBetweenTimes(trip.departure, trip.arrival);

  if (speed === null || durationMin === null) return false;

  const startWeak = /^(geo:|near |area near |unknown)/i.test(trip.startLabel ?? "");
  const endWeak = /^(geo:|near |area near |unknown)/i.test(trip.endLabel ?? "");
  const weakEndpoints = startWeak || endWeak;

  // Normal walking/noisy movement.
  if (speed <= 7 && trip.distanceKm <= 5) return true;

  // Google sometimes compresses walk/noisy segments into very short durations,
  // causing fake high speeds. Treat short local weak-label segments as suspicious.
  if (trip.distanceKm <= 2 && durationMin <= 6 && weakEndpoints) return true;
  if (trip.distanceKm <= 3 && durationMin <= 12 && weakEndpoints) return true;

  // Longer but still local weak-label records are often mixed walking/waiting/pass-through.
  if (trip.distanceKm <= 5 && durationMin <= 25 && weakEndpoints) return true;

  // Slow short trips are suspicious even if Google called them vehicle.
  if (speed <= 10 && trip.distanceKm <= 3.5 && durationMin >= 8) return true;

  // Long duration with low speed usually means walking, waiting, or mixed bad segment.
  if (speed <= 12 && durationMin >= 20 && trip.distanceKm <= 6) return true;

  return false;
}

function loadCalibrationExamples(): CalibrationExample[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = localStorage.getItem(CALIBRATION_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function validExample(example: CalibrationExample) {
  return (
    Number.isFinite(example.detectedLat) &&
    Number.isFinite(example.detectedLon) &&
    Number.isFinite(example.correctedLat) &&
    Number.isFinite(example.correctedLon) &&
    Boolean(example.correctionType)
  );
}

function matchExample(
  lat: number | undefined,
  lon: number | undefined,
  examples: CalibrationExample[],
  radiusM: number,
) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  let best: { example: CalibrationExample; distanceM: number } | null = null;

  for (const example of examples) {
    if (!validExample(example)) continue;

    const distanceM = haversineM(lat!, lon!, example.detectedLat, example.detectedLon);

    if (distanceM <= radiusM && (!best || distanceM < best.distanceM)) {
      best = { example, distanceM };
    }
  }

  return best?.example ?? null;
}


function weakEndpoint(label: string | undefined, source: string | undefined) {
  const l = (label ?? "").trim().toLowerCase();

  return (
    !l ||
    l.startsWith("geo:") ||
    l.includes("unknown area") ||
    l.startsWith("near ") ||
    l.startsWith("area near ") ||
    source === "fallback" ||
    source === "softened" ||
    source === "activity-endpoint"
  );
}

function hardcodedFuzzyTripReject(trip: NewTripInput) {
  const speed = avgSpeedKmh(trip);
  const durationMin = minutesBetweenTimes(trip.departure, trip.arrival);

  if (speed === null || durationMin === null) return false;

  const startWeak = weakEndpoint(trip.startLabel, trip.startSource);
  const endWeak = weakEndpoint(trip.endLabel, trip.endSource);
  const bothWeak = startWeak && endWeak;

  // Very short, weak-endpoint fragments are usually not meaningful destinations.
  if (bothWeak && trip.distanceKm <= 1.5 && durationMin <= 5) return true;

  // Slow local movement with weak endpoints is often walking/mixed/noisy.
  if (bothWeak && trip.distanceKm <= 3 && durationMin >= 8 && speed <= 12) return true;

  // Short local weak fragments with compressed timestamps often appear as pass-throughs.
  if (bothWeak && trip.distanceKm <= 3 && durationMin <= 8) return true;

  // Long-ish low-speed local weak segments are usually walk/wait/mixed.
  if (bothWeak && trip.distanceKm <= 6 && durationMin >= 20 && speed <= 15) return true;

  return false;
}


function shouldExcludeTrip(trip: NewTripInput, examples: CalibrationExample[]) {
  const startMatch = matchExample(
    trip.startLat,
    trip.startLon,
    examples,
    EXCLUDE_MATCH_RADIUS_M,
  );

  const endMatch = matchExample(
    trip.endLat,
    trip.endLon,
    examples,
    EXCLUDE_MATCH_RADIUS_M,
  );

  const matches = [startMatch, endMatch].filter(Boolean) as CalibrationExample[];

  const hasWalkingMatch = matches.some((example) => example.correctionType === "walking");
  const hasPassThroughMatch = matches.some((example) => example.correctionType === "pass_through");
  const hasBadRecordMatch = matches.some((example) => example.correctionType === "bad_record");

  if (hasBadRecordMatch) return true;

  // General learned default from developer calibration:
  // obvious weak-endpoint local fragments should be removed even before
  // the user marks every single one.
  if (hardcodedFuzzyTripReject(trip)) return true;

  const suspiciousLocal = isSuspiciousLocalTrip(trip);

  // Walking calibration examples act like local exclusion evidence,
  // but only for short/noisy/local trips so real drives are not deleted.
  if (hasWalkingMatch && suspiciousLocal) return true;

  // Pass-through examples are similar, but still require suspicious local behavior.
  if (hasPassThroughMatch && suspiciousLocal) return true;

  return false;
}

function applyPointCorrection(args: {
  lat?: number;
  lon?: number;
  label: string;
  purpose?: RouteType;
  confidence?: "high" | "medium" | "low";
  source?: string;
  examples: CalibrationExample[];
}) {
  const match = matchExample(
    args.lat,
    args.lon,
    args.examples,
    CORRECTION_MATCH_RADIUS_M,
  );

  if (!match) {
    return {
      lat: args.lat,
      lon: args.lon,
      label: args.label,
      purpose: args.purpose,
      confidence: args.confidence,
      source: args.source,
      corrected: false,
      snapped: false,
    };
  }

  if (match.correctionType === "label_purpose") {
    return {
      lat: args.lat,
      lon: args.lon,
      label: match.correctedLabel,
      purpose: match.correctedPurpose,
      confidence: "high" as const,
      source: "calibration-label",
      corrected: true,
      snapped: false,
    };
  }

  if (match.correctionType === "wrong_purpose") {
    return {
      lat: args.lat,
      lon: args.lon,
      label: args.label,
      purpose: match.correctedPurpose,
      confidence: "high" as const,
      source: "calibration-purpose",
      corrected: true,
      snapped: false,
    };
  }

  if (match.correctionType === "physical_location") {
    return {
      lat: match.correctedLat,
      lon: match.correctedLon,
      label: match.correctedLabel,
      purpose: match.correctedPurpose,
      confidence: "high" as const,
      source: "calibration-snap",
      corrected: true,
      snapped: true,
    };
  }

  return {
    lat: args.lat,
    lon: args.lon,
    label: args.label,
    purpose: args.purpose,
    confidence: args.confidence,
    source: args.source,
    corrected: false,
    snapped: false,
  };
}

export function applyCalibrationRulesToTrips(
  trips: NewTripInput[],
): CalibrationApplyResult {
  const examples = loadCalibrationExamples().filter(validExample);

  if (!examples.length) {
    return {
      trips,
      excluded: 0,
      correctedLocations: 0,
      snappedLocations: 0,
    };
  }

  let excluded = 0;
  let correctedLocations = 0;
  let snappedLocations = 0;

  const kept: NewTripInput[] = [];

  for (const trip of trips) {
    if (shouldExcludeTrip(trip, examples)) {
      excluded += 1;
      continue;
    }

    const start = applyPointCorrection({
      lat: trip.startLat,
      lon: trip.startLon,
      label: trip.startLabel,
      purpose: trip.startPurpose,
      confidence: trip.startConfidence,
      source: trip.startSource,
      examples,
    });

    const end = applyPointCorrection({
      lat: trip.endLat,
      lon: trip.endLon,
      label: trip.endLabel,
      purpose: trip.endPurpose,
      confidence: trip.endConfidence,
      source: trip.endSource,
      examples,
    });

    if (start.corrected) correctedLocations += 1;
    if (end.corrected) correctedLocations += 1;
    if (start.snapped) snappedLocations += 1;
    if (end.snapped) snappedLocations += 1;

    kept.push({
      ...trip,

      startLat: start.lat,
      startLon: start.lon,
      startLabel: start.label,
      startPurpose: start.purpose,
      startConfidence: start.confidence,
      startSource: start.source,

      endLat: end.lat,
      endLon: end.lon,
      endLabel: end.label,
      endPurpose: end.purpose,
      endConfidence: end.confidence,
      endSource: end.source,

      routeType: end.purpose ?? trip.routeType,
    });
  }

  return {
    trips: kept,
    excluded,
    correctedLocations,
    snappedLocations,
  };
}
