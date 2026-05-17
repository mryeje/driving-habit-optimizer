import type { RouteType } from "./sample-data";
import type { NewTripInput } from "./trips-store";

const VALID_TYPES: RouteType[] = [
  "commute",
  "errand",
  "grocery",
  "visit",
  "fastest",
  "smooth-flow",
  "school",
  "sports",
  "medical",
  "home",
  "work",
  "unknown",
];

const WEAK_TYPES = new Set<RouteType>(["home", "work", "unknown"]);

export interface CsvParseResult {
  trips: NewTripInput[];
  imported: number;
  invalid: number;
  errors: string[];
}

const REQUIRED = [
  "date",
  "start",
  "end",
  "departure_time",
  "arrival_time",
  "distance_km",
  "route_type",
] as const;

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const c = line[i];

    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }

  out.push(cur);
  return out.map((s) => s.trim());
}

const TIME_RE = /^\d{1,2}:\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeTime(v: string): string | null {
  if (!TIME_RE.test(v)) return null;
  const [h, m] = v.split(":");
  return `${h.padStart(2, "0")}:${m}`;
}

function csvDurationFromTimes(departure: string, arrival: string): number {
  const [dh, dm] = departure.split(":").map(Number);
  const [ah, am] = arrival.split(":").map(Number);
  const diff = ah * 60 + am - (dh * 60 + dm);
  return diff < 0 ? diff + 24 * 60 : diff;
}

function normalizeRouteType(v: string | undefined): RouteType | undefined {
  const normalized = (v ?? "").trim().toLowerCase() as RouteType;
  return VALID_TYPES.includes(normalized) ? normalized : undefined;
}

function optionalNumber(v: string | undefined): number | undefined {
  if (!v || !v.trim()) return undefined;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
}

function optionalConfidence(v: string | undefined): "high" | "medium" | "low" | undefined {
  const normalized = (v ?? "").trim().toLowerCase();
  if (normalized === "high" || normalized === "medium" || normalized === "low") {
    return normalized;
  }
  return undefined;
}

function inferPurposeFromLabel(label: string): RouteType {
  const l = label.toLowerCase();

  if (
    ["school", "elementary", "middle school", "high school", "college", "university"].some((x) =>
      l.includes(x),
    )
  ) {
    return "school";
  }

  if (["doctor", "clinic", "hospital", "medical", "dentist"].some((x) => l.includes(x))) {
    return "medical";
  }

  if (["gym", "arena", "sports", "boxing", "volleyball", "recreation"].some((x) => l.includes(x))) {
    return "sports";
  }

  if (
    [
      "grocery",
      "walmart",
      "sobeys",
      "superstore",
      "costco",
      "pharmacy",
      "mall",
      "store",
      "restaurant",
      "cafe",
      "coffee",
      "tim hortons",
      "gas",
      "tire",
      "service",
      "hardware",
      "pets",
      "dollarama",
      "freshii",
      "irving",
      "ultramar",
    ].some((x) => l.includes(x))
  ) {
    return "grocery";
  }

  if (
    ["friend", "family", "visit", "grandparent", "grandma", "grandpa", "mom", "dad", "parents"].some((x) =>
      l.includes(x),
    )
  ) {
    return "visit";
  }

  if (l === "home" || l.includes("home")) return "home";
  if (l === "work" || l.includes("work")) return "work";

  return "unknown";
}

function chooseRouteType(args: {
  rawRouteType: RouteType;
  startLabel: string;
  endLabel: string;
  startPurpose?: RouteType;
  endPurpose?: RouteType;
}): RouteType {
  const { rawRouteType, startLabel, endLabel, startPurpose, endPurpose } = args;

  const start = startPurpose ?? inferPurposeFromLabel(startLabel);
  const end = endPurpose ?? inferPurposeFromLabel(endLabel);

  const meaningful = (p: RouteType | undefined) => Boolean(p && !WEAK_TYPES.has(p));

  if (meaningful(end)) return end;

  if ((end === "home" || end === "work") && meaningful(start)) return start;

  if (!WEAK_TYPES.has(rawRouteType)) return rawRouteType;

  if (start === "home" && end === "home") return "home";

  return rawRouteType === "unknown" ? "unknown" : rawRouteType;
}

export function parseTripsCsv(text: string): CsvParseResult {
  const result: CsvParseResult = { trips: [], imported: 0, invalid: 0, errors: [] };
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);

  if (!lines.length) {
    result.errors.push("CSV is empty.");
    return result;
  }

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx: Record<string, number> = {};

  REQUIRED.forEach((col) => {
    idx[col] = header.indexOf(col);
  });

  const missing = REQUIRED.filter((c) => idx[c] === -1);
  if (missing.length) {
    result.errors.push(`Missing required columns: ${missing.join(", ")}.`);
    return result;
  }

  const getOptional = (cells: string[], key: string) => {
    const i = header.indexOf(key);
    return i >= 0 ? (cells[i] ?? "").trim() : "";
  };

  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const get = (k: (typeof REQUIRED)[number]) => (cells[idx[k]] ?? "").trim();

    const date = get("date");
    const start = get("start");
    const end = get("end");
    const dep = normalizeTime(get("departure_time"));
    const arr = normalizeTime(get("arrival_time"));
    const distance = parseFloat(get("distance_km"));
    const rawRouteType = normalizeRouteType(get("route_type"));

    const startPurpose = normalizeRouteType(getOptional(cells, "start_purpose"));
    const endPurpose = normalizeRouteType(getOptional(cells, "end_purpose"));

    const baseOk =
      DATE_RE.test(date) &&
      start &&
      end &&
      dep &&
      arr &&
      Number.isFinite(distance) &&
      distance > 0 &&
      rawRouteType;

    if (!baseOk) {
      result.invalid += 1;
      continue;
    }

    const durationMin = csvDurationFromTimes(dep!, arr!);
    const avgSpeedKmh = distance / (durationMin / 60);

    const noisyDuration =
      durationMin > 240 ||
      (durationMin > 90 && distance < 15) ||
      (durationMin > 60 && avgSpeedKmh < 5);

    if (noisyDuration) {
      result.invalid += 1;
      continue;
    }

    const routeType = chooseRouteType({
      rawRouteType,
      startLabel: start,
      endLabel: end,
      startPurpose,
      endPurpose,
    });

    result.trips.push({
      date,
      startLabel: start,
      endLabel: end,
      departure: dep!,
      arrival: arr!,
      distanceKm: distance,
      routeType,

      startLat: optionalNumber(getOptional(cells, "start_lat")),
      startLon: optionalNumber(getOptional(cells, "start_lon")),
      endLat: optionalNumber(getOptional(cells, "end_lat")),
      endLon: optionalNumber(getOptional(cells, "end_lon")),
      startClusterId: getOptional(cells, "start_cluster_id") || undefined,
      endClusterId: getOptional(cells, "end_cluster_id") || undefined,
      startPurpose,
      endPurpose,
      startConfidence: optionalConfidence(getOptional(cells, "start_confidence")),
      endConfidence: optionalConfidence(getOptional(cells, "end_confidence")),
    });

    result.imported += 1;
  }

  return result;
}

export const SAMPLE_CSV = `date,start,end,departure_time,arrival_time,distance_km,route_type
2026-05-11,Home,Work,08:05,08:42,18.4,commute
2026-05-11,Work,Gym,17:15,17:35,6.2,errand
2026-05-11,Gym,Home,18:30,18:50,6.4,errand
2026-05-12,Home,Work,07:50,08:18,18.4,smooth-flow
2026-05-12,Work,Home,17:05,17:45,18.6,commute
`;