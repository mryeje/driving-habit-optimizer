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

const EXCLUDE_MATCH_RADIUS_M = 140;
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

  return matches.some((example) =>
    ["walking", "pass_through", "bad_record"].includes(example.correctionType ?? ""),
  );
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
