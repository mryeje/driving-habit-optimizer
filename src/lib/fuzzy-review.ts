import type { RouteType } from "./sample-data";
import { saveLocationOverride } from "./location-overrides";

export const TRIPS_KEY = "dho-trips-v1";
export const CALIBRATION_KEY = "dho-calibration-examples-v1";

export const PURPOSES: RouteType[] = [
  "school",
  "errand",
  "grocery",
  "visit",
  "medical",
  "sports",
  "work",
  "home",
  "unknown",
];

export type FuzzyAction =
  | "real_place"
  | "walking"
  | "pass_through"
  | "bad_record"
  | "skip";

export interface TripLike {
  date?: string;
  departure?: string;
  arrival?: string;
  distanceKm?: number;
  durationMin?: number;
  routeType?: RouteType;

  startLabel?: string;
  endLabel?: string;
  startLat?: number;
  startLon?: number;
  endLat?: number;
  endLon?: number;
  startPurpose?: RouteType;
  endPurpose?: RouteType;
  startConfidence?: "high" | "medium" | "low";
  endConfidence?: "high" | "medium" | "low";
  startSource?: string;
  endSource?: string;
}

export interface FuzzyLocation {
  id: string;
  lat: number;
  lon: number;
  label: string;
  purpose: RouteType;
  confidence: "high" | "medium" | "low";
  source: string;
  count: number;
  examples: string[];
  reasons: string[];
}

export interface OsmCandidate {
  label: string;
  purpose: RouteType;
  lat: number;
  lon: number;
  distanceM: number;
  source: string;
  score: number;
}

interface CalibrationExample {
  id: string;
  createdAt: string;
  correctionType:
    | "label_purpose"
    | "physical_location"
    | "walking"
    | "pass_through"
    | "bad_record"
    | "wrong_purpose";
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
  count: number;
  examples: string[];
  note: string;
  offsetM: number;
}

export function loadTrips(): TripLike[] {
  try {
    const raw = localStorage.getItem(TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTrips(trips: TripLike[]) {
  localStorage.setItem(TRIPS_KEY, JSON.stringify(trips));
}

function loadCalibrationExamples(): CalibrationExample[] {
  try {
    const raw = localStorage.getItem(CALIBRATION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCalibrationExample(example: CalibrationExample) {
  const existing = loadCalibrationExamples();
  localStorage.setItem(CALIBRATION_KEY, JSON.stringify([example, ...existing]));
}

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number) {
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

function coordKey(lat: number, lon: number) {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

export function looksFuzzy(label?: string, confidence?: string, source?: string) {
  const l = (label ?? "").trim().toLowerCase();

  return (
    !l ||
    l.includes("unknown area") ||
    l.startsWith("near ") ||
    l.startsWith("area near ") ||
    l.startsWith("geo:") ||
    confidence === "low" ||
    source === "fallback" ||
    source === "softened" ||
    source === "activity-endpoint" ||
    source === "nominatim"
  );
}

function reasonsFor(label?: string, confidence?: string, source?: string) {
  const reasons: string[] = [];
  const l = (label ?? "").trim().toLowerCase();

  if (l.includes("unknown area")) reasons.push("unknown label");
  if (l.startsWith("near ")) reasons.push("nearby road/address");
  if (l.startsWith("area near ")) reasons.push("soft label");
  if (l.startsWith("geo:")) reasons.push("raw coordinate");
  if (confidence === "low") reasons.push("low confidence");
  if (source === "fallback") reasons.push("fallback");
  if (source === "softened") reasons.push("softened");
  if (source === "activity-endpoint") reasons.push("activity endpoint only");
  if (source === "nominatim") reasons.push("address lookup");

  return reasons;
}

function groupKey(groups: Map<string, FuzzyLocation>, lat: number, lon: number) {
  for (const item of groups.values()) {
    if (haversineM(lat, lon, item.lat, item.lon) <= 180) {
      return item.id;
    }
  }

  return coordKey(lat, lon);
}

function addUnique(list: string[], value: string | undefined, limit: number) {
  if (!value) return;
  if (list.includes(value)) return;
  if (list.length >= limit) return;
  list.push(value);
}

export function buildFuzzyLocations(trips: TripLike[]) {
  const groups = new Map<string, FuzzyLocation>();

  const addPoint = (args: {
    lat?: number;
    lon?: number;
    label?: string;
    purpose?: RouteType;
    confidence?: "high" | "medium" | "low";
    source?: string;
    routeType?: RouteType;
    example?: string;
  }) => {
    if (!Number.isFinite(args.lat) || !Number.isFinite(args.lon)) return;
    if (!looksFuzzy(args.label, args.confidence, args.source)) return;

    const lat = args.lat!;
    const lon = args.lon!;
    const id = groupKey(groups, lat, lon);
    const label = args.label || "Unknown Area";
    const purpose = args.purpose ?? args.routeType ?? "unknown";
    const confidence = args.confidence ?? "low";
    const source = args.source ?? "unknown";
    const reasons = reasonsFor(label, confidence, source);

    const existing = groups.get(id);

    if (!existing) {
      groups.set(id, {
        id,
        lat,
        lon,
        label,
        purpose,
        confidence,
        source,
        count: 1,
        examples: args.example ? [args.example] : [],
        reasons,
      });
      return;
    }

    existing.count += 1;
    existing.lat = (existing.lat * (existing.count - 1) + lat) / existing.count;
    existing.lon = (existing.lon * (existing.count - 1) + lon) / existing.count;

    addUnique(existing.examples, args.example, 4);

    for (const reason of reasons) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
    }

    if (
      existing.label.toLowerCase().includes("unknown area") &&
      !label.toLowerCase().includes("unknown area")
    ) {
      existing.label = label;
      existing.purpose = purpose;
      existing.source = source;
    }

    if (existing.confidence !== "low" && confidence === "low") {
      existing.confidence = "low";
    }
  };

  for (const trip of trips) {
    const example = `${trip.startLabel ?? "Unknown"} to ${trip.endLabel ?? "Unknown"}`;

    addPoint({
      lat: trip.startLat,
      lon: trip.startLon,
      label: trip.startLabel,
      purpose: trip.startPurpose,
      confidence: trip.startConfidence,
      source: trip.startSource,
      routeType: trip.routeType,
      example,
    });

    addPoint({
      lat: trip.endLat,
      lon: trip.endLon,
      label: trip.endLabel,
      purpose: trip.endPurpose,
      confidence: trip.endConfidence,
      source: trip.endSource,
      routeType: trip.routeType,
      example,
    });
  }

  return Array.from(groups.values())
    .filter((item) => item.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}

function purposeFromOsmTags(tags: Record<string, string | undefined>): RouteType {
  const amenity = tags.amenity?.toLowerCase();
  const shop = tags.shop?.toLowerCase();
  const leisure = tags.leisure?.toLowerCase();
  const tourism = tags.tourism?.toLowerCase();

  if (amenity === "school" || amenity === "college" || amenity === "university" || amenity === "kindergarten") return "school";
  if (amenity === "hospital" || amenity === "clinic" || amenity === "doctors" || amenity === "dentist" || amenity === "pharmacy" || shop === "chemist") return "medical";
  if (leisure === "sports_centre" || leisure === "fitness_centre" || leisure === "stadium" || leisure === "pitch") return "sports";
  if (

    shop === "supermarket" ||
    shop === "convenience" ||
    shop === "greengrocer" ||
    shop === "grocery" ||
    shop === "deli" ||
    shop === "bakery"

  ) return "grocery";

  if (shop || amenity === "restaurant" || amenity === "cafe" || amenity === "fast_food" || amenity === "fuel" || amenity === "bank" || tourism === "hotel") return "errand";

  return "unknown";
}

function osmScore(tags: Record<string, string | undefined>, distanceM: number) {
  let score = 0;
  const name = tags.name?.trim();
  if (name) score += 100;

  const amenity = tags.amenity?.toLowerCase();
  const shop = tags.shop?.toLowerCase();
  const leisure = tags.leisure?.toLowerCase();
  const building = tags.building?.toLowerCase();
  const highway = tags.highway?.toLowerCase();

  if (amenity === "school" || amenity === "college" || amenity === "university") score += 90;
  if (shop) score += 75;
  if (amenity === "restaurant" || amenity === "cafe" || amenity === "fast_food") score += 70;
  if (amenity === "pharmacy" || amenity === "clinic" || amenity === "doctors") score += 75;
  if (leisure === "sports_centre" || leisure === "fitness_centre" || leisure === "stadium") score += 70;
  if (building && name) score += 35;

  if (highway) score -= 100;
  if (leisure === "park" || leisure === "playground") score -= 25;
  if (amenity === "parking") score -= 20;

  score -= Math.min(distanceM, 600) / 8;
  return score;
}

export async function getNearbyOsmCandidates(lat: number, lon: number): Promise<OsmCandidate[]> {
  const radiusM = 550;

  const query = `
    [out:json][timeout:12];
    (
      node(around:${radiusM},${lat},${lon})["name"];
      way(around:${radiusM},${lat},${lon})["name"];
      relation(around:${radiusM},${lat},${lon})["name"];
    );
    out center tags;
  `;

  try {
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: query,
    });

    if (!res.ok) return [];

    const data = await res.json();
    const elements = Array.isArray(data?.elements) ? data.elements : [];

    const candidates: OsmCandidate[] = [];

    for (const el of elements) {
      const tags = (el.tags ?? {}) as Record<string, string | undefined>;
      const label = tags.name?.trim();
      if (!label) continue;

      const poiLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
      const poiLon = typeof el.lon === "number" ? el.lon : el.center?.lon;

      if (!Number.isFinite(poiLat) || !Number.isFinite(poiLon)) continue;

      const distanceM = haversineM(lat, lon, poiLat, poiLon);
      const score = osmScore(tags, distanceM);

      if (score < 35) continue;

      candidates.push({
        label,
        purpose: purposeFromOsmTags(tags),
        lat: poiLat,
        lon: poiLon,
        distanceM,
        source: "overpass-candidate",
        score,
      });
    }

    return candidates
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  } catch {
    return [];
  }
}

export function applyRealPlaceCorrection(args: {
  item: FuzzyLocation;
  label: string;
  purpose: RouteType;
  correctedLat: number;
  correctedLon: number;
}) {
  const trips = loadTrips();
  const matchRadiusM = 240;
  const offsetM = haversineM(args.item.lat, args.item.lon, args.correctedLat, args.correctedLon);
  const correctionType = offsetM > 20 ? "physical_location" : "label_purpose";

  const updatedTrips = trips.map((trip) => {
    const startMatch =
      Number.isFinite(trip.startLat) &&
      Number.isFinite(trip.startLon) &&
      haversineM(trip.startLat!, trip.startLon!, args.item.lat, args.item.lon) <= matchRadiusM;

    const endMatch =
      Number.isFinite(trip.endLat) &&
      Number.isFinite(trip.endLon) &&
      haversineM(trip.endLat!, trip.endLon!, args.item.lat, args.item.lon) <= matchRadiusM;

    return {
      ...trip,
      ...(startMatch
        ? {
            startLat: args.correctedLat,
            startLon: args.correctedLon,
            startLabel: args.label,
            startPurpose: args.purpose,
            startConfidence: "high" as const,
            startSource: "fuzzy-review",
          }
        : {}),
      ...(endMatch
        ? {
            endLat: args.correctedLat,
            endLon: args.correctedLon,
            endLabel: args.label,
            endPurpose: args.purpose,
            endConfidence: "high" as const,
            endSource: "fuzzy-review",
            routeType: args.purpose,
          }
        : {}),
    };
  });

  saveTrips(updatedTrips);

  saveLocationOverride(args.item.lat, args.item.lon, {
    label: args.label,
    purpose: args.purpose,
    confidence: "high",
    source: "user-override",
  });

  saveCalibrationExample({
    id: `${Date.now()}-${args.item.id}`,
    createdAt: new Date().toISOString(),
    correctionType,
    detectedLat: args.item.lat,
    detectedLon: args.item.lon,
    detectedLabel: args.item.label,
    detectedPurpose: args.item.purpose,
    detectedConfidence: args.item.confidence,
    detectedSource: args.item.source,
    correctedLat: args.correctedLat,
    correctedLon: args.correctedLon,
    correctedLabel: args.label,
    correctedPurpose: args.purpose,
    count: args.item.count,
    examples: args.item.examples,
    note: "Saved from import fuzzy review.",
    offsetM,
  });

  return updatedTrips;
}

export function applyExclusionCorrection(args: {
  item: FuzzyLocation;
  type: "walking" | "pass_through" | "bad_record";
}) {
  const trips = loadTrips();
  const matchRadiusM = 240;

  const updatedTrips = trips.filter((trip) => {
    const startMatch =
      Number.isFinite(trip.startLat) &&
      Number.isFinite(trip.startLon) &&
      haversineM(trip.startLat!, trip.startLon!, args.item.lat, args.item.lon) <= matchRadiusM;

    const endMatch =
      Number.isFinite(trip.endLat) &&
      Number.isFinite(trip.endLon) &&
      haversineM(trip.endLat!, trip.endLon!, args.item.lat, args.item.lon) <= matchRadiusM;

    return !(startMatch || endMatch);
  });

  saveTrips(updatedTrips);

  saveCalibrationExample({
    id: `${Date.now()}-${args.item.id}`,
    createdAt: new Date().toISOString(),
    correctionType: args.type,
    detectedLat: args.item.lat,
    detectedLon: args.item.lon,
    detectedLabel: args.item.label,
    detectedPurpose: args.item.purpose,
    detectedConfidence: args.item.confidence,
    detectedSource: args.item.source,
    correctedLat: args.item.lat,
    correctedLon: args.item.lon,
    correctedLabel: args.item.label,
    correctedPurpose: args.item.purpose,
    count: args.item.count,
    examples: args.item.examples,
    note: `Marked as ${args.type} from import fuzzy review.`,
    offsetM: 0,
  });

  return updatedTrips;
}
