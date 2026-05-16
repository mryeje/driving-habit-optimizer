import type { RouteType } from "./sample-data";
import type { NewTripInput } from "./trips-store";

export interface TimelineParseResult {
  trips: NewTripInput[];
  imported: number;
  invalid: number;
  errors: string[];
}

interface GeoPoint {
  lat: number;
  lon: number;
}

interface VisitMatch {
  point: GeoPoint;
  semanticType: string;
  confidence: "high" | "medium" | "low";
  source: string;
}

const MAX_VISIT_GAP_MIN = 45;
const MAX_VISIT_MATCH_DISTANCE_M = 800;

function parseGeo(value: unknown): GeoPoint | null {
  if (typeof value !== "string") return null;

  let text = value.trim();
  if (text.startsWith("geo:")) text = text.slice(4);

  const [latRaw, lonRaw] = text.split(",");
  const lat = parseFloat(latRaw);
  const lon = parseFloat(lonRaw);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  return { lat, lon };
}

function haversineM(a: GeoPoint, b: GeoPoint) {
  const r = 6371000;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const d1 = ((b.lat - a.lat) * Math.PI) / 180;
  const d2 = ((b.lon - a.lon) * Math.PI) / 180;

  const x =
    Math.sin(d1 / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(d2 / 2) ** 2;

  return 2 * r * Math.asin(Math.sqrt(x));
}

function formatDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function formatTime(d: Date) {
  return d.toTimeString().slice(0, 5);
}

function durationFromDates(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 60000);
}

function minutesBetween(a: Date, b: Date): number {
  return Math.abs(b.getTime() - a.getTime()) / 60000;
}

function isVehicleActivity(item: any): boolean {
  return item?.activity?.topCandidate?.type === "in passenger vehicle";
}

function purposeFromSemanticType(type: string | undefined): RouteType {
  const t = (type ?? "").toLowerCase();

  if (t === "home") return "home";
  if (t.includes("work")) return "work";
  if (t.includes("school")) return "school";

  return "unknown";
}

function labelFromVisit(match: VisitMatch | null, fallback: GeoPoint) {
  if (!match) return `geo:${fallback.lat.toFixed(6)},${fallback.lon.toFixed(6)}`;

  const purpose = purposeFromSemanticType(match.semanticType);

  if (purpose === "home") return "Home";
  if (purpose === "work") return "Work";
  if (purpose === "school") return "School";

  return `geo:${match.point.lat.toFixed(6)},${match.point.lon.toFixed(6)}`;
}

function getVisitPoint(item: any): GeoPoint | null {
  return parseGeo(item?.visit?.topCandidate?.placeLocation);
}

function getVisitSemanticType(item: any): string {
  return String(item?.visit?.topCandidate?.semanticType ?? "Unknown");
}

function getVisitStart(item: any): Date | null {
  const d = new Date(item?.startTime);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getVisitEnd(item: any): Date | null {
  const d = new Date(item?.endTime);
  return Number.isNaN(d.getTime()) ? null : d;
}

function confidenceFromVisitDistance(distanceM: number): "high" | "medium" | "low" {
  if (distanceM <= 150) return "high";
  if (distanceM <= 500) return "medium";
  return "low";
}

function findPreviousVisit(records: any[], activityIndex: number, activityStart: Date, activityStartPoint: GeoPoint): VisitMatch | null {
  for (let i = activityIndex - 1; i >= Math.max(0, activityIndex - 5); i--) {
    const item = records[i];
    if (!item?.visit) continue;

    const visitPoint = getVisitPoint(item);
    const visitEnd = getVisitEnd(item);

    if (!visitPoint || !visitEnd) continue;

    const gapMin = minutesBetween(visitEnd, activityStart);
    if (gapMin > MAX_VISIT_GAP_MIN) continue;

    const distanceM = haversineM(visitPoint, activityStartPoint);
    if (distanceM > MAX_VISIT_MATCH_DISTANCE_M) continue;

    return {
      point: visitPoint,
      semanticType: getVisitSemanticType(item),
      confidence: confidenceFromVisitDistance(distanceM),
      source: "visit-match",
    };
  }

  return null;
}

function findNextVisit(records: any[], activityIndex: number, activityEnd: Date, activityEndPoint: GeoPoint): VisitMatch | null {
  for (let i = activityIndex + 1; i <= Math.min(records.length - 1, activityIndex + 5); i++) {
    const item = records[i];
    if (!item?.visit) continue;

    const visitPoint = getVisitPoint(item);
    const visitStart = getVisitStart(item);

    if (!visitPoint || !visitStart) continue;

    const gapMin = minutesBetween(activityEnd, visitStart);
    if (gapMin > MAX_VISIT_GAP_MIN) continue;

    const distanceM = haversineM(visitPoint, activityEndPoint);
    if (distanceM > MAX_VISIT_MATCH_DISTANCE_M) continue;

    return {
      point: visitPoint,
      semanticType: getVisitSemanticType(item),
      confidence: confidenceFromVisitDistance(distanceM),
      source: "visit-match",
    };
  }

  return null;
}

function isNoisyTrip(distanceKm: number, durationMin: number, activityType: string | undefined): boolean {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(durationMin)) return true;
  if (distanceKm < 0.5) return true;
  if (durationMin <= 0) return true;

  const avgSpeedKmh = distanceKm / (durationMin / 60);

  // Obvious walking/noisy movement, even if Google called it a vehicle.
  if (avgSpeedKmh < 6 && distanceKm < 3) return true;

  // Very slow, very long, short-distance records are usually mixed with stops.
  if (durationMin > 60 && avgSpeedKmh < 8) return true;

  return (
    activityType !== "in passenger vehicle" ||
    durationMin > 240 ||
    (durationMin > 90 && distanceKm < 15)
  );
}

export function parseGoogleTimelineJson(text: string): TimelineParseResult {
  const result: TimelineParseResult = {
    trips: [],
    imported: 0,
    invalid: 0,
    errors: [],
  };

  let data: unknown;

  try {
    data = JSON.parse(text);
  } catch {
    result.errors.push("Could not parse JSON file.");
    return result;
  }

  if (!Array.isArray(data)) {
    result.errors.push("Unsupported Google Timeline JSON format. Expected an array of timeline records.");
    return result;
  }

  const records = data as any[];

  for (let i = 0; i < records.length; i++) {
    const item = records[i];

    try {
      if (!isVehicleActivity(item)) {
        result.invalid += 1;
        continue;
      }

      const activityType = item?.activity?.topCandidate?.type;
      const rawStartGeo = parseGeo(item?.activity?.start);
      const rawEndGeo = parseGeo(item?.activity?.end);

      if (!rawStartGeo || !rawEndGeo) {
        result.invalid += 1;
        continue;
      }

      const start = new Date(item.startTime);
      const end = new Date(item.endTime);

      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        result.invalid += 1;
        continue;
      }

      const distanceKm = Number(item?.activity?.distanceMeters ?? 0) / 1000;
      const durationMin = durationFromDates(start, end);

      if (isNoisyTrip(distanceKm, durationMin, activityType)) {
        result.invalid += 1;
        continue;
      }

      const previousVisit = findPreviousVisit(records, i, start, rawStartGeo);
      const nextVisit = findNextVisit(records, i, end, rawEndGeo);

      const startGeo = previousVisit?.point ?? rawStartGeo;
      const endGeo = nextVisit?.point ?? rawEndGeo;

      const startPurpose = purposeFromSemanticType(previousVisit?.semanticType);
      const endPurpose = purposeFromSemanticType(nextVisit?.semanticType);

      result.trips.push({
        date: formatDate(start),
        startLabel: labelFromVisit(previousVisit, startGeo),
        endLabel: labelFromVisit(nextVisit, endGeo),
        departure: formatTime(start),
        arrival: formatTime(end),
        distanceKm: Math.round(distanceKm * 10) / 10,
        routeType: endPurpose !== "unknown" ? endPurpose : "unknown",

        startLat: startGeo.lat,
        startLon: startGeo.lon,
        endLat: endGeo.lat,
        endLon: endGeo.lon,

        startPurpose,
        endPurpose,
        startConfidence: previousVisit?.confidence ?? "low",
        endConfidence: nextVisit?.confidence ?? "low",
        startSource: previousVisit?.source ?? "activity-endpoint",
        endSource: nextVisit?.source ?? "activity-endpoint",
      });

      result.imported += 1;
    } catch {
      result.invalid += 1;
    }
  }

  if (!result.trips.length) {
    result.errors.push("No usable vehicle trips were found in this JSON file.");
  }

  return result;
}
