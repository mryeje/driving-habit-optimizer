import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { RouteType } from "@/lib/sample-data";
import { AppLayout } from "@/components/AppLayout";
import { CalibrationMap } from "@/components/CalibrationMap";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { saveLocationOverride } from "@/lib/location-overrides";

export const Route = createFileRoute("/fuzzy-locations")({
  component: FuzzyLocationsPage,
});

const TRIPS_KEY = "dho-trips-v1";
const CALIBRATION_KEY = "dho-calibration-examples-v1";

const PURPOSES: RouteType[] = [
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

interface TripLike {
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

interface FuzzyLocation {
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

interface Draft {
  label: string;
  purpose: RouteType;
  correctedLat: number;
  correctedLon: number;
}

interface CalibrationExample {
  id: string;
  createdAt: string;
  correctionType: "label_purpose" | "physical_location";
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

function loadTrips(): TripLike[] {
  try {
    const raw = localStorage.getItem(TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveTrips(trips: TripLike[]) {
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

function coordKey(lat: number, lon: number) {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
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

function looksFuzzy(label?: string, confidence?: string, source?: string) {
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

function buildFuzzyLocations(trips: TripLike[]) {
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
      if (!existing.reasons.includes(reason)) {
        existing.reasons.push(reason);
      }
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
    .slice(0, 12);
}

function defaultDraft(item: FuzzyLocation): Draft {
  return {
    label: "",
    purpose: item.purpose === "unknown" ? "errand" : item.purpose,
    correctedLat: item.lat,
    correctedLon: item.lon,
  };
}

function applyCorrectionToTrips(args: {
  trips: TripLike[];
  detectedLat: number;
  detectedLon: number;
  correctedLat: number;
  correctedLon: number;
  label: string;
  purpose: RouteType;
}) {
  const matchRadiusM = 240;

  return args.trips.map((trip) => {
    const startMatch =
      Number.isFinite(trip.startLat) &&
      Number.isFinite(trip.startLon) &&
      haversineM(trip.startLat!, trip.startLon!, args.detectedLat, args.detectedLon) <= matchRadiusM;

    const endMatch =
      Number.isFinite(trip.endLat) &&
      Number.isFinite(trip.endLon) &&
      haversineM(trip.endLat!, trip.endLon!, args.detectedLat, args.detectedLon) <= matchRadiusM;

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
}

function FuzzyLocationsPage() {
  const [trips, setTrips] = useState<TripLike[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [savedMessage, setSavedMessage] = useState("");

  useEffect(() => {
    setTrips(loadTrips());
  }, []);

  const fuzzyLocations = useMemo(() => buildFuzzyLocations(trips), [trips]);

  const updateDraft = (item: FuzzyLocation, patch: Partial<Draft>) => {
    setDrafts((current) => {
      const existing = current[item.id] ?? defaultDraft(item);

      return {
        ...current,
        [item.id]: {
          ...existing,
          ...patch,
        },
      };
    });
  };

  const saveCorrection = (item: FuzzyLocation) => {
    const draft = drafts[item.id] ?? defaultDraft(item);
    const label = draft.label.trim();

    if (!label) {
      window.alert("Add a name for this place first.");
      return;
    }

    const offsetM = haversineM(item.lat, item.lon, draft.correctedLat, draft.correctedLon);
    const correctionType = offsetM > 20 ? "physical_location" : "label_purpose";

    const example: CalibrationExample = {
      id: `${Date.now()}-${item.id}`,
      createdAt: new Date().toISOString(),
      correctionType,
      detectedLat: item.lat,
      detectedLon: item.lon,
      detectedLabel: item.label,
      detectedPurpose: item.purpose,
      detectedConfidence: item.confidence,
      detectedSource: item.source,
      correctedLat: draft.correctedLat,
      correctedLon: draft.correctedLon,
      correctedLabel: label,
      correctedPurpose: draft.purpose,
      count: item.count,
      examples: item.examples,
      note: "Saved from Review uncertain locations review.",
      offsetM,
    };

    saveCalibrationExample(example);

    saveLocationOverride(item.lat, item.lon, {
      label,
      purpose: draft.purpose,
      confidence: "high",
      source: "user-override",
    });

    const updatedTrips = applyCorrectionToTrips({
      trips,
      detectedLat: item.lat,
      detectedLon: item.lon,
      correctedLat: draft.correctedLat,
      correctedLon: draft.correctedLon,
      label,
      purpose: draft.purpose,
    });

    saveTrips(updatedTrips);
    setTrips(updatedTrips);

    setDrafts((current) => {
      const copy = { ...current };
      delete copy[item.id];
      return copy;
    });

    setSavedMessage(`Saved "${label}" and updated matching trips.`);
    window.setTimeout(() => setSavedMessage(""), 3000);
  };

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold">Review uncertain locations</h1>
          <p className="text-sm text-muted-foreground">
            Review repeated places where the app is not confident. Fix a place once and future imports will reuse it.
          </p>
        </div>

        {savedMessage && (
          <div className="mb-4 rounded-lg border border-border bg-muted px-4 py-3 text-sm">
            {savedMessage}
          </div>
        )}

        {fuzzyLocations.length === 0 ? (
          <Card className="border-border p-6 text-sm text-muted-foreground">
            No repeated fuzzy locations found. Import trips first, or your current labels may already be clean.
          </Card>
        ) : (
          <div className="space-y-4">
            {fuzzyLocations.map((item) => {
              const draft = drafts[item.id] ?? defaultDraft(item);
              const offsetM = haversineM(item.lat, item.lon, draft.correctedLat, draft.correctedLon);

              return (
                <Card key={item.id} className="border-border p-4">
                  <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                    <div>
                      <h2 className="text-lg font-semibold">{item.label}</h2>
                      <p className="text-sm text-muted-foreground">
                        Seen {item.count} times | {item.confidence} | {item.source}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Why shown: {item.reasons.join(", ") || "uncertain"}
                      </p>
                    </div>

                    <a
                      className="text-sm text-primary underline-offset-2 hover:underline"
                      href={`https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lon}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open detected point
                    </a>
                  </div>

                  {item.examples.length > 0 && (
                    <div className="mb-3 text-sm text-muted-foreground">
                      {item.examples.slice(0, 3).map((example) => (
                        <div key={example}>{example}</div>
                      ))}
                    </div>
                  )}

                  <div className="mb-3">
                    <CalibrationMap
                      detectedLat={item.lat}
                      detectedLon={item.lon}
                      correctedLat={draft.correctedLat}
                      correctedLon={draft.correctedLon}
                      draggable
                      onCorrectedChange={(lat, lon) =>
                        updateDraft(item, {
                          correctedLat: lat,
                          correctedLon: lon,
                        })
                      }
                    />
                    <p className="mt-2 text-sm text-muted-foreground">
                      Corrected point: {draft.correctedLat.toFixed(6)}, {draft.correctedLon.toFixed(6)} | Offset: {Math.round(offsetM)} m
                    </p>
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-xs text-muted-foreground">
                        Place name
                      </label>
                      <Input
                        value={draft.label}
                        placeholder="Example: Bus pickup spot"
                        onChange={(e) => updateDraft(item, { label: e.target.value })}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-muted-foreground">
                        Purpose
                      </label>
                      <select
                        value={draft.purpose}
                        onChange={(e) =>
                          updateDraft(item, { purpose: e.target.value as RouteType })
                        }
                        className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                      >
                        {PURPOSES.map((purpose) => (
                          <option key={purpose} value={purpose}>
                            {purpose}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="mt-3">
                    <Button onClick={() => saveCorrection(item)}>
                      Save correction
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
