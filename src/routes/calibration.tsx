import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { RouteType } from "@/lib/sample-data";
import { AppLayout } from "@/components/AppLayout";
import { CalibrationMap } from "@/components/CalibrationMap";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/calibration")({
  component: CalibrationPage,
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

type CorrectionType =
  | "label_purpose"
  | "physical_location"
  | "walking"
  | "pass_through"
  | "bad_record"
  | "wrong_purpose";

const CORRECTION_TYPES: { value: CorrectionType; label: string }[] = [
  { value: "label_purpose", label: "Correct label/purpose only" },
  { value: "physical_location", label: "Correct physical location" },
  { value: "walking", label: "This was walking" },
  { value: "pass_through", label: "This was pass-through" },
  { value: "bad_record", label: "Bad/noisy record" },
  { value: "wrong_purpose", label: "Wrong purpose only" },
];

interface TripLike {
  date?: string;
  departure?: string;
  arrival?: string;
  distanceKm?: number;
  durationMin?: number;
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

interface CalibrationCandidate {
  id: string;
  lat: number;
  lon: number;
  label: string;
  purpose: RouteType;
  confidence: "high" | "medium" | "low";
  source: string;
  count: number;
  times: string[];
  examples: string[];
  reasons: string[];
}

interface CalibrationDraft {
  correctionType: CorrectionType;
  label: string;
  purpose: RouteType;
  correctedLat: number;
  correctedLon: number;
  note: string;
}

interface CalibrationExample {
  id: string;
  createdAt: string;
  correctionType: CorrectionType;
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

function loadCalibrationExamples(): CalibrationExample[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = localStorage.getItem(CALIBRATION_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCalibrationExamples(examples: CalibrationExample[]) {
  localStorage.setItem(CALIBRATION_KEY, JSON.stringify(examples));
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

function groupKey(
  groups: Map<string, CalibrationCandidate>,
  lat: number,
  lon: number,
) {
  for (const item of groups.values()) {
    if (haversineM(lat, lon, item.lat, item.lon) <= 180) {
      return item.id;
    }
  }

  return coordKey(lat, lon);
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

function reasonsFor(label: string, confidence?: string, source?: string) {
  const reasons: string[] = [];
  const l = label.trim().toLowerCase();

  if (l.includes("unknown area")) reasons.push("unknown label");
  if (l.startsWith("near ")) reasons.push("road/address label");
  if (l.startsWith("area near ")) reasons.push("softened label");
  if (l.startsWith("geo:")) reasons.push("raw coordinate");
  if (confidence === "low") reasons.push("low confidence");
  if (source === "fallback") reasons.push("fallback source");
  if (source === "softened") reasons.push("softened source");
  if (source === "activity-endpoint") reasons.push("activity endpoint only");

  return reasons;
}

function addUnique(list: string[], value: string | undefined, limit: number) {
  if (!value) return;
  if (list.includes(value)) return;
  if (list.length >= limit) return;
  list.push(value);
}

function buildCandidates(trips: TripLike[]) {
  const groups = new Map<string, CalibrationCandidate>();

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
    const label = args.label || "Unknown Area";
    const purpose = args.purpose ?? args.routeType ?? "unknown";
    const confidence = args.confidence ?? "low";
    const source = args.source ?? "unknown";
    const weak = looksWeak(label, confidence, source);

    if (!weak) return;

    const id = groupKey(groups, lat, lon);
    const existing = groups.get(id);
    const reasons = reasonsFor(label, confidence, source);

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
        times: args.time ? [args.time] : [],
        examples: args.example ? [args.example] : [],
        reasons,
      });
      return;
    }

    existing.count += 1;
    existing.lat = (existing.lat * (existing.count - 1) + lat) / existing.count;
    existing.lon = (existing.lon * (existing.count - 1) + lon) / existing.count;

    addUnique(existing.times, args.time, 6);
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
    const example = `${trip.startLabel ?? "Unknown"} -> ${trip.endLabel ?? "Unknown"}`;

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
    .filter((item) => item.count >= 2 || item.confidence === "low")
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
}

function average(values: number[]) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[index];
}

function buildCalibrationHints(examples: CalibrationExample[]) {
  if (!examples.length) {
    return [
      "No calibration examples yet.",
      "Save corrections below to measure where the app is guessing labels, purpose, location, or trip type incorrectly.",
    ];
  }

  const physical = examples.filter((item) => item.correctionType === "physical_location");
  const labelOnly = examples.filter((item) => item.correctionType === "label_purpose");
  const walking = examples.filter((item) => item.correctionType === "walking");
  const passThrough = examples.filter((item) => item.correctionType === "pass_through");
  const badRecords = examples.filter((item) => item.correctionType === "bad_record");

  const hints: string[] = [];

  if (physical.length) {
    const offsets = physical.map((item) => item.offsetM);
    hints.push(`Physical-location corrections average ${Math.round(average(offsets))} m.`);
    hints.push(`80% of physical-location corrections are within ${Math.round(percentile(offsets, 80))} m.`);
  } else {
    hints.push("No physical-location corrections saved yet.");
  }

  hints.push(`${labelOnly.length} label/purpose correction${labelOnly.length === 1 ? "" : "s"} saved.`);
  hints.push(`${walking.length} walking correction${walking.length === 1 ? "" : "s"} saved.`);
  hints.push(`${passThrough.length} pass-through correction${passThrough.length === 1 ? "" : "s"} saved.`);
  hints.push(`${badRecords.length} bad/noisy record correction${badRecords.length === 1 ? "" : "s"} saved.`);

  const roadLike = examples.filter((item) =>
    item.detectedLabel.toLowerCase().startsWith("near "),
  ).length;

  const unknownLike = examples.filter((item) =>
    item.detectedLabel.toLowerCase().includes("unknown area"),
  ).length;

  if (roadLike > 0) {
    hints.push(`${roadLike} correction${roadLike === 1 ? "" : "s"} started from a road/address label. Road labels should stay reviewable.`);
  }

  if (unknownLike > 0) {
    hints.push(`${unknownLike} correction${unknownLike === 1 ? "" : "s"} started from Unknown Area labels. Repeated unknowns should stay reviewable.`);
  }

  return hints;
}

function defaultDraft(candidate: CalibrationCandidate): CalibrationDraft {
  return {
    correctionType: "label_purpose",
    label: "",
    purpose: candidate.purpose,
    correctedLat: candidate.lat,
    correctedLon: candidate.lon,
    note: "",
  };
}

function CalibrationPage() {
  const [trips, setTrips] = useState<TripLike[]>([]);
  const [examples, setExamples] = useState<CalibrationExample[]>([]);
  const [drafts, setDrafts] = useState<Record<string, CalibrationDraft>>({});

  useEffect(() => {
    setTrips(loadTrips());
    setExamples(loadCalibrationExamples());
  }, []);

  const candidates = useMemo(() => buildCandidates(trips), [trips]);
  const hints = useMemo(() => buildCalibrationHints(examples), [examples]);

  const updateDraft = (candidate: CalibrationCandidate, patch: Partial<CalibrationDraft>) => {
    setDrafts((current) => {
      const existing = current[candidate.id] ?? defaultDraft(candidate);

      return {
        ...current,
        [candidate.id]: {
          ...existing,
          ...patch,
        },
      };
    });
  };

  const saveExample = (candidate: CalibrationCandidate) => {
    const draft = drafts[candidate.id] ?? defaultDraft(candidate);
    const needsLabel =
      draft.correctionType === "label_purpose" ||
      draft.correctionType === "physical_location";

    const label = draft.label.trim();

    if (needsLabel && !label) {
      window.alert("Add the corrected place name first.");
      return;
    }

    const correctedLat =
      draft.correctionType === "physical_location" ? draft.correctedLat : candidate.lat;
    const correctedLon =
      draft.correctionType === "physical_location" ? draft.correctedLon : candidate.lon;

    const offsetM = haversineM(candidate.lat, candidate.lon, correctedLat, correctedLon);

    if (draft.correctionType === "physical_location" && offsetM > 5000) {
      const ok = window.confirm(
        `This corrected point is ${Math.round(offsetM / 1000)} km away from the detected point. Save anyway?`,
      );

      if (!ok) return;
    }

    const correctedLabel = label || candidate.label;

    const next: CalibrationExample = {
      id: `${Date.now()}-${candidate.id}`,
      createdAt: new Date().toISOString(),
      correctionType: draft.correctionType,
      detectedLat: candidate.lat,
      detectedLon: candidate.lon,
      detectedLabel: candidate.label,
      detectedPurpose: candidate.purpose,
      detectedConfidence: candidate.confidence,
      detectedSource: candidate.source,
      correctedLat,
      correctedLon,
      correctedLabel,
      correctedPurpose: draft.purpose,
      count: candidate.count,
      examples: candidate.examples,
      note: draft.note.trim(),
      offsetM,
    };

    const updated = [next, ...examples];
    setExamples(updated);
    saveCalibrationExamples(updated);

    setDrafts((current) => {
      const copy = { ...current };
      delete copy[candidate.id];
      return copy;
    });
  };

  const deleteExample = (id: string) => {
    const updated = examples.filter((item) => item.id !== id);
    setExamples(updated);
    saveCalibrationExamples(updated);
  };

  const exportExamples = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      examples,
      hints,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "driving-location-calibration.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold">Calibration Lab</h1>
          <p className="text-sm text-muted-foreground">
            Compare the app's location guesses against what you believe actually happened.
          </p>
        </div>

        <Card className="mb-6 border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Calibration Hints</h2>
          <div className="space-y-1 text-sm text-muted-foreground">
            {hints.map((hint) => (
              <p key={hint}>{hint}</p>
            ))}
          </div>

          <div className="mt-4">
            <Button onClick={exportExamples} disabled={!examples.length}>
              Export calibration examples
            </Button>
          </div>
        </Card>

        <Card className="mb-6 border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Places to Calibrate</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            These are weak or recurring location guesses from the trips currently loaded in the app.
          </p>

          {candidates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
              No candidates found. Import trip data first.
            </div>
          ) : (
            <div className="space-y-4">
              {candidates.map((candidate) => {
                const draft = drafts[candidate.id] ?? defaultDraft(candidate);
                const offsetM = haversineM(
                  candidate.lat,
                  candidate.lon,
                  draft.correctedLat,
                  draft.correctedLon,
                );
                const showLabel =
                  draft.correctionType === "label_purpose" ||
                  draft.correctionType === "physical_location";
                const showMap = draft.correctionType === "physical_location";

                return (
                  <div key={candidate.id} className="rounded-lg border border-border p-4">
                    <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                      <div>
                        <h3 className="font-semibold">{candidate.label}</h3>
                        <p className="text-sm text-muted-foreground">
                          Seen {candidate.count} time{candidate.count === 1 ? "" : "s"} | {candidate.confidence} | {candidate.source}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          Reasons: {candidate.reasons.join(", ") || "uncertain"}
                        </p>
                        {candidate.times.length > 0 && (
                          <p className="text-sm text-muted-foreground">
                            Times: {candidate.times.join(", ")}
                          </p>
                        )}
                      </div>

                      <a
                        className="text-sm text-primary underline-offset-2 hover:underline"
                        href={`https://www.google.com/maps/search/?api=1&query=${candidate.lat},${candidate.lon}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open detected point
                      </a>
                    </div>

                    {candidate.examples.length > 0 && (
                      <div className="mb-3 text-sm text-muted-foreground">
                        {candidate.examples.slice(0, 2).map((example) => (
                          <div key={example}>{example}</div>
                        ))}
                      </div>
                    )}

                    <div className="mb-3 grid gap-3 md:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs text-muted-foreground">
                          Correction type
                        </label>
                        <select
                          value={draft.correctionType}
                          onChange={(e) =>
                            updateDraft(candidate, {
                              correctionType: e.target.value as CorrectionType,
                            })
                          }
                          className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                        >
                          {CORRECTION_TYPES.map((type) => (
                            <option key={type.value} value={type.value}>
                              {type.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {showLabel && (
                        <div>
                          <label className="mb-1 block text-xs text-muted-foreground">
                            Correct place name
                          </label>
                          <Input
                            value={draft.label}
                            placeholder="Example: Bus pickup spot"
                            onChange={(e) =>
                              updateDraft(candidate, { label: e.target.value })
                            }
                          />
                        </div>
                      )}

                      <div>
                        <label className="mb-1 block text-xs text-muted-foreground">
                          Purpose
                        </label>
                        <select
                          value={draft.purpose}
                          onChange={(e) =>
                            updateDraft(candidate, {
                              purpose: e.target.value as RouteType,
                            })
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

                    {showMap && (
                      <div className="mb-3">
                        <CalibrationMap
                          detectedLat={candidate.lat}
                          detectedLon={candidate.lon}
                          correctedLat={draft.correctedLat}
                          correctedLon={draft.correctedLon}
                          draggable
                          onCorrectedChange={(lat, lon) =>
                            updateDraft(candidate, {
                              correctedLat: lat,
                              correctedLon: lon,
                            })
                          }
                        />
                        <p className="mt-2 text-sm text-muted-foreground">
                          Corrected point: {draft.correctedLat.toFixed(6)}, {draft.correctedLon.toFixed(6)} | Offset: {Math.round(offsetM)} m
                        </p>
                      </div>
                    )}

                    <div className="mt-3">
                      <label className="mb-1 block text-xs text-muted-foreground">
                        Note
                      </label>
                      <Input
                        value={draft.note}
                        placeholder="Example: Google endpoint lands on the road before the actual pickup spot."
                        onChange={(e) =>
                          updateDraft(candidate, { note: e.target.value })
                        }
                      />
                    </div>

                    <div className="mt-3 flex gap-2">
                      <Button onClick={() => saveExample(candidate)}>
                        Save calibration example
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Saved Calibration Examples</h2>

          {examples.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
              No calibration examples saved yet.
            </div>
          ) : (
            <div className="space-y-3">
              {examples.map((example) => (
                <div key={example.id} className="rounded-lg border border-border p-3 text-sm">
                  <div className="font-medium">
                    {example.correctionType}: {example.detectedLabel} to {example.correctedLabel}
                  </div>
                  <div className="text-muted-foreground">
                    Offset: {Math.round(example.offsetM)} m | Purpose: {example.correctedPurpose}
                  </div>
                  <div className="text-muted-foreground">
                    Detected: {example.detectedLat.toFixed(6)}, {example.detectedLon.toFixed(6)}
                  </div>
                  <div className="text-muted-foreground">
                    Corrected: {example.correctedLat.toFixed(6)}, {example.correctedLon.toFixed(6)}
                  </div>
                  <div className="mt-1 flex gap-3">
                    <a
                      className="text-primary underline-offset-2 hover:underline"
                      href={`https://www.google.com/maps/search/?api=1&query=${example.detectedLat},${example.detectedLon}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Detected map
                    </a>
                    <a
                      className="text-primary underline-offset-2 hover:underline"
                      href={`https://www.google.com/maps/search/?api=1&query=${example.correctedLat},${example.correctedLon}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Corrected map
                    </a>
                  </div>
                  {example.note && (
                    <div className="mt-1 text-muted-foreground">{example.note}</div>
                  )}
                  <button
                    type="button"
                    className="mt-2 text-destructive underline-offset-2 hover:underline"
                    onClick={() => deleteExample(example.id)}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </AppLayout>
  );
}
