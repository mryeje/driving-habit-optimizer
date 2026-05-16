import type { NewTripInput } from "./trips-store";

export interface TimelineParseResult {
  trips: NewTripInput[];
  imported: number;
  invalid: number;
  errors: string[];
}

function parseGeo(value: unknown): { lat: number; lon: number } | null {
  if (typeof value !== "string") return null;

  let text = value.trim();
  if (text.startsWith("geo:")) text = text.slice(4);

  const [latRaw, lonRaw] = text.split(",");
  const lat = parseFloat(latRaw);
  const lon = parseFloat(lonRaw);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  return { lat, lon };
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

function isVehicleActivity(item: any): boolean {
  return item?.activity?.topCandidate?.type === "in passenger vehicle";
}

function isNoisyTrip(distanceKm: number, durationMin: number): boolean {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(durationMin)) return true;
  if (distanceKm < 0.5) return true;

  const avgSpeedKmh = distanceKm / (durationMin / 60);

  return (
    durationMin <= 0 ||
    durationMin > 240 ||
    (durationMin > 90 && distanceKm < 15) ||
    (durationMin > 60 && avgSpeedKmh < 5)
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

  for (const item of data as any[]) {
    try {
      if (!isVehicleActivity(item)) {
        result.invalid += 1;
        continue;
      }

      const startGeo = parseGeo(item?.activity?.start);
      const endGeo = parseGeo(item?.activity?.end);

      if (!startGeo || !endGeo) {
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

      if (isNoisyTrip(distanceKm, durationMin)) {
        result.invalid += 1;
        continue;
      }

      result.trips.push({
        date: formatDate(start),
        startLabel: `geo:${startGeo.lat.toFixed(6)},${startGeo.lon.toFixed(6)}`,
        endLabel: `geo:${endGeo.lat.toFixed(6)},${endGeo.lon.toFixed(6)}`,
        departure: formatTime(start),
        arrival: formatTime(end),
        distanceKm: Math.round(distanceKm * 10) / 10,
        routeType: "unknown",

        startLat: startGeo.lat,
        startLon: startGeo.lon,
        endLat: endGeo.lat,
        endLon: endGeo.lon,
        startPurpose: "unknown",
        endPurpose: "unknown",
        startConfidence: "low",
        endConfidence: "low",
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
