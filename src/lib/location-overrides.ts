import type { RouteType } from "./sample-data";

export interface LocationOverride {
  label: string;
  purpose: RouteType;
  confidence: "high" | "medium" | "low";
  source: "user-override" | "auto-saved";
}

export interface SavedLocation extends LocationOverride {
  key: string;
  lat: number;
  lon: number;
}

const OVERRIDE_PREFIX = "dho-location-override:";

const USEFUL_PURPOSES: RouteType[] = [
  "school",
  "errand",
  "medical",
  "sports",
  "work",
  "home",
];

export function locationOverrideKey(lat: number, lon: number) {
  return `${OVERRIDE_PREFIX}${lat.toFixed(5)},${lon.toFixed(5)}`;
}

function parseLocationKey(key: string): { lat: number; lon: number } | null {
  if (!key.startsWith(OVERRIDE_PREFIX)) return null;

  const coords = key.slice(OVERRIDE_PREFIX.length);
  const [latRaw, lonRaw] = coords.split(",");
  const lat = parseFloat(latRaw);
  const lon = parseFloat(lonRaw);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  return { lat, lon };
}

function looksLikePlaceholder(label: string) {
  const l = label.trim().toLowerCase();

  return (
    !l ||
    l.includes("unknown area") ||
    l.startsWith("area near ") ||
    l.startsWith("near ") ||
    l.startsWith("geo:") ||
    l === "unknown" ||
    l === "school"
  );
}

function validOverride(value: LocationOverride | null): value is LocationOverride {
  if (!value) return false;
  if (!USEFUL_PURPOSES.includes(value.purpose)) return false;
  if (looksLikePlaceholder(value.label)) return false;
  return true;
}

export function getLocationOverride(lat?: number, lon?: number): LocationOverride | null {
  if (typeof window === "undefined") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  try {
    const raw = localStorage.getItem(locationOverrideKey(lat!, lon!));
    if (!raw) return null;

    const parsed = JSON.parse(raw) as LocationOverride;
    return validOverride(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocationOverride(
  lat: number,
  lon: number,
  override: LocationOverride,
) {
  if (typeof window === "undefined") return;

  // User overrides are intentional. Auto-saved overrides must pass stricter checks.
  if (override.source !== "user-override" && !validOverride(override)) return;

  localStorage.setItem(locationOverrideKey(lat, lon), JSON.stringify(override));
}

export function deleteLocationOverride(key: string) {
  if (typeof window === "undefined") return;
  if (!key.startsWith(OVERRIDE_PREFIX)) return;
  localStorage.removeItem(key);
}

export function listLocationOverrides(): SavedLocation[] {
  if (typeof window === "undefined") return [];

  const saved: SavedLocation[] = [];

  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(OVERRIDE_PREFIX)) continue;

    const coords = parseLocationKey(key);
    if (!coords) continue;

    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;

      const parsed = JSON.parse(raw) as LocationOverride;

      saved.push({
        key,
        lat: coords.lat,
        lon: coords.lon,
        label: parsed.label,
        purpose: parsed.purpose,
        confidence: parsed.confidence,
        source: parsed.source,
      });
    } catch {
      // ignore bad saved records
    }
  }

  return saved.sort((a, b) => a.label.localeCompare(b.label));
}

export function shouldAutoSaveLocation(args: {
  label: string;
  purpose?: RouteType;
  confidence?: string;
  source?: string;
}) {
  const source = args.source ?? "";

  if (args.confidence !== "high") return false;
  if (!args.purpose || !USEFUL_PURPOSES.includes(args.purpose)) return false;
  if (looksLikePlaceholder(args.label)) return false;

  // Do not auto-save weak/generated sources.
  if (source === "fallback") return false;
  if (source === "softened") return false;
  if (source === "activity-endpoint") return false;
  if (source === "cache") return false;

  // Auto-save only genuinely strong automatic labels.
  // Road/address labels, cached weak lookups, fallback labels, and softened labels should stay reviewable.
  return ["time-pattern", "overpass"].includes(source);
}
