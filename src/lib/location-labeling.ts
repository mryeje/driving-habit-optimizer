import type { RouteType } from "./sample-data";
import type { NewTripInput } from "./trips-store";

const CLUSTER_RADIUS_M = 140;
const CACHE_PREFIX = "dho-location-label:";
const LOOKUP_DELAY_MS = 1100;

type Confidence = "high" | "medium" | "low";

interface LocationPoint {
  tripIndex: number;
  side: "start" | "end";
  lat: number;
  lon: number;
  label: string;
  purpose?: RouteType;
  confidence?: Confidence;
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
  source: "time-pattern" | "cache" | "nominatim" | "fallback";
}

interface NominatimResponse {
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string>;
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

  if (["doctor", "clinic", "hospital", "medical", "dentist"].some((x) => l.includes(x))) {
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
    ].some((x) => l.includes(x))
  ) {
    return "errand";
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

function confidenceFromLabel(label: string, fallbackLabel: string): Confidence {
  if (!label || label === fallbackLabel) return "low";
  if (label.startsWith("Near ")) return "medium";
  return "medium";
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
        source: "fallback",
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

async function lookupCluster(cluster: Cluster): Promise<{ label: string; purpose: RouteType; confidence: Confidence; source: Cluster["source"]; fromCache: boolean } | null> {
  const key = cacheKey(cluster.lat, cluster.lon);

  try {
    const cached = localStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached) as { label: string; purpose: RouteType; confidence: Confidence };
      return { ...parsed, source: "cache", fromCache: true };
    }
  } catch {
    // ignore cache parse errors
  }

  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    cluster.lat,
  )}&lon=${encodeURIComponent(cluster.lon)}&zoom=18&addressdetails=1`;

  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) return null;

  const data = (await response.json()) as NominatimResponse;
  const label = labelFromNominatim(data, cluster.label);
  const purpose = inferPurpose(label, `${data.category ?? ""} ${data.type ?? ""} ${JSON.stringify(data.address ?? {})}`);
  const confidence = confidenceFromLabel(label, cluster.label);

  const result = { label, purpose, confidence };

  try {
    localStorage.setItem(key, JSON.stringify(result));
  } catch {
    // ignore storage errors
  }

  return { ...result, source: "nominatim", fromCache: false };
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

  let lookedUp = 0;
  let fromCache = 0;
  let skipped = 0;

  const needsLookup = clusters.filter(
    (cluster) =>
      cluster.purpose !== "home" &&
      cluster.points.length >= 2 &&
      weakLabel(cluster.label, cluster.purpose, cluster.confidence),
  );

  // Do not leave raw geo: coordinates visible for one-off clusters.
  // We skip API lookups for these to avoid long imports, but still give them readable fallback names.
  for (const cluster of clusters) {
    if (cluster.label.toLowerCase().startsWith("geo:")) {
      cluster.label = `Unknown Area ${cluster.id.replace("cluster-", "")}`;
      cluster.purpose = cluster.purpose === "home" ? "home" : "unknown";
      cluster.confidence = cluster.confidence === "high" ? "high" : "low";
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

        if (result.fromCache) fromCache += 1;
        else {
          lookedUp += 1;
          await sleep(LOOKUP_DELAY_MS);
        }
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
      break;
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

