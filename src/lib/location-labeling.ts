import type { RouteType } from "./sample-data";
import type { NewTripInput } from "./trips-store";
import { getLocationOverride, saveLocationOverride, shouldAutoSaveLocation } from "./location-overrides";

const CLUSTER_RADIUS_M = 140;

// New cache version so old bad guesses like nearby parks do not keep coming back.
const CACHE_PREFIX = "dho-location-label-v3:";

const LOOKUP_DELAY_MS = 700;
const POI_RADIUS_M = 750;
const MAX_LOOKUP_CLUSTERS = 10;
const OVERPASS_TIMEOUT_MS = 4500;
const NOMINATIM_TIMEOUT_MS = 3500;

type Confidence = "high" | "medium" | "low";

type LabelSource =
  | "time-pattern"
  | "cache"
  | "overpass"
  | "nominatim"
  | "fallback"
  | "softened"
  | "user-override"
  | "auto-saved";

interface LocationPoint {
  tripIndex: number;
  side: "start" | "end";
  lat: number;
  lon: number;
  label: string;
  purpose?: RouteType;
  confidence?: Confidence;
  source?: string;
  date: string;
  time: string;
}

interface Cluster {
  id: string;
  lat: number;
  lon: number;
  points: LocationPoint[];
  label: string;
  purpose: RouteType;
  confidence: Confidence;
  source: LabelSource;
}

interface NominatimResponse {
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string>;
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: {
    lat: number;
    lon: number;
  };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

interface LabelResult {
  label: string;
  purpose: RouteType;
  confidence: Confidence;
  source: LabelSource;
  fromCache: boolean;
}

export interface LocationLabelingResult {
  trips: NewTripInput[];
  clusters: number;
  lookedUp: number;
  fromCache: number;
  skipped: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

function cacheKey(lat: number, lon: number) {
  return `${CACHE_PREFIX}${lat.toFixed(5)},${lon.toFixed(5)}`;
}

function weakLabel(label: string, purpose?: RouteType, confidence?: Confidence) {
  const l = label.toLowerCase();

  return (
    l.includes("unknown") ||
    l.includes("pass-through") ||
    l.startsWith("near ") ||
    l.startsWith("geo:") ||
    purpose === "unknown" ||
    confidence === "low"
  );
}

function inferPurpose(label: string, extra = ""): RouteType {
  const l = `${label} ${extra}`.toLowerCase();

  if (
    ["school", "elementary", "middle school", "high school", "college", "university", "academy"].some((x) =>
      l.includes(x),
    )
  ) {
    return "school";
  }

  if (["doctor", "clinic", "hospital", "medical", "dentist", "healthcare"].some((x) => l.includes(x))) {
    return "medical";
  }

  if (["gym", "arena", "sports", "boxing", "volleyball", "fitness", "recreation"].some((x) => l.includes(x))) {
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
      "fuel",
      "tire",
      "service",
      "hardware",
      "pets",
      "dollarama",
      "freshii",
      "irving",
      "ultramar",
      "petro-canada",
      "shop",
    ].some((x) => l.includes(x))
  ) {
    return "grocery";
  }

  if (l === "home" || l.includes(" home")) return "home";
  if (l === "work" || l.includes(" work")) return "work";

  return "unknown";
}

function chooseRouteType(startPurpose: RouteType, endPurpose: RouteType, raw: RouteType): RouteType {
  const weak = new Set<RouteType>(["home", "work", "unknown"]);

  if (!weak.has(endPurpose)) return endPurpose;
  if ((endPurpose === "home" || endPurpose === "work") && !weak.has(startPurpose)) return startPurpose;
  if (!weak.has(raw)) return raw;
  if (startPurpose === "home" && endPurpose === "home") return "home";

  return raw === "unknown" ? "unknown" : raw;
}

function isWeekend(date: string) {
  const d = new Date(`${date}T00:00:00`);
  const day = d.getDay();
  return day === 0 || day === 6;
}

function clusterSchoolPattern(cluster: Cluster) {
  let score = 0;

  for (const point of cluster.points) {
    const hour = parseInt(point.time.slice(0, 2), 10);
    const weekday = !isWeekend(point.date);

    if (!weekday) continue;

    // Morning drop-off.
    if (hour >= 7 && hour <= 9) score += 2;

    // Lunch / pickup / school-day movement.
    if (hour >= 11 && hour <= 15) score += 1.5;

    // After school.
    if (hour >= 15 && hour <= 17) score += 1;
  }

  if (cluster.points.length >= 3) score += 2;
  if (cluster.points.length >= 6) score += 2;

  return score;
}

function clusterRecreationPattern(cluster: Cluster) {
  let score = 0;

  for (const point of cluster.points) {
    const hour = parseInt(point.time.slice(0, 2), 10);

    if (isWeekend(point.date)) score += 2;
    if (hour >= 17 || hour <= 6) score += 1.5;
  }

  return score;
}

function labelFromNominatim(data: NominatimResponse, fallback: string) {
  const address = data.address ?? {};

  const named =
    data.name ||
    address.amenity ||
    address.shop ||
    address.building ||
    address.tourism ||
    address.leisure ||
    address.office ||
    address.healthcare;

  if (named) return named;

  const town =
    address.city ||
    address.town ||
    address.village ||
    address.municipality ||
    address.county;

  if (address.road && town) return `Near ${address.road}, ${town}`;
  if (address.road) return `Near ${address.road}`;
  if (address.neighbourhood) return address.neighbourhood;
  if (address.suburb) return address.suburb;
  if (town) return town;

  return fallback;
}

function confidenceFromDistance(distanceM: number, purpose: RouteType, schoolPatternScore: number): Confidence {
  if (distanceM <= 150) return "high";
  if (distanceM <= 350) return "medium";

  // A school slightly farther away can still be plausible if the timing pattern screams school.
  if (purpose === "school" && distanceM <= 750 && schoolPatternScore >= 4) return "medium";

  return "low";
}

function confidenceFromLabel(label: string, fallbackLabel: string): Confidence {
  if (!label || label === fallbackLabel) return "low";
  if (label.startsWith("Near ")) return "medium";
  return "medium";
}

function softenLowConfidenceLabel(label: string, confidence: Confidence, source: LabelSource): { label: string; source: LabelSource } {
  if (confidence !== "low") return { label, source };
  if (label.startsWith("Area near ")) return { label, source };

  // Do not present far/weak POI matches as certain facts.
  return {
    label: `Area near ${label}`,
    source: "softened",
  };
}

function buildClusters(trips: NewTripInput[]): Cluster[] {
  const points: LocationPoint[] = [];

  trips.forEach((trip, tripIndex) => {
    if (Number.isFinite(trip.startLat) && Number.isFinite(trip.startLon)) {
      points.push({
        tripIndex,
        side: "start",
        lat: trip.startLat!,
        lon: trip.startLon!,
        label: trip.startLabel,
        purpose: trip.startPurpose,
        confidence: trip.startConfidence,
        source: trip.startSource,
        date: trip.date,
        time: trip.departure,
      });
    }

    if (Number.isFinite(trip.endLat) && Number.isFinite(trip.endLon)) {
      points.push({
        tripIndex,
        side: "end",
        lat: trip.endLat!,
        lon: trip.endLon!,
        label: trip.endLabel,
        purpose: trip.endPurpose,
        confidence: trip.endConfidence,
        source: trip.endSource,
        date: trip.date,
        time: trip.arrival,
      });
    }
  });

  const clusters: Cluster[] = [];

  for (const point of points) {
    let match: Cluster | undefined;

    for (const cluster of clusters) {
      if (haversineM(point.lat, point.lon, cluster.lat, cluster.lon) <= CLUSTER_RADIUS_M) {
        match = cluster;
        break;
      }
    }

    if (!match) {
      clusters.push({
        id: `cluster-${clusters.length + 1}`,
        lat: point.lat,
        lon: point.lon,
        points: [point],
        label: point.label,
        purpose: point.purpose ?? inferPurpose(point.label),
        confidence: point.confidence ?? "low",
        source: (point.source as any) ?? "fallback",
      });
    } else {
      match.points.push(point);
      const n = match.points.length;
      match.lat = (match.lat * (n - 1) + point.lat) / n;
      match.lon = (match.lon * (n - 1) + point.lon) / n;
    }
  }

  return clusters;
}

function detectHome(clusters: Cluster[]) {
  let best: Cluster | undefined;
  let bestScore = -1;

  for (const cluster of clusters) {
    let score = cluster.points.length;

    for (const point of cluster.points) {
      const hour = parseInt(point.time.slice(0, 2), 10);
      if (hour >= 18 || hour <= 6) score += 3;
      if (hour >= 6 && hour <= 9) score += 1;
    }

    if (score > bestScore) {
      best = cluster;
      bestScore = score;
    }
  }

  if (best && best.points.length >= 3) {
    best.label = "Home";
    best.purpose = "home";
    best.confidence = "high";
    best.source = "time-pattern";
  }
}

function overpassQuery(lat: number, lon: number) {
  return `
[out:json][timeout:8];
(
  node(around:${POI_RADIUS_M},${lat},${lon})["name"]["amenity"];
  node(around:${POI_RADIUS_M},${lat},${lon})["name"]["shop"];
  node(around:${POI_RADIUS_M},${lat},${lon})["name"]["leisure"];
  node(around:${POI_RADIUS_M},${lat},${lon})["name"]["tourism"];
  node(around:${POI_RADIUS_M},${lat},${lon})["name"]["healthcare"];
  node(around:${POI_RADIUS_M},${lat},${lon})["name"]["office"];

  way(around:${POI_RADIUS_M},${lat},${lon})["name"]["amenity"];
  way(around:${POI_RADIUS_M},${lat},${lon})["name"]["shop"];
  way(around:${POI_RADIUS_M},${lat},${lon})["name"]["leisure"];
  way(around:${POI_RADIUS_M},${lat},${lon})["name"]["tourism"];
  way(around:${POI_RADIUS_M},${lat},${lon})["name"]["healthcare"];
  way(around:${POI_RADIUS_M},${lat},${lon})["name"]["office"];
);
out center 25;
`;
}

function poiExtraText(tags: Record<string, string>) {
  return Object.entries(tags)
    .map(([k, v]) => `${k}:${v}`)
    .join(" ");
}

function isParkLike(label: string, tags: Record<string, string>) {
  const l = `${label} ${poiExtraText(tags)}`.toLowerCase();

  return (
    l.includes(" park") ||
    l.includes("playground") ||
    l.includes("leisure:park") ||
    l.includes("leisure:pitch")
  );
}

function scorePoi(element: OverpassElement, cluster: Cluster) {
  const tags = element.tags ?? {};
  const name = tags.name ?? "";
  const purpose = inferPurpose(name, poiExtraText(tags));

  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !name) return null;

  const distanceM = haversineM(cluster.lat, cluster.lon, lat!, lon!);
  const schoolPattern = clusterSchoolPattern(cluster);
  const recreationPattern = clusterRecreationPattern(cluster);
  const parkLike = isParkLike(name, tags);

  let score = Math.max(0, 1500 - distanceM);

  if (purpose === "school") score += 5000;
  else if (purpose === "grocery") score += 3200;
  else if (purpose === "errand") score += 3000;
  else if (purpose === "sports") score += 2600;
  else if (purpose === "medical") score += 2600;
  else score += 900;

  // School-like repeated weekday timing should beat parks/roads/weak POIs.
  if (purpose === "school" && schoolPattern >= 4) score += 5000;
  if (purpose === "school" && cluster.points.length >= 3) score += 1500;

  // Parks often sit near schools. Do not over-trust them unless the timing looks recreational.
  if (parkLike && schoolPattern >= 4) score -= 4500;
  if (parkLike && recreationPattern < 3) score -= 2200;
  if (parkLike && recreationPattern >= 3) score += 1200;

  // Far named POIs should not win unless they are schools with strong pattern support.
  if (distanceM > 450 && !(purpose === "school" && schoolPattern >= 4)) score -= 2500;
  if (distanceM > 650 && !(purpose === "school" && schoolPattern >= 5)) score -= 5000;

  const confidence = confidenceFromDistance(distanceM, purpose, schoolPattern);

  return {
    label: name,
    purpose,
    distanceM,
    confidence,
    score,
  };
}

async function lookupOverpass(cluster: Cluster) {
  const query = overpassQuery(cluster.lat, cluster.lon);

  const response = await fetchWithTimeout(
    "https://overpass-api.de/api/interpreter",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Accept: "application/json",
      },
      body: new URLSearchParams({ data: query }).toString(),
    },
    OVERPASS_TIMEOUT_MS,
  );

  if (!response.ok) return null;

  const data = (await response.json()) as OverpassResponse;
  const elements = data.elements ?? [];

  const scored = elements
    .map((element) => scorePoi(element, cluster))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.score - a.score);

  const best = scored[0];

  if (!best) return null;

  // Avoid bad far-away guesses from one-off clusters.
  if (cluster.points.length < 2 && best.distanceM > 300) return null;

  // Avoid extremely weak guesses.
  if (best.confidence === "low" && best.score < 1800) return null;

  const softened = softenLowConfidenceLabel(best.label, best.confidence, "overpass");

  return {
    label: softened.label,
    purpose: best.purpose,
    confidence: best.confidence,
    source: softened.source === "softened" ? "softened" : "overpass",
  };
}

async function lookupNominatim(cluster: Cluster) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    cluster.lat,
  )}&lon=${encodeURIComponent(cluster.lon)}&zoom=18&addressdetails=1`;

  const response = await fetchWithTimeout(
    url,
    {
      headers: {
        Accept: "application/json",
      },
    },
    NOMINATIM_TIMEOUT_MS,
  );

  if (!response.ok) return null;

  const data = (await response.json()) as NominatimResponse;
  const label = labelFromNominatim(data, cluster.label);
  const purpose = inferPurpose(label, `${data.category ?? ""} ${data.type ?? ""} ${JSON.stringify(data.address ?? {})}`);
  const confidence = confidenceFromLabel(label, cluster.label);
  const softened = softenLowConfidenceLabel(label, confidence, "nominatim");

  return {
    label: softened.label,
    purpose,
    confidence,
    source: softened.source === "softened" ? "softened" : "nominatim",
  };
}

async function lookupCluster(cluster: Cluster): Promise<LabelResult | null> {
  const key = cacheKey(cluster.lat, cluster.lon);

  try {
    const cached = localStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached) as {
        label: string;
        purpose: RouteType;
        confidence: Confidence;
        source?: LabelSource;
      };

      return {
        label: parsed.label,
        purpose: parsed.purpose,
        confidence: parsed.confidence,
        source: "cache",
        fromCache: true,
      };
    }
  } catch {
    // ignore cache parse errors
  }

  try {
    const overpass = await lookupOverpass(cluster);

    if (overpass) {
      try {
        localStorage.setItem(key, JSON.stringify(overpass));
      } catch {
        // ignore storage errors
      }

      return {
        ...overpass,
        fromCache: false,
      };
    }
  } catch {
    // fall back to Nominatim
  }

  try {
    const nominatim = await lookupNominatim(cluster);

    if (nominatim) {
      try {
        localStorage.setItem(key, JSON.stringify(nominatim));
      } catch {
        // ignore storage errors
      }

      return {
        ...nominatim,
        fromCache: false,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function applySavedLocationOverrides(clusters: Cluster[]) {
  for (const cluster of clusters) {
    const override = getLocationOverride(cluster.lat, cluster.lon);
    if (!override) continue;

    cluster.label = override.label;
    cluster.purpose = override.purpose;
    cluster.confidence = override.confidence;
    cluster.source = override.source;
  }
}

function autoSaveHighConfidenceLocations(clusters: Cluster[]) {
  for (const cluster of clusters) {
    if (
      shouldAutoSaveLocation({
        label: cluster.label,
        purpose: cluster.purpose,
        confidence: cluster.confidence,
        source: cluster.source,
      })
    ) {
      saveLocationOverride(cluster.lat, cluster.lon, {
        label: cluster.label,
        purpose: cluster.purpose,
        confidence: cluster.confidence,
        source: "auto-saved",
      });
    }
  }
}


function weakPoiLabel(label: string | undefined, source?: string) {
  const l = (label ?? "").trim().toLowerCase();

  return (
    !l ||
    l.includes("unknown area") ||
    l.startsWith("near ") ||
    l.startsWith("area near ") ||
    l.startsWith("geo:") ||
    source === "fallback" ||
    source === "softened" ||
    source === "cache"
  );
}

function purposeFromOsmTags(tags: Record<string, string | undefined>): RouteType {
  const amenity = tags.amenity?.toLowerCase();
  const shop = tags.shop?.toLowerCase();
  const leisure = tags.leisure?.toLowerCase();
  const tourism = tags.tourism?.toLowerCase();

  if (amenity === "school" || amenity === "college" || amenity === "university" || amenity === "kindergarten") {
    return "school";
  }

  if (
    amenity === "hospital" ||
    amenity === "clinic" ||
    amenity === "doctors" ||
    amenity === "dentist" ||
    amenity === "pharmacy" ||
    shop === "chemist"
  ) {
    return "medical";
  }

  if (
    leisure === "sports_centre" ||
    leisure === "pitch" ||
    leisure === "stadium" ||
    leisure === "fitness_centre"
  ) {
    return "sports";
  }

  if (

    shop === "supermarket" ||
    shop === "convenience" ||
    shop === "greengrocer" ||
    shop === "grocery" ||
    shop === "deli" ||
    shop === "bakery"

  ) {
    return "grocery";
  }

  if (
    shop ||
    amenity === "restaurant" ||
    amenity === "cafe" ||
    amenity === "fast_food" ||
    amenity === "bank" ||
    amenity === "fuel" ||
    tourism === "hotel"
  ) {
    return "errand";
  }

  return "unknown";
}

function osmPoiScore(args: {
  tags: Record<string, string | undefined>;
  distanceM: number;
}) {
  const { tags, distanceM } = args;

  let score = 0;

  const name = tags.name?.trim();
  if (name) score += 100;

  const amenity = tags.amenity?.toLowerCase();
  const shop = tags.shop?.toLowerCase();
  const leisure = tags.leisure?.toLowerCase();
  const building = tags.building?.toLowerCase();
  const tourism = tags.tourism?.toLowerCase();
  const highway = tags.highway?.toLowerCase();

  // Strong useful POIs.
  if (amenity === "school" || amenity === "college" || amenity === "university" || amenity === "kindergarten") score += 90;
  if (shop) score += 75;
  if (amenity === "restaurant" || amenity === "cafe" || amenity === "fast_food") score += 70;
  if (amenity === "pharmacy" || amenity === "clinic" || amenity === "doctors" || amenity === "dentist") score += 75;
  if (leisure === "sports_centre" || leisure === "fitness_centre" || leisure === "stadium") score += 70;
  if (tourism === "hotel") score += 55;

  // Named buildings are useful, but weaker than explicit amenities/shops.
  if (building && name) score += 35;

  // Penalize weak categories that often describe nearby map features, not destinations.
  if (highway) score -= 100;
  if (leisure === "park" || leisure === "playground") score -= 30;
  if (amenity === "parking") score -= 25;

  // Distance penalty. Nearby wins unless a farther POI is much stronger.
  score -= Math.min(distanceM, 600) / 8;

  return score;
}

// MVP safety limit for Overpass fallback lookups.
// Keep this low during local testing to avoid rate limiting.
// For beta/production, replace this with queued/throttled lookup settings.
const OVERPASS_WEAK_FALLBACK_LIMIT = 20;


const OVERPASS_COOLDOWN_KEY = "dho-overpass-cooldown-until";

function overpassOnCooldown() {
  if (typeof window === "undefined") return false;

  const raw = localStorage.getItem(OVERPASS_COOLDOWN_KEY);
  if (!raw) return false;

  const until = Number(raw);

  if (!Number.isFinite(until)) {
    localStorage.removeItem(OVERPASS_COOLDOWN_KEY);
    return false;
  }

  if (Date.now() > until) {
    localStorage.removeItem(OVERPASS_COOLDOWN_KEY);
    return false;
  }

  return true;
}

function setOverpassCooldown(minutes = 15) {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    OVERPASS_COOLDOWN_KEY,
    String(Date.now() + minutes * 60 * 1000),
  );
}



function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

const OVERPASS_REQUEST_DELAY_MS = 2500;

async function findBetterPoiFallback(lat: number, lon: number) {
  if (overpassOnCooldown()) {
    return null;
  }

  const radiusM = 500;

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

    if (res.status === 429) {
      setOverpassCooldown(15);
      return null;
    }

    if (!res.ok) return null;

    const data = await res.json();
    const elements = Array.isArray(data?.elements) ? data.elements : [];

    let best: {
      label: string;
      purpose: RouteType;
      confidence: Confidence;
      source: LabelSource;
      distanceM: number;
      score: number;
    } | null = null;

    for (const el of elements) {
      const tags = (el.tags ?? {}) as Record<string, string | undefined>;
      const name = tags.name?.trim();

      if (!name) continue;

      const poiLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
      const poiLon = typeof el.lon === "number" ? el.lon : el.center?.lon;

      if (!Number.isFinite(poiLat) || !Number.isFinite(poiLon)) continue;

      const distanceM = haversineM(lat, lon, poiLat, poiLon);
      const score = osmPoiScore({ tags, distanceM });
      const purpose = purposeFromOsmTags(tags);

      // Ignore very weak far matches.
      if (score < 45) continue;

      if (!best || score > best.score) {
        best = {
          label: distanceM <= 120 ? name : `Area near ${name}`,
          purpose,
          confidence: distanceM <= 120 ? "high" : distanceM <= 300 ? "medium" : "low",
          source: "overpass",
          distanceM,
          score,
        };
      }
    }

    return best;
  } catch {
    return null;
  }
}

async function improveWeakPoiLabelsWithFallback(
  clusters: Cluster[],
  onProgress?: (message: string) => void,
) {
  const weakClusters = clusters.filter((cluster) =>
    cluster.purpose !== "home" &&
    weakPoiLabel(cluster.label, cluster.source)
  );

  let checked = 0;

  for (const cluster of weakClusters.slice(0, OVERPASS_WEAK_FALLBACK_LIMIT)) {
    checked += 1;
    onProgress?.(`Improving map labels. This may take a moment: ${checked} of ${Math.min(weakClusters.length, OVERPASS_WEAK_FALLBACK_LIMIT)}`);

    if (checked > 1) {
      await wait(OVERPASS_REQUEST_DELAY_MS);
    }

    const better = await findBetterPoiFallback(cluster.lat, cluster.lon);

    if (!better) continue;

    cluster.label = better.label;
    cluster.purpose = better.purpose;
    cluster.confidence = better.confidence;
    cluster.source = better.source;
  }
}


export async function improveImportedTripLabels(
  trips: NewTripInput[],
  onProgress?: (message: string) => void,
): Promise<LocationLabelingResult> {
  if (typeof window === "undefined") {
    return { trips, clusters: 0, lookedUp: 0, fromCache: 0, skipped: 0 };
  }

  const clusters = buildClusters(trips);

  if (!clusters.length) {
    return { trips, clusters: 0, lookedUp: 0, fromCache: 0, skipped: 0 };
  }

  detectHome(clusters);
  applySavedLocationOverrides(clusters);

  let lookedUp = 0;
  let fromCache = 0;
  let skipped = 0;

  const needsLookup = clusters
    .filter(
      (cluster) =>
        cluster.purpose !== "home" &&
        cluster.source !== "user-override" &&
        cluster.source !== "auto-saved" &&
        cluster.points.length >= 2 &&
        weakLabel(cluster.label, cluster.purpose, cluster.confidence),
    )
    .sort((a, b) => {
      // Prioritize likely school clusters, then frequent clusters.
      const aSchool = clusterSchoolPattern(a);
      const bSchool = clusterSchoolPattern(b);
      return bSchool - aSchool || b.points.length - a.points.length;
    })
    .slice(0, MAX_LOOKUP_CLUSTERS);

  // Do not leave raw geo: coordinates visible for one-off clusters.
  // We skip API lookups for these to avoid long imports, but still give them readable fallback names.
  for (const cluster of clusters) {
    if (cluster.label.toLowerCase().startsWith("geo:")) {
      cluster.label = `Unknown Area ${cluster.id.replace("cluster-", "")}`;
      cluster.purpose = cluster.purpose === "home" ? "home" : "unknown";
      cluster.confidence = cluster.confidence === "high" ? "high" : "low";
      cluster.source = "fallback";
    }
  }

  for (let i = 0; i < needsLookup.length; i++) {
    const cluster = needsLookup[i];

    onProgress?.(`Naming locations: ${i + 1} of ${needsLookup.length}`);

    try {
      const result = await lookupCluster(cluster);

      if (result) {
        cluster.label = result.label;
        cluster.purpose = result.purpose;
        cluster.confidence = result.confidence;
        cluster.source = result.source;

        if (result.fromCache) {
          fromCache += 1;
        } else {
          lookedUp += 1;
          await sleep(LOOKUP_DELAY_MS);
        }
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
    }
  }

  const clusterForPoint = (lat?: number, lon?: number) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
    return clusters.reduce((best: Cluster | undefined, cluster) => {
      if (!best) return cluster;
      return haversineM(lat!, lon!, cluster.lat, cluster.lon) < haversineM(lat!, lon!, best.lat, best.lon)
        ? cluster
        : best;
    }, undefined);
  };

  await improveWeakPoiLabelsWithFallback(clusters, onProgress);

  autoSaveHighConfidenceLocations(clusters);

  const improved = trips.map((trip) => {
    const start = clusterForPoint(trip.startLat, trip.startLon);
    const end = clusterForPoint(trip.endLat, trip.endLon);

    const startPurpose = start?.purpose ?? trip.startPurpose ?? inferPurpose(trip.startLabel);
    const endPurpose = end?.purpose ?? trip.endPurpose ?? inferPurpose(trip.endLabel);

    return {
      ...trip,
      startLabel: start?.label ?? trip.startLabel,
      endLabel: end?.label ?? trip.endLabel,
      startClusterId: start?.id ?? trip.startClusterId,
      endClusterId: end?.id ?? trip.endClusterId,
      startPurpose,
      endPurpose,
      startConfidence: start?.confidence ?? trip.startConfidence,
      endConfidence: end?.confidence ?? trip.endConfidence,
      startSource: start?.source ?? trip.startSource,
      endSource: end?.source ?? trip.endSource,
      routeType: chooseRouteType(startPurpose, endPurpose, trip.routeType),
    };
  });

  onProgress?.(
    `Location labeling complete. ${lookedUp} lookup${lookedUp === 1 ? "" : "s"}, ${fromCache} cached, ${skipped} skipped.`,
  );

  return {
    trips: improved,
    clusters: clusters.length,
    lookedUp,
    fromCache,
    skipped,
  };
}
