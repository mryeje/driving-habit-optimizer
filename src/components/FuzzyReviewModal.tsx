import { useEffect, useMemo, useState } from "react";
import type { RouteType } from "@/lib/sample-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CalibrationMap } from "@/components/CalibrationMap";
import {
  applyExclusionCorrection,
  applyRealPlaceCorrection,
  buildFuzzyLocations,
  getNearbyOsmCandidates,
  haversineM,
  loadTrips,
  PURPOSES,
  type FuzzyLocation,
  type OsmCandidate,
} from "@/lib/fuzzy-review";

interface Draft {
  label: string;
  purpose: RouteType;
  correctedLat: number;
  correctedLon: number;
}

interface FuzzyReviewModalProps {
  openSignal?: number;
}

export function FuzzyReviewModal({ openSignal = 0 }: FuzzyReviewModalProps) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [candidates, setCandidates] = useState<OsmCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);

  const fuzzyLocations = useMemo(
    () => buildFuzzyLocations(loadTrips()),
    [refreshKey],
  );

  const item = fuzzyLocations[index];

  useEffect(() => {
    if (!openSignal) return;

    window.setTimeout(() => {
      const fresh = buildFuzzyLocations(loadTrips());

      if (fresh.length > 0) {
        setRefreshKey((v) => v + 1);
        setIndex(0);
        setOpen(true);
      }
    }, 250);
  }, [openSignal]);

  useEffect(() => {
    const openReview = () => {
      setRefreshKey((v) => v + 1);
      setIndex(0);

      window.setTimeout(() => {
        const fresh = buildFuzzyLocations(loadTrips());

        if (fresh.length > 0) {
          setOpen(true);
        }

        sessionStorage.removeItem("dho-show-fuzzy-review");
      }, 0);
    };

    const shouldOpen = sessionStorage.getItem("dho-show-fuzzy-review") === "1";

    if (shouldOpen) {
      openReview();
    }

    window.addEventListener("dho-open-fuzzy-review", openReview);

    return () => {
      window.removeEventListener("dho-open-fuzzy-review", openReview);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadCandidates(itemToLoad: FuzzyLocation) {
      setCandidates([]);
      setLoadingCandidates(true);

      const found = await getNearbyOsmCandidates(itemToLoad.lat, itemToLoad.lon);

      if (!cancelled) {
        setCandidates(found);
        setLoadingCandidates(false);
      }
    }

    if (open && item) {
      loadCandidates(item);
    }

    return () => {
      cancelled = true;
    };
  }, [open, item?.id]);


  useEffect(() => {
    if (!openSignal) return;

    const trips = loadTrips();
    const fresh = buildFuzzyLocations(trips);

    console.info("DHO fuzzy modal openSignal received", {
      openSignal,
      fuzzyCount: fresh.length,
      trips: trips.length,
      first: fresh[0],
    });

    if (fresh.length > 0) {
      setRefreshKey((v) => v + 1);
      setIndex(0);
      setOpen(true);
    }
  }, [openSignal]);

  if (!open || !item) return null;

  const draft = drafts[item.id] ?? {
    label: "",
    purpose: item.purpose === "unknown" ? "errand" : item.purpose,
    correctedLat: item.lat,
    correctedLon: item.lon,
  };

  const offsetM = haversineM(item.lat, item.lon, draft.correctedLat, draft.correctedLon);

  const updateDraft = (patch: Partial<Draft>) => {
    setDrafts((current) => ({
      ...current,
      [item.id]: {
        ...draft,
        ...patch,
      },
    }));
  };

  const goNext = () => {
    const nextIndex = index + 1;

    if (nextIndex >= fuzzyLocations.length) {
      setOpen(false);
      setIndex(0);
      window.location.reload();
      return;
    }

    setIndex(nextIndex);
  };

  const saveRealPlace = () => {
    const label = draft.label.trim();

    if (!label) {
      window.alert("Add a name for this place first.");
      return;
    }

    applyRealPlaceCorrection({
      item,
      label,
      purpose: draft.purpose,
      correctedLat: draft.correctedLat,
      correctedLon: draft.correctedLon,
    });

    setRefreshKey((v) => v + 1);
    goNext();
  };

  const markExcluded = (type: "walking" | "pass_through" | "bad_record") => {
    applyExclusionCorrection({ item, type });
    setRefreshKey((v) => v + 1);
    goNext();
  };

  const useCandidate = (candidate: OsmCandidate) => {
    updateDraft({
      label: candidate.label,
      purpose: candidate.purpose === "unknown" ? draft.purpose : candidate.purpose,
      correctedLat: candidate.lat,
      correctedLon: candidate.lon,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 p-4">
      <div className="mx-auto flex max-h-[95vh] max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-xl">
        <div className="border-b border-border px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              
              <div className="rounded-xl border border-yellow-300 bg-yellow-50 px-4 py-3 text-yellow-950 shadow-sm">
            <p className="text-lg font-bold leading-snug">
              We found a place you visit often, but it could be more than one destination.
            </p>
            <p className="mt-1 text-sm leading-relaxed text-yellow-900">
              Pick the best match from the list below, or type your own name.
            </p>
          </div>
            </div>

            <button
              type="button"
              className="text-sm text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <div className="mb-4 rounded-lg border border-border p-3">
            <div className="font-semibold">{item.label}</div>
            <div className="text-sm text-muted-foreground">
              Seen {item.count} times | {item.confidence} | {item.source}
            </div>
            <div className="text-sm text-muted-foreground">
              Why shown: {item.reasons.join(", ") || "uncertain"}
            </div>
            {item.examples.slice(0, 3).map((example) => (
              <div key={example} className="text-sm text-muted-foreground">
                {example}
              </div>
            ))}
          </div>

          <div className="mb-4 grid gap-4 lg:grid-cols-[1.2fr_.8fr]">
            <div>
              <CalibrationMap
                detectedLat={item.lat}
                detectedLon={item.lon}
                correctedLat={draft.correctedLat}
                correctedLon={draft.correctedLon}
                draggable
                onCorrectedChange={(lat, lon) =>
                  updateDraft({
                    correctedLat: lat,
                    correctedLon: lon,
                  })
                }
              />
              <p className="mt-2 text-sm text-muted-foreground">
                Corrected point: {draft.correctedLat.toFixed(6)}, {draft.correctedLon.toFixed(6)} | Offset: {Math.round(offsetM)} m
              </p>
            </div>

            <div className="rounded-lg border border-border p-3">
              <h3 className="mb-2 font-semibold">Nearby map candidates</h3>

              {loadingCandidates ? (
                <div className="text-sm text-muted-foreground">Looking nearby...</div>
              ) : candidates.length === 0 ? (
                <div className="text-sm text-muted-foreground">
                  No nearby named OSM candidates found.
                </div>
              ) : (
                <div className="space-y-2">
                  {candidates.map((candidate) => (
                    <button
                      key={`${candidate.label}-${candidate.lat}-${candidate.lon}`}
                      type="button"
                      className="w-full rounded-lg border border-border p-2 text-left text-sm hover:bg-muted"
                      onClick={() => useCandidate(candidate)}
                    >
                      <div className="font-medium">{candidate.label}</div>
                      <div className="text-muted-foreground">
                        {candidate.purpose} | {Math.round(candidate.distanceM)} m
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="mb-4 grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs text-muted-foreground">
                Place name
              </label>
              <Input
                value={draft.label}
                placeholder="Example: Bus pickup spot"
                onChange={(e) => updateDraft({ label: e.target.value })}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-muted-foreground">
                Purpose
              </label>
              <select
                value={draft.purpose}
                onChange={(e) => updateDraft({ purpose: e.target.value as RouteType })}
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

          <div className="rounded-lg border border-border p-3">
            <div className="mb-2 text-sm font-semibold">
              Or mark this as not a real destination
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => markExcluded("walking")}>
                Walking / not driving
              </Button>
              <Button variant="outline" onClick={() => markExcluded("pass_through")}>
                Pass-through
              </Button>
              <Button variant="outline" onClick={() => markExcluded("bad_record")}>
                Bad/noisy record
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-between gap-2 border-t border-border px-5 py-4">
          <Button variant="outline" onClick={goNext}>
            Skip for now
          </Button>

          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Review later
            </Button>
            <Button onClick={saveRealPlace}>
              Save as real place
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
