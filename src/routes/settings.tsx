import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { RouteType } from "@/lib/sample-data";
import {
  deleteLocationOverride,
  listLocationOverrides,
  saveLocationOverride,
  type SavedLocation,
} from "@/lib/location-overrides";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AppLayout } from "@/components/AppLayout";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

const PURPOSES: RouteType[] = [
  "school",
  "errand",
  "medical",
  "sports",
  "work",
  "home",
  "unknown",
];

const TRIPS_KEY = "dho-trips-v1";

interface EditingLocation {
  key: string;
  label: string;
  purpose: RouteType;
}

interface TripLike {
  date?: string;
  departure?: string;
  arrival?: string;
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
  routeType?: RouteType;
}

interface SuggestedLocation {
  key: string;
  lat: number;
  lon: number;
  label: string;
  purpose: RouteType;
  confidence: "high" | "medium" | "low";
  source: string;
  count: number;
  reasons: string[];
  times: string[];
  examples: string[];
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

function suggestionGroupKey(
  groups: Map<string, SuggestedLocation>,
  lat: number,
  lon: number,
) {
  for (const item of groups.values()) {
    if (haversineM(lat, lon, item.lat, item.lon) <= 180) {
      return item.key;
    }
  }

  return coordKey(lat, lon);
}

function addUniqueLimited(list: string[], value: string | undefined, limit: number) {
  if (!value) return;
  if (list.includes(value)) return;
  if (list.length >= limit) return;
  list.push(value);
}

function looksWeak(label: string, confidence?: string, source?: string) {
  const l = label.trim().toLowerCase();

  return (
    !l ||
    l.includes("unknown area") ||
    l.startsWith("near ") ||
    l.startsWith("area near ") ||
    l.startsWith("geo:") ||
    confidence === "low" ||
    source === "fallback" ||
    source === "softened" ||
    source === "activity-endpoint"
  );
}

function reasonForLocation(label: string, confidence?: string, source?: string) {
  const reasons: string[] = [];
  const l = label.trim().toLowerCase();

  if (l.includes("unknown area")) reasons.push("unknown label");
  if (l.startsWith("near ")) reasons.push("nearby road/address");
  if (l.startsWith("area near ")) reasons.push("softened label");
  if (l.startsWith("geo:")) reasons.push("raw coordinate");
  if (confidence === "low") reasons.push("low confidence");
  if (source === "fallback") reasons.push("fallback source");
  if (source === "softened") reasons.push("softened source");
  if (source === "activity-endpoint") reasons.push("activity endpoint only");

  return reasons;
}

function loadTrips(): TripLike[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = localStorage.getItem(TRIPS_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getSavedLocationKeys() {
  return new Set(listLocationOverrides().map((item) => coordKey(item.lat, item.lon)));
}

function buildSuggestedLocations(): SuggestedLocation[] {
  const trips = loadTrips();
  const savedKeys = getSavedLocationKeys();

  const groups = new Map<string, SuggestedLocation>();

  const addPoint = (args: {
    lat?: number;
    lon?: number;
    label?: string;
    purpose?: RouteType;
    confidence?: "high" | "medium" | "low";
    source?: string;
    routeType?: RouteType;
    time?: string;
    example?: string;
  }) => {
    if (!Number.isFinite(args.lat) || !Number.isFinite(args.lon)) return;

    const lat = args.lat!;
    const lon = args.lon!;

    const exactKey = coordKey(lat, lon);
    if (savedKeys.has(exactKey)) return;

    const label = args.label || "Unknown Area";
    const confidence = args.confidence ?? "low";
    const source = args.source ?? "unknown";
    const purpose = args.purpose ?? args.routeType ?? "unknown";

    const weak = looksWeak(label, confidence, source);
    const reasons = reasonForLocation(label, confidence, source);

    if (!weak) return;

    const key = suggestionGroupKey(groups, lat, lon);
    const existing = groups.get(key);

    if (!existing) {
      groups.set(key, {
        key,
        lat,
        lon,
        label,
        purpose,
        confidence,
        source,
        count: 1,
        reasons,
        times: args.time ? [args.time] : [],
        examples: args.example ? [args.example] : [],
      });
      return;
    }

    existing.count += 1;

    // Average nearby points into one reviewable location.
    existing.lat = (existing.lat * (existing.count - 1) + lat) / existing.count;
    existing.lon = (existing.lon * (existing.count - 1) + lon) / existing.count;

    addUniqueLimited(existing.times, args.time, 5);
    addUniqueLimited(existing.examples, args.example, 4);

    for (const reason of reasons) {
      if (!existing.reasons.includes(reason)) {
        existing.reasons.push(reason);
      }
    }

    // Prefer a more useful display label if we already had an Unknown Area.
    if (
      existing.label.toLowerCase().includes("unknown area") &&
      !label.toLowerCase().includes("unknown area")
    ) {
      existing.label = label;
      existing.purpose = purpose;
      existing.source = source;
    }

    // Keep the most concerning confidence visible.
    if (existing.confidence !== "low" && confidence === "low") {
      existing.confidence = "low";
    }
  };

  for (const trip of trips) {
    const example = `${trip.startLabel ?? "Unknown"} ? ${trip.endLabel ?? "Unknown"}`;

    addPoint({
      lat: trip.startLat,
      lon: trip.startLon,
      label: trip.startLabel,
      purpose: trip.startPurpose,
      confidence: trip.startConfidence,
      source: trip.startSource,
      routeType: trip.routeType,
      time: trip.departure,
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
      time: trip.arrival,
      example,
    });
  }

  return Array.from(groups.values())
    .filter((item) => {
      // Hide most one-off vague points. They are usually noise.
      if (item.count >= 2) return true;

      // Keep one-offs only if they are very suspicious and may need review.
      return item.confidence === "low" && item.reasons.length >= 2;
    })
    .sort((a, b) => {
      const countDiff = b.count - a.count;
      if (countDiff !== 0) return countDiff;
      return a.label.localeCompare(b.label);
    })
    .slice(0, 20);
}

function applyCorrectionToStoredTrips(args: {
  lat: number;
  lon: number;
  label: string;
  purpose: RouteType;
}) {
  const rawTrips = localStorage.getItem(TRIPS_KEY);
  if (!rawTrips) return;

  try {
    const trips = JSON.parse(rawTrips);
    if (!Array.isArray(trips)) return;

    const roundedLat = args.lat.toFixed(5);
    const roundedLon = args.lon.toFixed(5);

    const updated = trips.map((trip: any) => {
      const startMatch =
        typeof trip.startLat === "number" &&
        typeof trip.startLon === "number" &&
        trip.startLat.toFixed(5) === roundedLat &&
        trip.startLon.toFixed(5) === roundedLon;

      const endMatch =
        typeof trip.endLat === "number" &&
        typeof trip.endLon === "number" &&
        trip.endLat.toFixed(5) === roundedLat &&
        trip.endLon.toFixed(5) === roundedLon;

      return {
        ...trip,
        ...(startMatch
          ? {
              startLabel: args.label,
              startPurpose: args.purpose,
              startConfidence: "high",
              startSource: "user-override",
            }
          : {}),
        ...(endMatch
          ? {
              endLabel: args.label,
              endPurpose: args.purpose,
              endConfidence: "high",
              endSource: "user-override",
              routeType: args.purpose,
            }
          : {}),
      };
    });

    localStorage.setItem(TRIPS_KEY, JSON.stringify(updated));
  } catch {
    // ignore local update failure
  }
}

function SettingsPage() {
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestedLocation[]>([]);
  const [editing, setEditing] = useState<EditingLocation | null>(null);

  const refresh = () => {
    setLocations(listLocationOverrides());
    setSuggestions(buildSuggestedLocations());
  };

  useEffect(() => {
    refresh();
  }, []);

  const startEdit = (item: SavedLocation) => {
    setEditing({
      key: item.key,
      label: item.label,
      purpose: item.purpose,
    });
  };

  const cancelEdit = () => {
    setEditing(null);
  };

  const saveEdit = (item: SavedLocation) => {
    if (!editing || editing.key !== item.key) return;

    const label = editing.label.trim();

    if (!label) {
      window.alert("Location name cannot be empty.");
      return;
    }

    saveLocationOverride(item.lat, item.lon, {
      label,
      purpose: editing.purpose,
      confidence: "high",
      source: "user-override",
    });

    applyCorrectionToStoredTrips({
      lat: item.lat,
      lon: item.lon,
      label,
      purpose: editing.purpose,
    });

    setEditing(null);
    refresh();
  };

  const saveSuggestion = (item: SuggestedLocation) => {
    const defaultName =
      item.label.toLowerCase().includes("unknown area") ||
      item.label.toLowerCase().startsWith("near ") ||
      item.label.toLowerCase().startsWith("area near ")
        ? ""
        : item.label;

    const label = window.prompt("Location name:", defaultName);

    if (!label || !label.trim()) return;

    const purposeRaw = window.prompt(
      "Purpose: school, errand, medical, sports, home, work, unknown",
      item.purpose,
    );

    const purpose = PURPOSES.includes((purposeRaw ?? "").trim() as RouteType)
      ? ((purposeRaw ?? "").trim() as RouteType)
      : item.purpose;

    saveLocationOverride(item.lat, item.lon, {
      label: label.trim(),
      purpose,
      confidence: "high",
      source: "user-override",
    });

    applyCorrectionToStoredTrips({
      lat: item.lat,
      lon: item.lon,
      label: label.trim(),
      purpose,
    });

    refresh();
  };

  const removeLocation = (item: SavedLocation) => {
    const ok = window.confirm(`Delete saved location "${item.label}"?`);
    if (!ok) return;

    deleteLocationOverride(item.key);

    if (editing?.key === item.key) {
      setEditing(null);
    }

    refresh();
  };

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">
            Manage local app preferences and saved location corrections.
          </p>
        </div>

        <Card className="mb-6 border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Suggested Locations to Review</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            These are recurring or uncertain places from your imported trips. Save a correction once and the app will reuse it on future imports.
          </p>

          {suggestions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
              No suggested locations right now. Import trips or clear already-saved corrections to review more.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[950px] text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Current guess</th>
                    <th className="px-3 py-2">Purpose</th>
                    <th className="px-3 py-2">Count</th>
                    <th className="px-3 py-2">Confidence</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Why shown</th>
                    <th className="px-3 py-2">Context</th>
                    <th className="px-3 py-2">Coordinates</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {suggestions.map((item) => (
                    <tr key={item.key} className="border-b border-border/70">
                      <td className="px-3 py-3 font-medium">{item.label}</td>
                      <td className="px-3 py-3">{item.purpose}</td>
                      <td className="px-3 py-3">{item.count}</td>
                      <td className="px-3 py-3 text-muted-foreground">{item.confidence}</td>
                      <td className="px-3 py-3 text-muted-foreground">{item.source}</td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {item.reasons.join(", ") || "uncertain"}
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {item.times.length > 0 && (
                          <div>Times: {item.times.join(", ")}</div>
                        )}
                        {item.examples.slice(0, 2).map((example) => (
                          <div key={example}>{example}</div>
                        ))}
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {item.lat.toFixed(5)}, {item.lon.toFixed(5)}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-2">
                          <a
                            className="text-primary underline-offset-2 hover:underline"
                            href={`https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lon}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Map
                          </a>
                          <button
                            type="button"
                            className="text-primary underline-offset-2 hover:underline"
                            onClick={() => saveSuggestion(item)}
                          >
                            Save correction
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="mb-6 border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Saved Locations</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            These are location corrections saved on this browser. They are reused on future imports.
          </p>

          {locations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
              No saved locations yet. Edit a location from the Trips table or save one from the review suggestions above.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Purpose</th>
                    <th className="px-3 py-2">Confidence</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Coordinates</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {locations.map((item) => {
                    const isEditing = editing?.key === item.key;

                    return (
                      <tr key={item.key} className="border-b border-border/70">
                        <td className="px-3 py-3">
                          {isEditing ? (
                            <Input
                              value={editing.label}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  label: e.target.value,
                                })
                              }
                              className="h-8 min-w-[220px]"
                            />
                          ) : (
                            <div className="font-medium">{item.label}</div>
                          )}
                        </td>

                        <td className="px-3 py-3">
                          {isEditing ? (
                            <select
                              value={editing.purpose}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  purpose: e.target.value as RouteType,
                                })
                              }
                              className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                            >
                              {PURPOSES.map((purpose) => (
                                <option key={purpose} value={purpose}>
                                  {purpose}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>{item.purpose}</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-muted-foreground">
                          {item.confidence}
                        </td>

                        <td className="px-3 py-3 text-muted-foreground">
                          {item.source}
                        </td>

                        <td className="px-3 py-3 text-muted-foreground">
                          {item.lat.toFixed(5)}, {item.lon.toFixed(5)}
                        </td>

                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-2">
                            <a
                              className="text-primary underline-offset-2 hover:underline"
                              href={`https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lon}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Map
                            </a>

                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  className="text-primary underline-offset-2 hover:underline"
                                  onClick={() => saveEdit(item)}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="text-muted-foreground underline-offset-2 hover:underline"
                                  onClick={cancelEdit}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="text-primary underline-offset-2 hover:underline"
                                onClick={() => startEdit(item)}
                              >
                                Edit
                              </button>
                            )}

                            <button
                              type="button"
                              className="text-destructive underline-offset-2 hover:underline"
                              onClick={() => removeLocation(item)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Local data note</h2>
          <p className="text-sm text-muted-foreground">
            Saved locations are stored locally in this browser. They do not sync across devices yet.
          </p>
        </Card>
      </div>
    </AppLayout>
  );
}
