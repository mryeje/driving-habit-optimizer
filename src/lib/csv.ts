import type { RouteType } from "./sample-data";
import type { NewTripInput } from "./trips-store";

const VALID_TYPES: RouteType[] = [
  "commute",
  "errand",
  "fastest",
  "smooth-flow",
  "school",
  "sports",
  "medical",
  "home",
  "work",
  "unknown",
];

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

export function parseTripsCsv(text: string): CsvParseResult {
  const result: CsvParseResult = { trips: [], imported: 0, invalid: 0, errors: [] };
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) {
    result.errors.push("CSV is empty.");
    return result;
  }

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx: Record<string, number> = {};
  REQUIRED.forEach((col) => (idx[col] = header.indexOf(col)));
  const missing = REQUIRED.filter((c) => idx[c] === -1);
  if (missing.length) {
    result.errors.push(`Missing required columns: ${missing.join(", ")}.`);
    return result;
  }

  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const get = (k: (typeof REQUIRED)[number]) => (cells[idx[k]] ?? "").trim();

    const date = get("date");
    const start = get("start");
    const end = get("end");
    const dep = normalizeTime(get("departure_time"));
    const arr = normalizeTime(get("arrival_time"));
    const distance = parseFloat(get("distance_km"));
    const rt = get("route_type").toLowerCase() as RouteType;

    const ok =
      DATE_RE.test(date) &&
      start &&
      end &&
      dep &&
      arr &&
      Number.isFinite(distance) &&
      distance > 0 &&
      VALID_TYPES.includes(rt);

    if (!ok) {
      result.invalid += 1;
      continue;
    }

    result.trips.push({
      date,
      startLabel: start,
      endLabel: end,
      departure: dep!,
      arrival: arr!,
      distanceKm: distance,
      routeType: rt,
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

